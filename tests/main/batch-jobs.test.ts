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
