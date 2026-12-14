import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { IndexDb } from '../../src/workers/index/db';
import { TitleList } from '../../src/workers/index/titles';
import { Indexer } from '../../src/workers/index/indexer';
import { IndexClient } from '../../src/main/services/index-client';
import { LinkService } from '../../src/main/services/link-service';
import { JobService } from '../../src/main/services/job-service';
import { JobsStore } from '../../src/main/store/jobs-store';

/** A folder move asked for while the index was still reading the folder was refused by Windows */

let root: string;
let vault: string;
const names = Array.from({ length: 200 }, (_, i) => `Work/note-${i}.md`);

beforeEach(async () => {
  root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-hold-'));
  vault = path.join(root, 'vault');
  await fs.promises.mkdir(path.join(vault, 'Work'), { recursive: true });
  await Promise.all(names.map((n) => fs.promises.writeFile(path.join(vault, n), 'Some words\n'.repeat(200))));
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
});

describe('the index lets go of the files while a folder is renamed', () => {
  let db: IndexDb;
  let indexer: Indexer;

  beforeEach(() => {
    db = new IndexDb(path.join(root, 'index.sqlite'));
    indexer = new Indexer(vault, db, new TitleList());
  });

  afterEach(() => db.close());

  /** Counts the files being read, and those read so far */
  const watchReads = () => {
    const reads = { open: 0, begun: 0 };
    const readFile = fs.promises.readFile.bind(fs.promises);
    vi.spyOn(fs.promises, 'readFile').mockImplementation((async (...args: Parameters<typeof readFile>) => {
      reads.open++;
      reads.begun++;
      try {
        return await readFile(...args);
      } finally {
        reads.open--;
      }
    }) as typeof fs.promises.readFile);
    return reads;
  };

  it('closes every file, reads no more, and the folder can be renamed at the first try', async () => {
    const reads = watchReads();
    const indexing = indexer.indexFiles(names);

    await indexer.holdReading();

    expect(reads.open).toBe(0);
    const begun = reads.begun;
    expect(begun).toBeLessThan(names.length);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(reads.begun).toBe(begun);
    await fs.promises.rename(path.join(vault, 'Work'), path.join(vault, 'Moved'));
    await fs.promises.rename(path.join(vault, 'Moved'), path.join(vault, 'Work'));

    indexer.releaseReading();
    await indexing;
    expect(db.getAllFileStats()).toHaveLength(names.length);
  });

  it('reads on by itself when no release comes', async () => {
    await indexer.holdReading(20);

    await indexer.indexFiles(names);

    expect(db.getAllFileStats()).toHaveLength(names.length);
  });
});

describe('a folder rename', () => {
  const links = (index?: IndexClient) =>
    new LinkService({ jobService: new JobService(new JobsStore(path.join(root, 'appdata'))), indexClient: index });

  it('does not start an index worker that is not running', async () => {
    const index = new IndexClient({ workerScriptPath: path.join(root, 'no-such-worker.js') });

    expect(await index.whileNotReading(async () => 'done')).toBe('done');
  });

  it('that Windows refuses says in plain words that the folder is in use', async () => {
    const real = fs.promises.rename.bind(fs.promises);
    vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
      // Only the folder is refused: the job that is saved first renames a file of its own
      if (from === path.join(vault, 'Work')) throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
      return real(from, to);
    });

    const res = await links().renameFolderWithLinks('v1', vault, 'Work', 'Moved');

    expect(res.ok ? '' : 'message' in res.error ? res.error.message : res.error.kind).toBe(
      'The folder "Work" is in use, so it was not moved or renamed. Close the programs that have its files open, then try again.'
    );
  });
});
