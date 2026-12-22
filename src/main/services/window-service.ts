import { folderOnScreen } from './first-index-folder';
import { placeStillThere } from './sidebar-place';
import { BrowserWindow, nativeTheme, Menu, MenuItem, shell, nativeImage, screen } from 'electron';
import { MIN_WINDOW_SIZE, MAX_SCREEN_FRACTION } from '../../shared/domain/layout';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { createDragExportCopy, pruneDragExports, DRAG_EXPORT_FOLDER } from './drag-export';
import { renderAppIconPng } from '../platform/app-icon';
import { appendPerformanceLine } from '../platform/performance-log';
import { AppDataStore, type AppSettings, type WindowState, type KnownVault, type FirstPaintState } from '../store/app-data-store';
import { JobsStore } from '../store/jobs-store';
import { createSecureWindow } from '../windows/window-factory';
import { IpcRouter } from '../ipc/router';
import { VaultReader } from './vault-reader';
import { WatcherAdapter } from './watcher-adapter';
import { JobService } from './job-service';
import { VaultService } from './vault-service';
import { FolderService } from './folder-service';
import { NoteService } from './note-service';
import { TagService } from './tag-service';
import { LinkService } from './link-service';
import { BatchDeleteService } from './batch-delete-service';
import { SearchService } from './search-service';
import { IndexClient } from './index-client';
import { AttachmentService } from './attachment-service';
import { ImageDownloader } from './image-downloader';
import { SafeWriter } from './safe-writer';
import { ImportService } from './import-service';
import { Result, ok, err } from '../../shared/result';
import type { NoteListItem, StartupState, AccentName, SetPaneWidthsArgs, SetOpenTabsArgs, SidebarPlace, AppSettingsContract } from '../../shared/ipc';
import { pathExists } from '../platform/path-exists';
import { ExternalNotes } from './external-notes';
import { isExternalNotePath } from '../../shared/domain/external-note';
import { FIRST_PAGE_LENGTH, firstPageViewOf, type FirstPageView } from '../../shared/domain/first-page';

export interface WindowServiceOptions {
  appDataStore: AppDataStore;
  ipcRouter: IpcRouter;
  vaultService?: VaultService | undefined;
  folderService?: FolderService | undefined;
  noteService?: NoteService | undefined;
  tagService?: TagService | undefined;
  linkService?: LinkService | undefined;
  searchService?: SearchService | undefined;
  attachmentService?: AttachmentService | undefined;
  importService?: ImportService | undefined;
  indexClient?: IndexClient | undefined;
  vaultReader?: VaultReader | undefined;
  watcherAdapter?: { start(): Promise<void>; stop(): Promise<void> } | undefined;
  watcherFactory?: ((vaultPath: string) => { start(): Promise<void>; stop(): Promise<void> }) | undefined;
  jobService?: JobService | undefined;
  htmlPath?: string | undefined;
  onSaveSettings?: ((patch: Partial<AppSettingsContract>) => Promise<Result<AppSettingsContract>>) | undefined;
  getHotkeyStatus?: ((accelerator?: string) => { registered: boolean; accelerator: string; error?: string }) | undefined;
}

/** Progress of a file being copied is sent to the window at most this often (ms) */
const SAVE_PROGRESS_INTERVAL_MS = 100;

export class WindowService {
  /** Copies of dropped files that are running, by the job id the window gave them, so a cancel can stop them */
  private readonly saveJobs = new Map<string, AbortController>();
  /** The vault of a capture or pop-out window, by the id of its web contents. Other windows use the active vault. */
  private readonly windowVaults = new Map<number, KnownVault>();
  private readonly appDataStore: AppDataStore;
  private readonly ipcRouter: IpcRouter;
  private readonly vaultService: VaultService;
  private readonly folderService: FolderService;
  private readonly noteService: NoteService;
  private readonly tagService: TagService;
  private readonly linkService: LinkService;
  private readonly batchDeleteService: BatchDeleteService;
  private readonly searchService: SearchService;
  private readonly attachmentService: AttachmentService;
  private readonly importService: ImportService;
  private readonly imageDownloader: ImageDownloader;
  private readonly indexClient?: IndexClient | undefined;
  private readonly vaultReader: VaultReader;
  /** Markdown files outside every vault that the user opened from File Explorer, shown as temporary tabs */
  private readonly externalNotes = new ExternalNotes();
  private readonly watcherAdapter?: { start(): Promise<void>; stop(): Promise<void> };
  private readonly watcherFactory?: (vaultPath: string) => { start(): Promise<void>; stop(): Promise<void> };
  private readonly jobService?: JobService;
  private readonly htmlPath: string;
  private onSaveSettings?: ((patch: Partial<AppSettingsContract>) => Promise<Result<AppSettingsContract>>) | undefined;
  private getHotkeyStatusHandler?: ((accelerator?: string) => { registered: boolean; accelerator: string; error?: string }) | undefined;

  private mainWindow: BrowserWindow | null = null;
  private currentWindowState: WindowState | null = null;
  private currentSettings: AppSettings | null = null;
  private activeVault: KnownVault | null = null;
  private firstPaintState: FirstPaintState | null = null;
  private activeWatcher?: { start(): Promise<void>; stop(): Promise<void> } | undefined;

  private boundsSaveTimer: NodeJS.Timeout | null = null;
  private isIdleWorkStarted = false;
  /** True once the main window has drawn its notes and listens for messages */
  private isMainWindowReady = false;
  /** True after the index worker was shut down for the tray, until it has started again */
  private indexShutDownWhileIdle = false;
  /** Counts tray pauses, so idle work that was still starting when one happened can see it and stop */
  private trayPauseCount = 0;

