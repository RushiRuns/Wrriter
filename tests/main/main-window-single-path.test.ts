import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { readFileSync } from 'node:fs';
import { AppLifecycle } from '../../src/main/app/app-lifecycle';
import { CaptureService } from '../../src/main/services/capture-service';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { IpcRouter } from '../../src/main/ipc/router';

vi.mock('electron', () => {
  class MockWebContents {
    id = 1;
    send = vi.fn();
    setWindowOpenHandler = vi.fn();
    on = vi.fn();
  }
  class MockBrowserWindow {
    static fromWebContents = vi.fn();
    static getAllWindows = () => [] as unknown[];
    webContents = new MockWebContents();
    isDestroyed = vi.fn(() => false);
    isMinimized = vi.fn(() => false);
    restore = vi.fn();
    show = vi.fn();
    focus = vi.fn();
    close = vi.fn();
    destroy = vi.fn();
    loadFile = vi.fn();
    loadURL = vi.fn();
    setAlwaysOnTop = vi.fn();
    getBounds = vi.fn(() => ({ x: 0, y: 0, width: 500, height: 400 }));
    on = vi.fn();
    once = vi.fn();
  }
  return {
    app: { quit: vi.fn() },
    BrowserWindow: MockBrowserWindow,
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

/**
 * Regression tests for "Close to tray: windows made from capture have no tray handling, and the
 * rebuild time is mocked". The main window was made in two places. AppLifecycle.openMainWindow adds the
 * close-to-tray handler, shows the window when it is ready, runs the lag monitor and notes the time;
 * CaptureService.openInMainWindow called createMainWindow itself and got none of it.
 */

/** A main window that records what is wired on it, as Electron would on a real one */
function fakeMainWindow() {
  const listeners = new Map<string, (...args: any[]) => void>();
  const onceListeners = new Map<string, (...args: any[]) => void>();
  return {
    listeners,
    onceListeners,
    isDestroyed: vi.fn(() => false),
    isMinimized: vi.fn(() => false),
    restore: vi.fn(),
    show: vi.fn(),
    focus: vi.fn(),
    on: vi.fn((event: string, cb: any) => listeners.set(event, cb)),
    once: vi.fn((event: string, cb: any) => onceListeners.set(event, cb)),
    webContents: { send: vi.fn() }
  };
}

describe('Every main window is made by AppLifecycle', () => {
  let tmpDir: string;
  let appDataStore: AppDataStore;
  let windowService: any;
  let created: ReturnType<typeof fakeMainWindow>[];
  let lifecycle: AppLifecycle;
  let captureService: CaptureService;

  beforeEach(async () => {
    vi.clearAllMocks();
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-mainwin-'));
    const safeWriter = new SafeWriter();
    appDataStore = new AppDataStore(tmpDir, safeWriter);
    await appDataStore.saveVaults([{ id: 'vault-1', name: 'V', path: path.join(tmpDir, 'V'), lastOpenedAt: 1 }]);
    await fs.promises.mkdir(path.join(tmpDir, 'V'), { recursive: true });

    created = [];
    let current: ReturnType<typeof fakeMainWindow> | null = null;
    windowService = {
      ensureActiveVault: vi.fn().mockResolvedValue(undefined),
      registerWindowVault: vi.fn(),
      unregisterWindowVault: vi.fn(),
      getMainWindow: vi.fn(() => current),
      createMainWindow: vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 5));
        current = fakeMainWindow();
        created.push(current);
        return current as any;
      }),
      pauseForTrayIdle: vi.fn(async () => {})
    };

    lifecycle = new AppLifecycle({
      appDataStore,
      windowService,
      singleInstanceAdapter: { requestLock: vi.fn(() => true), hasLock: vi.fn(() => true), registerSecondInstance: vi.fn() } as any,
      trayAdapter: { createTray: vi.fn(), destroyTray: vi.fn(), isCreated: vi.fn(() => true), setToolTip: vi.fn() } as any,
      hotkeyAdapter: {
        register: vi.fn((acc: string) => ({ registered: true, accelerator: acc })),
        unregister: vi.fn(),
        isRegistered: vi.fn(() => true),
        getCurrentAccelerator: vi.fn()
      } as any,
      loginItemAdapter: { setStartWithWindows: vi.fn(), getStartWithWindows: vi.fn(() => false) } as any
    });

    captureService = new CaptureService({
      appDataStore,
      safeWriter,
      vaultService: { getActiveVaultId: () => 'vault-1' } as any,
      windowService,
      ipcRouter: new IpcRouter(),
      captureHtmlPath: path.join(tmpDir, 'capture.html')
    });
  });

  afterEach(async () => {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('a main window made from the capture window closes to the tray like any other', async () => {
    captureService.setMainWindowOpener(() => lifecycle.openMainWindow());

    await captureService.openInMainWindow('Inbox/Idea.md');

    const win = created[0]!;
    // Closing it to the tray pauses the watcher and the other background work
    expect(win.listeners.has('close')).toBe(true);
    win.listeners.get('close')!({ preventDefault: vi.fn() });
    expect(windowService.pauseForTrayIdle).toHaveBeenCalled();
  });

  it('a main window made from the capture window is shown when it is ready, not before', async () => {
    captureService.setMainWindowOpener(() => lifecycle.openMainWindow());

    await captureService.openInMainWindow('Inbox/Idea.md');

    const win = created[0]!;
    expect(win.once).toHaveBeenCalledWith('ready-to-show', expect.any(Function));
    expect(win.show).not.toHaveBeenCalled();
    win.onceListeners.get('ready-to-show')!();
    expect(win.show).toHaveBeenCalled();
  });

  it('only one main window is made when the tray and the capture window ask at the same time', async () => {
    captureService.setMainWindowOpener(() => lifecycle.openMainWindow());

    await Promise.all([lifecycle.openMainWindow(), captureService.openInMainWindow('Inbox/Idea.md'), lifecycle.openMainWindow()]);

    expect(windowService.createMainWindow).toHaveBeenCalledTimes(1);
    expect(created[0]!.listeners.get('close')).toBeDefined();
    expect(created[0]!.on.mock.calls.filter((c) => c[0] === 'close')).toHaveLength(1);
  });

  it('still opens a main window when no opener was set', async () => {
    await captureService.openInMainWindow('Inbox/Idea.md');

    expect(windowService.createMainWindow).toHaveBeenCalledTimes(1);
  });

  it('the app wires the capture window to the lifecycle (wiring)', () => {
    const source = readFileSync(join(__dirname, '../../src/main/index.ts'), 'utf-8');

    expect(source).toMatch(/captureService\.setMainWindowOpener\(\s*\(\)\s*=>\s*appLifecycle\.openMainWindow\(\)\s*\)/);
  });
});

function join(...parts: string[]): string {
  return path.join(...parts);
}

describe('The real time to open the main window is written down', () => {
  let tmpDir: string;
  let appDataStore: AppDataStore;

  beforeEach(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-rebuildlog-'));
    appDataStore = new AppDataStore(tmpDir, new SafeWriter());
  });

  afterEach(async () => {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  const makeLifecycle = (windowService: any) =>
    new AppLifecycle({
      appDataStore,
      windowService,
      singleInstanceAdapter: { requestLock: vi.fn(() => true), hasLock: vi.fn(() => true), registerSecondInstance: vi.fn() } as any,
      trayAdapter: { createTray: vi.fn(), destroyTray: vi.fn(), isCreated: vi.fn(() => true), setToolTip: vi.fn() } as any,
      hotkeyAdapter: { register: vi.fn(() => ({ registered: true, accelerator: 'x' })), unregister: vi.fn(), isRegistered: vi.fn(() => true), getCurrentAccelerator: vi.fn() } as any,
      loginItemAdapter: { setStartWithWindows: vi.fn(), getStartWithWindows: vi.fn(() => false) } as any
    });

  const readLog = async (): Promise<string> => {
    const file = path.join(appDataStore.getLogsDir(), 'performance.log');
    for (let i = 0; i < 50; i++) {
      if (fs.existsSync(file)) return fs.promises.readFile(file, 'utf8');
      await new Promise((r) => setTimeout(r, 10));
    }
    return '';
  };

  it('adds a line to the performance log when the window is ready, so a packaged app can be timed', async () => {
    const win = fakeMainWindow();
    let current: any = null;
    const windowService = {
      getMainWindow: vi.fn(() => current),
      createMainWindow: vi.fn(async () => {
        current = win;
        return win as any;
      }),
      pauseForTrayIdle: vi.fn(async () => {})
    };
    const lifecycle = makeLifecycle(windowService);

    await lifecycle.openMainWindow();
    win.onceListeners.get('ready-to-show')!();

    const log = await readLog();
    expect(log).toMatch(/main window ready in \d+ ms/);
    expect(log).toContain('started');
  });

  it('says so when the window was opened again after closing to the tray', async () => {
    const first = fakeMainWindow();
    const second = fakeMainWindow();
    let current: any = null;
    const queue = [first, second];
    const windowService = {
      getMainWindow: vi.fn(() => current),
      createMainWindow: vi.fn(async () => {
        current = queue.shift();
        return current as any;
      }),
      pauseForTrayIdle: vi.fn(async () => {})
    };
    const lifecycle = makeLifecycle(windowService);
    await lifecycle.openMainWindow();
    first.onceListeners.get('ready-to-show')!();

    // The window is closed to the tray (destroyed), then opened from the tray
    first.listeners.get('close')!({ preventDefault: vi.fn() });
    current = null;
    await lifecycle.openMainWindow();
    second.onceListeners.get('ready-to-show')!();

    let log = '';
    for (let i = 0; i < 50 && !log.includes('after closing to the tray'); i++) {
      log = await readLog();
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(log).toContain('after closing to the tray');
  });
});
