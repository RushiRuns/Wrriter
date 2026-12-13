/**
 * What a tab knows about its note besides the text in the editor. It is read the same way when the
 * note is opened and when it is read again after another program changed it, so nothing stale is
 * ever written back.
 */
import { parseFrontmatter } from '../../shared/domain/frontmatter';
import { extractTitleFromBody, noteTitle } from '../../shared/domain/titles';

export interface NoteFields {
  /** The name the tab and the list show */
  title: string;
  /** The first line, which a change of renames the file when the two matched */
  heading: string;
  tags: readonly string[];
  status: string | null;
  created: string | null;
  /** The frontmatter could not be read: it is shown as text and never rewritten as properties */
  isBrokenFrontmatter: boolean;
  /** The frontmatter block as it is on disk ('' when the note has none) */
  frontmatterRaw: string;
}

export function readNoteFields(rawText: string, fallbackTitle: string): NoteFields {
  const fm = parseFrontmatter(rawText);
  // The title is the first line of the note itself, not of the properties block above it
  // (an opening --- that is never closed is not a properties block: all of it is text)
  const firstLine = extractTitleFromBody(fm.isUnclosed ? rawText : fm.body);
  const heading = firstLine || fallbackTitle;
  const title = noteTitle(firstLine, fallbackTitle);
  if (fm.isBroken) {
    return { title, heading, tags: [], status: null, created: null, isBrokenFrontmatter: true, frontmatterRaw: '' };
  }
  return {
    title,
    heading,
    tags: fm.tags,
    status: fm.status,
    created: fm.created,
    isBrokenFrontmatter: false,
    frontmatterRaw: fm.hasFrontmatter ? fm.raw : ''
  };
}

export interface PropertiesOfTab {
  /** The note as the tab last read or saved it */
  readonly lastSavedText?: string | undefined;
  readonly tags?: readonly string[] | undefined;
  readonly status?: string | null | undefined;
  readonly created?: string | null | undefined;
  readonly isBrokenFrontmatter?: boolean | undefined;
}

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value, i) => value === b[i]);

/**
 * Another program (or a tag rename) changed only the properties of a note that has unsaved text,
 * and the tags and status were not changed in the tab: the tab takes the new properties and keeps
 * its text, and nothing is lost either way. Null when the two changes cannot be put together like
 * that, so a copy of the other version has to be kept.
 */
export function mergeOutsideProperties(
  tab: PropertiesOfTab,
  outsideText: string
): Omit<NoteFields, 'title' | 'heading'> | null {
  if (tab.lastSavedText === undefined || tab.isBrokenFrontmatter) return null;
  const before = parseFrontmatter(tab.lastSavedText);
  const after = parseFrontmatter(outsideText);
  if (before.isBroken || after.isBroken || before.isUnclosed || after.isUnclosed) return null;
  if (before.body !== after.body) return null;
  if (!sameList(tab.tags ?? [], before.tags) || (tab.status ?? null) !== before.status) return null;
  const { title: _title, heading: _heading, ...fields } = readNoteFields(outsideText, '');
  return { ...fields, created: fields.created ?? tab.created ?? null };
}
