import { BrowserWindow, nativeTheme, type WebContents } from 'electron';
import * as path from 'path';
import * as fs from 'fs';
import { AppDataStore, type CaptureWindowState, type KnownVault, DEFAULT_CAPTURE_WINDOW_STATE } from '../store/app-data-store';
import { SafeWriter } from './safe-writer';
import { isVaultReachable } from './vault-reader';
import { VaultReader } from './vault-reader';
import { parseFrontmatter } from '../../shared/domain/frontmatter';
import { VaultService } from './vault-service';
import { WindowService } from './window-service';
import { IpcRouter } from '../ipc/router';
import { createSecureWindow } from '../windows/window-factory';
import { appendPerformanceLine, memorySuffix } from '../platform/performance-log';
import { Result, ok, err } from '../../shared/result';
import {
  formatQuickNoteTitle,
  sanitizeFileName,
  formatClashName
} from '../../shared/domain/names';
import type {
  CaptureStateResult,
  SaveQuickNoteResult
} from '../../shared/ipc/contracts';
import { pathExists } from '../platform/path-exists';

export interface CaptureServiceOptions {
  appDataStore: AppDataStore;
  safeWriter: SafeWriter;
  vaultReader?: VaultReader;
  vaultService: VaultService;
  windowService: WindowService;
  ipcRouter: IpcRouter;
  captureHtmlPath?: string;
  onOpenNoteInMain?: (notePath: string) => void;
}

/**
 * Service managing Quick Capture and Pop-out editor windows (M4).
 *
 * Requirements:
 * - One small window for both jobs, with the same editor: small by default, resizable,
 *   size and position remembered, following theme/accent, on top by default with pin toggle.
 * - Quick capture: blank note with live cursor, no file until typed, saved into Inbox/,
 *   named "Quick note YYYY-MM-DD HH.mm" when first line is empty. Escape closes.
 *   One capture window at a time (hotkey brings forward). Open in main window moves note to tab.
 * - Capture goes to last active vault, or fixed vault chosen in settings.
 * - Pop-outs: any number, one note each, survives closing main window, does not reopen on restart.
 * - Two capture approaches: on-demand vs ready hidden window.
 */
export class CaptureService {
  private readonly appDataStore: AppDataStore;
  private readonly safeWriter: SafeWriter;
  private readonly vaultReader: VaultReader;
  private readonly vaultService: VaultService;
  private readonly windowService: WindowService;
  private readonly ipcRouter: IpcRouter;
  private readonly captureHtmlPath: string;
  private onOpenNoteInMain?: ((notePath: string) => void) | undefined;
  /** Makes or shows the main window the way the rest of the app does (set by the app) */
  private mainWindowOpener?: (() => Promise<BrowserWindow>) | undefined;
  /** Whether Wrriter stays running with no window open, and whether it is quitting (set by the app) */
  private appState = { staysRunning: () => true, isQuitting: () => false };

  private quickCaptureWindow: BrowserWindow | null = null;
  private popOutWindows = new Map<string, BrowserWindow>(); // vault id and note path -> window
  /**
   * The vault each window was opened for. Its note and its attachments stay in that vault, whatever
   * the main window shows later or Settings is changed to.
   */
  private windowVaultIds = new Map<number, string>(); // webContents id -> vault id
  private builtForVault = new WeakMap<BrowserWindow, string>();
  private currentCaptureState: CaptureWindowState = { ...DEFAULT_CAPTURE_WINDOW_STATE };
  private captureMode: 'on-demand' | 'ready' = 'on-demand';
  private prewarmedCaptureWindow: BrowserWindow | null = null;
  /** The hidden window being prepared now, so nothing prepares or opens a second one meanwhile */
  private prewarmPromise: Promise<BrowserWindow> | null = null;

  private boundsSaveTimer: NodeJS.Timeout | null = null;

  constructor(options: CaptureServiceOptions) {
    this.appDataStore = options.appDataStore;
    this.safeWriter = options.safeWriter;
    this.vaultReader = options.vaultReader ?? new VaultReader();
    this.vaultService = options.vaultService;
    this.windowService = options.windowService;
    this.ipcRouter = options.ipcRouter;
    this.captureHtmlPath =
      options.captureHtmlPath ??
      path.join(__dirname, '../renderer/windows/capture/index.html');
    this.onOpenNoteInMain = options.onOpenNoteInMain;

    this.registerIpcHandlers();
  }

