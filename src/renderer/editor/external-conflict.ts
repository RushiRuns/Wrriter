import type { AppError, Result } from '../../shared/result';
import { describeSaveError } from './save-coordinator';

/**
 * A note with unsaved edits that was also changed on disk by another program: the version from
 * disk is kept as "Name (External).md" next to the note (a second one as "Name (External 2).md").
 */

/** How often open notes are checked for outside changes as a backup (ms). Events and window focus do the rest. */
export const EXTERNAL_CHECK_SAFETY_MS = 30_000;

/** The most copies of one note that are kept; after that no more are made */
export const EXTERNAL_COPY_LIMIT = 100;

/** What the editor needs to read and write notes; both go through the main process */
export interface ConflictIo {
  read(path: string): Promise<Result<{ readonly text: string }>>;
  save(path: string, text: string): Promise<Result<unknown>>;
}

export type ConflictCopy =
  /** A new copy was written */
  | { readonly kind: 'saved'; readonly name: string }
  /** A copy with exactly this version was already there, so nothing new was written */
  | { readonly kind: 'existing'; readonly name: string }
  /** No copy could be made */
  | { readonly kind: 'failed'; readonly reason: string };

/** "Note (External).md" for the first copy, then "Note (External 2).md", "Note (External 3).md" */
export function externalCopyName(baseName: string, n: number): string {
  return n <= 1 ? `${baseName} (External).md` : `${baseName} (External ${n}).md`;
}

/**
 * Saves the version of a note that is on disk as a copy next to it. A copy that already exists is
 * never overwritten: the next free number is used. If a copy has exactly this version already, that
 * one is reported and nothing new is written. The result says what really happened, so the notice
 * can be true.
 */
export async function saveExternalCopy(notePath: string, outsideText: string, io: ConflictIo): Promise<ConflictCopy> {
  const slash = notePath.lastIndexOf('/');
  const dir = slash >= 0 ? notePath.slice(0, slash) : '';
  const fileName = notePath.slice(slash + 1);
  const baseName = fileName.replace(/\.md$/i, '');

  for (let n = 1; n <= EXTERNAL_COPY_LIMIT; n++) {
    const name = externalCopyName(baseName, n);
    const path = dir ? `${dir}/${name}` : name;

    const existing = await io.read(path);
    if (existing.ok) {
      if (existing.value.text === outsideText) return { kind: 'existing', name };
      continue;
    }
    if (existing.error.kind !== 'notFound') {
      return { kind: 'failed', reason: describeSaveError(existing.error as AppError) };
    }

    const saved = await io.save(path, outsideText);
    if (!saved.ok) return { kind: 'failed', reason: describeSaveError(saved.error as AppError) };
    return { kind: 'saved', name };
  }

  return { kind: 'failed', reason: `there are already ${EXTERNAL_COPY_LIMIT} copies of this note` };
}

/** The notice for the user, true to what happened */
export function externalCopyNotice(title: string, copy: ConflictCopy): string {
  switch (copy.kind) {
    case 'saved':
      return `"${title}" was edited outside Wrriter. External version saved as ${copy.name}.`;
    case 'existing':
      return `"${title}" was edited outside Wrriter. That version is already saved as ${copy.name}.`;
    case 'failed':
      return `Could not save a copy of the version of "${title}" that was changed outside Wrriter: ${copy.reason}. Wrriter will try again.`;
  }
}
