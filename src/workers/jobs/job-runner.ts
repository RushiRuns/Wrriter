import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { SafeWriter } from '../../main/services/safe-writer';
import { VaultReader } from '../../main/services/vault-reader';
import { PersistentJob } from '../../main/store/jobs-store';
import { Result, ok } from '../../shared/result';

export interface JobExecutionCallbacks {
  onProgress?: (completed: number, total: number) => Promise<void>;
  /** Called before the first file is written, with a fingerprint of what each file will then hold */
  onPlanned?: (results: Record<string, string>) => Promise<void>;
  fileHandler: (vaultRoot: string, relPath: string, params: Record<string, unknown>) => Promise<string | Buffer | null>; // returns null to skip
}

export interface JobFileFailure {
  /** Path of the file, relative to the vault */
  path: string;
  /** Why it could not be written */
  reason: string;
}

export interface JobRunSummary {
  /**
   * How many files from the start of the list are finished. Every file before this number is
   * done, so a resume can safely restart here. It stops at the first file that failed.
   */
  processed: number;
  /** Files that no longer exist, so there was nothing to do */
  skipped: number;
  /** Files that could not be written. They are not counted in `processed`. */
  failed?: JobFileFailure[];
}

async function fileExists(fullPath: string): Promise<boolean> {
  try {
    await fs.promises.access(fullPath);
    return true;
  } catch {
    return false;
  }
}

const fingerprint = (content: string | Buffer): string => createHash('sha1').update(content).digest('hex');

export class JobRunner {
  private readonly safeWriter: SafeWriter;
  private readonly vaultReader: VaultReader;
  private readonly concurrency: number;

  constructor(
    safeWriter: SafeWriter = new SafeWriter(),
    vaultReader: VaultReader = new VaultReader(),
    concurrency = 6 // 4 to 8 files in parallel (ARCHITECTURE.md rule 38)
  ) {
    this.safeWriter = safeWriter;
    this.vaultReader = vaultReader;
    this.concurrency = concurrency;
  }

  /**
   * Executes a job through parallel SafeWriter workers.
   *
   * Files finish out of order, so progress is tracked as the length of the unbroken run of
   * finished files from the start of the list. That number is what gets saved, and a resume
   * restarts there. Files finished beyond it are recognised by the fingerprint saved before the
   * first write and left alone, because some changes must not be made twice (tag work to
   * work/old). A file that fails stops the number at that file, so it is not skipped for good.
   */
  async runJob(job: PersistentJob, callbacks: JobExecutionCallbacks): Promise<Result<JobRunSummary>> {
    const totalFiles = job.files.length;
    const startAt = job.completedCount;
    let skipped = 0;
    const failed: JobFileFailure[] = [];

    // Remaining files from where interrupted
    const filesToProcess = job.files.slice(startAt);

    // Fingerprints saved by an earlier run of this job, if there was one
    const earlier = job.results;
    if (!earlier && callbacks.onPlanned) {
      await callbacks.onPlanned(await this.planResults(job, filesToProcess, callbacks.fileHandler));
    }
    const finished: boolean[] = new Array(filesToProcess.length).fill(false);
    let prefix = 0; // files at the start of filesToProcess that are all finished
    let lastReported = 0;

    const report = async (): Promise<void> => {
      lastReported = prefix;
      if (callbacks.onProgress) {
        await callbacks.onProgress(startAt + prefix, totalFiles);
      }
    };

    // Marks a file finished and saves progress in batches of about 100 or when reaching total
    const markFinished = async (fileIndex: number): Promise<void> => {
      finished[fileIndex] = true;
      while (prefix < finished.length && finished[prefix]) prefix++;
      if (prefix - lastReported >= 100 || (prefix === finished.length && prefix > lastReported)) {
        await report();
      }
    };

    // Concurrency pool (process up to `concurrency` in flight)
    let index = 0;

    const worker = async (): Promise<void> => {
      while (index < filesToProcess.length) {
        const currentIndex = index++;
        const relPath = filesToProcess[currentIndex]!;
        const fullPath = path.join(job.vaultRoot, relPath);

        // A file that is gone has nothing to update
        if (!(await fileExists(fullPath))) {
          skipped++;
          await markFinished(currentIndex);
          continue;
        }

        try {
          const done = earlier?.[relPath];
          if (done && fingerprint(await fs.promises.readFile(fullPath)) === done) {
            await markFinished(currentIndex);
            continue;
          }

          // Transform file through handler
          const newContent = await callbacks.fileHandler(job.vaultRoot, relPath, job.params);

          if (newContent !== null) {
            // Write atomically through SafeWriter with fsync flush
            let writeRes = await this.safeWriter.write(job.vaultRoot, relPath, newContent);
            if (!writeRes.ok && writeRes.error.kind === 'locked') {
              // Retry locked file with small backoff
              await new Promise((r) => setTimeout(r, 100));
              writeRes = await this.safeWriter.write(job.vaultRoot, relPath, newContent, { maxRetries: 5 });
            }
            if (!writeRes.ok) {
              // Still locked, disk full or another write error: the file is NOT done
              failed.push({ path: relPath, reason: writeRes.error.kind });
              continue;
            }
          }

          await markFinished(currentIndex);
        } catch (error) {
          console.error(`Error processing file ${relPath} in job ${job.id}:`, error);
          failed.push({ path: relPath, reason: error instanceof Error ? error.message : 'unexpected error' });
        }
      }
    };

    const workers = Array.from({ length: Math.min(this.concurrency, filesToProcess.length || 1) }, () => worker());
    await Promise.all(workers);

    // Save where the unbroken run ended, so a job that stopped at a failed file resumes there
    if (prefix > lastReported) {
      await report();
    }

    return ok({ processed: startAt + prefix, skipped, failed });
  }

  /** Works out what each file will hold, without writing any */
  private async planResults(
    job: PersistentJob,
    files: readonly string[],
    handler: JobExecutionCallbacks['fileHandler']
  ): Promise<Record<string, string>> {
    const results: Record<string, string> = {};
    let next = 0;
    const worker = async (): Promise<void> => {
      while (next < files.length) {
        const relPath = files[next++]!;
        try {
          if (!(await fileExists(path.join(job.vaultRoot, relPath)))) continue;
          const content = await handler(job.vaultRoot, relPath, job.params);
          if (content !== null) results[relPath] = fingerprint(content);
        } catch {
          // The run itself reports a file it cannot handle
        }
      }
    };
    await Promise.all(Array.from({ length: this.concurrency }, () => worker()));
    return results;
  }
}
