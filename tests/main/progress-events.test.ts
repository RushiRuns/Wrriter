import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { JobService, type JobServiceNotice } from '../../src/main/services/job-service';
import { JobsStore } from '../../src/main/store/jobs-store';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { WindowService } from '../../src/main/services/window-service';
import { Indexer } from '../../src/workers/index/indexer';
import { ok } from '../../src/shared/result';

const electronMock = vi.hoisted(() => ({ windows: [] as any[] }));

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '.'), on: vi.fn() },
  BrowserWindow: { getAllWindows: () => electronMock.windows },
  nativeTheme: { shouldUseDarkColors: false }
}));

/**
 * Regression tests for "Progress messages are produced but never shown".
 *
 * The index worker and the job service both built progress messages, but IndexClient.onProgress
 * and JobService.onNotice had no subscribers, so nothing reached a window. Job counts were also
 * not written with thousands separators.
 */

const liveWindow = () => ({ isDestroyed: () => false, webContents: { send: vi.fn() } });

describe('Main sends index and job progress to every open window', () => {
  let root: string;
  let vault: string;

  beforeEach(async () => {
    root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-progress-'));
    vault = path.join(root, 'vault');
    await fs.promises.mkdir(vault, { recursive: true });
    electronMock.windows = [];
  });

  afterEach(async () => {
    await fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
  });

  function makeJobService(runner: any): JobService {
    return new JobService(new JobsStore(path.join(root, 'appdata')), runner);
  }

  function makeWindowService(extra: Record<string, unknown>): WindowService {
    return new WindowService({
      appDataStore: new AppDataStore(root, new SafeWriter()),
      ipcRouter: { register: vi.fn() } as any,
      ...extra
    } as any);
  }

  it('sends each index progress report to the open windows, and not to a closed one', () => {
    let report: ((p: unknown) => void) | undefined;
    const indexClient = {
      onProgress: vi.fn((listener: (p: unknown) => void) => {
        report = listener;
        return () => {};
      })
    };
    const live = liveWindow();
    const closed = { isDestroyed: () => true, webContents: { send: vi.fn() } };
    electronMock.windows = [live, closed];
    makeWindowService({ indexClient });

    expect(indexClient.onProgress).toHaveBeenCalledTimes(1);
    const progress = { isIndexing: true, indexedCount: 12400, totalCount: 50000, message: 'Indexing 12,400 of 50,000' };
    report!(progress);

    expect(live.webContents.send).toHaveBeenCalledWith('index:progress', progress);
    expect(closed.webContents.send).not.toHaveBeenCalled();
  });

  it('sends each job notice to the open windows', () => {
    let notify: ((n: JobServiceNotice) => void) | undefined;
    const jobService = {
      registerHandler: vi.fn(),
      registerFinder: vi.fn(),
      registerResumeCheck: vi.fn(),
      resumePendingJobs: vi.fn(),
      onNotice: vi.fn((listener: (n: JobServiceNotice) => void) => {
        notify = listener;
        return () => {};
      })
    };
    const live = liveWindow();
    electronMock.windows = [live];
    makeWindowService({ jobService });

    expect(jobService.onNotice).toHaveBeenCalledTimes(1);
    const notice = { jobId: 'job-1', message: 'Updating links 120 of 3,400', kind: 'progress' as const };
    notify!(notice);

    expect(live.webContents.send).toHaveBeenCalledWith('job:notice', notice);
  });

  it('a real job run reaches the windows from first progress to the finished notice', async () => {
    await fs.promises.writeFile(path.join(vault, 'a.md'), 'See [[Old]]');
    const jobService = new JobService(new JobsStore(path.join(root, 'appdata')));
    const live = liveWindow();
    electronMock.windows = [live];
    makeWindowService({ jobService });

    await jobService.submitJob('v1', vault, 'rewriteLinks', ['a.md'], {}, async () => 'See [[New]]');

    const sent = live.webContents.send.mock.calls.filter((c: unknown[]) => c[0] === 'job:notice').map((c: unknown[]) => c[1] as JobServiceNotice);
    expect(sent.length).toBeGreaterThanOrEqual(2);
    expect(sent[0]?.kind).toBe('progress');
    expect(sent[sent.length - 1]?.kind).toBe('finished');
  });

  it('does nothing when there is no index client or job service to listen to', () => {
    expect(() => makeWindowService({})).not.toThrow();
  });
});

