/**
 * The name of a new blank note (Ctrl+N). Nothing is written until something is typed, so the name
 * has to be free both on disk and among the open tabs, which may hold a note that is not saved yet.
 * The titles on screen say nothing about this: they are one folder or tag, and a title is not a
 * file name.
 */
import { formatClashName } from '../../../shared/domain/names';
import type { AppError, Result } from '../../../shared/result';

export type FreeNote =
  | { readonly ok: true; readonly path: string; readonly title: string }
  | { readonly ok: false; readonly error: AppError };

export async function freeNotePath(
  folder: string,
  base: string,
  read: (path: string) => Promise<Result<unknown>>,
  openPaths: readonly string[]
): Promise<FreeNote> {
  const open = new Set(openPaths.map((path) => path.toLowerCase()));
  for (let n = 1; n <= 1000; n++) {
    const file = formatClashName(base, n);
    const path = folder ? `${folder}/${file}` : file;
    if (open.has(path.toLowerCase())) continue;
    const there = await read(path);
    // A file that is held by another program is still a file
    if (there.ok || there.error.kind === 'locked') continue;
    if (there.error.kind !== 'notFound') return { ok: false, error: there.error };
    return { ok: true, path, title: file.slice(0, -'.md'.length) };
  }
  return { ok: false, error: { kind: 'ruleViolation', rule: `there are too many notes called ${base}` } };
}
