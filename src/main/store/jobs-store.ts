import * as fs from 'fs';
import * as path from 'path';
import { SafeWriter } from '../services/safe-writer';
import { Result, ok, err } from '../../shared/result';
import { pathExists } from '../platform/path-exists';

export interface PersistentJob {
  id: string;
  type: string;
  vaultId: string;
  vaultRoot: string;
  params: Record<string, unknown>;
  files: string[];
  completedCount: number;
  status: 'pending' | 'running' | 'completed' | 'failed';
  error?: string;
  createdAt: number;
  /** The files are still to be found: the job looks for them when its turn comes */
  search?: boolean;
  /** How many times the job has ended with files it could not update */
  attempts?: number;
  /**
   * For each file the job changes, a fingerprint of what it holds afterwards, saved before the
   * first write. A job that runs again leaves a file that matches: its change is made already.
   */
  results?: Record<string, string>;
}

export interface JobsDataFile {
  version: number;
  jobs: PersistentJob[];
}

export class JobsStore {
  private readonly jobsDir: string;
  private readonly safeWriter: SafeWriter;
  private lastChange: Promise<unknown> = Promise.resolve();

  constructor(appDataDir: string, safeWriter: SafeWriter = new SafeWriter()) {
    this.jobsDir = path.join(appDataDir, 'jobs');
    this.safeWriter = safeWriter;
  }

  private getVaultJobsFile(vaultId: string): string {
    return path.join(this.jobsDir, `${vaultId}.json`);
  }

  async loadJobs(vaultId: string): Promise<PersistentJob[]> {
    const file = this.getVaultJobsFile(vaultId);
    try {
      if (!await pathExists(file)) return [];
      const content = await fs.promises.readFile(file, 'utf8');
      const data: JobsDataFile = JSON.parse(content);
      return data.jobs ?? [];
    } catch (e) {
      console.error(`Failed to load jobs for vault ${vaultId}:`, e);
      return [];
    }
  }

  async saveJobs(vaultId: string, jobs: PersistentJob[]): Promise<Result<void>> {
    const file = this.getVaultJobsFile(vaultId);
    const dir = path.dirname(file);
    await fs.promises.mkdir(dir, { recursive: true });

    const data: JobsDataFile = {
      version: 1,
      jobs
    };

    // Save atomically via SafeWriter
    const res = await this.safeWriter.write(dir, `${vaultId}.json`, JSON.stringify(data, null, 2));
    if (!res.ok) return res;
    return ok(undefined);
  }

  /** Reads, changes and saves the list one change at a time, so that none is lost */
  private change(vaultId: string, apply: (jobs: PersistentJob[]) => boolean): Promise<Result<void>> {
    const next = this.lastChange.then(async (): Promise<Result<void>> => {
      const jobs = await this.loadJobs(vaultId);
      if (!apply(jobs)) return err({ kind: 'notFound' });
      return this.saveJobs(vaultId, jobs);
    });
    this.lastChange = next.catch(() => {});
    return next;
  }

  /**
   * Appends a new job before the first file is touched.
   */
  async addJob(job: PersistentJob): Promise<Result<void>> {
    return this.change(job.vaultId, (jobs) => {
      jobs.push({ ...job });
      return true;
    });
  }

  /** Drops a job that turned out to have nothing to do */
  async removeJob(vaultId: string, jobId: string): Promise<Result<void>> {
    return this.change(vaultId, (jobs) => {
      const index = jobs.findIndex((j) => j.id === jobId);
      if (index >= 0) jobs.splice(index, 1);
      return true;
    });
  }

  /** Saves new values for some fields of a job */
  async updateJob(vaultId: string, jobId: string, values: Partial<PersistentJob>): Promise<Result<void>> {
    return this.change(vaultId, (jobs) => {
      const target = jobs.find((j) => j.id === jobId);
      if (!target) return false;
      Object.assign(target, values);
      return true;
    });
  }

  /**
   * Updates progress of a job.
   */
  async updateProgress(vaultId: string, jobId: string, completedCount: number, status: PersistentJob['status'] = 'running'): Promise<Result<void>> {
    return this.updateJob(vaultId, jobId, { completedCount, status });
  }

  /**
   * Removes finished job or marks completed.
   */
  async markCompleted(vaultId: string, jobId: string): Promise<Result<void>> {
    return this.change(vaultId, (jobs) => {
      const target = jobs.find((j) => j.id === jobId);
      if (target) {
        target.status = 'completed';
        target.completedCount = target.files.length;
        delete target.results;
      }
      return true;
    });
  }
}