  constructor(options: WindowServiceOptions) {
    this.appDataStore = options.appDataStore;
    this.ipcRouter = options.ipcRouter;
    this.vaultReader = options.vaultReader ?? new VaultReader();
    this.vaultService =
      options.vaultService ??
      new VaultService({
        appDataStore: this.appDataStore,
        onActiveVaultChanged: (vault) => this.handleActiveVaultChanged(vault)
      });
    this.folderService = options.folderService ?? new FolderService();
    this.indexClient = options.indexClient;
    this.noteService =
      options.noteService ??
      new NoteService({
        vaultReader: this.vaultReader,
        indexClient: this.indexClient
      });
    this.tagService =
      options.tagService ??
      new TagService({
        jobService: options.jobService ?? new JobService(new JobsStore(path.join(process.cwd(), '.wrriter'))),
        indexClient: this.indexClient,
        vaultReader: this.vaultReader
      });
    this.linkService =
      options.linkService ??
      new LinkService({
        jobService: options.jobService ?? new JobService(new JobsStore(path.join(process.cwd(), '.wrriter'))),
        indexClient: this.indexClient,
        vaultReader: this.vaultReader
      });
    // Registered here, before any interrupted job is taken up again
    this.batchDeleteService = new BatchDeleteService(
      options.jobService ?? new JobService(new JobsStore(path.join(process.cwd(), '.wrriter'))),
      this.noteService
    );
    this.searchService =
      options.searchService ??
      new SearchService({
        indexClient: this.indexClient as IndexClient
      });
    this.attachmentService =
      options.attachmentService ??
      new AttachmentService({
        safeWriter: new SafeWriter()
      });
    this.imageDownloader = new ImageDownloader({
      attachmentService: this.attachmentService
    });
    this.importService =
      options.importService ??
      new ImportService({
        safeWriter: new SafeWriter()
      });

    this.importService.onProgress((progress) => {
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send('import:progress', progress);
      }
    });

