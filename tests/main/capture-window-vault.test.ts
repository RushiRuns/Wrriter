import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { pathToFileURL } from 'url';
import { CaptureService } from '../../src/main/services/capture-service';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { IpcRouter } from '../../src/main/ipc/router';
import { setupVaultProtocolHandler } from '../../src/main/platform/vault-protocol';
import { openFromCapture, type OpenFromCaptureDeps } from '../../src/renderer/windows/main/open-from-capture';
import { openCaptureInMainWindow } from '../../src/renderer/editor/quick-capture';
import { setAssetVault, assetVaultQuery } from '../../src/renderer/editor/asset-vault';
import { canonicalizeAttachmentPath } from '../../src/shared/domain/attachments';

const electronMock = vi.hoisted(() => ({
  windows: [] as any[],
  nextId: 1,
  serve: null as null | ((request: { url: string }) => Promise<Response>)
}));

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
    private _closed: Array<() => void> = [];
    webContents = new MockWebContents();
    options: unknown;
    isDestroyed = () => this._destroyed;
    isMinimized = () => false;
    restore = vi.fn();
    show = vi.fn();
    focus = vi.fn();
    close = vi.fn(() => {
      this._destroyed = true;
      this._closed.forEach((cb) => cb());
    });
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
    app: { getAppMetrics: () => [] },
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
    nativeTheme: { shouldUseDarkColors: true },
    protocol: {
      handle: (_scheme: string, handler: any) => {
        electronMock.serve = handler;
      }
    },
    net: { fetch: async (url: string) => new Response(url) }
  };
});

