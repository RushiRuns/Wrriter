import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { JobService } from '../../src/main/services/job-service';
import { JobsStore } from '../../src/main/store/jobs-store';
import { JobRunner } from '../../src/workers/jobs/job-runner';
import { TagService } from '../../src/main/services/tag-service';
import { LinkService } from '../../src/main/services/link-service';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { VaultReader } from '../../src/main/services/vault-reader';
import { renameTagInList } from '../../src/shared/domain/tags';
import { err } from '../../src/shared/result';

/**
 * Bug 22: a job that was resumed made some changes twice.
 * Bug 23: renaming a parent tag broke a child tag written with #.
 * Bug 37: a job that could not update a file was never tried again.
 * Bug 38: a rename waited behind whatever job was running, or while the vault was read for links.
 */

let root: string;
let vault: string;
let appData: string;

beforeEach(async () => {
  root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-resume-'));
  vault = path.join(root, 'vault');
  appData = path.join(root, 'appdata');
  await fs.promises.mkdir(vault, { recursive: true });
});

afterEach(async () => {
  await fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
});

const write = (rel: string, text: string) => fs.promises.writeFile(path.join(vault, rel), text, 'utf8');
const read = (rel: string) => fs.promises.readFile(path.join(vault, rel), 'utf8');
const savedJobs = () => new JobsStore(appData).loadJobs('v1');

/** A fresh app run: its own store and job service, with the tag handler registered */
function start(writer: SafeWriter | Pick<SafeWriter, 'write'> = new SafeWriter()): JobService {
  const jobs = new JobService(
    new JobsStore(appData),
    new JobRunner(writer as SafeWriter, new VaultReader(), 3)
  );
  new TagService({ jobService: jobs, vaultReader: new VaultReader() });
  return jobs;
}

describe('A resumed job does not make a change twice (bug 22)', () => {
  it('leaves the notes it had already given the nested tag', async () => {
    for (const name of ['a.md', 'b.md', 'c.md']) await write(name, '---\ntags: [work]\n---\nx\n');
    const real = new SafeWriter();
    // The app stops while c.md is being written
    const stopsAtC = {
      write: (vaultRoot: string, rel: string, content: string | Buffer) =>
        rel === 'c.md' ? new Promise<never>(() => {}) : real.write(vaultRoot, rel, content)
    };
    void start(stopsAtC).submitJob('v1', vault, 'tag.rename', ['a.md', 'b.md', 'c.md'], {
      oldTag: 'work',
      newTag: 'work/old'
    });
    await vi.waitFor(async () => {
      expect(await read('a.md')).toContain('work/old');
      expect(await read('b.md')).toContain('work/old');
    });

    await start().resumePendingJobs('v1');

    for (const name of ['a.md', 'b.md', 'c.md']) {
      expect(await read(name)).toBe('---\ntags: [work/old]\n---\nx\n');
    }
    const [job] = await savedJobs();
    expect(job?.status).toBe('completed');
    expect(job?.results).toBeUndefined();
  });
});

describe('Renaming a parent tag keeps a child written with # (bug 23)', () => {
  it('renames the child under the new parent', () => {
    expect(renameTagInList(['#work/sub', 'Work/A/b', 'other'], 'work', 'job')).toEqual([
      'job/sub',
      'job/A/b',
      'other'
    ]);
    expect(renameTagInList(['#a/b/c'], '#a/b', 'z')).toEqual(['z/c']);
  });
});