  setOpenNoteInMainHandler(handler: (notePath: string) => void): void {
    this.onOpenNoteInMain = handler;
  }

  /**
   * Sets how the main window is opened. The app gives its lifecycle here, so a main window opened
   * from the capture window has the close-to-tray handling and the rest, like every other one.
   */
  setMainWindowOpener(opener: () => Promise<BrowserWindow>): void {
    this.mainWindowOpener = opener;
  }

  setAppState(state: { staysRunning: () => boolean; isQuitting: () => boolean }): void {
    this.appState = state;
  }

  setCaptureMode(mode: 'on-demand' | 'ready'): void {
    this.captureMode = mode;
    if (mode === 'ready') {
      this.prepareReadyWindow();
    } else {
      // Nothing is kept ready in this mode
      this.dropReadyWindow();
    }
  }

  /** Prepares the hidden window when one is due and none is there */
  prepareReadyWindow(): void {
    if (this.captureMode !== 'ready' || !this.mayKeepReady()) return;
    if (!this.quickCaptureWindow && !this.prewarmedCaptureWindow) {
      void this.prewarmReadyWindow();
    }
  }

  /** Called when a window closes: lets the hidden one go if it would now keep Wrriter running */
  releaseReadyWindow(): void {
    if (!this.mayKeepReady()) this.dropReadyWindow();
  }

  private dropReadyWindow(): void {
    const win = this.prewarmedCaptureWindow;
    if (!win) return;
    this.prewarmedCaptureWindow = null;
    win.destroy();
  }

  /**
   * A hidden window counts as open to Electron. With "keep running in the background" off, closing
   * the last window you can see has to end Wrriter, so one is only kept beside another window.
   */
  private mayKeepReady(): boolean {
    if (this.appState.isQuitting()) return false;
    if (this.appState.staysRunning()) return true;
    const windows = [this.windowService.getMainWindow(), this.quickCaptureWindow, ...this.popOutWindows.values()];
    return windows.some((w) => w !== null && !w.isDestroyed());
  }

  getCaptureMode(): 'on-demand' | 'ready' {
    return this.captureMode;
  }

  getQuickCaptureWindow(): BrowserWindow | null {
    return this.quickCaptureWindow;
  }

  getPopOutWindows(): BrowserWindow[] {
    return Array.from(this.popOutWindows.values()).filter((w) => !w.isDestroyed());
  }

  /**
   * Prepares a hidden capture window for the 'ready' approach. It stays hidden until the shortcut
   * is pressed. If the mode was changed while it was being made, it is not kept.
   */
  private prewarmReadyWindow(): Promise<BrowserWindow> {
    if (this.prewarmPromise) return this.prewarmPromise;
    const startedAt = performance.now();
    this.prewarmPromise = (async () => {
      const win = await this.buildCaptureWindow({ mode: 'quick-capture', hidden: true });
      if (this.captureMode !== 'ready' || !this.mayKeepReady()) {
        win.destroy();
        return win;
      }
      // If the window is closed before it is used (by the system, say), it is forgotten
      win.on('closed', () => {
        if (this.prewarmedCaptureWindow === win) this.prewarmedCaptureWindow = null;
      });
      this.prewarmedCaptureWindow = win;
      void appendPerformanceLine(
        this.appDataStore.getLogsDir(),
        `quick capture window kept ready (prepared in ${Math.round(performance.now() - startedAt)} ms)${memorySuffix()}`
      );
      return win;
    })().finally(() => {
      this.prewarmPromise = null;
    });
    return this.prewarmPromise;
  }

  /** Makes this the quick capture window, and when it closes, forgets it and prepares the next one if the mode is ready */
  private adoptQuickCaptureWindow(win: BrowserWindow): void {
    this.quickCaptureWindow = win;
    win.on('closed', () => {
      if (this.quickCaptureWindow === win) this.quickCaptureWindow = null;
      this.prepareReadyWindow();
    });
  }