describe('Job progress messages', () => {
  let root: string;
  let vault: string;

  beforeEach(async () => {
    root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-jobmsg-'));
    vault = path.join(root, 'vault');
    await fs.promises.mkdir(vault, { recursive: true });
  });

  afterEach(async () => {
    await fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
  });

  const files = Array.from({ length: 3400 }, (_v, i) => `n${i}.md`);

  async function run(runResult: any, type = 'rewriteLinks'): Promise<JobServiceNotice[]> {
    const runner = {
      runJob: vi.fn(async (_job: unknown, callbacks: { onProgress?: (c: number, t: number) => Promise<void> }) => {
        await callbacks.onProgress?.(120, 3400);
        await callbacks.onProgress?.(1200, 3400);
        return runResult;
      })
    };
    const service = new JobService(new JobsStore(path.join(root, 'appdata')), runner as any);
    const notices: JobServiceNotice[] = [];
    service.onNotice((n) => notices.push(n));
    await service.submitJob('v1', vault, type, files, {}, async () => null);
    return notices;
  }

  it('writes counts with thousands separators, as "Updating links 1,200 of 3,400"', async () => {
    const notices = await run(ok({ processed: 3400, skipped: 0, failed: [] }));

    expect(notices[0]).toMatchObject({ kind: 'progress', message: 'Updating links 120 of 3,400' });
    expect(notices[1]).toMatchObject({ kind: 'progress', message: 'Updating links 1,200 of 3,400' });
  });

  it('says Updating tags for a tag job', async () => {
    const notices = await run(ok({ processed: 3400, skipped: 0, failed: [] }), 'renameTag');

    expect(notices[1]?.message).toBe('Updating tags 1,200 of 3,400');
  });

  it('marks the finish notice as finished and writes its count with a separator', async () => {
    const notices = await run(ok({ processed: 3400, skipped: 0, failed: [] }));
    const last = notices[notices.length - 1]!;

    expect(last.kind).toBe('finished');
    expect(last.message).toContain('3,400 files');
  });

  it('marks a job that could not finish as a problem', async () => {
    const notices = await run(ok({ processed: 10, skipped: 0, failed: [{ path: 'n10.md', reason: 'file is locked' }] }));
    const last = notices[notices.length - 1]!;

    expect(last.kind).toBe('problem');
    expect(last.message).toContain('Could not finish updating links');
  });
});

describe('Index progress message', () => {
  it('writes counts with thousands separators whatever the PC regional setting is', () => {
    const seen: string[] = [];
    const indexer = new Indexer('.', {} as any, {} as any, { onProgress: (p) => seen.push(p.message) });

    (indexer as any).emitProgress(12400, 50000, true);

    expect(seen).toEqual(['Indexing 12,400 of 50,000']);
  });

  it('does not depend on the machine locale', () => {
    const original = Number.prototype.toLocaleString;
    // A machine set to a locale that groups digits differently
    Number.prototype.toLocaleString = function (this: number, locale?: any, options?: Intl.NumberFormatOptions) {
      // Only the machine default is Indian; a language asked for by name is honoured
      return original.call(this, locale ?? 'en-IN', options);
    } as any;
    try {
      const seen: string[] = [];
      const indexer = new Indexer('.', {} as any, {} as any, { onProgress: (p) => seen.push(p.message) });
      (indexer as any).emitProgress(124000, 1500000, true);
      expect(seen).toEqual(['Indexing 124,000 of 1,500,000']);
    } finally {
      Number.prototype.toLocaleString = original;
    }
  });
});