describe('A job that could not update every file is tried again (bug 37)', () => {
  const locked = (name: string) => {
    const real = new SafeWriter();
    return {
      write: vi.fn(async (vaultRoot: string, rel: string, content: string | Buffer) =>
        rel === name ? err({ kind: 'diskFull' } as const) : real.write(vaultRoot, rel, content)
      )
    };
  };
  const params = { oldTag: 'work', newTag: 'job' };

  it('updates the note at the next start, and only that note', async () => {
    for (const name of ['a.md', 'b.md', 'c.md']) await write(name, '---\ntags: [work]\n---\n');
    await start(locked('b.md')).submitJob('v1', vault, 'tag.rename', ['a.md', 'b.md', 'c.md'], params);

    expect((await savedJobs())[0]).toMatchObject({ status: 'failed', files: ['b.md'] });
    // A later change to a note that was done must survive the retry
    await write('c.md', '---\ntags: [work]\n---\n');

    const rewritten = await start().resumePendingJobs('v1');

    expect(rewritten).toEqual(['b.md']);
    expect(await read('b.md')).toContain('tags: [job]');
    expect(await read('c.md')).toContain('tags: [work]');
    expect((await savedJobs())[0]?.status).toBe('completed');
  });

  it('stops after three more starts', async () => {
    await write('b.md', '---\ntags: [work]\n---\n');
    const writer = locked('b.md');
    await start(writer).submitJob('v1', vault, 'tag.rename', ['b.md'], params);
    for (let i = 0; i < 6; i++) await start(writer).resumePendingJobs('v1');

    expect(writer.write).toHaveBeenCalledTimes(4);
  });
});

describe('A rename does not wait for its links (bug 38)', () => {
  const linking = (rewritten: string[] = []) => {
    const jobs = new JobService(new JobsStore(appData));
    const links = new LinkService({
      jobService: jobs,
      vaultReader: new VaultReader(),
      safeWriter: new SafeWriter(),
      onNotesRewritten: (files) => rewritten.push(...files)
    });
    return { jobs, links };
  };

  it('finds the links after a restart, when the app closed before it could look', async () => {
    await write('busy.md', 'busy');
    await write('A.md', 'a');
    await write('ref.md', 'see [[A]]');
    const first = linking();
    await first.jobs.submitJob('v1', vault, 'slow', ['busy.md'], {}, () => new Promise<never>(() => {}), true);
    await first.links.renameNoteWithLinks('v1', vault, 'A.md', 'B.md');

    await linking().jobs.resumePendingJobs('v1');

    expect(await read('ref.md')).toBe('see [[B]]');
  });

  it('leaves no job behind when nothing links to the note', async () => {
    await write('A.md', 'a');
    const { jobs, links } = linking();
    const notices: string[] = [];
    jobs.onNotice((n) => notices.push(n.message));

    await links.renameNoteWithLinks('v1', vault, 'A.md', 'B.md');
    await jobs.whenIdle();

    expect(await savedJobs()).toEqual([]);
    expect(notices).toEqual([]);
  });

  it('returns once its job is saved, and the links follow in order', async () => {
    await write('busy.md', 'busy');
    await write('A.md', 'a');
    await write('ref.md', 'see [[A]] and [a](A.md)');
    const rewritten: string[] = [];
    const { jobs, links } = linking(rewritten);

    let finish!: () => void;
    const held = new Promise<void>((resolve) => (finish = resolve));
    await jobs.submitJob('v1', vault, 'slow', ['busy.md'], {}, async () => held.then(() => null), true);

    // Both return while the first job is still running
    expect((await links.renameNoteWithLinks('v1', vault, 'A.md', 'B.md')).ok).toBe(true);
    expect((await links.renameNoteWithLinks('v1', vault, 'B.md', 'C.md')).ok).toBe(true);
    expect(await read('ref.md')).toBe('see [[A]] and [a](A.md)');
    expect((await savedJobs()).map((j) => j.type)).toEqual(['slow', 'note.rename', 'note.rename']);
    expect(rewritten).toEqual([]);

    finish();

    await jobs.whenIdle();

    expect(await read('ref.md')).toBe('see [[C]] and [a](C.md)');
    expect(rewritten).toEqual(['ref.md', 'ref.md']);
    expect((await savedJobs()).every((j) => j.status === 'completed')).toBe(true);
  });
});
