import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { BrowserWindow } from 'electron';
import { AttachmentService } from '../../src/main/services/attachment-service';
import { CaptureService } from '../../src/main/services/capture-service';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { WindowService } from '../../src/main/services/window-service';
import { IpcRouter } from '../../src/main/ipc/router';

vi.mock('electron', () => {
  let nextWebContentsId = 100;
  class MockWebContents {
    id = nextWebContentsId++;
    send = vi.fn();
    setWindowOpenHandler = vi.fn();
    on = vi.fn();
  }
  class MockBrowserWindow {
    static fromWebContents = vi.fn();
    static getAllWindows = () => [] as unknown[];
    private _destroyed = false;
    webContents = new MockWebContents();
    isDestroyed = vi.fn(() => this._destroyed);
    isMinimized = vi.fn(() => false);
    restore = vi.fn();
    show = vi.fn();
    focus = vi.fn();
    close = vi.fn(() => {
      this._destroyed = true;
    });
    destroy = vi.fn(() => {
      this._destroyed = true;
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
    once = vi.fn((event: string, cb: any) => {
      if (event === 'ready-to-show') cb();
    });
    _closedCallback?: () => void;
  }
  return {
    app: { getPath: vi.fn(() => '.'), on: vi.fn() },
    BrowserWindow: MockBrowserWindow,
    session: {
      defaultSession: {
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
        setDevicePermissionHandler: vi.fn(),
        webRequest: { onHeadersReceived: vi.fn() }
      }
    },
    nativeTheme: { shouldUseDarkColors: true },
    nativeImage: { createFromBuffer: vi.fn(() => ({})) }
  };
});

/**
 * Regression tests for "Capture window: no fixed vault setting, and editor calls fail after a hidden
 * start". The editor calls of every window used the one vault the main process had set when the main
 * window was created: after a hidden start there was none, and a capture window on another vault
 * wrote to the wrong one.
 */

const known = (id: string, name: string, p: string) => ({ id, name, path: p, lastOpenedAt: 1 });

describe('Editor calls follow the vault of the window that makes them', () => {
  let tempDir: string;
  let vaultA: string;
  let vaultB: string;
  let handlers: Map<string, (args: any, event?: any) => Promise<any>>;
  let service: WindowService;

  const call = (channel: string, args: any, senderId: number) =>
    handlers.get(channel)!(args, { sender: { id: senderId, isDestroyed: () => false, send: vi.fn() } });

  beforeEach(async () => {
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-capvault-'));
    vaultA = path.join(tempDir, 'A');
    vaultB = path.join(tempDir, 'B');
    await fs.promises.mkdir(vaultA, { recursive: true });
    await fs.promises.mkdir(vaultB, { recursive: true });
    await fs.promises.writeFile(path.join(vaultA, 'Same.md'), 'from vault A');
    await fs.promises.writeFile(path.join(vaultB, 'Same.md'), 'from vault B');

    handlers = new Map();
    service = new WindowService({
      appDataStore: new AppDataStore(os.tmpdir(), new SafeWriter()),
      ipcRouter: { register: (c: string, h: any) => handlers.set(c, h) } as any,
      attachmentService: new AttachmentService({ safeWriter: new SafeWriter(), hideFolder: async () => {} })
    } as any);
    (service as any).activeVault = known('a', 'A', vaultA);
  });

  afterEach(async () => {
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  });

  it('reads a note from the vault of a capture window, not the vault of the main window', async () => {
    service.registerWindowVault(7, known('b', 'B', vaultB));

    const fromCapture = await call('note.read', { path: 'Same.md' }, 7);
    const fromMain = await call('note.read', { path: 'Same.md' }, 1);

    expect(fromCapture.value.text).toBe('from vault B');
    expect(fromMain.value.text).toBe('from vault A');
  });

  it('saves a note in the vault of the capture window', async () => {
    service.registerWindowVault(7, known('b', 'B', vaultB));

    const res = await call('note.save', { path: 'New.md', text: 'hello' }, 7);

    expect(res.ok).toBe(true);
    expect(fs.existsSync(path.join(vaultB, 'New.md'))).toBe(true);
    expect(fs.existsSync(path.join(vaultA, 'New.md'))).toBe(false);
  });

  it('saves a pasted image in the attachments of the vault of the capture window', async () => {
    service.registerWindowVault(7, known('b', 'B', vaultB));

    const res = await call('attachment.savePastedImage', { notePath: 'Inbox/Q.md', bytes: new Uint8Array([1, 2, 3, 4]) }, 7);

    expect(res.ok).toBe(true);
    expect(fs.readdirSync(path.join(vaultB, 'attachments')).length).toBe(1);
    expect(fs.existsSync(path.join(vaultA, 'attachments'))).toBe(false);
  });

  it('saves a dropped file in the attachments of the vault of the capture window', async () => {
    service.registerWindowVault(7, known('b', 'B', vaultB));
    const src = path.join(tempDir, 'Report.pdf');
    await fs.promises.writeFile(src, 'pdf bytes');

    const res = await call('attachment.saveDroppedFile', { notePath: 'Inbox/Q.md', sourcePath: src }, 7);

    expect(res.ok).toBe(true);
    expect(fs.existsSync(path.join(vaultB, 'attachments', 'Report.pdf'))).toBe(true);
    expect(fs.existsSync(path.join(vaultA, 'attachments'))).toBe(false);
  });

  it('goes back to the main vault when the window is forgotten', async () => {
    service.registerWindowVault(7, known('b', 'B', vaultB));
    service.unregisterWindowVault(7);

    const res = await call('note.read', { path: 'Same.md' }, 7);

    expect(res.value.text).toBe('from vault A');
  });
});

describe('A hidden start still has a vault for the editor calls', () => {
  it('sets the active vault when there is no main window, so note reads work', async () => {
    const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-hidden-'));
    try {
      await fs.promises.writeFile(path.join(tempDir, 'Note.md'), 'a note');
      const handlers = new Map<string, (args: any, event?: any) => Promise<any>>();
      let activeId: string | null = null;
      const service = new WindowService({
        appDataStore: {
          getVaults: async () => [known('a', 'A', tempDir)],
          getSettings: async () => ({})
        },
        ipcRouter: { register: (c: string, h: any) => handlers.set(c, h) } as any,
        vaultService: {
          initialize: async () => {
            activeId = 'a';
          },
          getActiveVaultId: () => activeId
        },
        attachmentService: new AttachmentService({ safeWriter: new SafeWriter(), hideFolder: async () => {} })
      } as any);

      // No main window was made (--quick-note or --hidden): the editor's calls had no vault
      const before = await handlers.get('note.read')!({ path: 'Note.md' }, { sender: { id: 1 } });
      expect(before.ok).toBe(false);

      await service.ensureActiveVault();

      const after = await handlers.get('note.read')!({ path: 'Note.md' }, { sender: { id: 1 } });
      expect(after.ok).toBe(true);
      expect(after.value.text).toBe('a note');
    } finally {
      await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    }
  });
});

describe('Capture and pop-out windows are given their vault', () => {
  let tempDir: string;
  let appDataStore: AppDataStore;
  let windowService: { ensureActiveVault: any; registerWindowVault: any; unregisterWindowVault: any; getMainWindow: any; createMainWindow: any };
  let captureService: CaptureService;
  const vaultA = known('a', 'A', 'C:/vaults/A');
  const vaultB = known('b', 'B', 'C:/vaults/B');

  beforeEach(async () => {
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-capwin-'));
    const safeWriter = new SafeWriter();
    appDataStore = new AppDataStore(tempDir, safeWriter);
    await appDataStore.saveVaults([vaultA, vaultB]);
    windowService = {
      ensureActiveVault: vi.fn().mockResolvedValue(undefined),
      registerWindowVault: vi.fn(),
      unregisterWindowVault: vi.fn(),
      getMainWindow: vi.fn(() => null),
      createMainWindow: vi.fn()
    };
    captureService = new CaptureService({
      appDataStore,
      safeWriter,
      vaultService: { getActiveVaultId: () => 'a' } as any,
      windowService: windowService as any,
      ipcRouter: new IpcRouter(),
      captureHtmlPath: path.join(tempDir, 'capture.html')
    });
  });

  afterEach(async () => {
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  });

  it('sets the active vault before it opens quick capture', async () => {
    await captureService.openQuickCapture();

    expect(windowService.ensureActiveVault).toHaveBeenCalled();
  });

  it('gives quick capture the vault chosen in Settings, and forgets it when the window closes', async () => {
    await appDataStore.saveSettings({ captureVault: 'b' });

    const win = (await captureService.openQuickCapture()) as unknown as InstanceType<typeof BrowserWindow> & {
      _closedCallback?: () => void;
    };

    expect(windowService.registerWindowVault).toHaveBeenCalledWith(win.webContents.id, expect.objectContaining({ id: 'b' }));

    win._closedCallback?.();
    expect(windowService.unregisterWindowVault).toHaveBeenCalledWith(win.webContents.id);
  });

  it('gives quick capture the last used vault when no fixed vault is chosen', async () => {
    const win = await captureService.openQuickCapture();

    expect(windowService.registerWindowVault).toHaveBeenCalledWith(win.webContents.id, expect.objectContaining({ id: 'a' }));
  });

  it('gives a pop-out the vault the note comes from, not the fixed capture vault', async () => {
    await appDataStore.saveSettings({ captureVault: 'b' });

    const win = await captureService.openPopOut('Work/Plan.md');

    expect(windowService.registerWindowVault).toHaveBeenCalledWith(win.webContents.id, expect.objectContaining({ id: 'a' }));
  });
});

describe('Settings has a control for the fixed capture vault (wiring)', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '../../src/renderer/components/SettingsWindow.tsx'),
    'utf-8'
  );

  it('lists the vaults and saves the choice as captureVault', () => {
    expect(source).toContain('captureVault');
    expect(source).toMatch(/vault\??\.list/);
    expect(source).toContain('captureVaultChoices(');
  });
});
