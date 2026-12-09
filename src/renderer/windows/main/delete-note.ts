/**
 * Deleting a note that may be open in the editor. The editor is asked to save what was typed, so it
 * goes to the Recycle Bin with the note, and to write nothing more while the delete runs. Its tab
 * goes only when the note is really gone: when the delete fails, everything stays as it was.
 */
import type { AppError, Result } from '../../../shared/result';
import {
  NOTE_DELETE_FAILED_EVENT,
  NOTE_DELETING_EVENT,
  type NoteDeleteDetail,
  type NoteDeletingDetail
} from '../../editor/path-events';

export type DeleteOutcome =
  /** textSaved is false when what was typed last could not be written before the note went */
  | { readonly deleted: true; readonly textSaved: boolean }
  | { readonly deleted: false; readonly error: AppError };

export async function deleteOpenNote(
  path: string,
  remove: (path: string) => Promise<Result<void>>,
  target: EventTarget = window
): Promise<DeleteOutcome> {
  const pending: Promise<boolean>[] = [];
  target.dispatchEvent(new CustomEvent<NoteDeletingDetail>(NOTE_DELETING_EVENT, { detail: { path, pending } }));
  const textSaved = (await Promise.all(pending)).every(Boolean);

  let error: AppError | null = null;
  try {
    const res = await remove(path);
    // A note that is already gone counts as deleted
    if (!res.ok && res.error.kind !== 'notFound') error = res.error;
  } catch (e) {
    error = { kind: 'unexpected', message: e instanceof Error ? e.message : 'the delete did not work' };
  }

  if (!error) return { deleted: true, textSaved };
  target.dispatchEvent(new CustomEvent<NoteDeleteDetail>(NOTE_DELETE_FAILED_EVENT, { detail: { path } }));
  return { deleted: false, error };
}

export function deleteFailedNotice(title: string, reason: string): string {
  return `Could not delete "${title}": ${reason}. The note is still here.`;
}

export function deletedWithoutLastTextNotice(title: string): string {
  return `"${title}" is in the Recycle Bin without your last changes, which could not be saved first.`;
}
