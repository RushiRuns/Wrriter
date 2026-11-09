import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { VaultReader } from '../../src/main/services/vault-reader';
import { WindowService } from '../../src/main/services/window-service';

/**
 * Regression tests for "Back and forward history is lost on restart".
 *
 * The history of each tab is saved with the open tabs in the per-vault first-paint file, and the
 * startup state hands it back. Every place that rewrites that file must keep it.
 */

const HISTORIES = {
  'Notes/B.md': { stack: ['Notes/A.md', 'Notes/B.md', 'Notes/C.md'], index: 1 }
};

describe('Tab history is saved and comes back', () => {
  let tmpAppData: string;
  let tmpVault: string;
  let appDataStore: AppDataStore;
  let handlers: Map<string, Function>;

  beforeEach(async () => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    tmpAppData = path.join(os.tmpdir(), `wrriter-test-tabhist-appdata-${id}`);
    tmpVault = path.join(os.tmpdir(), `wrriter-test-tabhist-vault-${id}`);
    await fs.promises.mkdir(tmpAppData, { recursive: true });
    await fs.promises.mkdir(tmpVault, { recursive: true });
    appDataStore = new AppDataStore(tmpAppData, new SafeWriter());
    await appDataStore.saveVaults([{ id: 'vault-1', name: 'Work', path: tmpVault, createdAt: 100, lastOpenedAt: 500 }]);

    handlers = new Map();
    const router = { register: vi.fn((channel: string, handler: Function) => handlers.set(channel, handler)) };
    new WindowService({
      appDataStore,
      ipcRouter: router as any,
      vaultReader: new VaultReader(),
      watcherFactory: () => ({ start: vi.fn().mockResolvedValue(undefined), stop: vi.fn().mockResolvedValue(undefined) })
    });
  });

  afterEach(async () => {
    await fs.promises.rm(tmpAppData, { recursive: true, force: true }).catch(() => {});
    await fs.promises.rm(tmpVault, { recursive: true, force: true }).catch(() => {});
  });

  it('window.setOpenTabs saves the histories with the tabs', async () => {
    await handlers.get('app.getStartupState')!({});

    const res = await handlers.get('window.setOpenTabs')!({
      openTabs: ['Notes/B.md'],
      activeTabPath: 'Notes/B.md',
      tabHistories: HISTORIES
    });
    expect(res.ok).toBe(true);
    await new Promise((r) => setTimeout(r, 100));

    const saved = await appDataStore.getFirstPaintState('vault-1');
    expect(saved?.tabHistories).toEqual(HISTORIES);
  });

  it('the startup state returns the saved histories', async () => {
    await appDataStore.saveFirstPaintState('vault-1', {
      openTabs: ['Notes/B.md'],
      activeTabPath: 'Notes/B.md',
      firstPageNotes: [],
      tabHistories: HISTORIES
    });

    const res = await handlers.get('app.getStartupState')!({});

    expect(res.value.tabHistories).toEqual(HISTORIES);
  });

  it('the startup state of an older file with no histories still works', async () => {
    await appDataStore.saveFirstPaintState('vault-1', {
      openTabs: ['Notes/B.md'],
      activeTabPath: 'Notes/B.md',
      firstPageNotes: []
    });

    const res = await handlers.get('app.getStartupState')!({});

    expect(res.ok).toBe(true);
    expect(res.value.openTabs).toEqual(['Notes/B.md']);
    expect(res.value.tabHistories).toBeUndefined();
  });

  it('the idle sync of the note list keeps the histories', async () => {
    await fs.promises.writeFile(path.join(tmpVault, 'Note1.md'), 'First note');
    await appDataStore.saveFirstPaintState('vault-1', {
      openTabs: ['Notes/B.md'],
      activeTabPath: 'Notes/B.md',
      firstPageNotes: [],
      tabHistories: HISTORIES
    });

    await handlers.get('app.getStartupState')!({});
    await handlers.get('window.firstPaintComplete')!({});
    await new Promise((r) => setTimeout(r, 150));

    const saved = await appDataStore.getFirstPaintState('vault-1');
    expect(saved?.firstPageNotes.length).toBe(1);
    expect(saved?.tabHistories).toEqual(HISTORIES);
  });
});