  /** Writes the real time the window took to be visible after the shortcut, with the mode and the memory */
  private recordCaptureVisible(startedAt: number, mode: 'on-demand' | 'ready'): void {
    const label = mode === 'ready' ? 'ready' : 'on demand';
    void appendPerformanceLine(
      this.appDataStore.getLogsDir(),
      `quick capture visible in ${Math.round(performance.now() - startedAt)} ms (${label})${memorySuffix()}`
    );
  }

  /** Shows the quick capture window that is open already; null when there is none */
  private bringQuickCaptureForward(): BrowserWindow | null {
    const win = this.quickCaptureWindow;
    if (!win || win.isDestroyed()) return null;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
    win.webContents.send('capture:re-enter');
    return win;
  }

  /**
   * Opens or focuses the single Quick Capture window.
   */
  async openQuickCapture(): Promise<BrowserWindow> {
    const startedAt = performance.now();
    // After --quick-note or --hidden there is no main window, so no vault is set for the editor yet
    await this.windowService.ensureActiveVault();

    // If capture window already exists, bring it forward
    const open = this.bringQuickCaptureForward();
    if (open) return open;

    // A hidden window is being prepared: use it instead of making a second one
    if (this.captureMode === 'ready' && this.prewarmPromise) {
      await this.prewarmPromise.catch(() => undefined);
    }

    if (this.captureMode === 'ready' && this.prewarmedCaptureWindow) {
      const vault = await this.resolveTargetVault();
      // The shortcut may have been pressed again meanwhile, and that press took the window
      const taken = this.bringQuickCaptureForward();
      if (taken) return taken;
      const ready = this.prewarmedCaptureWindow;
      this.prewarmedCaptureWindow = null;
      if (ready && !ready.isDestroyed()) {
        // The window was built earlier. If notes now go to another vault, it is not used.
        if (this.builtForVault.get(ready) === vault?.id) {
          this.adoptQuickCaptureWindow(ready);
          ready.show();
          ready.focus();
          this.recordCaptureVisible(startedAt, 'ready');
          return ready;
        }
        ready.destroy();
      }
    }

    const win = await this.buildCaptureWindow({ mode: 'quick-capture' });
    this.adoptQuickCaptureWindow(win);

    win.once('ready-to-show', () => {
      win.show();
      win.focus();
      this.recordCaptureVisible(startedAt, 'on-demand');
    });

    return win;
  }

  /**
   * Opens a note in a standalone pop-out window.
   */
  async openPopOut(notePath: string): Promise<BrowserWindow> {
    await this.windowService.ensureActiveVault();

    // A pop-out shows a note that already exists, so it belongs to the vault the app is using,
    // whatever the capture vault is. Two vaults can hold a note at the same path.
    const vault = (await this.resolveActiveVault()) ?? (await this.resolveTargetVault());
    const key = `${vault?.id ?? ''}|${notePath}`;

    const existing = this.popOutWindows.get(key);
    if (existing && !existing.isDestroyed()) {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
      return existing;
    }

    const win = await this.buildCaptureWindow({
      mode: 'pop-out',
      notePath,
      vault
    });

    this.popOutWindows.set(key, win);

    win.once('ready-to-show', () => {
      win.show();
      win.focus();
    });

    win.on('closed', () => {
      this.popOutWindows.delete(key);
    });

    return win;
  }

  /**
   * Resolves the target vault for quick capture based on settings.
   */
  async resolveTargetVault(): Promise<KnownVault | null> {
    const settings = await this.appDataStore.getSettings();
    const vaults = await this.appDataStore.getVaults();
    if (vaults.length === 0) return null;

    if (settings.captureVault && settings.captureVault !== 'last-active') {
      const fixed = vaults.find((v) => v.id === settings.captureVault);
      if (fixed) return fixed;
    }

    // Default: last active vault
    const activeId = this.vaultService.getActiveVaultId();
    if (activeId) {
      const active = vaults.find((v) => v.id === activeId);
      if (active) return active;
    }

    const sorted = vaults.slice().sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
    return sorted[0] ?? null;
  }

  /** The vault the app is using now (the one the main window shows), if it is known */
  private async resolveActiveVault(): Promise<KnownVault | null> {
    const activeId = this.vaultService.getActiveVaultId();
    if (!activeId) return null;
    const vaults = await this.appDataStore.getVaults();
    return vaults.find((v) => v.id === activeId) ?? null;
  }

