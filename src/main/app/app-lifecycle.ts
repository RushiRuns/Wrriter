import { app, BrowserWindow } from 'electron';
import { AppDataStore, type AppSettings } from '../store/app-data-store';
import { WindowService } from '../services/window-service';
import { SingleInstanceAdapter } from '../platform/single-instance';
import { ElectronTrayAdapter, type TrayAdapter } from '../platform/tray';
import { ElectronHotkeyAdapter, type HotkeyAdapter, type HotkeyRegistrationOutcome } from '../platform/hotkey';
import { ElectronLoginItemAdapter, type LoginItemAdapter } from '../platform/login-item';
import { startMainLagMonitor, stopMainLagMonitor } from '../platform/lag-monitor';
import { appendPerformanceLine, wrriterMemoryMb } from '../platform/performance-log';
import { markdownFileIn } from './open-file';
import { Result, ok, err } from '../../shared/result';
import type { AppSettingsContract } from '../../shared/ipc/contracts';

export interface AppLifecycleOptions {
  appDataStore: AppDataStore;
  windowService: WindowService;
  singleInstanceAdapter?: SingleInstanceAdapter;
  trayAdapter?: TrayAdapter;
  hotkeyAdapter?: HotkeyAdapter;
  loginItemAdapter?: LoginItemAdapter;
  shutdownIndexWorkerOnIdle?: boolean;
  onTriggerQuickNote?: () => void;
  /** A .md file was opened with Wrriter while it was already running */
  onOpenFile?: (filePath: string) => void;
}

/**
 * Coordinates application lifecycle, background persistence, tray, global hotkey,
 * single running copy, and Windows login item integration.
 *
 * Requirements:
 * - SingleInstance: Lock taken first. Second instance hands request to running copy.
 * - Tray: Icon with menu (New quick note, Open Wrriter, Quit), click opens main window.
 * - Closing to tray destroys the main window. Opening rebuilds from saved state in < 500 ms.
 * - With keep running in background off, closing the last window quits Wrriter fully.
 * - LoginItem: Start with Windows is off by default, starts hidden, offered only while keep running is on.
 * - Hotkey: Ctrl+Alt+N default, changeable without restart, confirms registration, says plainly when taken.
 * - While idle in tray, nothing runs: no timers, no polling, no rendering, no animation.
 * - Index worker idle shutdown: optional toggle and measurements.
 */
export class AppLifecycle {
  private readonly appDataStore: AppDataStore;
  private readonly windowService: WindowService;
  private readonly singleInstance: SingleInstanceAdapter;
  private readonly tray: TrayAdapter;
  private readonly hotkey: HotkeyAdapter;
  private readonly loginItem: LoginItemAdapter;
  /** A value given when the lifecycle was made (tests); the saved setting is used when there is none */
  private shutdownOverride: boolean | undefined;
  /** Whether the index worker was shut down when the main window was last closed to the tray */
  private indexWorkerShutDown = false;
  private onTriggerQuickNoteCustom?: (() => void) | undefined;
  private readonly onOpenFile?: ((filePath: string) => void) | undefined;

  private currentSettings: AppSettings | null = null;
  private isQuitting = false;
  private takesDownOnQuit = false;
  private lastRebuildDurationMs = 0;
  /** The window that is being made now, so a second request waits for it instead of making another */
  private opening: Promise<BrowserWindow> | null = null;
  /** True after the main window was closed to the tray, until it is opened again */
  private closedToTray = false;

  constructor(options: AppLifecycleOptions) {
    this.appDataStore = options.appDataStore;
    this.windowService = options.windowService;
    this.singleInstance = options.singleInstanceAdapter ?? new SingleInstanceAdapter();
    this.tray = options.trayAdapter ?? new ElectronTrayAdapter();
    this.hotkey = options.hotkeyAdapter ?? new ElectronHotkeyAdapter();
    this.loginItem = options.loginItemAdapter ?? new ElectronLoginItemAdapter();
    this.shutdownOverride = options.shutdownIndexWorkerOnIdle;
    this.onTriggerQuickNoteCustom = options.onTriggerQuickNote;
    this.onOpenFile = options.onOpenFile;
  }

