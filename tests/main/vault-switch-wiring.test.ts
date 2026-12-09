import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';

/**
 * Regression test for "Switching or opening a vault may not reach the main process".
 *
 * It loads the real production entry point (src/main/index.ts) with only Electron and the
 * window/lifecycle classes replaced, then opens and switches vaults through the real
 * VaultService that index.ts builds. The vault change must reach WindowService.
 */

const tmpRoot = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const nodeOs = require('os') as typeof import('os');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const nodePath = require('path') as typeof import('path');
  return nodePath.join(nodeOs.tmpdir(), `wrriter-vault-wiring-${Date.now()}-${Math.random().toString(36).slice(2)}`);
});

const captured = vi.hoisted(() => ({
  windowServiceOptions: null as any,
  linkServiceOptions: null as any,
  watcherCallbacks: null as any,
  handleActiveVaultChanged: vi.fn(async (_vault: unknown) => {}),
  broadcastNotesChanged: vi.fn((_files: string[]) => {}),
  broadcastFoldersChanged: vi.fn(() => {})
}));

vi.mock('electron', () => ({
  app: {
    quit: vi.fn(),
    getPath: vi.fn(() => tmpRoot),
    setAppUserModelId: vi.fn(),
    requestSingleInstanceLock: vi.fn(() => true),
    whenReady: vi.fn(() => new Promise(() => {})),
    on: vi.fn()
  },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
  BrowserWindow: class {},
  nativeTheme: { shouldUseDarkColors: false }
}));

vi.mock('../../src/main/services/window-service', () => ({
  WindowService: class {
    constructor(options: unknown) {
      captured.windowServiceOptions = options;
    }
    handleActiveVaultChanged = captured.handleActiveVaultChanged;
    broadcastNotesChanged = captured.broadcastNotesChanged;
    broadcastFoldersChanged = captured.broadcastFoldersChanged;
    setOnSaveSettings() {}
    setGetHotkeyStatus() {}
  }
}));

vi.mock('../../src/main/services/watcher-adapter', async (importOriginal) => ({
  // The real affectsFolderTree is used, so what is tested here is the real decision
  ...(await importOriginal<typeof import('../../src/main/services/watcher-adapter')>()),
  WatcherAdapter: class {
    start = vi.fn();
    stop = vi.fn();
    constructor(_vaultPath: string, _safeWriter: unknown, callbacks: unknown) {
      captured.watcherCallbacks = callbacks;
    }
  }
}));

vi.mock('../../src/main/services/link-service', () => ({
  LinkService: class {
    constructor(options: unknown) {
      captured.linkServiceOptions = options;
    }
  }
}));

vi.mock('../../src/main/services/capture-service', () => ({
  CaptureService: class {
    openQuickCapture = vi.fn();
    getQuickCaptureWindow = vi.fn(() => null);
    getPopOutWindows = vi.fn(() => []);
    setMainWindowOpener = vi.fn();
    refreshReadyWindow = vi.fn(async () => {});
    setAppState = vi.fn();
  }
}));

vi.mock('../../src/main/app/app-lifecycle', () => ({
  AppLifecycle: class {
    initialize = vi.fn();
    openMainWindow = vi.fn();
    handleSaveSettings = vi.fn();
    getHotkeyStatus = vi.fn();
    shouldKeepRunningInBackground = vi.fn(() => true);
  }
}));

vi.mock('../../src/main/services/index-client', () => ({
  IndexClient: class {
    notesBatchChanged = vi.fn();
    foldersChanged = vi.fn();
    reindex = vi.fn();
    start = vi.fn();
    close = vi.fn();
  }
}));

vi.mock('../../src/main/ipc/router', () => ({
  IpcRouter: class {
    register = vi.fn();
    initialize = vi.fn();
  }
}));

vi.mock('../../src/main/platform/vault-protocol', () => ({
  registerVaultProtocolPrivileges: vi.fn(),
  setupVaultProtocolHandler: vi.fn()
}));

vi.mock('../../src/main/platform/single-instance', () => ({
  SingleInstanceAdapter: class {
    requestLock = vi.fn(() => true);
  }
}));

