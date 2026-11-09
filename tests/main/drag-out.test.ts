import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { BrowserWindow } from 'electron';
import { WindowService } from '../../src/main/services/window-service';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { IpcRouter } from '../../src/main/ipc/router';
import { decodePng } from './png-test-helper';

let mockStartDrag = vi.fn();

vi.mock('electron', () => {
  class MockWebContents {
    startDrag = mockStartDrag;
    send = vi.fn();
    setWindowOpenHandler = vi.fn();
    on = vi.fn();
    isDestroyed = vi.fn(() => false);
  }

  class MockBrowserWindow {
    static getFocusedWindow = vi.fn();
    static fromWebContents = vi.fn();
    private _destroyed = false;
    webContents = new MockWebContents();

    isDestroyed = vi.fn(() => this._destroyed);
    show = vi.fn();
    focus = vi.fn();
    close = vi.fn(() => { this._destroyed = true; });
    destroy = vi.fn(() => { this._destroyed = true; });
    on = vi.fn();
    once = vi.fn();
  }

  // The picture handed to Electron is read back as a strict PNG, so a broken image fails the test
  const mockNativeImage = {
    createFromBuffer: vi.fn((buffer: Buffer) => {
      const width = buffer.readUInt32BE(16);
      const height = buffer.readUInt32BE(20);
      return {
        isEmpty: () => false,
        getSize: () => ({ width, height }),
        buffer
      };
    })
  };

  return {
    BrowserWindow: MockBrowserWindow,
    nativeTheme: {
      themeSource: 'system',
      shouldUseDarkColors: false,
      on: vi.fn()
    },
    Menu: {
      buildFromTemplate: vi.fn(() => ({ popup: vi.fn() }))
    },
    MenuItem: vi.fn(),
    shell: {
      openPath: vi.fn(),
      showItemInFolder: vi.fn(),
      openExternal: vi.fn()
    },
    nativeImage: mockNativeImage
  };
});

describe('Note DragOut (Desktop and File Explorer Export)', () => {
  let tempDir: string;
  let vaultDir: string;
  let appDataDir: string;
  let appDataStore: AppDataStore;
  let ipcRouter: IpcRouter;
  let windowService: WindowService;
  let mockWin: any;
  let mockEvent: any;

  beforeEach(async () => {
    mockStartDrag.mockClear();
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-dragout-test-'));
    vaultDir = path.join(tempDir, 'vault');
    appDataDir = path.join(tempDir, 'appdata');

    await fs.promises.mkdir(vaultDir, { recursive: true });
    await fs.promises.mkdir(appDataDir, { recursive: true });

    appDataStore = new AppDataStore(appDataDir);
    ipcRouter = new IpcRouter();

    windowService = new WindowService({
      appDataStore,
      ipcRouter
    });

    await windowService.handleActiveVaultChanged({
      id: 'test-vault-id',
      name: 'TestVault',
      path: vaultDir,
      createdAt: Date.now(),
      lastOpenedAt: Date.now()
    });

    mockWin = new BrowserWindow();
    (BrowserWindow.getFocusedWindow as any).mockReturnValue(mockWin);
    mockEvent = { sender: mockWin.webContents };
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.promises.rm(tempDir, { recursive: true, force: true });
  });

  it('initiates OS drag with a temporary copy of the note and a valid 32x32 document icon (Option A)', async () => {
    const noteRelPath = 'Ideas/Roadmap.md';
    const noteAbsPath = path.join(vaultDir, noteRelPath);
    await fs.promises.mkdir(path.dirname(noteAbsPath), { recursive: true });

    const originalContent = '---\ntags:\n  - roadmap\nstatus: active\n---\n\n# Project Roadmap\r\n\r\nExact bytes.\r\n';
    await fs.promises.writeFile(noteAbsPath, originalContent, 'utf8');
    const originalStat = await fs.promises.stat(noteAbsPath);

    // Call note.startDrag via IPC handler
    const handler = ipcRouter.getHandler('note.startDrag')!;
    expect(handler).toBeDefined();

    const result = await handler({ path: noteRelPath }, mockEvent);

    expect(result.ok).toBe(true);
    expect(mockStartDrag).toHaveBeenCalledTimes(1);

    const callArg = mockStartDrag.mock.calls[0]?.[0];
    expect(callArg).toBeDefined();

    // Explorer is handed a copy outside the vault, not the vault's own file
    expect(callArg.file).not.toBe(noteAbsPath);
    expect(path.relative(vaultDir, callArg.file).startsWith('..')).toBe(true);
    expect(path.basename(callArg.file)).toBe('Roadmap.md');
    expect(fs.readFileSync(callArg.file, 'utf8')).toBe(originalContent);

    // Icon should be valid nativeImage of size 32x32
    expect(callArg.icon).toBeDefined();
    const size = callArg.icon.getSize();
    expect(size.width).toBe(32);
    expect(size.height).toBe(32);
    expect(() => decodePng(callArg.icon.buffer)).not.toThrow();

    // Source of Truth: original file is 100% untouched
    expect(fs.existsSync(noteAbsPath)).toBe(true);
    const afterStat = await fs.promises.stat(noteAbsPath);
    expect(afterStat.mtimeMs).toBe(originalStat.mtimeMs);
    const afterContent = await fs.promises.readFile(noteAbsPath, 'utf8');
    expect(afterContent).toBe(originalContent);

    // A move in Explorer takes the copy; the note stays in the vault
    await fs.promises.rm(callArg.file, { force: true });
    expect(fs.existsSync(noteAbsPath)).toBe(true);
  });

  it('rejects paths that escape the vault boundary', async () => {
    const handler = ipcRouter.getHandler('note.startDrag')!;
    const escapePath = '../../etc/passwd';
    const result = await handler({ path: escapePath }, mockEvent);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('outsideVault');
    }
    expect(mockStartDrag).not.toHaveBeenCalled();
  });

  it('returns notFound when note file does not exist on disk', async () => {
    const handler = ipcRouter.getHandler('note.startDrag')!;
    const result = await handler({ path: 'NonExistent.md' }, mockEvent);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('notFound');
    }
    expect(mockStartDrag).not.toHaveBeenCalled();
  });

  it('strictly refuses dragging encrypted notes out to desktop (Security Rule)', async () => {
    const handler = ipcRouter.getHandler('note.startDrag')!;
    const encryptedRelPath = 'Secret.wrrc';
    const encryptedAbsPath = path.join(vaultDir, encryptedRelPath);
    await fs.promises.writeFile(encryptedAbsPath, 'ENCRYPTED_BINARY_CIPHERTEXT');

    const result = await handler({ path: encryptedRelPath }, mockEvent);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('ruleViolation');
      expect((result.error as any).rule).toContain('Encrypted notes cannot be dragged out');
    }
    expect(mockStartDrag).not.toHaveBeenCalled();
  });

  it('strictly refuses dragging notes with .wrrenc extension', async () => {
    const handler = ipcRouter.getHandler('note.startDrag')!;
    const encryptedRelPath = 'Secret.wrrenc';
    const encryptedAbsPath = path.join(vaultDir, encryptedRelPath);
    await fs.promises.writeFile(encryptedAbsPath, 'ENCRYPTED_BINARY_CIPHERTEXT');

    const result = await handler({ path: encryptedRelPath }, mockEvent);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.kind).toBe('ruleViolation');
    }
    expect(mockStartDrag).not.toHaveBeenCalled();
  });
});
