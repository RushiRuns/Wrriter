import * as fs from 'fs';
import { JobsStore, PersistentJob } from '../store/jobs-store';
import { JobRunner, JobExecutionCallbacks } from '../../workers/jobs/job-runner';
import { Result, ok, err } from '../../shared/result';
import { IdGenerator, SystemIdGenerator } from '../../shared/id-generator';
import { pathExists } from '../platform/path-exists';

export interface JobServiceNotice {
  jobId: string;
  message: string;
  /** progress while the job runs; finished or problem is its last message */
  kind: 'progress' | 'finished' | 'problem';
}

/** Finds the files of a job that was saved without them, and may add to what the job is to do */
export type JobFinder = (
  vaultRoot: string,
  params: Record<string, unknown>
) => Promise<{ files: string[]; params?: Record<string, unknown> }>;

/** What a job updates, for a message such as "Could not finish updating tags" */
function noticeWord(jobType: string): string {
  return jobType.toLowerCase().includes('tag') ? 'tags' : 'links';
}

/** 3400 as 3,400, the same on every machine whatever its regional settings */
function formatCount(n: number): string {
  return n.toLocaleString('en-US');
}

/** False when the change a saved job follows was never made, so the job is to be forgotten */
export type JobResumeCheck = (vaultRoot: string, params: Record<string, unknown>) => Promise<boolean>;

/** How many more times, at later starts, a job that could not update every file is tried */
const MAX_RETRIES = 3;

export class JobService {
  private readonly store: JobsStore;
  private readonly runner: JobRunner;
  private readonly idGen: IdGenerator;
  /** Ends when the jobs queued so far have run: one at a time, in the order they were started */
  private queue: Promise<unknown> = Promise.resolve();
  /** Jobs saved or running that have not ended */
  private readonly unfinished = new Set<string>();
  /** Jobs queued here whose follow-up work has not ended */
  private readonly inFlight = new Set<Promise<unknown>>();
  private readonly finders = new Map<string, JobFinder>();
  private readonly resumeChecks = new Map<string, JobResumeCheck>();
  /** Every job this run of the app has taken on, so that none is started a second time */
  private readonly takenOn = new Set<string>();
  private readonly noticeListeners: ((notice: JobServiceNotice) => void)[] = [];
  private readonly registeredHandlers = new Map<string, JobExecutionCallbacks['fileHandler']>();

  constructor(
    store: JobsStore,
    runner: JobRunner = new JobRunner(),
    idGen: IdGenerator = new SystemIdGenerator()
  ) {
    this.store = store;
    this.runner = runner;
    this.idGen = idGen;
  }

  /**
   * Registers a file handler for a job type so interrupted jobs can resume on startup.
   */
  registerHandler(type: string, handler: JobExecutionCallbacks['fileHandler']): void {
    this.registeredHandlers.set(type, handler);
  }

  /** Registers how a job type finds its files, for jobs submitted without them */
  registerFinder(type: string, finder: JobFinder): void {
    this.finders.set(type, finder);
  }

  /** Registers how a job type finds out, after a quit, whether the change it follows was made */
  registerResumeCheck(type: string, check: JobResumeCheck): void {
    this.resumeChecks.set(type, check);
  }

  /** Resolves when every job queued so far has ended, and the work after it too */
  async whenIdle(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.allSettled([...this.inFlight]);
  }

  onNotice(listener: (notice: JobServiceNotice) => void): () => void {
    this.noticeListeners.push(listener);
    return () => {
      const idx = this.noticeListeners.indexOf(listener);
      if (idx >= 0) this.noticeListeners.splice(idx, 1);
    };
  }

  private dispatchNotice(jobId: string, message: string, kind: JobServiceNotice['kind']): void {
    for (const listener of this.noticeListeners) {
      try {
        listener({ jobId, message, kind });
      } catch {}
    }
  }