  /** The vault the window making a call was opened for, or the capture vault when no window is known */
  private async vaultOfWindow(senderId?: number): Promise<KnownVault | null> {
    const vaultId = senderId === undefined ? undefined : this.windowVaultIds.get(senderId);
    if (!vaultId) return this.resolveTargetVault();
    // No other vault stands in for one that was removed from the list
    const vaults = await this.appDataStore.getVaults();
    return vaults.find((v) => v.id === vaultId) ?? null;
  }

  /** Makes the hidden window again when new notes now go to another vault than it was built for */
  async refreshReadyWindow(): Promise<void> {
    const ready = this.prewarmedCaptureWindow;
    if (!ready) return;
    const vault = await this.resolveTargetVault();
    if (this.prewarmedCaptureWindow !== ready || this.builtForVault.get(ready) === vault?.id) return;
    this.prewarmedCaptureWindow = null;
    ready.destroy();
    await this.prewarmReadyWindow();
  }

  /**
   * Builds a secure small window adhering to the unified capture/pop-out specification.
   */
  private async buildCaptureWindow(params: {
    mode: 'quick-capture' | 'pop-out';
    notePath?: string;
    /** The vault of the note a pop-out shows */
    vault?: KnownVault | null;
    /** Keep the window hidden when it is ready (a window prepared in advance) */
    hidden?: boolean;
  }): Promise<BrowserWindow> {
    const [settings, savedCaptureState, captureTarget] = await Promise.all([
      this.appDataStore.getSettings(),
      this.appDataStore.getCaptureWindowState(),
      this.resolveTargetVault()
    ]);
    // A new quick note goes to the vault chosen for capture
    const targetVault = params.vault ?? captureTarget;

    this.currentCaptureState = savedCaptureState;

    const isDark =
      settings.theme === 'dark' ||
      (settings.theme === 'follow-windows' && (nativeTheme?.shouldUseDarkColors ?? true));
    const effectiveTheme: 'light' | 'dark' = isDark ? 'dark' : 'light';
    const backgroundColor = effectiveTheme === 'dark' ? '#1E1E1E' : '#F5F4F2';

    const win = createSecureWindow({
      width: savedCaptureState.width || DEFAULT_CAPTURE_WINDOW_STATE.width,
      height: savedCaptureState.height || DEFAULT_CAPTURE_WINDOW_STATE.height,
      minWidth: 380,
      minHeight: 280,
      ...(savedCaptureState.x !== undefined ? { x: savedCaptureState.x } : {}),
      ...(savedCaptureState.y !== undefined ? { y: savedCaptureState.y } : {}),
      backgroundColor,
      htmlPath: this.captureHtmlPath,
      showOnReady: !params.hidden,
      query: {
        mode: params.mode,
        theme: effectiveTheme,
        accent: settings.accent,
        path: params.notePath ?? '',
        vaultId: targetVault?.id ?? '',
        vaultPath: targetVault?.path ?? '',
        alwaysOnTop: String(savedCaptureState.isAlwaysOnTop)
      }
    });

    win.setAlwaysOnTop(savedCaptureState.isAlwaysOnTop);

    // Its editor calls (notes, attachments) go to this vault, and the window is forgotten when it closes
    const webContentsId = win.webContents.id;
    if (targetVault) this.builtForVault.set(win, targetVault.id);
    if (targetVault && typeof webContentsId === 'number') {
      this.windowVaultIds.set(webContentsId, targetVault.id);
      this.windowService.registerWindowVault(webContentsId, targetVault);
      win.on('closed', () => {
        this.windowVaultIds.delete(webContentsId);
        this.windowService.unregisterWindowVault(webContentsId);
      });
    }

    // Save window size and position changes
    const trackBounds = () => {
      if (!win.isDestroyed() && !win.isMinimized()) {
        const bounds = win.getBounds();
        this.currentCaptureState = {
          ...this.currentCaptureState,
          width: bounds.width,
          height: bounds.height,
          x: bounds.x,
          y: bounds.y
        };
        this.scheduleSaveCaptureWindowState();
      }
    };

    win.on('resize', trackBounds);
    win.on('move', trackBounds);

    return win;
  }