  /**
   * Initializes application lifecycle: single-instance check, tray, hotkey, and login item.
   * Returns true if lock was acquired and startup can continue, or false if secondary instance.
   */
  async initialize(options?: { isHiddenStartup?: boolean }): Promise<boolean> {
    // 1. Single-instance lock
    if (!this.singleInstance.requestLock()) {
      app.quit();
      return false;
    }

    // Register second instance handoff
    this.singleInstance.registerSecondInstance({
      onSecondInstance: (argv, workingDirectory) => {
        const file = markdownFileIn(argv, workingDirectory ?? '');
        if (argv.includes('--quick-note')) {
          this.triggerQuickNote();
        } else if (file && this.onOpenFile) {
          this.onOpenFile(file);
        } else {
          void this.openMainWindow();
        }
      }
    });

    // 2. Read settings
    this.currentSettings = await this.appDataStore.getSettings();

    // 3. Create Tray
    this.tray.createTray({
      onOpenMainWindow: () => {
        void this.openMainWindow();
      },
      onNewQuickNote: () => {
        this.triggerQuickNote();
      },
      onQuit: () => {
        this.quit();
      }
    });

    // 4. Register global hotkey
    const hotkeyCombination = this.currentSettings.captureHotkey || 'Ctrl+Alt+N';
    const hotkeyOutcome = this.hotkey.register(hotkeyCombination, () => {
      this.triggerQuickNote();
    });
    if (!hotkeyOutcome.registered) {
      // Not silent: the log says it, and the main window shows a notice when it opens (hotkey-notice.ts)
      await this.appDataStore.writeLog(
        `The quick capture shortcut "${hotkeyCombination}" could not be registered: ${hotkeyOutcome.error ?? 'it is in use by another application.'}`
      );
    }

    // 5. Sync LoginItem (Start with Windows)
    if (this.currentSettings.keepRunningInBackground) {
      this.loginItem.setStartWithWindows(this.currentSettings.startWithWindows);
    } else {
      this.loginItem.setStartWithWindows(false);
    }

    // 6. Handle startup window display (skip creation if launched hidden with --hidden)
    const isHidden = options?.isHiddenStartup ?? false;
    if (!isHidden) {
      await this.openMainWindow();
    } else {
      // Idle in tray at startup: ensure lag monitor is not running
      stopMainLagMonitor();
    }

    return true;
  }

