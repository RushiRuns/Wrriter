import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { readFileSync } from 'node:fs';
import { AppLifecycle } from '../../src/main/app/app-lifecycle';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { WindowService } from '../../src/main/services/window-service';

const electronMock = vi.hoisted(() => ({ windows: [] as any[] }));

vi.mock('electron', () => ({
  app: {
    quit: vi.fn(),
    getPath: vi.fn(() => '.'),
    on: vi.fn(),
    getAppMetrics: () => [{ memory: { workingSetSize: 102400 } }, { memory: { workingSetSize: 51200 } }]
  },
  BrowserWindow: { getAllWindows: () => electronMock.windows },
  nativeTheme: { shouldUseDarkColors: false },
  nativeImage: { createFromBuffer: vi.fn(() => ({})) }
}));

/**
 * Regression tests for "Index worker idle shutdown is never turned on". The option existed in
 * AppLifecycle but nothing passed it, no setting stored it and no control offered it, so it was
 * always off. The "measurement" used the test process's own memory with a fake index client.
 */

const fakeMainWindow = () => {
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
    once: vi.fn((event: string, cb: any) => onceListeners.set(event, cb))
  };
};

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

describe('The setting turns idle shutdown on', () => {
  let tmpDir: string;
  let appDataStore: AppDataStore;
  let windowService: any;
  let lifecycle: AppLifecycle;
  let current: ReturnType<typeof fakeMainWindow> | null;
  let created: ReturnType<typeof fakeMainWindow>[];

  const makeLifecycle = () =>
    new AppLifecycle({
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

  const closeToTray = async () => {
    created[created.length - 1]!.listeners.get('close')!({ preventDefault: vi.fn() });
    await wait(5);
    current = null;
  };

  beforeEach(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-idleshut-'));
    appDataStore = new AppDataStore(tmpDir, new SafeWriter());
    current = null;
    created = [];
    windowService = {
      getMainWindow: vi.fn(() => current),
      createMainWindow: vi.fn(async () => {
        current = fakeMainWindow();
        created.push(current);
        return current as any;
      }),
      pauseForTrayIdle: vi.fn(async () => true)
    };
  });

  afterEach(async () => {
    electronMock.windows = [];
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('is off by default, also for a settings file from before it existed', async () => {
    await fs.promises.writeFile(path.join(tmpDir, 'settings.json'), JSON.stringify({ version: 1, settings: { theme: 'dark' } }));

    expect((await appDataStore.getSettings()).shutdownIndexWorkerOnIdle).toBe(false);
  });

  it('keeps the index worker when closing to the tray with the setting off', async () => {
    lifecycle = makeLifecycle();
    await lifecycle.initialize();
    await lifecycle.openMainWindow();

    await closeToTray();

    expect(windowService.pauseForTrayIdle).toHaveBeenCalledWith(false);
  });

  it('shuts the index worker down when closing to the tray with the setting on', async () => {
    await appDataStore.saveSettings({ shutdownIndexWorkerOnIdle: true });
    lifecycle = makeLifecycle();
    await lifecycle.initialize();
    await lifecycle.openMainWindow();

    await closeToTray();

    expect(windowService.pauseForTrayIdle).toHaveBeenCalledWith(true);
  });

  it('takes the new choice at once when it is saved in Settings, without a restart', async () => {
    lifecycle = makeLifecycle();
    await lifecycle.initialize();
    await lifecycle.openMainWindow();

    await lifecycle.handleSaveSettings({ shutdownIndexWorkerOnIdle: true });
    await closeToTray();

    expect(windowService.pauseForTrayIdle).toHaveBeenCalledWith(true);
  });

  it('says how much memory was used idle in the tray, and whether the worker was shut down, when it is opened again', async () => {
    await appDataStore.saveSettings({ shutdownIndexWorkerOnIdle: true });
    lifecycle = makeLifecycle();
    await lifecycle.initialize();
    await lifecycle.openMainWindow();
    await closeToTray();

    await lifecycle.openMainWindow();

    // 102400 KB + 51200 KB = 150 MB
    let log = '';
    for (let i = 0; i < 50 && !/idle in the tray/.test(log); i++) {
      const file = path.join(appDataStore.getLogsDir(), 'performance.log');
      log = fs.existsSync(file) ? await fs.promises.readFile(file, 'utf8') : '';
      await wait(10);
    }
    expect(log).toMatch(/idle in the tray before opening: Wrriter used 150 MB \(index worker shut down\)/);
  });

  const read = (p: string) => readFileSync(path.join(__dirname, '../../src', p), 'utf-8');

  it('Settings offers the choice (wiring)', () => {
    const source = read('renderer/components/SettingsWindow.tsx');

    expect(source).toContain('shutdownIndexWorkerOnIdle');
    expect(source).toMatch(/onSaveSettings\(\{\s*shutdownIndexWorkerOnIdle/);
  });
});

describe('The window service shuts the worker down only when nothing needs it', () => {
  let tmpDir: string;
  let appDataStore: AppDataStore;
  let indexClient: { start: any; close: any };
  let service: WindowService;
  let mainWindow: any;

  const win = (visible: boolean) => ({ isDestroyed: () => false, isVisible: () => visible });

  beforeEach(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-idlews-'));
    appDataStore = new AppDataStore(tmpDir, new SafeWriter());
    indexClient = { start: vi.fn(async () => {}), close: vi.fn(async () => {}) };
    service = new WindowService({
      appDataStore,
      ipcRouter: { register: vi.fn() } as any,
      indexClient: indexClient as any
    } as any);
    mainWindow = win(true);
    (service as any).mainWindow = mainWindow;
    (service as any).activeVault = { id: 'v', name: 'V', path: tmpDir, lastOpenedAt: 1 };
  });

  afterEach(async () => {
    electronMock.windows = [];
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('shuts it down when only the main window was open, and says so', async () => {
    electronMock.windows = [mainWindow];

    const shutDown = await service.pauseForTrayIdle(true);

    expect(shutDown).toBe(true);
    expect(indexClient.close).toHaveBeenCalled();
  });

  it('keeps it while a pop-out or capture window is still showing, which needs the index', async () => {
    electronMock.windows = [mainWindow, win(true)];

    const shutDown = await service.pauseForTrayIdle(true);

    expect(shutDown).toBe(false);
    expect(indexClient.close).not.toHaveBeenCalled();
  });

  it('does not count a capture window that is kept hidden in advance', async () => {
    electronMock.windows = [mainWindow, win(false)];

    const shutDown = await service.pauseForTrayIdle(true);

    expect(shutDown).toBe(true);
    expect(indexClient.close).toHaveBeenCalled();
  });

  it('keeps it when the setting is off', async () => {
    electronMock.windows = [mainWindow];

    const shutDown = await service.pauseForTrayIdle(false);

    expect(shutDown).toBe(false);
    expect(indexClient.close).not.toHaveBeenCalled();
  });

  const logText = async (): Promise<string> => {
    const file = path.join(appDataStore.getLogsDir(), 'performance.log');
    for (let i = 0; i < 50; i++) {
      if (fs.existsSync(file)) return fs.promises.readFile(file, 'utf8');
      await wait(10);
    }
    return '';
  };

  it('writes down that the worker was shut down', async () => {
    electronMock.windows = [mainWindow];

    await service.pauseForTrayIdle(true);

    expect(await logText()).toContain('index worker shut down while idle in the tray');
  });

  it('writes down the real time the worker took to start again after a shutdown', async () => {
    electronMock.windows = [mainWindow];
    indexClient.start = vi.fn(async () => {
      await wait(20);
    });
    await service.pauseForTrayIdle(true);

    service.triggerIdleWork();
    await wait(150);

    const log = await logText();
    expect(log).toMatch(/index worker started in \d+ ms \(after an idle shutdown\)/);
  });
});
