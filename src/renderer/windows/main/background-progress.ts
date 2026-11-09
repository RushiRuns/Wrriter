import type { IndexProgressEvent, JobNoticeEvent } from '../../../shared/ipc/contracts';

/**
 * Background work that has its progress shown in the small pill in the corner of the main
 * window: "Indexing 12,400 of 50,000" or "Updating links 120 of 3,400".
 */
export interface BackgroundWork {
  readonly source: 'index' | 'job';
  readonly message: string;
}

/** What the pill shows after an index progress report. Indexing that has ended clears it. */
export function afterIndexProgress(current: BackgroundWork | null, progress: IndexProgressEvent): BackgroundWork | null {
  if (progress.isIndexing) return { source: 'index', message: progress.message };
  return current?.source === 'index' ? null : current;
}

/**
 * What the pill shows after a job message, and the pop-up notice to show, if any. Progress goes
 * to the pill. The last message of a job (finished, or could not finish) clears the pill and
 * shows as the usual pop-up notice.
 */
export function afterJobNotice(
  current: BackgroundWork | null,
  notice: JobNoticeEvent
): { work: BackgroundWork | null; notice: string | null } {
  if (notice.kind === 'progress') {
    return { work: { source: 'job', message: notice.message }, notice: null };
  }
  return { work: current?.source === 'job' ? null : current, notice: notice.message };
}