  /**
   * Opens or rebuilds the main application window. This is the only place a main window is made:
   * the tray, the hotkey fallback, a second launch and "Open in main window" in the capture
   * window all come here, so each one gets the close-to-tray handling, the lag monitor and the timing.
   * If window was destroyed when closing to tray, rebuilds from saved state in < 500 ms.
   */
  async openMainWindow(): Promise<BrowserWindow> {
    const existing = this.windowService.getMainWindow();
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) {
        existing.restore();
      }
      existing.show();
      existing.focus();
      return existing;
    }

    // A window is already being made: wait for it, so two requests never make two windows
    if (this.opening) return this.opening;
    this.opening = this.buildMainWindow().finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  private async buildMainWindow(): Promise<BrowserWindow> {
    const startTime = performance.now();
    const reopenedFromTray = this.closedToTray;
    startMainLagMonitor();

    // Nothing has been opened yet, so this is the memory of Wrriter idle in the tray. It is how the
    // two choices (index worker kept or shut down) are compared in a packaged build.
    if (reopenedFromTray) {
      const idleMb = wrriterMemoryMb();
      if (idleMb !== null) {
        void appendPerformanceLine(
          this.appDataStore.getLogsDir(),
          `idle in the tray before opening: Wrriter used ${idleMb} MB (index worker ${this.indexWorkerShutDown ? 'shut down' : 'kept running'})`
        );
      }
    }

    const win = await this.windowService.createMainWindow();

    // Closing to the tray destroys the window, releasing the Chromium renderer process, and pauses the
    // background tasks and monitors. Only once the window has gone: a close is asked for before it is
    // known to happen, and a window whose note cannot be saved stays open and keeps working.
    win.on('closed', () => {
      if (this.shouldKeepRunningInBackground()) void this.handleMainWindowClosedToTray();
    });

    win.once('ready-to-show', () => {
      win.show();
      win.focus();
      this.lastRebuildDurationMs = performance.now() - startTime;
      this.closedToTray = false;
      void this.recordRebuildTime(this.lastRebuildDurationMs, reopenedFromTray);
    });

    return win;
  }

  /**
   * Writes the time the window took to be ready into the performance log (Open log folder in
   * Settings), so the real time can be read in a packaged app. Never stops the window from opening.
   */
  private async recordRebuildTime(durationMs: number, reopenedFromTray: boolean): Promise<void> {
    const kind = reopenedFromTray ? 'opened again after closing to the tray' : 'started';
    await appendPerformanceLine(
      this.appDataStore.getLogsDir(),
      `main window ready in ${Math.round(durationMs)} ms (${kind})`
    );
  }

  /**
   * Cleanly handles main window destruction when closed to tray:
   * - Pauses file watcher and active jobs
   * - Stops lag monitor
   * - Optionally shuts down index worker to conserve memory
   */
  private async handleMainWindowClosedToTray(): Promise<void> {
    this.closedToTray = true;
    stopMainLagMonitor();
    const shutDown = await this.windowService.pauseForTrayIdle(this.getShutdownIndexWorkerOnIdle());
    // The window service keeps the worker when a pop-out or capture window is still showing
    this.indexWorkerShutDown = Boolean(shutDown);
  }

  /**
   * Triggers the quick note capture workflow.
   * If a custom handler or capture window is registered, invokes it.
   * Fallback: opens the main window with a new note.
   */
  triggerQuickNote(): void {
    if (this.onTriggerQuickNoteCustom) {
      this.onTriggerQuickNoteCustom();
      return;
    }

    // Baseline fallback before M4 capture window is built: open main window
    void this.openMainWindow();
  }

  setQuickNoteHandler(handler: () => void): void {
    this.onTriggerQuickNoteCustom = handler;
  }

  /**
   * Returns whether the application should remain alive in the tray when the main window closes.
   */
  shouldKeepRunningInBackground(): boolean {
    if (this.isQuitting) return false;
    return this.currentSettings?.keepRunningInBackground ?? true;
  }

  /**
   * Updates settings, managing hotkey reassignment and login-item integration dynamically.
   */
  async handleSaveSettings(patch: Partial<AppSettingsContract>): Promise<Result<AppSettingsContract>> {
    // 1. Handle Hotkey Change
    if (patch.captureHotkey !== undefined && patch.captureHotkey !== this.currentSettings?.captureHotkey) {
      const outcome = this.hotkey.register(patch.captureHotkey, () => {
        this.triggerQuickNote();
      });

      if (!outcome.registered) {
        return err({
          kind: 'validation',
          field: 'captureHotkey',
          reason: outcome.error ?? `The shortcut "${patch.captureHotkey}" could not be registered.`
        });
      }
    }

    // 2. Handle Keep Running in Background & Start with Windows
    const nextKeepRunning =
      patch.keepRunningInBackground !== undefined
        ? patch.keepRunningInBackground
        : (this.currentSettings?.keepRunningInBackground ?? true);

    let nextStartWithWin =
      patch.startWithWindows !== undefined
        ? patch.startWithWindows
        : (this.currentSettings?.startWithWindows ?? false);

    if (!nextKeepRunning) {
      nextStartWithWin = false;
      this.loginItem.setStartWithWindows(false);
    } else if (patch.startWithWindows !== undefined) {
      this.loginItem.setStartWithWindows(nextStartWithWin);
    }

    const modifiedPatch: Partial<AppSettings> = {
      ...patch,
      keepRunningInBackground: nextKeepRunning,
      startWithWindows: nextStartWithWin
    };

    const saved = await this.appDataStore.saveSettings(modifiedPatch);
    if (!saved.ok) {
      return saved;
    }
    this.currentSettings = saved.value;
    // A choice saved in Settings replaces any value given when the lifecycle was made
    if (patch.shutdownIndexWorkerOnIdle !== undefined) this.shutdownOverride = undefined;
    return ok(saved.value as AppSettingsContract);
  }

  /**
   * Checks current hotkey registration status.
   */
  getHotkeyStatus(accelerator?: string): HotkeyRegistrationOutcome {
    const target = accelerator ?? this.currentSettings?.captureHotkey ?? 'Ctrl+Alt+N';
    const isRegistered = this.hotkey.isRegistered(target);
    return {
      registered: isRegistered,
      accelerator: target,
      ...(isRegistered
        ? {}
        : { error: `The shortcut "${target}" is not registered or in use by another application.` })
    };
  }

  /**
   * Sets whether the index worker should be terminated when the app is idle in the tray.
   */
  setShutdownIndexWorkerOnIdle(enabled: boolean): void {
    this.shutdownOverride = enabled;
  }

  /** Whether the index worker is shut down when the main window closes to the tray: the saved setting (off by default) */
  getShutdownIndexWorkerOnIdle(): boolean {
    return this.shutdownOverride ?? this.currentSettings?.shutdownIndexWorkerOnIdle ?? false;
  }

  getLastRebuildDurationMs(): number {
    return this.lastRebuildDurationMs;
  }

  /**
   * Exits Wrriter completely.
   */
  quit(): void {
    this.isQuitting = true;
    // Taken down only once the quit really happens: a window whose note cannot be saved holds the quit
    // back, and Wrriter then stays open with its tray icon and shortcut
    if (!this.takesDownOnQuit) {
      this.takesDownOnQuit = true;
      app.once('will-quit', () => {
        this.hotkey.unregister();
        this.tray.destroyTray();
      });
    }
    app.quit();
  }

  /** True from Quit until the app ends, or until a note that cannot be saved holds it back */
  isQuitRequested(): boolean {
    return this.isQuitting;
  }

  /**
   * A window stayed open because its note could not be saved, so a Quit that was asked for is off:
   * closing a window goes back to what Settings says.
   */
  cancelQuit(): void {
    if (!this.isQuitting) return;
    this.isQuitting = false;
    // The main window may have closed as part of the Quit, with another window holding it back
    const main = this.windowService.getMainWindow();
    if ((!main || main.isDestroyed()) && this.shouldKeepRunningInBackground()) {
      void this.handleMainWindowClosedToTray();
    }
  }
}
