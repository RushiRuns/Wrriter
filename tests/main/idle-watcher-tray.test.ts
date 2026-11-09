import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { WindowService } from '../../src/main/services/window-service';

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => os.tmpdir()), on: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { shouldUseDarkColors: false }
}));

/**
 * Regression tests for "A file watcher leaks, and 'nothing runs while idle in the tray' is not true".
 *
 * Idle work starts the file watcher after the first paint. Closing the window to the tray must stop
 * it, and reopening the window must not leave a second one running.
 */

describe('The file watcher follows the tray', () => {
  let tmpDir: string;
  let vault: string;

  const knownVault = (dir: string) => ({
    id: 'v1',
    name: 'Vault',
    path: dir,
    createdAt: Date.now(),
    lastOpenedAt: Date.now()
  });

  beforeEach(async () => {
    tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-tray-'));
    vault = path.join(tmpDir, 'Vault');
    await fs.promises.mkdir(vault, { recursive: true });
  });

  afterEach(async () => {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  const makeWatchers = () => {
    const watchers: Array<{ running: boolean; start: any; stop: any }> = [];
    const factory = () => {
      const w = {
        running: false,
        start: vi.fn(async () => {
          w.running = true;
        }),
        stop: vi.fn(async () => {
          w.running = false;
        })
      };
      watchers.push(w);
      return w;
    };
    return { watchers, factory, running: () => watchers.filter((w) => w.running) };
  };

  const service = (extra: Record<string, unknown>) => {
    const s = new WindowService({
      appDataStore: new AppDataStore(tmpDir, new SafeWriter()),
      ipcRouter: { register: vi.fn() } as any,
      ...extra
    } as any);
    (s as any).activeVault = knownVault(vault);
    return s;
  };

  it('closing to the tray stops the watcher idle work started, and reopening starts exactly one', async () => {
    const { watchers, factory, running } = makeWatchers();
    const windowService = service({ watcherFactory: factory });

    windowService.triggerIdleWork();
    await vi.waitFor(() => expect(running()).toHaveLength(1));

    await windowService.pauseForTrayIdle(false);
    expect(running()).toHaveLength(0);

    // The window is rebuilt from the tray and paints again
    windowService.triggerIdleWork();
    await vi.waitFor(() => expect(watchers).toHaveLength(2));
    await vi.waitFor(() => expect(running()).toHaveLength(1));

    // and again, several times: never more than one watcher at once
    for (let i = 0; i < 3; i++) {
      await windowService.pauseForTrayIdle(false);
      windowService.triggerIdleWork();
      await vi.waitFor(() => expect(running()).toHaveLength(1));
    }
    expect(running()).toHaveLength(1);
  });

  it('a watcher is not started after the window was closed to the tray while idle work was starting', async () => {
    const { watchers, factory, running } = makeWatchers();
    let releaseIndex!: () => void;
    const indexStarted = new Promise<void>((resolve) => (releaseIndex = resolve));
    let indexStartCalled = false;
    const indexClient = {
      start: vi.fn(async () => {
        indexStartCalled = true;
        await indexStarted;
      }),
      close: vi.fn(async () => {})
    };
    const windowService = service({ watcherFactory: factory, indexClient });

    windowService.triggerIdleWork();
    await vi.waitFor(() => expect(indexStartCalled).toBe(true));

    // The window is closed to the tray before the index worker has finished starting
    await windowService.pauseForTrayIdle(false);
    releaseIndex();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(watchers).toHaveLength(0);
    expect(running()).toHaveLength(0);
  });

  it('the watcher adapter path is stopped by the tray as well', async () => {
    const adapter = {
      running: false,
      start: vi.fn(async () => {
        adapter.running = true;
      }),
      stop: vi.fn(async () => {
        adapter.running = false;
      })
    };
    const windowService = service({ watcherAdapter: adapter });

    windowService.triggerIdleWork();
    await vi.waitFor(() => expect(adapter.running).toBe(true));

    await windowService.pauseForTrayIdle(false);

    expect(adapter.stop).toHaveBeenCalled();
    expect(adapter.running).toBe(false);
  });
});
