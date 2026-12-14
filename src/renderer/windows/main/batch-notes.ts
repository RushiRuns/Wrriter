/**
 * Moving or deleting several notes, some of which may be open in the editor. Each is saved and held
 * first, so that what was typed goes with it and no save puts a file back where it was.
 */
import type { DeleteNotesResult, MoveNotesResult } from '../../../shared/ipc/contracts';
import type { Result } from '../../../shared/result';
import {
  announceNoteMoved,
  NOTE_DELETE_FAILED_EVENT,
  NOTE_DELETING_EVENT,
  type NoteDeleteDetail,
  type NoteDeletingDetail
} from '../../editor/path-events';

/** Asks the editor to save these notes and hold back later saves */
async function holdNotes(paths: readonly string[], target: EventTarget): Promise<void> {
  const pending: Promise<boolean>[] = [];
  for (const path of paths) {
    target.dispatchEvent(new CustomEvent<NoteDeletingDetail>(NOTE_DELETING_EVENT, { detail: { path, pending } }));
  }
  await Promise.all(pending);
}

/** Lets the held notes be edited and saved again */
function releaseNotes(paths: readonly string[], target: EventTarget): void {
  for (const path of paths) {
    target.dispatchEvent(new CustomEvent<NoteDeleteDetail>(NOTE_DELETE_FAILED_EVENT, { detail: { path } }));
  }
}

export async function moveOpenNotes(
  paths: readonly string[],
  move: (paths: readonly string[]) => Promise<Result<MoveNotesResult>>,
  target: EventTarget = window
): Promise<Result<MoveNotesResult>> {
  await holdNotes(paths, target);
  try {
    const res = await move(paths);
    // The open tabs take the new paths before their held saves go on
    if (res.ok) for (const { from, to } of res.value.moved) announceNoteMoved(from, to);
    return res;
  } finally {
    releaseNotes(paths, target);
  }
}

export async function deleteOpenNotes(
  paths: readonly string[],
  remove: (paths: readonly string[]) => Promise<Result<DeleteNotesResult>>,
  target: EventTarget = window
): Promise<Result<DeleteNotesResult>> {
  await holdNotes(paths, target);
  let gone: readonly string[] = [];
  try {
    const res = await remove(paths);
    if (res.ok) gone = res.value.deleted;
    for (const path of gone) target.dispatchEvent(new CustomEvent('wrriter:note-deleted', { detail: { path } }));
    return res;
  } finally {
    releaseNotes(paths.filter((path) => !gone.includes(path)), target);
  }
}
