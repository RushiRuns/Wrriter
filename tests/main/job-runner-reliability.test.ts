import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { JobsStore, type PersistentJob } from '../../src/main/store/jobs-store';
import { JobRunner } from '../../src/workers/jobs/job-runner';
import { JobService } from '../../src/main/services/job-service';
import { TestIdGenerator } from '../../src/shared/id-generator';
import { ok, err } from '../../src/shared/result';

/**
 * Regression tests for "Bulk jobs: resume can skip files, errors counted as done".
 *
 * - Six files run at once and finish out of order, but progress was one "completed count".
 *   A saved count of N must mean files 0..N-1 are all done, because resume restarts at N.
 * - A write that fails (still locked after the retry, disk full) or a handler that throws
 *   was counted as done, so the job finished "successfully" with files left un-updated.
 */

describe('JobRunner and JobService reliability', () => {
  let root: string;
  let vaultRoot: string;
  let appData: string;

  beforeEach(async () => {
    root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-jobs-'));
    vaultRoot = path.join(root, 'vault');
    appData = path.join(root, 'appdata');
    await fs.promises.mkdir(vaultRoot, { recursive: true });
    await fs.promises.mkdir(appData, { recursive: true });
  });

  afterEach(async () => {
    await fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
  });

  async function makeFiles(count: number): Promise<string[]> {
    const files: string[] = [];
    for (let i = 0; i < count; i++) {
      const name = `n${String(i).padStart(3, '0')}.md`;
      files.push(name);
      await fs.promises.writeFile(path.join(vaultRoot, name), `body ${i}`);
    }
    return files;
  }

  function makeJob(files: string[], completedCount = 0): PersistentJob {
    return {
      id: 'job-1',
      type: 'test.job',
      vaultId: 'vault-1',
      vaultRoot,
      params: {},
      files,
      completedCount,
      status: 'pending',
      createdAt: Date.now()
    };
  }

  const okWriter = () => ({ write: vi.fn(async () => ok({ written: true, bytesWritten: 1 })) }) as any;

  it('never saves a progress count that includes a file which is not done yet', async () => {
    const files = await makeFiles(150);
    const processed = new Set<string>();
    const reported: number[] = [];

    // File 3 is slow and never finishes in this test (as if the app stopped there),
    // while the other five workers carry on and finish later files first.
    const slow = files[3]!;
    const runner = new JobRunner(okWriter(), undefined, 6);
    void runner.runJob(makeJob(files), {
      fileHandler: async (_root, relPath) => {
        if (relPath === slow) return new Promise<never>(() => {});
        processed.add(relPath);
        return 'new content';
      },
      onProgress: async (completed) => {
        reported.push(completed);
      }
    });

    await vi.waitFor(() => expect(processed.size).toBe(149), { timeout: 5000 });
    await new Promise((r) => setTimeout(r, 50));

    // Resume restarts at files.slice(count), so every file before the count must be done
    for (const count of reported) {
      for (let i = 0; i < count; i++) {
        expect(processed.has(files[i]!), `count ${count} claims ${files[i]} is done`).toBe(true);
      }
    }
  });

  it('does not count a file as done when the write stays locked after the retry', async () => {
    const files = await makeFiles(5);
    const writer = { write: vi.fn(async () => err({ kind: 'locked', path: 'x' } as const)) } as any;
    const runner = new JobRunner(writer, undefined, 2);

    const res = await runner.runJob(makeJob(files), {
      fileHandler: async () => 'changed'
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.failed ?? []).toHaveLength(5);
    expect(res.value.processed).toBe(0);
  });

  it('does not count a file as done on a disk-full error', async () => {
    const files = await makeFiles(4);
    const writer = { write: vi.fn(async () => err({ kind: 'diskFull' } as const)) } as any;
    const runner = new JobRunner(writer, undefined, 2);

    const res = await runner.runJob(makeJob(files), {
      fileHandler: async () => 'changed'
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.failed ?? []).toHaveLength(4);
    expect(res.value.processed).toBe(0);
  });

  it('does not count a file as done when the handler throws', async () => {
    const files = await makeFiles(3);
    const runner = new JobRunner(okWriter(), undefined, 1);

    const res = await runner.runJob(makeJob(files), {
      fileHandler: async (_root, relPath) => {
        if (relPath === files[1]) throw new Error('boom');
        return 'changed';
      }
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.failed?.map((f) => f.path)).toEqual([files[1]]);
    // Only the file before the failure is safely done; resume restarts at the failed file
    expect(res.value.processed).toBe(1);
  });

  it('still succeeds when a locked file is written on the retry', async () => {
    const files = await makeFiles(3);
    let calls = 0;
    const writer = {
      write: vi.fn(async () => {
        calls++;
        return calls === 1 ? err({ kind: 'locked', path: 'x' } as const) : ok({ written: true, bytesWritten: 1 });
      })
    } as any;
    const runner = new JobRunner(writer, undefined, 1);

    const res = await runner.runJob(makeJob(files), { fileHandler: async () => 'changed' });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.failed ?? []).toHaveLength(0);
    expect(res.value.processed).toBe(3);
  });

  it('JobService marks a job with failed writes as failed, not completed, and says so', async () => {
    const files = await makeFiles(4);
    const store = new JobsStore(appData);
    const writer = { write: vi.fn(async () => err({ kind: 'diskFull' } as const)) } as any;
    const service = new JobService(store, new JobRunner(writer, undefined, 2), new TestIdGenerator());
    const notices: string[] = [];
    service.onNotice((n) => notices.push(n.message));

    const res = await service.submitJob('vault-1', vaultRoot, 'test.job', files, {}, async () => 'changed');

    expect(res.ok).toBe(true);
    if (res.ok) expect(res.value.error).toBeTruthy();
    const saved = await store.loadJobs('vault-1');
    expect(saved[0]?.status).toBe('failed');
    expect(saved[0]?.completedCount).toBeLessThan(files.length);
    expect(notices.some((m) => /Finished job/.test(m))).toBe(false);
    expect(notices.some((m) => /not updated|could not/i.test(m))).toBe(true);
  });

  it('JobService still completes a job when every write works', async () => {
    const files = await makeFiles(7);
    const store = new JobsStore(appData);
    const service = new JobService(store, new JobRunner(okWriter(), undefined, 3), new TestIdGenerator());

    await service.submitJob('vault-1', vaultRoot, 'test.job', files, {}, async () => 'changed');

    const saved = await store.loadJobs('vault-1');
    expect(saved[0]?.status).toBe('completed');
    expect(saved[0]?.completedCount).toBe(7);
  });
});