describe('Opening or switching a vault reaches the main process (production wiring)', () => {
  let vaultService: {
    openVault(args: { path: string }): Promise<any>;
    switchVault(args: { vaultId: string }): Promise<any>;
  };
  const vaultA = path.join(tmpRoot, 'VaultA');
  const vaultB = path.join(tmpRoot, 'VaultB');

  beforeAll(async () => {
    await fs.promises.mkdir(vaultA, { recursive: true });
    await fs.promises.mkdir(vaultB, { recursive: true });
    await import('../../src/main/index');
    vaultService = captured.windowServiceOptions.vaultService;
  });

  afterAll(async () => {
    await fs.promises.rm(tmpRoot, { recursive: true, force: true }).catch(() => {});
  });

  it('tells WindowService about the vault after first-run "Open folder"', async () => {
    captured.handleActiveVaultChanged.mockClear();

    const res = await vaultService.openVault({ path: vaultA });

    expect(res.ok).toBe(true);
    expect(captured.handleActiveVaultChanged).toHaveBeenCalledTimes(1);
    const passed = captured.handleActiveVaultChanged.mock.calls[0]?.[0] as { id: string; path: string };
    expect(passed.id).toBe(res.value.vaultId);
    expect(path.resolve(passed.path)).toBe(path.resolve(vaultA));
  });

  it('sends notes rewritten by link jobs to WindowService so open windows refresh them', () => {
    expect(typeof captured.linkServiceOptions.onNotesRewritten).toBe('function');

    captured.linkServiceOptions.onNotesRewritten(['a.md', 'b/c.md']);

    expect(captured.broadcastNotesChanged).toHaveBeenCalledWith(['a.md', 'b/c.md']);
  });

  it('sends file watcher events for notes to the open windows, not only to the index', () => {
    captured.broadcastNotesChanged.mockClear();
    captured.windowServiceOptions.watcherFactory(vaultA);
    const { onEvents } = captured.watcherCallbacks;

    onEvents([
      { type: 'update', path: 'Work/Plan.md' },
      { type: 'create', path: 'attachments/pic.png' },
      { type: 'delete', path: 'Old.md' }
    ]);

    // only notes, and only what a window needs to refresh
    expect(captured.broadcastNotesChanged).toHaveBeenCalledTimes(1);
    expect(captured.broadcastNotesChanged).toHaveBeenCalledWith(['Work/Plan.md', 'Old.md']);
  });

  it('keeps one message small when thousands of notes arrive at once', () => {
    captured.broadcastNotesChanged.mockClear();
    captured.windowServiceOptions.watcherFactory(vaultA);
    const { onEvents } = captured.watcherCallbacks;

    onEvents(Array.from({ length: 5000 }, (_, i) => ({ type: 'create', path: `n${i}.md` })));

    const sent = captured.broadcastNotesChanged.mock.calls[0]?.[0] as string[];
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.length).toBeLessThanOrEqual(200);
  });

  it('does not message the windows for events that are not notes', () => {
    captured.broadcastNotesChanged.mockClear();
    captured.windowServiceOptions.watcherFactory(vaultA);

    captured.watcherCallbacks.onEvents([{ type: 'create', path: 'attachments/pic.png' }]);

    expect(captured.broadcastNotesChanged).not.toHaveBeenCalled();
  });

  it('tells the windows to read the folders again when a folder may have been made or removed', () => {
    captured.broadcastFoldersChanged.mockClear();
    captured.windowServiceOptions.watcherFactory(vaultA);

    captured.watcherCallbacks.onEvents([
      { type: 'update', path: 'Work/Plan.md' },
      { type: 'create', path: 'Brand new folder' }
    ]);

    expect(captured.broadcastFoldersChanged).toHaveBeenCalledTimes(1);
  });

  it('does not tell the windows about folders for notes, or for the attachments and dot folders', () => {
    captured.broadcastFoldersChanged.mockClear();
    captured.windowServiceOptions.watcherFactory(vaultA);

    captured.watcherCallbacks.onEvents([
      { type: 'update', path: 'Work/Plan.md' },
      { type: 'create', path: 'attachments/pic.png' },
      { type: 'create', path: '.stfolder/x' }
    ]);

    expect(captured.broadcastFoldersChanged).not.toHaveBeenCalled();
  });

  it('tells WindowService about the new vault when switching vaults', async () => {
    const opened = await vaultService.openVault({ path: vaultB });
    expect(opened.ok).toBe(true);
    const listed = await (vaultService as any).listVaults();
    const vaultAInfo = listed.value.find((v: { path: string }) => path.resolve(v.path) === path.resolve(vaultA));
    expect(vaultAInfo).toBeTruthy();

    captured.handleActiveVaultChanged.mockClear();
    const res = await vaultService.switchVault({ vaultId: vaultAInfo.id });

    expect(res.ok).toBe(true);
    expect(captured.handleActiveVaultChanged).toHaveBeenCalledTimes(1);
    const passed = captured.handleActiveVaultChanged.mock.calls[0]?.[0] as { id: string };
    expect(passed.id).toBe(vaultAInfo.id);
  });
});
