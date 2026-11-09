import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { WindowService } from '../../src/main/services/window-service';

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => os.tmpdir()), on: vi.fn() },
  BrowserWindow: class {},
  nativeTheme: { shouldUseDarkColors: false }
}));

/**
 * Regression test for the second half of "Switching or opening a vault may not reach the main
 * process": the old watcher is not switched. The watcher that idle work starts after the
 * first paint was never remembered, so a vault change had nothing to stop and the old vault
 * kept being watched.
 */
describe('A vault change stops the watcher that idle work started', () => {
  let tmpDir: string;
  let vaultOne: string;
  let vaultTwo: string;
  let appDataStore: AppDataStore;

  const makeVault = (id: string, dir: string) => ({
    id,
    name: id,
    path: dir,
    createdAt: Date.now(),
    lastOpenedAt: Date.now()
  });

  beforeEach(async () => {
    tmpDir = path.join(os.tmpdir(), `wrriter-idle-watcher-${Date.now()}-${Math.random().toString(36).slice(2)}`);
    vaultOne = path.join(tmpDir, 'One');
    vaultTwo = path.join(tmpDir, 'Two');
    await fs.promises.mkdir(vaultOne, { recursive: true });
    await fs.promises.mkdir(vaultTwo, { recursive: true });
    appDataStore = new AppDataStore(tmpDir, new SafeWriter());
  });

  afterEach(async () => {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  });

  it('stops the idle-work watcher of the old vault and watches only the new vault', async () => {
    const watchers: Array<{ path: string; running: boolean; start: any; stop: any }> = [];
    const watcherFactory = (vaultPath: string) => {
      const w = {
        path: vaultPath,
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

    const windowService = new WindowService({
      appDataStore,
      ipcRouter: { register: vi.fn() } as any,
      watcherFactory
    });

    // The window was created with vault one active, then idle work starts after first paint
    (windowService as any).activeVault = makeVault('one', vaultOne);
    windowService.triggerIdleWork();
    await vi.waitFor(() => expect(watchers.length).toBe(1));
    await vi.waitFor(() => expect(watchers[0]!.start).toHaveBeenCalled());
    expect(watchers[0]!.running).toBe(true);

    // The user switches to vault two
    await windowService.handleActiveVaultChanged(makeVault('two', vaultTwo));

    expect(watchers[0]!.stop).toHaveBeenCalled();
    expect(watchers[0]!.running).toBe(false);
    const running = watchers.filter((w) => w.running);
    expect(running).toHaveLength(1);
    expect(path.resolve(running[0]!.path)).toBe(path.resolve(vaultTwo));
  });
});