describe('a capture or pop-out window keeps to its own vault', () => {
  let tmpDir: string;
  let vaultA: string;
  let vaultB: string;
  let appDataStore: AppDataStore;
  let captureService: CaptureService;
  let activeId: string;
  let mainWindow: any;
  let switchVault: ReturnType<typeof vi.fn>;

  const wait = () => new Promise((r) => setTimeout(r, 100));
  const windows = () => electronMock.windows;
  const read = (root: string, rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

  beforeEach(async () => {
    electronMock.windows = [];
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-winvault-'));
    vaultA = path.join(tmpDir, 'A');
    vaultB = path.join(tmpDir, 'B');
    fs.mkdirSync(path.join(vaultA, 'attachments'), { recursive: true });
    fs.mkdirSync(path.join(vaultB, 'attachments'), { recursive: true });
    const safeWriter = new SafeWriter();
    appDataStore = new AppDataStore(path.join(tmpDir, 'data'), safeWriter);
    await appDataStore.saveVaults([
      { id: 'a', name: 'A', path: vaultA, lastOpenedAt: 2 },
      { id: 'b', name: 'B', path: vaultB, lastOpenedAt: 1 }
    ]);
    activeId = 'a';
    mainWindow = { webContents: { send: vi.fn() }, show: vi.fn(), focus: vi.fn() };
    switchVault = vi.fn(async ({ vaultId }: { vaultId: string }) => {
      activeId = vaultId;
      return { ok: true, value: {} };
    });
    captureService = new CaptureService({
      appDataStore,
      safeWriter,
      vaultService: { getActiveVaultId: () => activeId, switchVault } as any,
      windowService: {
        ensureActiveVault: vi.fn().mockResolvedValue(undefined),
        registerWindowVault: vi.fn(),
        unregisterWindowVault: vi.fn(),
        getMainWindow: () => mainWindow,
        createMainWindow: vi.fn(async () => mainWindow)
      } as any,
      ipcRouter: new IpcRouter(),
      captureHtmlPath: path.join(tmpDir, 'capture.html')
    });
  });

  afterEach(async () => {
    await wait();
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('16: later saves go to the vault of the first one, after the main window changed vault', async () => {
    const win = await captureService.openQuickCapture();
    const sender = win.webContents.id;
    fs.mkdirSync(path.join(vaultB, 'Inbox'));
    fs.writeFileSync(path.join(vaultB, 'Inbox', 'Idea.md'), 'already in B');

    const first = await captureService.saveQuickNote('Idea', undefined, sender);
    expect(first.ok && first.value.path).toBe('Inbox/Idea.md');
    activeId = 'b';
    await captureService.saveQuickNote('Idea\nmore', 'Inbox/Idea.md', sender);

    expect(read(vaultA, 'Inbox/Idea.md')).toBe('Idea\nmore');
    expect(read(vaultB, 'Inbox/Idea.md')).toBe('already in B');
  });

  it('16: a window whose vault was removed from the list does not save into another one', async () => {
    const win = await captureService.openQuickCapture();
    await appDataStore.saveVaults([{ id: 'b', name: 'B', path: vaultB, lastOpenedAt: 1 }]);

    const saved = await captureService.saveQuickNote('Idea', undefined, win.webContents.id);

    expect(saved.ok).toBe(false);
    expect(fs.existsSync(path.join(vaultB, 'Inbox'))).toBe(false);
  });

  it('16: a window kept ready for another vault is not used', async () => {
    captureService.setCaptureMode('ready');
    await wait();
    activeId = 'b';

    const win = await captureService.openQuickCapture();
    await captureService.saveQuickNote('Idea', undefined, win.webContents.id);

    expect(windows()[0].isDestroyed()).toBe(true);
    expect(win).toBe(windows()[1]);
    expect(read(vaultB, 'Inbox/Idea.md')).toBe('Idea');
  });

  it('16: the window kept ready is made again when the vault changes, and then used', async () => {
    captureService.setCaptureMode('ready');
    await wait();
    activeId = 'b';

    await captureService.refreshReadyWindow();
    expect(windows()).toHaveLength(2);
    expect(windows()[0].isDestroyed()).toBe(true);

    expect(await captureService.openQuickCapture()).toBe(windows()[1]);
  });

  it('16: pressing the shortcut twice at once still gives one window', async () => {
    captureService.setCaptureMode('ready');
    await wait();

    const [first, second] = await Promise.all([captureService.openQuickCapture(), captureService.openQuickCapture()]);

    expect(second).toBe(first);
    expect(windows()).toHaveLength(1);
  });

  it('51: tells the main window which vault the note is in', async () => {
    const win = await captureService.openQuickCapture();
    activeId = 'b';

    await captureService.openInMainWindow('Inbox/Idea.md', win.webContents.id);

    expect(mainWindow.webContents.send).toHaveBeenCalledWith('note:opened-in-main', {
      path: 'Inbox/Idea.md',
      vaultId: 'a'
    });
    // The open main window changes vault itself, after saving its notes
    expect(switchVault).not.toHaveBeenCalled();
  });

  it('51: with no main window, opens the vault of the note before making one', async () => {
    const win = await captureService.openQuickCapture();
    activeId = 'b';
    const made = mainWindow;
    mainWindow = null;
    let activeWhenMade = '';
    captureService.setMainWindowOpener(async () => {
      activeWhenMade = activeId;
      return made;
    });

    await captureService.openInMainWindow('Inbox/Idea.md', win.webContents.id);

    expect(switchVault).toHaveBeenCalledWith({ vaultId: 'a' });
    expect(activeWhenMade).toBe('a');
  });

  it('63: the same path popped out from two vaults gives two windows', async () => {
    const fromA = await captureService.openPopOut('Note.md');
    activeId = 'b';
    const fromB = await captureService.openPopOut('Note.md');

    expect(fromB).not.toBe(fromA);
    expect(await captureService.openPopOut('Note.md')).toBe(fromB);
    activeId = 'a';
    expect(await captureService.openPopOut('Note.md')).toBe(fromA);
  });

  it('63: a picture address that names a vault is served from it, whichever is active', async () => {
    fs.writeFileSync(path.join(vaultA, 'attachments', 'p.png'), 'a');
    fs.writeFileSync(path.join(vaultB, 'attachments', 'p.png'), 'b');
    const listed = [
      { id: 'a', path: vaultA },
      { id: 'b', path: vaultB }
    ];
    setupVaultProtocolHandler({
      listVaults: async () => ({ ok: true, value: listed }),
      getActiveVault: async () => ({ ok: true, value: listed[1] })
    } as any);
    const served = async (url: string) => {
      const response = await electronMock.serve!({ url });
      return response.status === 200 ? response.text() : response.status;
    };
    const file = (root: string) => pathToFileURL(path.join(root, 'attachments', 'p.png')).toString();

    expect(await served('wrriter-vault:///attachments/p.png?vault=a')).toBe(file(vaultA));
    // The list thumbnails use two slashes
    expect(await served('wrriter-vault://attachments/p.png?vault=a')).toBe(file(vaultA));
    expect(await served('wrriter-vault:///attachments/p.png')).toBe(file(vaultB));
    expect(await served('wrriter-vault:///attachments/p.png?vault=gone')).toBe(404);
  });

  it('63: the vault in an address is not taken as part of the file name', () => {
    setAssetVault('a b');
    const address = `wrriter-vault:///attachments/p.png${assetVaultQuery()}`;
    expect(canonicalizeAttachmentPath('Note.md', address)).toBe('attachments/p.png');
    setAssetVault(null);
    expect(assetVaultQuery()).toBe('');
  });
});

describe('51: Open in main window', () => {
  const deps = (over: Partial<OpenFromCaptureDeps> = {}) => ({
    activeVaultId: vi.fn(async () => 'a' as string | null),
    switchVault: vi.fn(async () => ({ ok: true }) as { ok: boolean } | null),
    canRead: vi.fn(async () => true),
    open: vi.fn(),
    onNotice: vi.fn(),
    ...over
  });

  it('opens a note of the vault on screen', async () => {
    const d = deps();
    await openFromCapture({ path: 'Inbox/Idea.md', vaultId: 'a' }, d);
    expect(d.switchVault).not.toHaveBeenCalled();
    expect(d.open).toHaveBeenCalledWith('Inbox/Idea.md');
  });

  it('changes to the vault of the note, whose tabs then show it', async () => {
    const d = deps();
    await openFromCapture({ path: 'Inbox/Idea.md', vaultId: 'b' }, d);
    expect(d.switchVault).toHaveBeenCalledWith('b');
    expect(d.open).not.toHaveBeenCalled();
    expect(d.onNotice).not.toHaveBeenCalled();
  });

  it.each([
    ['stayed because of an unsaved note', null],
    ['could not be opened', { ok: false }]
  ])('says so when the other vault %s', async (_what, result) => {
    const d = deps({ switchVault: vi.fn(async () => result) });
    await openFromCapture({ path: 'Inbox/Idea.md', vaultId: 'b' }, d);
    expect(d.open).not.toHaveBeenCalled();
    expect(d.canRead).not.toHaveBeenCalled();
    expect(d.onNotice).toHaveBeenCalledWith(expect.stringContaining('"Idea"'));
  });

  it('says so, and opens no empty note, when the file cannot be read', async () => {
    const d = deps({ canRead: vi.fn(async () => false) });
    await openFromCapture({ path: 'Inbox/Idea.md', vaultId: 'a' }, d);
    expect(d.open).not.toHaveBeenCalled();
    expect(d.onNotice).toHaveBeenCalledWith('"Idea" could not be read, so it was not opened.');
  });

  it('keeps the capture window informed when the move fails', async () => {
    const onNotice = vi.fn();
    const moved = await openCaptureInMainWindow({
      flush: async () => true,
      getPath: () => 'Inbox/Idea.md',
      open: async () => ({ ok: false }),
      onNotice
    });
    expect(moved).toBe(false);
    expect(onNotice).toHaveBeenCalled();
  });
});