  /**
   * Finishes interrupted jobs on startup, and tries jobs again that could not update every file.
   * Resolves with the files those jobs cover.
   */
  async resumePendingJobs(
    vaultId: string,
    defaultHandler: JobExecutionCallbacks['fileHandler'] = async () => null
  ): Promise<string[]> {
    const jobs = await this.store.loadJobs(vaultId);
    const runs: Promise<string[]>[] = [];

    for (const job of jobs) {
      const interrupted = job.status === 'pending' || job.status === 'running';
      // A job that failed in a version without the count is left as it is: it may be long out of date
      const retry = job.status === 'failed' && job.attempts !== undefined && job.attempts <= MAX_RETRIES;
      if (!(interrupted || retry) || this.takenOn.has(job.id)) continue;

      // Vault availability check: if vault directory does not exist, wait
      if (!await pathExists(job.vaultRoot)) {
        console.warn(`Vault ${job.vaultId} unavailable. Job ${job.id} will wait.`);
        continue;
      }

      const check = this.resumeChecks.get(job.type);
      if (check && !(await check(job.vaultRoot, job.params))) {
        await this.store.removeJob(job.vaultId, job.id);
        continue;
      }

      console.log(`Resuming job ${job.id} (${job.completedCount}/${job.files.length} done)...`);
      runs.push(this.enqueue(job, this.registeredHandlers.get(job.type) ?? defaultHandler));
    }

    return [...new Set((await Promise.all(runs)).flat())];
  }

  /**
   * Submits and executes a job.
   * Safety invariant: The job is saved to JobsStore BEFORE the first file is touched.
   */
  async submitJob(
    vaultId: string,
    vaultRoot: string,
    type: string,
    /** null saves the job at once and lets its finder look for the files when its turn comes */
    files: string[] | null,
    params: Record<string, unknown>,
    handler?: JobExecutionCallbacks['fileHandler'],
    /** true returns once the job is saved; 'whenBusy' does so only if another job is ahead of it */
    runInBackground: boolean | 'whenBusy' = false,
    /** Runs when the job has ended, finished or not. Use it to do what must wait for the notes to be written. */
    onSettled?: (job: PersistentJob, files: string[]) => void | Promise<void>
  ): Promise<Result<PersistentJob>> {
    const prepared = await this.prepareJob(vaultId, vaultRoot, type, files, params, handler);
    if (!prepared.ok) return prepared;
    await this.startJob(prepared.value, runInBackground, onSettled, handler);
    return prepared;
  }

  /**
   * Saves a job without running it, for work that begins with a change the job follows: the job is
   * saved, the change is made, then startJob runs it, or dropJob takes it back.
   */
  async prepareJob(
    vaultId: string,
    vaultRoot: string,
    type: string,
    files: string[] | null,
    params: Record<string, unknown>,
    handler?: JobExecutionCallbacks['fileHandler']
  ): Promise<Result<PersistentJob>> {
    if (!await pathExists(vaultRoot)) {
      return err({ kind: 'vaultUnavailable' });
    }
    if (!(handler ?? this.registeredHandlers.get(type))) {
      return err({ kind: 'unexpected', message: `No handler registered for job type ${type}` });
    }

    const job: PersistentJob = {
      id: `job-${this.idGen.nextId()}`,
      type,
      vaultId,
      vaultRoot,
      params,
      files: files ?? [],
      completedCount: 0,
      status: 'pending',
      createdAt: Date.now(),
      ...(files === null ? { search: true } : {})
    };
    // Not to be taken up by a resume that runs while the change is being made
    this.takenOn.add(job.id);

    // Write job to store BEFORE first file is touched (ARCHITECTURE.md rule 10)
    const storeRes = await this.store.addJob(job);
    if (!storeRes.ok) return storeRes;
    return ok(job);
  }

  /** Takes back a prepared job whose change was not made */
  async dropJob(job: PersistentJob): Promise<void> {
    await this.store.removeJob(job.vaultId, job.id);
  }

  /** Runs a prepared job, once the change it follows has been made */
  async startJob(
    job: PersistentJob,
    runInBackground: boolean | 'whenBusy' = false,
    onSettled?: (job: PersistentJob, files: string[]) => void | Promise<void>,
    handler?: JobExecutionCallbacks['fileHandler']
  ): Promise<void> {
    const effectiveHandler = (handler ?? this.registeredHandlers.get(job.type))!;
    const jobsAhead = this.unfinished.size > 0;
    this.unfinished.add(job.id);

    // The change is made, so a resume has nothing left to check
    if (job.params['unconfirmed']) {
      delete job.params['unconfirmed'];
      await this.store.updateJob(job.vaultId, job.id, { params: job.params });
    }

    const done = this.enqueue(job, effectiveHandler, onSettled);
    if (runInBackground === true || (runInBackground === 'whenBusy' && jobsAhead)) {
      void done.catch((error) => console.error(`Job ${job.id} failed:`, error));
    } else {
      await done;
    }
  }