    this.importService.onCompleted((summary) => {
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send('import:completed', summary);
      }
    });

    // Index progress and job notices are shown by the windows (a small pill, and a notice when a
    // job finishes), so they are sent to every open window as they happen
    this.indexClient?.onProgress?.((progress) => this.sendToAllWindows('index:progress', progress));
    // A window that shows something from the index (the backlinks of the open note) reads it again
    this.indexClient?.onChanged?.(() => this.sendToAllWindows('index:changed', null));
    options.jobService?.onNotice?.((notice) => this.sendToAllWindows('job:notice', notice));

    if (options.watcherAdapter) {
      this.watcherAdapter = options.watcherAdapter;
    }
    if (options.watcherFactory) {
      this.watcherFactory = options.watcherFactory;
    }
    if (options.jobService) {
      this.jobService = options.jobService;
    }
    this.htmlPath = options.htmlPath ?? path.join(__dirname, '../renderer/windows/main/index.html');
    this.onSaveSettings = options.onSaveSettings;
    this.getHotkeyStatusHandler = options.getHotkeyStatus;

    this.registerIpcHandlers();
  }

  setOnSaveSettings(handler: (patch: Partial<AppSettingsContract>) => Promise<Result<AppSettingsContract>>): void {
    this.onSaveSettings = handler;
  }

  setGetHotkeyStatus(handler: (accelerator?: string) => { registered: boolean; accelerator: string; error?: string }): void {
    this.getHotkeyStatusHandler = handler;
  }

  getMainWindow(): BrowserWindow | null {
    return this.mainWindow;
  }

  /**
   * Tells every open window that the vault's folders may have changed on disk (a folder made,
   * removed or renamed outside Wrriter), so the folder tree reads them again.
   */
  broadcastFoldersChanged(): void {
    this.sendToAllWindows('folders:changed', null);
  }

  /** Sends a message to every window that is still open */
  private sendToAllWindows(channel: string, payload: unknown): void {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send(channel, payload);
      }
    }
  }

  /**
   * Tells every open window that these notes changed on disk, so an open tab shows the new
   * text now instead of at the next poll. The preload turns this into a `wrriter:note-saved`
   * event in the window.
   */
  broadcastNotesChanged(paths: readonly string[]): void {
    if (paths.length === 0) return;
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('note:saved', { paths: [...paths] });
      }
    }
  }

  /**
   * Tells the other windows that a note was saved from one window, so they show the new text at once
   * instead of at their next focus or backup check. The window that saved it is not told (it has
   * the text, and telling it would only make it read the note again), and neither is a window that
   * shows another vault. The file watcher cannot do this: it ignores Wrriter's own writes.
   */
  private broadcastNoteSaved(vault: KnownVault, notePath: string, savedFromWebContentsId: number | undefined): void {
    for (const win of BrowserWindow.getAllWindows()) {
      if (win.isDestroyed()) continue;
      const id = win.webContents.id;
      if (id === savedFromWebContentsId) continue;
      const windowVault = this.windowVaults.get(id) ?? this.activeVault;
      if (windowVault?.id !== vault.id) continue;
      win.webContents.send('note:saved', { paths: [notePath] });
    }
  }

  /**
   * Makes the editor calls of one window (a capture or pop-out window) go to the given vault, whatever
   * the vault of the main window is.
   */
  registerWindowVault(webContentsId: number, vault: KnownVault): void {
    this.windowVaults.set(webContentsId, vault);
  }

  /** Forgets the vault of a window that was closed */
  unregisterWindowVault(webContentsId: number): void {
    this.windowVaults.delete(webContentsId);
  }

  /** The vault a call is for: the vault of the window that made it, or else the active vault */
  private vaultFor(event?: { sender?: { id?: number } } | undefined): KnownVault | null {
    const id = event?.sender?.id;
    return (id !== undefined ? this.windowVaults.get(id) : undefined) ?? this.activeVault;
  }

  /**
   * Makes sure there is an active vault. A start without a main window (--quick-note, --hidden)
   * never makes one, and without it the editor calls of the capture window find no vault.
   */
  async ensureActiveVault(): Promise<void> {
    if (this.activeVault) return;
    if (!this.vaultService.getActiveVaultId()) {
      await this.vaultService.initialize();
    }
    const activeId = this.vaultService.getActiveVaultId();
    if (!activeId) return;
    const vaults = await this.appDataStore.getVaults();
    this.activeVault = vaults.find((v) => v.id === activeId) ?? null;
  }

  /**
   * The size the window opens at: the saved one, or the default 1440 x 900 of the UI hand-off, and
   * never more than 90% of the screen it opens on, so the default still fits a small laptop.
   */
  private fitToScreen(state: WindowState): WindowState {
    try {
      const { width, height } = screen.getPrimaryDisplay().workAreaSize;
      return {
        ...state,
        width: Math.min(state.width, Math.floor(width * MAX_SCREEN_FRACTION)),
        height: Math.min(state.height, Math.floor(height * MAX_SCREEN_FRACTION))
      };
    } catch {
      return state;
    }
  }

  /** Works out the active vault and loads its cached first-paint state */
  private async loadActiveVaultState(): Promise<void> {
    await this.vaultService.initialize();
    const vaults = await this.appDataStore.getVaults();
    const activeId = this.vaultService.getActiveVaultId();
    this.activeVault = activeId ? (vaults.find((v) => v.id === activeId) ?? null) : null;
    this.firstPaintState = this.activeVault ? await this.appDataStore.getFirstPaintState(this.activeVault.id) : null;
  }

  /**
   * Creates the primary application window adhering strictly to Startup requirements:
   * 1. Read settings before window creation.
   * 2. Determine effective theme and create window hidden with the theme's background colour.
   * 3. Show window only when ready-to-show (first frame ready) with zero white flash.
   */
  async createMainWindow(): Promise<BrowserWindow> {
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      return this.mainWindow;
    }
    this.isIdleWorkStarted = false;
    this.isMainWindowReady = false;
    // 1. Before the window: the settings and the window state, nothing else (Startup)
    const [settings, windowState] = await Promise.all([
      this.appDataStore.getSettings(),
      this.appDataStore.getWindowState()
    ]);

    this.currentSettings = settings;
    const fitted = this.fitToScreen(windowState);
    this.currentWindowState = fitted;

    // 3. Compute effective theme and canvas background color
    const isDark =
      settings.theme === 'dark' ||
      (settings.theme === 'follow-windows' && (nativeTheme?.shouldUseDarkColors ?? true));
    const effectiveTheme: 'light' | 'dark' = isDark ? 'dark' : 'light';
    const backgroundColor = effectiveTheme === 'dark' ? '#1E1E1E' : '#F5F4F2';

    // 4. Create window hidden in theme background color
    const sized = fitted;
    const win = createSecureWindow({
      width: sized.width,
      height: sized.height,
      minWidth: MIN_WINDOW_SIZE.width,
      minHeight: MIN_WINDOW_SIZE.height,
      ...(sized.x !== undefined ? { x: sized.x } : {}),
      ...(sized.y !== undefined ? { y: sized.y } : {}),
      backgroundColor,
      htmlPath: this.htmlPath,
      query: {
        theme: effectiveTheme,
        accent: settings.accent,
        sidebarWidth: String(windowState.sidebarWidth || 248),
        listWidth: String(windowState.listWidth || 320)
      }
    });

    this.mainWindow = win;

    // The vault and its first-paint state are read while the page loads, not before the window exists
    this.activeVault = null;
    this.firstPaintState = null;
    await this.loadActiveVaultState();

    // 5. Restore maximized state on show
    win.once('ready-to-show', () => {
      if (windowState.isMaximized) {
        win.maximize();
      }
    });

    // 6. Context menu with English spell check suggestions and editing commands
    win.webContents.on('context-menu', (_event, params) => {
      const menu = new Menu();

      // Suggestions for misspelled word
      if (params.dictionarySuggestions && params.dictionarySuggestions.length > 0) {
        for (const suggestion of params.dictionarySuggestions) {
          menu.append(
            new MenuItem({
              label: suggestion,
              click: () => win.webContents.replaceMisspelling(suggestion)
            })
          );
        }
      }

      if (params.misspelledWord) {
        menu.append(
          new MenuItem({
            label: 'Add to dictionary',
            click: () => win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord)
          })
        );
      }

      if (params.isEditable) {
        if (params.dictionarySuggestions.length > 0 || params.misspelledWord) {
          menu.append(new MenuItem({ type: 'separator' }));
        }
        menu.append(new MenuItem({ role: 'undo' }));
        menu.append(new MenuItem({ role: 'redo' }));
        menu.append(new MenuItem({ type: 'separator' }));
        menu.append(new MenuItem({ role: 'cut' }));
        menu.append(new MenuItem({ role: 'copy' }));
        menu.append(new MenuItem({ role: 'paste' }));
        menu.append(new MenuItem({ role: 'selectAll' }));
      }

      if (menu.items.length > 0) {
        menu.popup();
      }
    });

    // 7. Track window movements and resizing
    const trackBounds = () => {
      if (!win.isDestroyed() && !win.isMinimized()) {
        const bounds = win.getBounds();
        this.currentWindowState = {
          ...this.currentWindowState!,
          width: bounds.width,
          height: bounds.height,
          x: bounds.x,
          y: bounds.y,
          isMaximized: win.isMaximized()
        };
        this.scheduleSaveWindowState();
      }
    };

    win.on('resize', trackBounds);
    win.on('move', trackBounds);
    win.on('maximize', trackBounds);
    win.on('unmaximize', trackBounds);

    win.on('closed', () => {
      this.mainWindow = null;
      if (this.boundsSaveTimer) {
        clearTimeout(this.boundsSaveTimer);
        this.boundsSaveTimer = null;
      }
    });

    return win;
  }

  /**
   * Debounced save of window state to app data store.
   */
  private scheduleSaveWindowState(): void {
    if (this.boundsSaveTimer) {
      clearTimeout(this.boundsSaveTimer);
    }
    this.boundsSaveTimer = setTimeout(async () => {
      if (this.currentWindowState) {
        await this.appDataStore.saveWindowState(this.currentWindowState);
      }
    }, 500);
  }

  /**
   * Registers IPC handlers for startup state and window controls.
   */
  private registerIpcHandlers(): void {
    // 1. Startup State for First Paint
    this.ipcRouter.register('app.getStartupState', async () => {
      if (!this.currentSettings) {
        this.currentSettings = await this.appDataStore.getSettings();
      }
      if (!this.currentWindowState) {
        this.currentWindowState = await this.appDataStore.getWindowState();
      }
      if (!this.activeVault) {
        const vaults = await this.appDataStore.getVaults();
        if (vaults.length > 0) {
          const sorted = vaults.slice().sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
          this.activeVault = sorted[0] ?? null;
        }
      }
      if (this.activeVault && !this.firstPaintState) {
        this.firstPaintState = await this.appDataStore.getFirstPaintState(this.activeVault.id);
      }

      const isDark =
        this.currentSettings.theme === 'dark' ||
        (this.currentSettings.theme === 'follow-windows' && (nativeTheme?.shouldUseDarkColors ?? true));
      const effectiveTheme: 'light' | 'dark' = isDark ? 'dark' : 'light';

      const state: StartupState = {
        theme: effectiveTheme,
        accent: this.currentSettings.accent as AccentName,
        windowState: {
          width: this.currentWindowState.width,
          height: this.currentWindowState.height,
          isMaximized: this.currentWindowState.isMaximized,
          sidebarWidth: this.currentWindowState.sidebarWidth,
          listWidth: this.currentWindowState.listWidth
        },
        activeVault: this.activeVault
          ? {
              vaultId: this.activeVault.id,
              name: this.activeVault.name,
              path: this.activeVault.path
            }
          : null,
        firstPaintNotes: this.firstPaintState?.firstPageNotes ?? [],
        ...(this.firstPaintState?.firstPageView ? { firstPageView: this.firstPaintState.firstPageView } : {}),
        openTabs: this.firstPaintState?.openTabs ?? [],
        activeTabPath: this.firstPaintState?.activeTabPath ?? null,
        ...(this.firstPaintState?.tabHistories ? { tabHistories: this.firstPaintState.tabHistories } : {}),
        ...(this.activeVault && this.firstPaintState?.place
          ? { place: await placeStillThere(this.activeVault.path, this.firstPaintState.place) }
          : {})
      };

      return ok(state);
    });

    // 2. Set Pane Widths
    this.ipcRouter.register('window.setPaneWidths', async (args: SetPaneWidthsArgs) => {
      if (!this.currentWindowState) {
        this.currentWindowState = await this.appDataStore.getWindowState();
      }
      this.currentWindowState.sidebarWidth = args.sidebarWidth;
      this.currentWindowState.listWidth = args.listWidth;
      this.scheduleSaveWindowState();
      return ok(undefined);
    });

    // 2b. Set Open Tabs
    this.ipcRouter.register('window.setOpenTabs', async (args: SetOpenTabsArgs) => {
      if (this.activeVault) {
        // A file from outside the vaults is a temporary tab: it is not remembered for the next start
        const openTabs = args.openTabs.filter((tabPath) => !isExternalNotePath(tabPath));
        const activeTabPath = isExternalNotePath(args.activeTabPath) ? (openTabs[openTabs.length - 1] ?? null) : args.activeTabPath;
        // A caller that sends no histories (an older one) leaves the saved ones as they are
        const sentHistories = args.tabHistories
          ? Object.fromEntries(Object.entries(args.tabHistories).filter(([tabPath]) => !isExternalNotePath(tabPath)))
          : undefined;
        const tabHistories = sentHistories ?? this.firstPaintState?.tabHistories;
        const updatedState: FirstPaintState = {
          ...this.firstPaintState,
          openTabs,
          activeTabPath,
          firstPageNotes: this.firstPaintState?.firstPageNotes ?? [],
          ...(tabHistories ? { tabHistories: { ...tabHistories } } : {})
        };
        this.firstPaintState = updatedState;
        void this.appDataStore.saveFirstPaintState(this.activeVault.id, updatedState);
      }
      return ok(undefined);
    });

    // 2c. Set where the sidebar is
    this.ipcRouter.register('window.setPlace', async (place: SidebarPlace) => {
      if (this.activeVault) {
        const updatedState: FirstPaintState = {
          openTabs: [],
          activeTabPath: null,
          firstPageNotes: [],
          ...this.firstPaintState,
          place
        };
        this.firstPaintState = updatedState;
        void this.appDataStore.saveFirstPaintState(this.activeVault.id, updatedState);
      }
      return ok(undefined);
    });

    // 3. The saved state is on screen: start the index and the watcher. The window reads its lists next,
    // from the index, so this must not wait for them
    this.ipcRouter.register('window.startBackgroundWork', async () => {
      this.triggerIdleWork();
      return ok(undefined);
    });

    // The notes are drawn and the window listens: what was waiting to be shown in it can be sent
    this.ipcRouter.register('window.firstPaintComplete', async () => {
      this.triggerIdleWork();
      this.markMainWindowReady();
      return ok(undefined);
    });

    // 4. Vault management channels
    this.ipcRouter.register('vault.open', (args) => this.vaultService.openVault(args));
    this.ipcRouter.register('vault.create', (args) => this.vaultService.createVault(args));
    this.ipcRouter.register('vault.close', () => this.vaultService.closeVault());
    this.ipcRouter.register('vault.getActive', () => this.vaultService.getActiveVault());
    this.ipcRouter.register('vault.list', () => this.vaultService.listVaults());
    this.ipcRouter.register('vault.switch', (args) => this.vaultService.switchVault(args));
    this.ipcRouter.register('vault.rename', (args) => this.vaultService.renameVault(args));
    this.ipcRouter.register('vault.remove', (args) => this.vaultService.removeVault(args));
    this.ipcRouter.register('vault.locate', (args) => this.vaultService.locateVault(args));
    this.ipcRouter.register('vault.showInExplorer', (args) => this.vaultService.showInExplorer(args));
    this.ipcRouter.register('vault.selectFolderDialog', (args) => this.vaultService.selectFolderDialog(args));

    // 5. Note channels
    this.ipcRouter.register('note.read', async (args, event) => {
      if (isExternalNotePath(args.path)) {
        const external = await this.externalNotes.read(args.path);
        if (!external.ok) return external;
        return ok({ path: args.path, text: external.value.text, modified: external.value.mtimeMs });
      }
      const vault = this.vaultFor(event);
      if (!vault) return err({ kind: 'vaultUnavailable' });
      const res = await this.noteService.readNote(vault.path, args.path);
      if (!res.ok) return res;
      return ok({
        path: args.path,
        text: res.value.text,
        modified: res.value.mtimeMs
      });
    });
    this.ipcRouter.register('note.save', async (args, event) => {
      // A file outside the vaults is saved back to where it is, and is not part of any vault's index
      if (isExternalNotePath(args.path)) return this.externalNotes.save(args.path, args.text, args.expected);
      const vault = this.vaultFor(event);
      if (!vault) return err({ kind: 'vaultUnavailable' });
      const res = await this.noteService.saveNote(vault.path, args.path, args.text, args.expected);
      // The other windows that show this note are told now
      if (res.ok && res.value.outsideText === undefined) this.broadcastNoteSaved(vault, args.path, event?.sender?.id);
      return res;
    });
    this.ipcRouter.register('note.setPinned', (args) =>
      this.activeVault ? this.noteService.setPinned(this.activeVault.path, args.path, args.pinned) : err({ kind: 'vaultUnavailable' })
    );
    this.ipcRouter.register('note.delete', (args) =>
      this.activeVault ? this.noteService.deleteNote(this.activeVault.path, args.path) : err({ kind: 'vaultUnavailable' })
    );
    this.ipcRouter.register('note.list', async (args) => {
      if (!this.activeVault) return err({ kind: 'vaultUnavailable' });
      const vaultId = this.activeVault.id;
      const res = await this.noteService.listNotes(this.activeVault.path, args);
      if (res.ok) this.rememberFirstPage(vaultId, firstPageViewOf(args ?? {}), res.value);
      return res;
    });
    this.ipcRouter.register('note.setOrder', (args) =>
      this.activeVault
        ? this.noteService.setOrder(this.activeVault.path, args.folder ?? '', args.path, args.order)
        : err({ kind: 'vaultUnavailable' })
    );
    this.ipcRouter.register('note.rename', async (args) =>
      this.activeVault
        ? this.linkService.renameNoteWithLinks(this.activeVault.id, this.activeVault.path, args.oldPath, args.newPath)
        : err({ kind: 'vaultUnavailable' })
    );
    this.ipcRouter.register('note.move', async (args) =>
      this.activeVault
        ? this.linkService.moveNoteWithLinks(this.activeVault.id, this.activeVault.path, args.oldPath, args.newPath)
        : err({ kind: 'vaultUnavailable' })
    );
    this.ipcRouter.register('note.moveMany', async (args) =>
      this.activeVault
        ? this.linkService.moveNotesWithLinks(this.activeVault.id, this.activeVault.path, args.paths, args.folder)
        : err({ kind: 'vaultUnavailable' })
    );
    this.ipcRouter.register('note.deleteMany', async (args) =>
      this.activeVault
        ? this.batchDeleteService.deleteNotes(this.activeVault.id, this.activeVault.path, args.paths)
        : err({ kind: 'vaultUnavailable' })
    );
    this.ipcRouter.register('note.duplicate', async (args) =>
      this.activeVault
        ? this.noteService.duplicateNote(this.activeVault.path, args.path)
        : err({ kind: 'vaultUnavailable' })
    );
    this.ipcRouter.register('note.startDrag', async (args, event) => {
      if (!this.activeVault) {
        return err({ kind: 'vaultUnavailable' });
      }

      const fullPath = path.resolve(this.activeVault.path, args.path);
      const relative = path.relative(this.activeVault.path, fullPath);
      if (relative.startsWith('..') || path.isAbsolute(relative)) {
        return err({ kind: 'outsideVault' });
      }

      const exists = await pathExists(fullPath);
      if (!exists) {
        return err({ kind: 'notFound' });
      }

      // The Wrriter icon at 32 px, drawn by renderAppIconPng
      const icon = nativeImage.createFromBuffer(renderAppIconPng(32));

      // Explorer is handed a temporary copy, not the vault's own file: dropped on the same drive,
      // Explorer would move the original out of the vault
      const tempRoot = path.join(os.tmpdir(), DRAG_EXPORT_FOLDER);
      void pruneDragExports(tempRoot);
      const copyRes = await createDragExportCopy(fullPath, tempRoot);
      if (!copyRes.ok) {
        return copyRes;
      }

      const targetWebContents = event?.sender ?? BrowserWindow.getFocusedWindow()?.webContents ?? this.mainWindow?.webContents;
      if (targetWebContents && !targetWebContents.isDestroyed()) {
        try {
          targetWebContents.startDrag({
            file: copyRes.value,
            icon
          });
        } catch {
          // Ignore startDrag errors
        }
      }
      return ok(undefined);
    });

    // 6. Folder channels
    this.ipcRouter.register('folder.create', (args) =>
      this.activeVault ? this.folderService.createFolder(this.activeVault.path, args.path) : err({ kind: 'vaultUnavailable' })
    );
    this.ipcRouter.register('folder.rename', async (args) => {
      if (!this.activeVault) return err({ kind: 'vaultUnavailable' });
      const res = await this.linkService.renameFolderWithLinks(
        this.activeVault.id,
        this.activeVault.path,
        args.oldPath,
        args.newPath
      );
      if (!res.ok) return res;
      return ok(undefined);
    });
    this.ipcRouter.register('folder.delete', async (args) => {
      if (!this.activeVault) return err({ kind: 'vaultUnavailable' });
      const res = await this.folderService.deleteFolder(this.activeVault.path, args.path);
      if (!res.ok) return res;
      void this.indexClient?.foldersChanged([args.path]);
      return ok(undefined);
    });
    this.ipcRouter.register('folder.list', () =>
      this.activeVault ? this.folderService.listFolders(this.activeVault.path) : err({ kind: 'vaultUnavailable' })
    );

    // 7. Settings channels
    this.ipcRouter.register('app.getSettings', async () => ok(await this.appDataStore.getSettings()));
    this.ipcRouter.register('app.saveSettings', async (args) => {
      if (this.onSaveSettings) {
        return this.onSaveSettings(args);
      }
      return this.appDataStore.saveSettings(args);
    });
    this.ipcRouter.register('app.getHotkeyStatus', async (args) => {
      if (this.getHotkeyStatusHandler) {
        return ok(this.getHotkeyStatusHandler(args.hotkey));
      }
      return ok({ registered: true, accelerator: args.hotkey ?? 'Ctrl+Alt+N' });
    });
    this.ipcRouter.register('app.openLogFolder', async () => {
      const logsDir = this.appDataStore.getLogsDir();
      try {
        await fs.promises.mkdir(logsDir, { recursive: true });
        if (shell?.openPath) {
          await shell.openPath(logsDir);
        }
      } catch {
        // Safe skip
      }
      return ok(undefined);
    });

    // 8. Index channels (M3)
    this.ipcRouter.register('index.getNotes', (args) =>
      this.activeVault ? this.noteService.listNotes(this.activeVault.path, args) : err({ kind: 'vaultUnavailable' })
    );
    this.ipcRouter.register('index.getFolderCounts', async () =>
      this.indexClient ? this.indexClient.getFolderCounts() : ok([])
    );
    this.ipcRouter.register('index.getTitleList', async () =>
      this.indexClient ? this.indexClient.getTitleList() : ok([])
    );
    this.ipcRouter.register('index.search', async (args) =>
      this.searchService ? this.searchService.search(args.query, args.limit) : ok([])
    );
    this.ipcRouter.register('index.snippets', async (args) =>
      this.indexClient ? this.indexClient.getSnippets(args.query, args.paths) : ok([])
    );
    this.ipcRouter.register('index.getStatus', async () =>
      this.indexClient ? this.indexClient.getStatus() : ok({ isIndexing: false, totalNotes: 0 })
    );
    this.ipcRouter.register('index.getStatuses', async () =>
      this.indexClient ? this.indexClient.getStatuses() : ok([])
    );
    this.ipcRouter.register('index.getTags', async () =>
      this.indexClient ? this.indexClient.getTags() : ok([])
    );
    this.ipcRouter.register('index.getTagCounts', async () =>
      this.activeVault ? this.tagService.getTagsWithCounts(this.activeVault.path) : ok([])
    );
    this.ipcRouter.register('index.getBacklinks', async (args) =>
      this.indexClient ? this.indexClient.getBacklinks(args.target, args.altTarget) : ok([])
    );

    // 9. Tag channels (M3)
    this.ipcRouter.register('tag.rename', async (args) =>
      this.activeVault
        ? this.tagService.renameTag(this.activeVault.id, this.activeVault.path, args.oldTag, args.newTag)
        : err({ kind: 'vaultUnavailable' })
    );
    this.ipcRouter.register('tag.delete', async (args) =>
      this.activeVault
        ? this.tagService.deleteTag(this.activeVault.id, this.activeVault.path, args.tag)
        : err({ kind: 'vaultUnavailable' })
    );
    this.ipcRouter.register('tag.addToNote', async (args) =>
      this.activeVault
        ? this.tagService.addToNote(this.activeVault.path, args.path, args.tag)
        : err({ kind: 'vaultUnavailable' })
    );
    this.ipcRouter.register('tag.countNotes', async (args) =>
      this.activeVault
        ? ok({ count: await this.tagService.getNotesCountForTag(this.activeVault.path, args.tag) })
        : err({ kind: 'vaultUnavailable' })
    );

    // 10. Attachment channels (M4)
    this.ipcRouter.register('attachment.save', async (args, event) => {
      const vault = this.vaultFor(event);
      return vault
        ? this.attachmentService.saveAttachment(vault.path, args.notePath, args.fileName, Buffer.from(args.bytes))
        : err({ kind: 'vaultUnavailable' });
    });

    this.ipcRouter.register('attachment.savePastedImage', async (args, event) => {
      const vault = this.vaultFor(event);
      return vault
        ? this.attachmentService.savePastedImage(vault.path, args.notePath, Buffer.from(args.bytes))
        : err({ kind: 'vaultUnavailable' });
    });

    this.ipcRouter.register('attachment.getInfo', async (args, event) => {
      const vault = this.vaultFor(event);
      return vault
        ? this.attachmentService.getAttachmentInfo(vault.path, args.notePath, args.path)
        : err({ kind: 'vaultUnavailable' });
    });

    this.ipcRouter.register('attachment.open', async (args, event) => {
      const vault = this.vaultFor(event);
      return vault
        ? this.attachmentService.openAttachment(vault.path, args.notePath, args.path)
        : err({ kind: 'vaultUnavailable' });
    });

    this.ipcRouter.register('attachment.copyToClipboard', async (args, event) => {
      const vault = this.vaultFor(event);
      return vault
        ? this.attachmentService.copyAttachmentFile(vault.path, args.notePath, args.path)
        : err({ kind: 'vaultUnavailable' });
    });

    this.ipcRouter.register('attachment.showInExplorer', async (args, event) => {
      const vault = this.vaultFor(event);
      return vault
        ? this.attachmentService.showInExplorer(vault.path, args.notePath, args.path)
        : err({ kind: 'vaultUnavailable' });
    });

    this.ipcRouter.register('attachment.inspectPath', async (args) =>
      this.attachmentService.inspectPath(args.path)
    );

    this.ipcRouter.register('attachment.saveDroppedFile', async (args, event) => {
      const vault = this.vaultFor(event);
      if (!vault) return err({ kind: 'vaultUnavailable' });
      const jobId = args.jobId;
      if (!jobId) {
        return this.attachmentService.saveDroppedFile(vault.path, args.notePath, args.sourcePath);
      }

      // A named copy reports its real progress to the window and can be cancelled
      const controller = new AbortController();
      this.saveJobs.set(jobId, controller);
      let lastSent = 0;
      try {
        return await this.attachmentService.saveDroppedFile(vault.path, args.notePath, args.sourcePath, {
          signal: controller.signal,
          onProgress: (bytesDone, bytesTotal) => {
            const now = Date.now();
            // At most about ten updates a second, and always the last one
            if (now - lastSent < SAVE_PROGRESS_INTERVAL_MS && bytesDone < bytesTotal) return;
            lastSent = now;
            event?.sender?.send('attachment:save-progress', { jobId, bytesDone, bytesTotal });
          }
        });
      } finally {
        this.saveJobs.delete(jobId);
      }
    });

    this.ipcRouter.register('attachment.cancelSave', async (args) => {
      this.saveJobs.get(args.jobId)?.abort();
      return ok(undefined);
    });

    this.ipcRouter.register('attachment.importDroppedPath', async (args) =>
      this.activeVault
        ? this.attachmentService.importDroppedPath(this.activeVault.path, args.targetFolder, args.sourcePath)
        : err({ kind: 'vaultUnavailable' })
    );

    this.ipcRouter.register('attachment.downloadImage', async (args, event) => {
      const vault = this.vaultFor(event);
      return vault
        ? this.imageDownloader.downloadAndSave(vault.path, args.notePath, args.url, args.altText)
        : err({ kind: 'vaultUnavailable' });
    });

    // 10. Import channels (M4)
    this.ipcRouter.register('import.start', async (args) => {
      if (!this.activeVault) return err({ kind: 'vaultUnavailable' });
      if (args.paths && args.paths.length > 0) {
        return this.importService.importPaths(this.activeVault.path, args.targetFolder ?? '', args.paths);
      }
      return this.importService.pickAndImport(this.activeVault.path, args.targetFolder ?? '', args.pickerType ?? 'files');
    });

    this.ipcRouter.register('import.cancel', async (args) => {
      return this.importService.cancel(args.jobId);
    });

    this.ipcRouter.register('import.getStatus', async (args) => {
      return this.importService.getStatus(args.jobId);
    });
  }

  /** The first page of the list just read is what the next start draws before the whole list is in */
  private rememberFirstPage(vaultId: string, view: FirstPageView, notes: readonly NoteListItem[]): void {
    // The vault may have changed while the list was read
    if (this.activeVault?.id !== vaultId) return;
    const firstPageNotes = notes.slice(0, FIRST_PAGE_LENGTH);
    const before = [this.firstPaintState?.firstPageView, this.firstPaintState?.firstPageNotes];
    if (JSON.stringify(before) === JSON.stringify([view, firstPageNotes])) return;
    this.firstPaintState = {
      openTabs: [],
      activeTabPath: null,
      ...this.firstPaintState,
      firstPageNotes,
      firstPageView: view
    };
    void this.appDataStore.saveFirstPaintState(vaultId, this.firstPaintState);
  }

  /**
   * Updates state and switches watcher when active vault changes.
   */
  async handleActiveVaultChanged(vault: KnownVault | null): Promise<void> {
    this.activeVault = vault;
    if (this.activeWatcher) {
      try {
        await this.activeWatcher.stop();
      } catch {
        // Safe skip on watcher stop
      }
      this.activeWatcher = undefined;
    }

    if (this.indexClient) {
      try {
        await this.indexClient.close();
      } catch {
        // Safe skip
      }
    }

    if (vault) {
      this.firstPaintState = await this.appDataStore.getFirstPaintState(vault.id);
      if (this.indexClient) {
        void this.indexClient.start(
          vault.id,
          vault.path,
          this.appDataStore.getAppDataDir(),
          folderOnScreen(this.firstPaintState)
        );
      }
      if (this.watcherFactory) {
        try {
          this.activeWatcher = this.watcherFactory(vault.path);
          await this.activeWatcher.start();
        } catch {
          // Safe skip
        }
      }
    } else {
      this.firstPaintState = null;
    }
  }

  /**
   * Pauses file watching, cancels timers, and optionally shuts down index worker
   * while Wrriter is idle in the Windows Notification Area (system tray).
   */
  async pauseForTrayIdle(shutdownIndexWorker = false): Promise<boolean> {
    // Idle work that is still starting up must not start a watcher after this
    this.trayPauseCount++;
    if (this.boundsSaveTimer) {
      clearTimeout(this.boundsSaveTimer);
      this.boundsSaveTimer = null;
    }
    if (this.currentWindowState) {
      try {
        await this.appDataStore.saveWindowState(this.currentWindowState);
      } catch {
        // Safe skip
      }
    }

    if (this.activeWatcher) {
      try {
        await this.activeWatcher.stop();
      } catch {
        // Safe skip
      }
      this.activeWatcher = undefined;
    }

    // The index worker is shut down only when no other window is showing: a pop-out or a capture
    // window still uses it (a rename there rewrites links through the index)
    let indexWorkerShutDown = false;
    if (shutdownIndexWorker && this.indexClient && !this.hasOtherVisibleWindows()) {
      try {
        await this.indexClient.close();
        indexWorkerShutDown = true;
      } catch {
        // Safe skip
      }
    }
    if (indexWorkerShutDown) {
      this.indexShutDownWhileIdle = true;
      this.logPerformance('index worker shut down while idle in the tray');
    }

    this.isIdleWorkStarted = false;
    this.isMainWindowReady = false;
    return indexWorkerShutDown;
  }

  /** A window other than the main window that is on screen (a pop-out, or the quick capture window) */
  private hasOtherVisibleWindows(): boolean {
    return BrowserWindow.getAllWindows().some(
      (w) => w !== this.mainWindow && !w.isDestroyed() && w.isVisible()
    );
  }

  /** Adds a line to the performance log (Settings, Open log folder). Never stops anything. */
  private logPerformance(text: string): void {
    try {
      void appendPerformanceLine(this.appDataStore.getLogsDir(), text);
    } catch {
      // Not written
    }
  }

  private readyWaiters: (() => void)[] = [];

  /**
   * Resolves once the main window has drawn its notes and listens for messages. Not waited for
   * longer than `timeoutMs`: a window with no vault never gets that far.
   */
  whenMainWindowReady(timeoutMs = 15_000): Promise<void> {
    if (this.isMainWindowReady) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, timeoutMs);
      this.readyWaiters.push(() => {
        clearTimeout(timer);
        resolve();
      });
    });
  }

  /** The stand-in path for a markdown file outside every vault that the user opened, or the reason it cannot be */
  registerExternalNote(file: string): Promise<Result<string>> {
    return this.externalNotes.register(file);
  }

  /** Shows a short message in the main window, once it can hear it */
  async showNoticeInMain(message: string): Promise<void> {
    await this.whenMainWindowReady();
    const win = this.mainWindow;
    if (win && !win.isDestroyed()) win.webContents.send('app:notice', { message });
  }

  private markMainWindowReady(): void {
    this.isMainWindowReady = true;
    for (const ready of this.readyWaiters.splice(0)) ready();
  }

  private async startIndex(): Promise<void> {
    if (!this.indexClient || !this.activeVault) return;
    const startedAt = performance.now();
    try {
      await this.indexClient.start(
        this.activeVault.id,
        this.activeVault.path,
        this.appDataStore.getAppDataDir(),
        folderOnScreen(this.firstPaintState)
      );
      // The real time to start the worker, to weigh against the memory it saves while idle
      const afterShutdown = this.indexShutDownWhileIdle;
      this.indexShutDownWhileIdle = false;
      this.logPerformance(
        `index worker started in ${Math.round(performance.now() - startedAt)} ms (${afterShutdown ? 'after an idle shutdown' : 'at startup'})`
      );
    } catch {
      // Ignore index worker startup errors
    }
  }

  /**
   * After the first paint, when idle: start the watcher and index worker, then interrupted jobs.
   */
  triggerIdleWork(): void {
    if (this.isIdleWorkStarted) return;
    this.isIdleWorkStarted = true;
    const pausesAtStart = this.trayPauseCount;
    const pausedSinceStart = (): boolean => this.trayPauseCount !== pausesAtStart;

    // 1. Start index worker (M3). Asked for at once, not on a later turn: the window asks for its list
    // next, and that request has to find the index started
    const indexStarted = this.startIndex();

    // Use setImmediate to defer until the current event loop iteration completes
    setImmediate(async () => {
      if (!this.activeVault) return;
      await indexStarted;

      // The window was closed to the tray while the index worker was starting: nothing runs now
      if (pausedSinceStart()) return;

      // 2. Start file watcher
      if (this.watcherFactory && this.activeVault) {
        try {
          // Remember the watcher so a vault change or tray idle can stop it. A vault change
          // that already started its own watcher is left alone.
          if (!this.activeWatcher) {
            const watcher = this.watcherFactory(this.activeVault.path);
            this.activeWatcher = watcher;
            await watcher.start();
          }
        } catch {
          // Ignore watcher startup errors
        }
      } else if (this.watcherAdapter) {
        try {
          // Remembered too, so the tray can stop it
          if (!this.activeWatcher) {
            this.activeWatcher = this.watcherAdapter;
            await this.watcherAdapter.start();
          }
        } catch {
          // Ignore watcher startup errors
        }
      }

      if (pausedSinceStart()) return;

      // 3. Resume any interrupted jobs
      if (this.jobService) {
        try {
          const rewritten = (await this.jobService.resumePendingJobs(this.activeVault.id)) ?? [];
          // The file watcher ignores Wrriter's own writes, so these two are told directly
          if (rewritten.length > 0) {
            void this.indexClient?.notesBatchChanged(rewritten);
            this.broadcastNotesChanged(rewritten);
          }
        } catch {
          // Safe skip
        }
      }
    });
  }
}
