/** Several notes moved or deleted as one job, and the job taken up again after a quit */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { JobService } from '../../src/main/services/job-service';
import { LinkService } from '../../src/main/services/link-service';
import { JobsStore } from '../../src/main/store/jobs-store';

let root: string;
let vault: string;

const write = async (rel: string, text: string) => {
  await fs.promises.mkdir(path.dirname(path.join(vault, rel)), { recursive: true });
  await fs.promises.writeFile(path.join(vault, rel), text, 'utf8');
};
const read = (rel: string) => fs.promises.readFile(path.join(vault, rel), 'utf8');

beforeEach(async () => {
  root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-batch-'));
  vault = path.join(root, 'vault');
  await fs.promises.mkdir(vault);
});

afterEach(async () => {
  await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 5 });
});

const services = () => {
  const jobs = new JobService(new JobsStore(path.join(root, 'data')));
  return { jobs, links: new LinkService({ jobService: jobs }) };
};

describe('moving several notes', () => {
  it('numbers a clash and never replaces a file', async () => {
    await write('A/x.md', 'from A');
    await write('B/x.md', 'from B');
    await write('C/x.md', 'already there');
    const { jobs, links } = services();

    const res = await links.moveNotesWithLinks('v1', vault, ['A/x.md', 'B/x.md'], 'C');
    await jobs.whenIdle();

    expect(res.ok && res.value.moved.map((m) => m.to)).toEqual(['C/x 2.md', 'C/x 3.md']);
    expect(await read('C/x.md')).toBe('already there');
    expect(await read('C/x 2.md')).toBe('from A');
    expect(await read('C/x 3.md')).toBe('from B');
  });

  it('finishes at the next start a move that a quit cut off', async () => {
    // One note has moved, one has not, and the saved job says where both go
    await write('Done/One.md', 'one');
    await write('Two.md', 'two');
    await write('Keep.md', '[[One]] [two](Two.md)');
    const store = new JobsStore(path.join(root, 'data'));
    await store.addJob({
      id: 'job-cut-off',
      type: 'notes.move',
      vaultId: 'v1',
      vaultRoot: vault,
      params: {
        batchId: 'b1',
        moves: [
          { from: 'One.md', to: 'Done/One.md' },
          { from: 'Two.md', to: 'Done/Two.md' }
        ]
      },
      files: [],
      completedCount: 0,
      status: 'running',
      createdAt: Date.now(),
      search: true
    });

    const { jobs } = services();
    await jobs.resumePendingJobs('v1');
    await vi.waitFor(async () => expect(await read('Keep.md')).toBe('[[Done/One]] [two](Done/Two.md)'));
    expect(await read('Done/Two.md')).toBe('two');
    expect(fs.existsSync(path.join(vault, 'Two.md'))).toBe(false);
  });
});

describe('a rename or move that a quit cut off', () => {
  /** What the app leaves when it ends between saving a job and finishing its rename */
  const saved = async (type: string, params: Record<string, unknown>) => {
    await new JobsStore(path.join(root, 'data')).addJob({
      id: 'job-cut-off',
      type,
      vaultId: 'v1',
      vaultRoot: vault,
      params,
      files: [],
      completedCount: 0,
      status: 'pending',
      createdAt: Date.now(),
      search: true
    });
    const { jobs } = services();
    await jobs.resumePendingJobs('v1');
    await jobs.whenIdle();
    return JSON.parse(await fs.promises.readFile(path.join(root, 'data', 'jobs', 'v1.json'), 'utf8')) as {
      jobs: { status: string }[];
    };
  };

  const nameChange = {
    oldTitle: 'Old',
    newTitle: 'New',
    oldPath: 'Old',
    newPath: 'New',
    unconfirmed: { from: 'Old.md', to: 'New.md', kind: 'note' }
  };

  it('rewrites the links when the file had been renamed', async () => {
    await write('New.md', 'the note');
    await write('ref.md', '[[Old]]');
    await saved('note.rename', nameChange);
    expect(await read('ref.md')).toBe('[[New]]');
  });

  it('forgets the job, and the empty stand-in file, when the file had not been renamed', async () => {
    await write('Old.md', 'the note');
    await write('New.md', '');
    await write('ref.md', '[[Old]]');
    const after = await saved('note.rename', nameChange);
    expect(after.jobs).toEqual([]);
    expect(await read('ref.md')).toBe('[[Old]]');
    expect(await read('Old.md')).toBe('the note');
    expect(fs.existsSync(path.join(vault, 'New.md'))).toBe(false);
  });

  it('tells a change of capitals apart', async () => {
    await write('old.md', 'the note');
    await write('ref.md', '[[old]]');
    await saved('note.rename', {
      oldTitle: 'old',
      newTitle: 'Old',
      oldPath: 'old',
      newPath: 'Old',
      unconfirmed: { from: 'old.md', to: 'Old.md', kind: 'note' }
    });
    expect(await read('old.md')).toBe('the note');
    expect(await read('ref.md')).toBe('[[old]]');
  });

  it('follows a folder that had been renamed', async () => {
    await write('Beta/Doc.md', 'doc');
    await write('ref.md', '[[Alpha/Doc]]');
    await saved('folder.rename', {
      oldFolderRelPath: 'Alpha',
      newFolderRelPath: 'Beta',
      unconfirmed: { from: 'Alpha', to: 'Beta', kind: 'folder' }
    });
    expect(await read('ref.md')).toBe('[[Beta/Doc]]');
  });
});