  /** Runs a job in its turn. Resolves with the files it covered. */
  private enqueue(
    job: PersistentJob,
    handler: JobExecutionCallbacks['fileHandler'],
    onSettled?: (job: PersistentJob, files: string[]) => void | Promise<void>
  ): Promise<string[]> {
    this.takenOn.add(job.id);
    this.unfinished.add(job.id);
    const run = this.queue.then(() => this.executeJob(job, handler));
    this.queue = run.catch(() => {});

    const settled = run.then(async (files) => {
      try {
        await onSettled?.(job, files);
      } catch (error) {
        console.error(`Work after job ${job.id} failed:`, error);
      }
      return files;
    });
    this.inFlight.add(settled);
    const forget = () => void this.inFlight.delete(settled);
    settled.then(forget, forget);
    return settled;
  }

  private async executeJob(job: PersistentJob, handler: JobExecutionCallbacks['fileHandler']): Promise<string[]> {
    // The files the job set out with: a failure leaves only the failed ones in job.files
    let covered = job.files;
    try {
      job.status = 'running';
      await this.store.updateProgress(job.vaultId, job.id, job.completedCount, 'running');

      if (job.search) {
        const finder = this.finders.get(job.type);
        if (!finder) throw new Error(`No way to find the files of job type ${job.type}`);
        const found = await finder(job.vaultRoot, job.params);
        job.files = covered = found.files;
        job.params = found.params ?? job.params;
        job.search = false;
        if (covered.length === 0) {
          job.status = 'completed';
          await this.store.removeJob(job.vaultId, job.id);
          return covered;
        }
        const { files, params, search } = job;
        // Saved before the first file is touched
        await this.store.updateJob(job.vaultId, job.id, { files, params, search });
      }

      const result = await this.runner.runJob(job, {
        fileHandler: handler,
        onPlanned: async (results) => {
          job.results = results;
          await this.store.updateJob(job.vaultId, job.id, { results });
        },
        onProgress: async (completed, total) => {
          job.completedCount = completed;
          await this.store.updateProgress(job.vaultId, job.id, completed, 'running');
          const jobLabel = job.type.toLowerCase().includes('tag') ? 'Updating tags' : 'Updating links';
          this.dispatchNotice(job.id, `${jobLabel} ${formatCount(completed)} of ${formatCount(total)}`, 'progress');
        }
      });

      if (result.ok) {
        const failures = result.value.failed ?? [];
        if (failures.length > 0) {
          // Some files could not be written. The job keeps just those, to try again at a later
          // start, and the user is told how many files were not updated.
          job.status = 'failed';
          job.attempts = (job.attempts ?? 0) + 1;
          job.files = failures.map((f) => f.path);
          job.completedCount = 0;
          job.error = `${failures.length} file${failures.length === 1 ? '' : 's'} could not be written (${failures[0]!.reason}): ${failures[0]!.path}`;
          const { status, attempts, files, completedCount, error } = job;
          await this.store.updateJob(job.vaultId, job.id, { status, attempts, files, completedCount, error });
          const jobLabel = job.type.toLowerCase().includes('tag') ? 'tags' : 'links';
          this.dispatchNotice(
            job.id,
            `Could not finish updating ${jobLabel}: ${failures.length} file${failures.length === 1 ? '' : 's'} not updated (${failures[0]!.reason})`,
            'problem'
          );
        } else {
          job.status = 'completed';
          job.completedCount = job.files.length;
          await this.store.markCompleted(job.vaultId, job.id);
          const jobLabel = job.type.toLowerCase().includes('tag') ? 'updating tags' : 'updating links';
          this.dispatchNotice(
            job.id,
            `Finished job ${job.id}: ${jobLabel} (${formatCount(result.value.processed)} files)`,
            'finished'
          );
        }
      } else {
        this.dispatchNotice(job.id, `Could not finish updating ${noticeWord(job.type)}`, 'problem');
      }
    } catch (err) {
      job.status = 'failed';
      job.attempts = (job.attempts ?? 0) + 1;
      const error: string = (err as Error | undefined)?.message ?? 'Unknown job error';
      job.error = error;
      const { status, attempts } = job;
      await this.store.updateJob(job.vaultId, job.id, { status, attempts, error });
      // The last message of every job, so a progress message is never left on screen
      this.dispatchNotice(job.id, `Could not finish updating ${noticeWord(job.type)}`, 'problem');
    } finally {
      this.unfinished.delete(job.id);
    }
    return covered;
  }
}
