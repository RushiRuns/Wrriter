import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { readFileSync } from 'node:fs';
import { CaptureService } from '../../src/main/services/capture-service';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { IpcRouter } from '../../src/main/ipc/router';
import { createSecureWindow } from '../../src/main/windows/window-factory';

const electronMock = vi.hoisted(() => ({ windows: [] as any[], nextId: 1 }));

vi.mock('electron', () => {
  class MockWebContents {
    id = electronMock.nextId++;
    send = vi.fn();
    setWindowOpenHandler = vi.fn();
    on = vi.fn();
  }
  class MockBrowserWindow {
    static fromWebContents = vi.fn();
    static getAllWindows = () => electronMock.windows;
    private _destroyed = false;
    webContents = new MockWebContents();
    readyToShowListener?: () => void;
    isDestroyed = vi.fn(() => this._destroyed);
    isMinimized = vi.fn(() => false);
    restore = vi.fn();
    show = vi.fn();
    focus = vi.fn();
    close = vi.fn(() => {
      this._destroyed = true;
      this._closedCallback?.();
    });
    destroy = vi.fn(() => {
      this._destroyed = true;
      this._closedCallback?.();
    });
    loadFile = vi.fn();
    loadURL = vi.fn();
    setAlwaysOnTop = vi.fn();
    getBounds = vi.fn(() => ({ x: 0, y: 0, width: 500, height: 400 }));
    on = vi.fn((event: string, cb: any) => {
      if (event === 'closed') {
        const previous = this._closedCallback;
        this._closedCallback = () => {
          previous?.();
          cb();
        };
      }
    });
    // The window is ready as soon as someone asks to be told, as a fast machine would
    once = vi.fn((event: string, cb: any) => {
      if (event === 'ready-to-show') cb();
    });
    _closedCallback?: () => void;
    constructor() {
      electronMock.windows.push(this);
    }
  }
  return {
    app: {
      getAppMetrics: () => [{ memory: { workingSetSize: 51200 } }, { memory: { workingSetSize: 20480 } }]
    },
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

/**
 * Regression tests for "Two quick-capture approaches were never really built or measured". The ready
 * (pre-warmed) mode could not be reached, was not hidden (every window is shown when ready), had no
 * handling when its window closed, and its "report" was constants in a test that printed nothing.
 */

const wait = (ms = 30) => new Promise((r) => setTimeout(r, ms));

describe('Quick capture modes', () => {
  let tmpDir: string;
  let appDataStore: AppDataStore;
  let captureService: CaptureService;

  const windows = () => electronMock.windows as any[];
  const logText = async (): Promise<string> => {
    const file = path.join(appDataStore.getLogsDir(), 'performance.log');
    for (let i = 0; i < 50; i++) {
      if (fs.existsSync(file)) return fs.promises.readFile(file, 'utf8');
      await wait(10);
    }
    return '';
  };

  beforeEach(async () => {
    electronMock.windows = [];
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-capmodes-'));
    const safeWriter = new SafeWriter();
    appDataStore = new AppDataStore(tmpDir, safeWriter);
    await appDataStore.saveVaults([{ id: 'v', name: 'V', path: path.join(tmpDir, 'V'), lastOpenedAt: 1 }]);
    captureService = new CaptureService({
      appDataStore,
      safeWriter,
      vaultService: { getActiveVaultId: () => 'v' } as any,
      windowService: {
        ensureActiveVault: vi.fn().mockResolvedValue(undefined),
        registerWindowVault: vi.fn(),
        unregisterWindowVault: vi.fn(),
        getMainWindow: vi.fn(() => null),
        createMainWindow: vi.fn()
      } as any,
      ipcRouter: new IpcRouter(),
      captureHtmlPath: path.join(tmpDir, 'capture.html')
    });
  });

  afterEach(async () => {
    electronMock.windows = [];
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  describe('the ready mode keeps a hidden window', () => {
    it('prepares a window that stays hidden until the shortcut is pressed', async () => {
      captureService.setCaptureMode('ready');
      await wait();

      expect(windows()).toHaveLength(1);
      expect(windows()[0].show).not.toHaveBeenCalled();
    });

    it('shows that same window at the shortcut, instead of making another', async () => {
      captureService.setCaptureMode('ready');
      await wait();

      const win = await captureService.openQuickCapture();

      expect(windows()).toHaveLength(1);
      expect(win).toBe(windows()[0]);
      expect(win.show).toHaveBeenCalled();
      expect(win.focus).toHaveBeenCalled();
    });

    it('waits for a window that is still being prepared, so the shortcut never makes two', async () => {
      captureService.setCaptureMode('ready');
      const win = await captureService.openQuickCapture();
      await wait();

      expect(windows()).toHaveLength(1);
      expect(win).toBe(windows()[0]);
    });

    it('prepares the next hidden window when the one in use is closed, every time', async () => {
      captureService.setCaptureMode('ready');
      await wait();

      const first = await captureService.openQuickCapture();
      first.close();
      await wait();
      expect(windows()).toHaveLength(2);
      expect(windows()[1].show).not.toHaveBeenCalled();

      const second = await captureService.openQuickCapture();
      expect(second).toBe(windows()[1]);
      second.close();
      await wait();
      expect(windows()).toHaveLength(3);
    });

    it('forgets a prepared window that was closed, and makes a new one at the shortcut', async () => {
      captureService.setCaptureMode('ready');
      await wait();
      windows()[0].close();
      await wait();
      captureService.setCaptureMode('on-demand');

      const win = await captureService.openQuickCapture();

      expect(win.isDestroyed()).toBe(false);
      expect(win.show).toHaveBeenCalled();
    });
  });

  describe('the on demand mode keeps nothing', () => {
    it('makes no window until the shortcut, and shows the window when it is ready', async () => {
      captureService.setCaptureMode('on-demand');
      await wait();
      expect(windows()).toHaveLength(0);

      const win = await captureService.openQuickCapture();

      expect(windows()).toHaveLength(1);
      expect(win.show).toHaveBeenCalled();
    });

    it('closes the prepared window when the mode is changed to on demand', async () => {
      captureService.setCaptureMode('ready');
      await wait();

      captureService.setCaptureMode('on-demand');

      expect(windows()[0].destroy).toHaveBeenCalled();
    });

    it('does not keep a window that was still being prepared when the mode changed', async () => {
      captureService.setCaptureMode('ready');
      captureService.setCaptureMode('on-demand');
      await wait();

      expect(windows().filter((w) => !w.isDestroyed())).toHaveLength(0);
    });
  });

  describe('the real time is written down, not made up', () => {
    it('adds a line with the time and the mode when the window is shown, on demand', async () => {
      await captureService.openQuickCapture();

      const log = await logText();
      expect(log).toMatch(/quick capture visible in \d+ ms \(on demand\)/);
    });

    it('says ready mode for a window that was kept ready', async () => {
      captureService.setCaptureMode('ready');
      await wait();

      await captureService.openQuickCapture();

      expect(await logText()).toMatch(/quick capture visible in \d+ ms \(ready\)/);
    });

    it('adds the memory of all of Wrriter\'s processes, as Electron reports it', async () => {
      await captureService.openQuickCapture();

      // 51200 KB + 20480 KB = 70 MB
      expect(await logText()).toContain('Wrriter uses 70 MB');
    });

    it('notes the memory when a window is kept ready', async () => {
      captureService.setCaptureMode('ready');
      await wait();

      const log = await logText();
      expect(log).toMatch(/quick capture window kept ready \(prepared in \d+ ms\); Wrriter uses 70 MB/);
    });
  });
});

describe('The window factory can keep a window hidden', () => {
  beforeEach(() => {
    electronMock.windows = [];
  });

  it('shows a window when it is ready, as before', () => {
    const win = createSecureWindow({ htmlPath: 'x.html' }) as any;

    expect(win.once).toHaveBeenCalledWith('ready-to-show', expect.any(Function));
  });

  it('does not show the window when asked to keep it hidden', () => {
    const win = createSecureWindow({ htmlPath: 'x.html', showOnReady: false }) as any;

    expect(win.once).not.toHaveBeenCalledWith('ready-to-show', expect.any(Function));
    expect(win.show).not.toHaveBeenCalled();
  });
});

describe('The mode is a setting', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-capsetting-'));
  });

  afterEach(async () => {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('is on demand by default, also for a settings file from before it existed', async () => {
    await fs.promises.writeFile(path.join(tmpDir, 'settings.json'), JSON.stringify({ version: 1, settings: { theme: 'dark' } }));
    const store = new AppDataStore(tmpDir, new SafeWriter());

    expect((await store.getSettings()).captureMode).toBe('on-demand');
  });

  it('is kept when it is saved', async () => {
    const store = new AppDataStore(tmpDir, new SafeWriter());

    await store.saveSettings({ captureMode: 'ready' });

    expect((await store.getSettings()).captureMode).toBe('ready');
  });

  const read = (p: string) => readFileSync(path.join(__dirname, '../../src', p), 'utf-8');

  it('the app applies it at startup and when it is saved (wiring)', () => {
    const source = read('main/index.ts');

    expect(source).toMatch(/setCaptureMode\(\s*\w+\.captureMode\s*\)/);
    expect(source).toContain('patch.captureMode');
  });

  it('Settings offers the choice (wiring)', () => {
    const source = read('renderer/components/SettingsWindow.tsx');

    expect(source).toContain('captureMode');
    expect(source).toMatch(/onSaveSettings\(\{\s*captureMode/);
  });
});
