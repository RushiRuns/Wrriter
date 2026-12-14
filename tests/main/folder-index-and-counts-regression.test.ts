import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { IndexDb } from '../../src/workers/index/db';
import { TitleList } from '../../src/workers/index/titles';
import { Indexer } from '../../src/workers/index/indexer';
import { IndexWorkerCore, type IndexWorkerOutgoingMessage } from '../../src/workers/index';
import { folderPathsIn, type WatcherEvent } from '../../src/main/services/watcher-adapter';
import { FolderService } from '../../src/main/services/folder-service';
import { LinkService } from '../../src/main/services/link-service';
import { JobService } from '../../src/main/services/job-service';
import { JobsStore } from '../../src/main/store/jobs-store';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { WindowService } from '../../src/main/services/window-service';
import {
  applyFolderCounts,
  deleteFolderQuestion,
  totalNotesOf
} from '../../src/shared/domain/folder-counts';
import { ok } from '../../src/shared/result';

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '.'), on: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { shouldUseDarkColors: false }
}));

vi.mock('../../src/main/platform/recycle-bin', () => ({
  sendToRecycleBin: async (target: string) => {
    await fs.promises.rm(target, { recursive: true, force: true });
    return { ok: true, value: undefined };
  }
}));

/**
 * Bug 27: the index kept the notes of a folder that was renamed, moved or deleted.
 * Bug 64: the delete folder dialog left out the notes in subfolders.
 */

let root: string;
let vault: string;

beforeEach(async () => {
  root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-folders-'));
  vault = path.join(root, 'vault');
  await fs.promises.mkdir(vault, { recursive: true });
});

afterEach(async () => {
  await fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
});

const write = async (rel: string, text = `# ${path.basename(rel, '.md')}\n`) => {
  const full = path.join(vault, rel);
  await fs.promises.mkdir(path.dirname(full), { recursive: true });
  await fs.promises.writeFile(full, text, 'utf8');
};
const rename = (from: string, to: string) =>
  fs.promises.rename(path.join(vault, from), path.join(vault, to));
const remove = (rel: string) => fs.promises.rm(path.join(vault, rel), { recursive: true, force: true });

