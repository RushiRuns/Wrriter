/**
 * Sends several notes to the Recycle Bin as one job. The list is saved before the first note goes,
 * so a quit halfway finishes at the next start. A note that will not go is reported and left: it is
 * not tried again behind the user's back.
 */
import { randomUUID } from 'crypto';
import { err, ok, type Result } from '../../shared/result';
import type { BatchFailure, DeleteNotesResult } from '../../shared/ipc/contracts';
import { normalizeSlashes } from '../../shared/domain/image-paths';
import type { JobService } from './job-service';
import type { NoteService } from './note-service';

const JOB_TYPE = 'notes.delete';

interface DeleteParams {
  readonly batchId: string;
  readonly paths: readonly string[];
}

export class BatchDeleteService {
  private readonly jobService: JobService;
  private readonly outcomes = new Map<string, DeleteNotesResult>();

  constructor(jobService: JobService, noteService: NoteService) {
    this.jobService = jobService;
    // The notes go in the finder: there is nothing to rewrite afterwards
    jobService.registerHandler(JOB_TYPE, async () => null);
    jobService.registerFinder(JOB_TYPE, async (vaultRoot, params) => {
      const { batchId, paths } = params as DeleteParams;
      const deleted: string[] = [];
      const failed: BatchFailure[] = [];
      for (const notePath of paths) {
        const res = await noteService.deleteNote(vaultRoot, notePath);
        // Gone already: done before a quit, or removed by another program
        if (res.ok || res.error.kind === 'notFound') deleted.push(notePath);
        else failed.push({ path: notePath, reason: res.error.kind });
      }
      this.outcomes.set(batchId, { deleted, failed });
      return { files: [] };
    });
  }

  async deleteNotes(vaultId: string, vaultRoot: string, paths: readonly string[]): Promise<Result<DeleteNotesResult>> {
    const batchId = `batch-${randomUUID()}`;
    const params: DeleteParams = { batchId, paths: [...new Set(paths.map((p) => normalizeSlashes(p)))] };
    const jobRes = await this.jobService.submitJob(
      vaultId,
      vaultRoot,
      JOB_TYPE,
      null,
      params as unknown as Record<string, unknown>
    );
    if (!jobRes.ok) return jobRes;

    const outcome = this.outcomes.get(batchId);
    this.outcomes.delete(batchId);
    return outcome ? ok(outcome) : err({ kind: 'unexpected', message: 'the delete did not work' });
  }
}
