import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { app } from 'electron';
import { AppLifecycle } from '../../src/main/app/app-lifecycle';
import { CaptureService } from '../../src/main/services/capture-service';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { IpcRouter } from '../../src/main/ipc/router';

const electronMock = vi.hoisted(() => ({ windows: [] as any[], nextId: 1 }));

vi.mock('electron', () => {
  class MockBrowserWindow {
    static fromWebContents = vi.fn();
    static getAllWindows = () => electronMock.windows;
    private _destroyed = false;
    private _closed: Array<() => void> = [];
    webContents = { id: electronMock.nextId++, send: vi.fn(), setWindowOpenHandler: vi.fn(), on: vi.fn() };
    isDestroyed = () => this._destroyed;
    isMinimized = () => false;
    restore = vi.fn();
    show = vi.fn();
    focus = vi.fn();
    close = () => {
      this._destroyed = true;
      this._closed.forEach((cb) => cb());
    };
    destroy = this.close;
    loadFile = vi.fn();
    loadURL = vi.fn();
    setAlwaysOnTop = vi.fn();
    getBounds = () => ({ x: 0, y: 0, width: 500, height: 400 });
    on = (event: string, cb: () => void) => {
      if (event === 'closed') this._closed.push(cb);
    };
    once = (event: string, cb: () => void) => {
      if (event === 'ready-to-show') cb();
    };
    constructor() {
      electronMock.windows.push(this);
    }
  }
  return {
    app: { quit: vi.fn(), once: vi.fn(), getAppMetrics: () => [] },
    BrowserWindow: MockBrowserWindow,
    shell: { openExternal: vi.fn() },
    session: {
      defaultSession: {
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
        setDevicePermissionHandler: vi.fn(),
        webRequest: { onHeadersReceived: vi.fn() }
      }
    },
    nativeTheme: { shouldUseDarkColors: true }
  };
});

const wait = () => new Promise((r) => setTimeout(r, 100));

let tmpDir: string;
let appDataStore: AppDataStore;

beforeEach(async () => {
  vi.clearAllMocks();
  electronMock.windows = [];
  tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-quit-'));
  appDataStore = new AppDataStore(tmpDir, new SafeWriter());
});

afterEach(async () => {
  await wait();
  await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
});

describe('55: the hidden capture window never keeps Wrriter running', () => {
  let service: CaptureService;
  let main: { isDestroyed: () => boolean } | null;
  let mainOpen: boolean;
  let staysRunning: boolean;
  let quitting: boolean;
  const alive = () => electronMock.windows.filter((w) => !w.isDestroyed());

  beforeEach(async () => {
    await appDataStore.saveVaults([{ id: 'v', name: 'V', path: path.join(tmpDir, 'V'), lastOpenedAt: 1 }]);
    mainOpen = true;
    staysRunning = false;
    quitting = false;
    main = { isDestroyed: () => !mainOpen };
    service = new CaptureService({
      appDataStore,
      safeWriter: new SafeWriter(),
      vaultService: { getActiveVaultId: () => 'v' } as any,
      windowService: {
        ensureActiveVault: vi.fn(),
        registerWindowVault: vi.fn(),
        unregisterWindowVault: vi.fn(),
        getMainWindow: () => main
      } as any,
      ipcRouter: new IpcRouter(),
      captureHtmlPath: path.join(tmpDir, 'capture.html')
    });
    service.setAppState({ staysRunning: () => staysRunning && !quitting, isQuitting: () => quitting });
  });

  it('keeps one beside the main window, and lets it go when that closes', async () => {
    service.setCaptureMode('ready');
    await wait();
    expect(alive()).toHaveLength(1);

    mainOpen = false;
    service.releaseReadyWindow();

    expect(alive()).toHaveLength(0);
  });

  it('keeps it with no window open when Wrriter stays running anyway', async () => {
    staysRunning = true;
    mainOpen = false;
    service.setCaptureMode('ready');
    await wait();

    service.releaseReadyWindow();

    expect(alive()).toHaveLength(1);
  });

  it('makes none when no window is open', async () => {
    mainOpen = false;
    service.setCaptureMode('ready');
    await wait();
    expect(electronMock.windows).toHaveLength(0);
  });

  it('makes no new one when the last window, the quick capture, closes', async () => {
    mainOpen = false;
    const capture = await service.openQuickCapture();
    service.setCaptureMode('ready');

    capture.close();
    await wait();

    expect(alive()).toHaveLength(0);
  });

  it('does not keep one that was still being made when the last window closed', async () => {
    service.setCaptureMode('ready');
    mainOpen = false;
    service.releaseReadyWindow();
    await wait();
    expect(alive()).toHaveLength(0);
  });

  it('makes none while quitting, and one again when the quit is held back', async () => {
    staysRunning = true;
    const capture = await service.openQuickCapture();
    service.setCaptureMode('ready');
    quitting = true;
    capture.close();
    await wait();
    expect(alive()).toHaveLength(0);

    quitting = false;
    service.prepareReadyWindow();
    await wait();
    expect(alive()).toHaveLength(1);
  });
});

describe('56: a Quit that was held back is forgotten', () => {
  let lifecycle: AppLifecycle;
  let listeners: Map<string, () => void>;
  let mainDestroyed: boolean;
  let pause: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    mainDestroyed = false;
    listeners = new Map();
    pause = vi.fn(async () => false);
    const win = {
      isDestroyed: () => mainDestroyed,
      isMinimized: () => false,
      show: vi.fn(),
      focus: vi.fn(),
      on: (event: string, cb: () => void) => listeners.set(event, cb),
      once: vi.fn()
    };
    let made = false;
    lifecycle = new AppLifecycle({
      appDataStore,
      windowService: {
        getMainWindow: () => (made ? win : null),
        createMainWindow: async () => {
          made = true;
          return win;
        },
        pauseForTrayIdle: pause
      } as any,
      singleInstanceAdapter: { requestLock: () => true, registerSecondInstance: vi.fn() } as any,
      trayAdapter: { createTray: vi.fn(), destroyTray: vi.fn() } as any,
      hotkeyAdapter: { register: () => ({ registered: true }), unregister: vi.fn() } as any,
      loginItemAdapter: { setStartWithWindows: vi.fn() } as any
    });
    await lifecycle.initialize();
  });

  it('closing the window then goes to the tray again', () => {
    lifecycle.quit();
    expect(lifecycle.shouldKeepRunningInBackground()).toBe(false);

    lifecycle.cancelQuit();

    expect(lifecycle.shouldKeepRunningInBackground()).toBe(true);
    listeners.get('closed')!();
    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('does not go idle for a close that is only asked for, which an unsaved note holds back', () => {
    listeners.get('close')?.();
    expect(pause).not.toHaveBeenCalled();
  });

  it('does not go idle for a window closed by a Quit', () => {
    lifecycle.quit();
    listeners.get('closed')!();
    expect(pause).not.toHaveBeenCalled();
  });

  it('goes idle when the main window had closed as part of that Quit', () => {
    lifecycle.quit();
    mainDestroyed = true;

    lifecycle.cancelQuit();

    expect(pause).toHaveBeenCalledTimes(1);
  });

  it('does nothing when no Quit was asked for', () => {
    mainDestroyed = true;
    lifecycle.cancelQuit();
    expect(pause).not.toHaveBeenCalled();
  });

  it('asking to quit again still quits, with one take-down waiting', () => {
    lifecycle.quit();
    lifecycle.cancelQuit();
    lifecycle.quit();

    expect(app.quit).toHaveBeenCalledTimes(2);
    expect(app.once).toHaveBeenCalledTimes(1);
  });
});