describe('The index follows a folder that changes (bug 27)', () => {
  let db: IndexDb;
  let titles: TitleList;
  let indexer: Indexer;

  beforeEach(() => {
    db = new IndexDb(path.join(root, 'index.sqlite'));
    titles = new TitleList();
    indexer = new Indexer(vault, db, titles);
  });

  afterEach(() => db.close());

  const indexed = () => db.getAllFileStats().map((s) => s.path).sort();
  const titled = () => titles.getAll().map((t) => t.path).sort();

  it('drops the old paths and adds the new ones after a rename', async () => {
    await write('Old/a.md');
    await write('Old/Sub/b.md');
    await write('Other/c.md');
    await indexer.scanAndIndex();

    await rename('Old', 'New');
    await indexer.refreshFolders(['Old', 'New']);

    expect(indexed()).toEqual(['New/Sub/b.md', 'New/a.md', 'Other/c.md']);
    expect(titled()).toEqual(indexed());
    expect(db.getFolderCounts().map((c) => c.folder).sort()).toEqual(['New', 'New/Sub', 'Other']);
  });

  it('drops every note of a deleted folder', async () => {
    await write('Gone/a.md');
    await write('Gone/Sub/b.md');
    await write('keep.md');
    await indexer.scanAndIndex();

    await remove('Gone');
    await indexer.refreshFolders(['Gone']);

    expect(indexed()).toEqual(['keep.md']);
    expect(titled()).toEqual(['keep.md']);
  });

  it('follows a rename that only changes capitals', async () => {
    await write('work/a.md');
    await indexer.scanAndIndex();

    await rename('work', 'Work');
    await indexer.refreshFolders(['work', 'Work']);

    expect(indexed()).toEqual(['Work/a.md']);
    expect(titled()).toEqual(['Work/a.md']);
  });

  it('leaves folders whose names only look alike', async () => {
    await write('a_1/n.md');
    await write('ab1/n.md');
    await write('A_1x/n.md');
    await write('a_1.md');
    await indexer.scanAndIndex();

    await remove('a_1');
    await indexer.refreshFolders(['a_1']);

    expect(indexed()).toEqual(['A_1x/n.md', 'a_1.md', 'ab1/n.md']);
  });

  it('adds a folder that arrives with notes, leaving out what a scan leaves out', async () => {
    await indexer.scanAndIndex();
    await write('In/a.md');
    await write('In/.hidden/b.md');
    await write('In/attachments/c.md');
    await write('In/picture.png', 'png');

    await indexer.refreshFolders(['In', 'In/picture.png']);

    expect(indexed()).toEqual(['In/a.md']);
  });

  it('is told through the worker', async () => {
    await write('Old/a.md');
    const replies = new Map<string, unknown>();
    const core = new IndexWorkerCore((msg: IndexWorkerOutgoingMessage) => {
      if ('id' in msg) replies.set(msg.id, msg.ok ? msg.data : msg.error);
    });
    await core.handleMessage({
      id: '1',
      type: 'init',
      payload: { vaultId: 'v', vaultRoot: vault, appDataDir: path.join(root, 'appdata') }
    });
    await core.handleMessage({ id: '2', type: 'reindex' });
    await rename('Old', 'New');

    await core.handleMessage({ id: '3', type: 'foldersChanged', payload: { folders: ['Old', 'New'] } });
    await core.handleMessage({ id: '4', type: 'query.getTitleList' });
    await core.handleMessage({ id: '5', type: 'close' });

    expect((replies.get('4') as { path: string }[]).map((t) => t.path)).toEqual(['New/a.md']);
  });

  it('is told when Wrriter renames a folder', async () => {
    await write('Old/a.md');
    const index = {
      foldersChanged: vi.fn(async () => ok(undefined)),
      notesBatchChanged: vi.fn(async () => ok(undefined)),
      whileNotReading: <T>(action: () => Promise<T>) => action()
    };
    const jobs = new JobService(new JobsStore(path.join(root, 'appdata')));
    const links = new LinkService({ jobService: jobs, indexClient: index as any });

    await links.renameFolderWithLinks('v1', vault, 'Old', 'New');
    await jobs.whenIdle();

    expect(index.foldersChanged).toHaveBeenCalledWith(['Old', 'New']);
  });

  it('is told when Wrriter deletes a folder', async () => {
    await write('Gone/a.md');
    const handlers = new Map<string, (args: any) => Promise<unknown>>();
    const index = { foldersChanged: vi.fn(async () => ok(undefined)), onChanged: vi.fn() };
    const service = new WindowService({
      appDataStore: new AppDataStore(path.join(root, 'appdata'), new SafeWriter()),
      ipcRouter: { register: (channel: string, handler: any) => handlers.set(channel, handler) } as any,
      indexClient: index as any
    });
    (service as any).activeVault = { id: 'v', name: 'V', path: vault, createdAt: 0, lastOpenedAt: 0 };

    expect(handlers.has('folder.delete')).toBe(true);
    await handlers.get('folder.delete')!({ path: 'Gone' });

    expect(index.foldersChanged).toHaveBeenCalledWith(['Gone']);
  });

  it('is told of the folders the watcher names', () => {
    const events: WatcherEvent[] = [
      { type: 'delete', path: 'Work' },
      { type: 'create', path: 'Projects' },
      { type: 'create', path: 'Projects/a.md' },
      { type: 'update', path: 'Other' },
      { type: 'create', path: '.git/x' }
    ];
    expect(folderPathsIn(events)).toEqual(['Work', 'Projects']);
  });
});

describe('The delete folder dialog counts subfolders (bug 64)', () => {
  it('counts the notes of a folder that only holds a subfolder', async () => {
    await write('Top/Sub/one.md');
    await write('Top/Sub/two.md');
    const listed = await new FolderService().listFolders(vault);
    if (!listed.ok) throw new Error('could not list');

    // The tree then takes its counts from the index, which counts a folder's own notes only
    const onScreen = applyFolderCounts(listed.value, [{ folder: 'Top/Sub', count: 2 }]);
    expect(onScreen[0]?.noteCount).toBe(0);

    expect(totalNotesOf(listed.value, 'Top')).toBe(2);
    expect(totalNotesOf(listed.value, 'Top/Sub')).toBe(2);
    expect(totalNotesOf(listed.value, 'Nope')).toBeUndefined();
  });

  it('asks with the right number', () => {
    expect(deleteFolderQuestion('Top', 2)).toBe(
      'Delete folder "Top" and its 2 notes? This will send them to the Recycle Bin.'
    );
    expect(deleteFolderQuestion('Top', 1)).toContain('its 1 note?');
    expect(deleteFolderQuestion('Top', undefined)).toContain('and the notes in it?');
  });
});