  private scheduleSaveCaptureWindowState(): void {
    if (this.boundsSaveTimer) {
      clearTimeout(this.boundsSaveTimer);
    }
    this.boundsSaveTimer = setTimeout(async () => {
      await this.appDataStore.saveCaptureWindowState(this.currentCaptureState);
    }, 400);
  }

  /**
   * Saves a quick capture note to the Inbox/ folder of the vault its window was opened for.
   */
  async saveQuickNote(
    text: string,
    existingPath?: string,
    senderId?: number,
    expected?: string
  ): Promise<Result<SaveQuickNoteResult>> {
    const targetVault = await this.vaultOfWindow(senderId);
    if (!targetVault) {
      return err({ kind: 'vaultUnavailable' });
    }

    const trimmed = text.trim();
    if (!trimmed && !existingPath) {
      return ok({ path: '', title: '', written: false });
    }

    // 1. If updating an already-saved note in Inbox
    if (existingPath) {
      const title = path.basename(existingPath, '.md');
      // A file another program changed since the window last saw it is not written over
      if (expected !== undefined) {
        const current = await this.vaultReader.read(targetVault.path, existingPath);
        if (!current.ok && current.error.kind !== 'notFound') return current;
        if (current.ok && current.value.text !== expected && current.value.text !== text) {
          return ok({ path: existingPath, title, written: false, outsideText: current.value.text });
        }
      }
      const writeRes = await this.safeWriter.write(targetVault.path, existingPath, text);
      if (!writeRes.ok) return writeRes;
      return ok({ path: existingPath, title, written: true });
    }

    // 2. Fresh note creation in Inbox/
    if (!(await isVaultReachable(targetVault.path))) return err({ kind: 'vaultUnavailable' });
    const inboxDir = path.join(targetVault.path, 'Inbox');
    await fs.promises.mkdir(inboxDir, { recursive: true });

    // Derive title from first line or default to "Quick note YYYY-MM-DD HH.mm"
    const firstLine = parseFrontmatter(text).body.split('\n')[0]?.replace(/^#+\s*/, '').trim() || '';
    const rawTitle = firstLine ? sanitizeFileName(firstLine) : formatQuickNoteTitle();
    const title = rawTitle || formatQuickNoteTitle();

    // Check clash numbering in Inbox/
    let fileName = `${title}.md`;
    let clashIndex = 1;
    while (await pathExists(path.join(inboxDir, fileName))) {
      clashIndex++;
      fileName = formatClashName(title, clashIndex, '.md');
    }

    const relPath = `Inbox/${fileName}`;
    const writeRes = await this.safeWriter.write(targetVault.path, relPath, text);
    if (!writeRes.ok) return writeRes;

    return ok({
      path: relPath,
      title: path.basename(fileName, '.md'),
      written: true
    });
  }

  /**
   * Moves a captured note from the quick capture window into a tab in the main window.
   */
  async openInMainWindow(notePath: string, senderId?: number): Promise<Result<void>> {
    const targetVault = await this.vaultOfWindow(senderId);
    if (!targetVault) return err({ kind: 'vaultUnavailable' });

    const shown = await this.showNoteInMain(targetVault, notePath);
    if (!shown.ok) return shown;

    // Close quick capture window
    if (this.quickCaptureWindow && !this.quickCaptureWindow.isDestroyed()) {
      this.quickCaptureWindow.close();
      this.quickCaptureWindow = null;
    }

    return ok(undefined);
  }

  /**
   * Shows a note of a known vault in a tab of the main window, opening the window if needed.
   * `inNewTab` is for a file opened from outside: it takes no open tab's place, and waits until
   * the window can hear of it.
   */
  async showNoteInMain(targetVault: { id: string }, notePath: string, inNewTab = false): Promise<Result<void>> {

    // 1. Update first paint state so when main window opens or focuses, note is in tabs.
    // A capture that was never saved (empty) has no note to open, so no tab is added for it.
    if (notePath) {
      const firstPaint = await this.appDataStore.getFirstPaintState(targetVault.id);
      const openTabs = firstPaint?.openTabs ? [...firstPaint.openTabs] : [];
      if (!openTabs.includes(notePath)) {
        openTabs.push(notePath);
      }
      await this.appDataStore.saveFirstPaintState(targetVault.id, {
        // The rest is kept: the sidebar's place and the saved first page of its list
        ...firstPaint,
        openTabs,
        activeTabPath: notePath,
        firstPageNotes: firstPaint?.firstPageNotes ?? []
      });
    }

    // 2. Open / focus main window. An open one changes vault itself, after saving its notes. A new
    // one starts with the vault in use, so the note's vault is made the one in use first.
    if (notePath && !this.windowService.getMainWindow() && this.vaultService.getActiveVaultId() !== targetVault.id) {
      const switched = await this.vaultService.switchVault({ vaultId: targetVault.id });
      if (!switched.ok) return switched;
    }
    let mainWin: BrowserWindow;
    if (this.mainWindowOpener) {
      // Shows the window itself, when it is ready
      mainWin = await this.mainWindowOpener();
    } else {
      mainWin = await this.windowService.createMainWindow();
      mainWin.show();
      mainWin.focus();
    }
    if (notePath) {
      if (inNewTab) {
        await this.windowService.whenMainWindowReady();
        // Closed again while it was waited for
        if (mainWin.isDestroyed()) return ok(undefined);
      }
      mainWin.webContents.send('note:opened-in-main', {
        path: notePath,
        vaultId: targetVault.id,
        ...(inNewTab ? { newTab: true } : {})
      });

      // Notify custom handler or renderer
      if (this.onOpenNoteInMain) {
        this.onOpenNoteInMain(notePath);
      }
    }

    return ok(undefined);
  }

  /**
   * Shows a markdown file from outside every vault in a new tab of the main window, as a temporary
   * view: it is not put in the saved tabs, so it is not there at the next start. The file keeps its
   * place on disk, and what is typed is saved back to it.
   */
  async showExternalInMain(file: string): Promise<Result<void>> {
    const registered = await this.windowService.registerExternalNote(file);
    if (!registered.ok) return registered;

    let mainWin: BrowserWindow;
    if (this.mainWindowOpener) {
      mainWin = await this.mainWindowOpener();
    } else {
      mainWin = await this.windowService.createMainWindow();
      mainWin.show();
      mainWin.focus();
    }
    await this.windowService.whenMainWindowReady();
    // Closed again while it was waited for
    if (mainWin.isDestroyed()) return ok(undefined);
    mainWin.webContents.send('note:opened-in-main', { path: registered.value, newTab: true });
    return ok(undefined);
  }

  /**
   * Toggles Always On Top on the calling capture or pop-out window.
   */
  setAlwaysOnTop(alwaysOnTop: boolean, sender: WebContents): Result<void> {
    const win = BrowserWindow.fromWebContents(sender);
    if (!win || win.isDestroyed()) {
      return err({ kind: 'notFound' });
    }

    win.setAlwaysOnTop(alwaysOnTop);
    this.currentCaptureState = {
      ...this.currentCaptureState,
      isAlwaysOnTop: alwaysOnTop
    };
    this.scheduleSaveCaptureWindowState();
    return ok(undefined);
  }

  /**
   * Registers IPC handlers for capture and pop-out channels.
   */
  private registerIpcHandlers(): void {
    this.ipcRouter.register('capture.openQuickCapture', async () => {
      await this.openQuickCapture();
      return ok(undefined);
    });

    this.ipcRouter.register('capture.openPopOut', async (args) => {
      await this.openPopOut(args.path);
      return ok(undefined);
    });

    this.ipcRouter.register('capture.openInMainWindow', async (args, event) => {
      return this.openInMainWindow(args.path, event?.sender?.id);
    });

    this.ipcRouter.register('capture.setAlwaysOnTop', async (args, event) => {
      return this.setAlwaysOnTop(args.alwaysOnTop, event.sender);
    });

    this.ipcRouter.register('capture.saveQuickNote', async (args, event) => {
      return this.saveQuickNote(args.text, args.path, event?.sender?.id, args.expected);
    });

    this.ipcRouter.register('capture.getCaptureState', async (_args, event) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      const isTop = win?.isAlwaysOnTop() ?? this.currentCaptureState.isAlwaysOnTop;
      const targetVault = await this.vaultOfWindow(event.sender?.id);

      const result: CaptureStateResult = {
        mode: win === this.quickCaptureWindow ? 'quick-capture' : 'pop-out',
        isAlwaysOnTop: isTop,
        activeVaultName: targetVault?.name
      };
      return ok(result);
    });
  }
}
