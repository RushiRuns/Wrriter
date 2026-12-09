import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { VaultService } from '../../src/main/services/vault-service';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { WatcherAdapter } from '../../src/main/services/watcher-adapter';
import { runVaultChange, type VaultChangeSteps } from '../../src/renderer/windows/main/vault-change';

vi.mock('electron', () => ({ dialog: {}, shell: {} }));
const subscribe = vi.hoisted(() => vi.fn(async () => ({ unsubscribe: async () => {} })));
vi.mock('@parcel/watcher', () => ({ subscribe }));

/**
 * Bug 3: tabs left open through a change of vault were saved into the other vault.
 * Bug 52: locating the open vault had no effect until the app was started again.
 * Bug 53: opening a copy of a vault took over the original's place in the list.
 */

describe('A change of vault saves this vault first (bug 3)', () => {
  let log: string[];
  const steps = (saved: boolean): VaultChangeSteps => ({
    leave: async () => {
      log.push('leave');
      return saved;
    },
    stay: () => log.push('stay'),
    reload: async () => {
      log.push('reload');
    },
    keepEditing: async () => {
      log.push('keepEditing');
    }
  });
  const change = (ok: boolean) => async () => {
    log.push('change');
    return { ok };
  };

  beforeEach(() => {
    log = [];
  });

  it('saves, changes, then starts the editor again', async () => {
    expect(await runVaultChange(steps(true), change(true))).toEqual({ ok: true });
    expect(log).toEqual(['leave', 'change', 'reload']);
  });

  it('does not change the vault while a note is unsaved', async () => {
    expect(await runVaultChange(steps(false), change(true))).toBeNull();
    expect(log).toEqual(['leave', 'stay']);
  });

  it('keeps the editor when the change is refused or fails', async () => {
    await runVaultChange(steps(true), change(false));
    expect(log).toEqual(['leave', 'change', 'stay']);

    log = [];
    await expect(
      runVaultChange(steps(true), async () => {
        throw new Error('no');
      })
    ).rejects.toThrow('no');
    expect(log).toEqual(['leave', 'stay']);

    log = [];
    const leaving = { ...steps(true), leave: async () => Promise.reject(new Error('rename')) };
    await expect(runVaultChange(leaving, change(true))).rejects.toThrow('rename');
    expect(log).toEqual(['stay']);
  });

  it('finds the open vault again with its unsaved text still in the editor', async () => {
    await runVaultChange(steps(false), change(true), true);
    expect(log).toEqual(['leave', 'change', 'stay', 'keepEditing']);
  });

  it('is what the vault menu and the editor use', () => {
    const read = (file: string) =>
      fs.readFileSync(path.join(__dirname, '../../src/renderer', file), 'utf8');
    const menu = read('components/VaultMenu.tsx');
    // No change of vault is asked for outside onChangeVault
    expect(menu).not.toMatch(/await (window\.wrriter\.vault|api)\.(switch|open|create)\(/);
    expect(menu.match(/onChangeVault\(/g)).toHaveLength(5);
    const editor = read('editor/EditorHost.tsx');
    expect(editor).toContain('addEventListener(LEAVE_VAULT_EVENT');
    expect(editor).toContain('addEventListener(STAY_IN_VAULT_EVENT');
    expect(read('windows/main/MainWindow.tsx')).toContain('key={editorKey}');
  });
});

describe('Watching the vault that was changed to', () => {
  it.runIf(process.platform === 'win32')('names the Windows backend, so no program is run to look for another', async () => {
    const watcher = new WatcherAdapter(os.tmpdir(), new SafeWriter(), { onEvents: () => {}, onRescanNeeded: () => {} });
    await watcher.start();
    expect(subscribe).toHaveBeenCalledWith(os.tmpdir(), expect.any(Function), expect.objectContaining({ backend: 'windows' }));
    await watcher.stop();
  });
});

describe('The vault list (bugs 52 and 53)', () => {
  let root: string;
  let store: AppDataStore;
  let changed: ReturnType<typeof vi.fn>;
  let service: VaultService;

  beforeEach(async () => {
    root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-vaults-'));
    store = new AppDataStore(path.join(root, 'appdata'), new SafeWriter());
    changed = vi.fn();
    service = new VaultService({ appDataStore: store, onActiveVaultChanged: changed });
  });

  afterEach(async () => {
    await fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
  });

  const make = async (name: string) => {
    const dir = path.join(root, name);
    await fs.promises.mkdir(dir, { recursive: true });
    return dir;
  };
  const open = async (dir: string) => {
    const res = await service.openVault({ path: dir });
    if (!res.ok) throw new Error(JSON.stringify(res.error));
    return res.value.vaultId;
  };
  const idIn = async (dir: string) =>
    JSON.parse(await fs.promises.readFile(path.join(dir, '.wrriter', 'vault.json'), 'utf8')).vaultId;
  const listed = async () => (await store.getVaults()).map((v) => [v.id, v.path]);

  it('moves the open vault at once when it is located', async () => {
    const before = await make('before');
    const id = await open(before);
    const after = path.join(root, 'after');
    await fs.promises.rename(before, after);
    changed.mockClear();

    expect((await service.locateVault({ vaultId: id, newPath: after })).ok).toBe(true);

    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed.mock.calls[0]![0]).toMatchObject({ id, path: after });
  });

  it('leaves the open vault alone when another one is located', async () => {
    const one = await make('one');
    const first = await open(one);
    await open(await make('two'));
    const moved = path.join(root, 'moved');
    await fs.promises.rename(one, moved);
    changed.mockClear();

    await service.locateVault({ vaultId: first, newPath: moved });

    expect(changed).not.toHaveBeenCalled();
  });

  it('gives a copy of a vault its own id and keeps the original', async () => {
    const original = await make('original');
    const id = await open(original);
    const copy = path.join(root, 'copy');
    await fs.promises.cp(original, copy, { recursive: true });

    const copyId = await open(copy);

    expect(copyId).not.toBe(id);
    expect(await idIn(copy)).toBe(copyId);
    expect(await idIn(original)).toBe(id);
    expect(await listed()).toEqual([
      [id, original],
      [copyId, copy]
    ]);
  });

  it('keeps the entry of a vault that was moved', async () => {
    const before = await make('before');
    const id = await open(before);
    const after = path.join(root, 'after');
    await fs.promises.rename(before, after);
    // Something else has since been put where it was
    await make('before');

    expect(await open(after)).toBe(id);
    expect(await listed()).toEqual([[id, after]]);
  });

  it('does not take a second path to the same folder for a copy', async () => {
    const real = await make('real');
    const id = await open(real);
    const link = path.join(root, 'link');
    await fs.promises.symlink(real, link, 'junction');

    expect(await open(link)).toBe(id);
    expect(await idIn(real)).toBe(id);
  });
});
