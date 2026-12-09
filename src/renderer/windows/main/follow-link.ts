/**
 * Making the note a link points at, when there is none. A link only looks missing: the file may
 * well be there (the name was cleaned for Windows, or the list of notes is behind), so a note is
 * never written over, only opened or given the next free name.
 */
import { areNamesEqualCaseInsensitive, formatClashName, sanitizeFileName } from '../../../shared/domain/names';
import { extractTitleFromBody } from '../../../shared/domain/titles';
import { parseFrontmatter } from '../../../shared/domain/frontmatter';
import type { AppError, Result } from '../../../shared/result';

export interface LinkNoteFiles {
  read(path: string): Promise<Result<{ readonly text: string }>>;
  /** Writes only when the file holds `expected` or is not there; otherwise says what it holds */
  save(path: string, text: string, expected: string): Promise<Result<{ readonly outsideText?: string | undefined }>>;
}

export type LinkedNote =
  | { readonly ok: true; readonly path: string }
  | { readonly ok: false; readonly error: AppError };

/**
 * Where the note for a [[link]] with no note goes. [[Folder/Note]] names its folder from the top
 * of the vault, which is how such a link is looked up; a plain [[Note]] goes beside the note that
 * holds the link.
 */
export function missingNoteFor(target: string, sourceNotePath: string): { folder: string; title: string } {
  const parts = target
    .replace(/\\/g, '/')
    .replace(/\.md$/i, '')
    .split('/')
    .map((part) => part.trim())
    .filter((part) => part !== '' && part !== '.' && part !== '..');
  const title = parts.pop() ?? 'Untitled';
  const source = sourceNotePath.replace(/\\/g, '/');
  const folder = parts.length > 0 ? parts.map(sanitizeFileName).join('/') : source.slice(0, Math.max(0, source.lastIndexOf('/')));
  return { folder, title };
}

async function makeUnlessThere(path: string, title: string, files: LinkNoteFiles): Promise<LinkedNote> {
  const saved = await files.save(path, `# ${title}\n\n`, '');
  // A file that appeared meanwhile (a second click) was left alone, and is the one to open
  return saved.ok ? { ok: true, path } : { ok: false, error: saved.error };
}

/** The note for a missing [[link]]: made under the first free name, or found already there */
export async function createNoteForLink(folder: string, title: string, files: LinkNoteFiles): Promise<LinkedNote> {
  const base = sanitizeFileName(title);
  // Whether the file name says what the link says, or characters had to be left out of it
  const nameIsTitle = areNamesEqualCaseInsensitive(base, title.replace(/\s+/g, ' ').trim());
  for (let n = 1; ; n++) {
    const name = formatClashName(base, n);
    const path = folder ? `${folder}/${name}` : name;
    const there = await files.read(path);
    if (!there.ok) {
      if (there.error.kind !== 'notFound') return { ok: false, error: there.error };
      return makeUnlessThere(path, title, files);
    }
    // The file the link names, or the note an earlier click on this link made
    const heading = extractTitleFromBody(parseFrontmatter(there.value.text).body);
    if ((n === 1 && nameIsTitle) || areNamesEqualCaseInsensitive(heading, title)) return { ok: true, path };
  }
}

/** The note for a markdown link [text](path.md), which names its file exactly */
export async function openOrCreateLinkedFile(path: string, title: string, files: LinkNoteFiles): Promise<LinkedNote> {
  const there = await files.read(path);
  if (there.ok) return { ok: true, path };
  if (there.error.kind !== 'notFound') return { ok: false, error: there.error };
  return makeUnlessThere(path, title, files);
}
