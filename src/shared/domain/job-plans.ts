/**
 * Job plans domain logic (M3 Jobs that keep links working).
 * Pure domain functions calculating what changes across notes.
 */

import { isUnderTag, renamedTag, rewriteInlineTags } from './inline-tags';
import { parseWikilinkContent, formatWikilink, isUnknownWikilink } from './wikilinks';
import { rewriteFolderPrefix, normalizeSlashes } from './image-paths';
import { rewriteLinkAddresses, type LinkMove, type PathExists } from './link-moves';
import { parseFrontmatter, updateFrontmatter } from './frontmatter';
import { renameTagInList } from './tags';
import { resolveLink, type NoteReference } from './links';

export interface NoteRenameJobParams {
  readonly oldTitle: string;
  readonly newTitle: string;
  readonly oldPath: string; // Relative path without .md, e.g. "Work/OldNote"
  readonly newPath: string; // Relative path without .md, e.g. "Work/NewNote"
  /**
   * Other notes that have the same name as the renamed note (path with .md, and modified time).
   * When a source note path is given to the plan, a plain link [[Name]] is only rewritten if it
   * resolves to the renamed note, using the same rules as clicking the link.
   */
  readonly sameNameNotes?: readonly { readonly path: string; readonly modified: number }[];
  /** Modified time of the renamed note, used when a plain link could point at several notes */
  readonly renamedNoteModified?: number;
}

/**
 * Applies `fn` to the parts of a note that are not code: fenced blocks (``` or ~~~) and
 * inline code spans are passed through exactly as written. Links inside code are examples,
 * not links, and a rewrite job must never change them.
 */
function mapOutsideCode(text: string, fn: (part: string) => string): string {
  const lines = text.split('\n');
  const parts: Array<{ text: string; code: boolean }> = [];
  let buffer: string[] = [];
  let fence: { ch: string; len: number } | null = null;

  const flush = (): void => {
    if (buffer.length > 0) {
      parts.push({ text: buffer.join('\n'), code: false });
      buffer = [];
    }
  };

  for (const line of lines) {
    if (fence) {
      parts.push({ text: line, code: true });
      const close = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1]![0] === fence.ch && close[1]!.length >= fence.len) {
        fence = null;
      }
      continue;
    }
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (open) {
      flush();
      fence = { ch: open[1]![0]!, len: open[1]!.length };
      parts.push({ text: line, code: true });
      continue;
    }
    buffer.push(line);
  }
  flush();

  return parts
    .map((p) => (p.code ? p.text : mapOutsideInlineCode(p.text, fn)))
    .join('\n');
}

function mapOutsideInlineCode(text: string, fn: (part: string) => string): string {
  // Inline code never crosses a blank line, so handle one paragraph at a time
  return text
    .split(/(\n[ \t\r]*\n)/)
    .map((piece, i) => (i % 2 === 1 ? piece : mapParagraph(piece, fn)))
    .join('');
}

function mapParagraph(paragraph: string, fn: (part: string) => string): string {
  let result = '';
  let last = 0;
  const runs = /`+/g;
  let match: RegExpExecArray | null;
  while ((match = runs.exec(paragraph))) {
    const run = match[0];
    const closer = new RegExp('(?<!`)`{' + run.length + '}(?!`)', 'g');
    closer.lastIndex = match.index + run.length;
    const close = closer.exec(paragraph);
    if (!close) continue; // a lone backtick is just a character
    const end = close.index + run.length;
    result += fn(paragraph.slice(last, match.index)) + paragraph.slice(match.index, end);
    last = end;
    runs.lastIndex = end;
  }
  return result + fn(paragraph.slice(last));
}

type ParsedWikilink = NonNullable<ReturnType<typeof parseWikilinkContent>>;

/**
 * Gives each wikilink outside code the target `retarget` returns for it (null keeps it). Only the
 * target changes: display text (|alias) and headings (#heading) stay. Unknown forms such as
 * [[Note#^id]] and embeds ![[...]] are kept byte for byte.
 */
function rewriteWikilinks(text: string, retarget: (parsed: ParsedWikilink) => string | null): string {
  return mapOutsideCode(text, (part) =>
    part.replace(/(?<!!)\[\[([^\]\n]+)\]\]/g, (whole: string, inner: string) => {
      if (isUnknownWikilink(inner)) return whole;
      const parsed = parseWikilinkContent(inner);
      if (!parsed) return whole;
      const target = retarget(parsed);
      if (target === null || target === parsed.target) return whole;
      return formatWikilink(target, {
        heading: parsed.heading,
        alias: parsed.alias,
        escapedPipe: parsed.escapedPipe
      });
    })
  );
}

const rewriteMarkdownLinks = (text: string, move: LinkMove): string =>
  mapOutsideCode(text, (part) => rewriteLinkAddresses(part, move));

const samePath = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

export interface FolderRenameJobParams {
  readonly oldFolderRelPath: string; // e.g. "Projects/Alpha"
  readonly newFolderRelPath: string; // e.g. "Projects/Beta"
}

export interface NoteMoveJobParams {
  readonly oldNoteRelPath: string; // e.g. "Work/Note.md"
  readonly newNoteRelPath: string; // e.g. "Archive/Note.md"
}

export interface TagRenameJobParams {
  readonly oldTag: string;
  readonly newTag: string;
}

export interface TagDeleteJobParams {
  readonly tag: string;
}

/**
 * Rewrites the wikilinks and markdown links that point at a renamed note, the note's own included.
 */
export function planNoteRenameLinks(
  text: string,
  params: NoteRenameJobParams,
  sourceNotePath?: string,
  exists?: PathExists
): { changed: boolean; newText: string } {
  if (!text || typeof text !== 'string') {
    return { changed: false, newText: text };
  }

  const normOldTitle = params.oldTitle.toLowerCase().trim();
  const normOldPath = normalizeSlashes(params.oldPath).toLowerCase();
  const normNewTitle = params.newTitle.trim();
  const normNewPath = normalizeSlashes(params.newPath);
  const oldMdFile = `${normOldPath}.md`;

  // With the path of the note that holds the text, only links that really point at the renamed
  // note are rewritten. Without it, every link with a matching name is (the older behaviour).
  const contextual = sourceNotePath !== undefined;
  const renamedNote: NoteReference = {
    path: `${normalizeSlashes(params.oldPath)}.md`,
    title: params.oldTitle,
    modified: params.renamedNoteModified ?? 0
  };
  const candidateNotes: NoteReference[] = [
    renamedNote,
    ...(params.sameNameNotes ?? []).map((n) => ({ path: n.path, modified: n.modified }))
  ];
  // The links of the renamed note itself were written under its old name
  const writtenFrom =
    contextual && samePath(sourceNotePath, `${normNewPath}.md`) ? renamedNote.path : sourceNotePath;

  const plainLinkPointsAtRenamedNote = (target: string): boolean => {
    if (candidateNotes.length === 1) return true;
    const resolved = resolveLink(target, writtenFrom ?? '', candidateNotes);
    return resolved.resolved && samePath(resolved.path ?? '', renamedNote.path);
  };

  // 1. Wikilinks [[...]]
  const withWikilinks = rewriteWikilinks(text, (parsed) => {
    // Path-style link: [[Folder/OldNote]] -> [[Folder/NewNote]]
    if (parsed.target.toLowerCase() === normOldPath) return normNewPath;
    if (parsed.noteName.toLowerCase() !== normOldTitle) return null;

    if (contextual) {
      // A link with a folder in it names exactly one note, and the exact path was checked
      // above, so [[OtherFolder/OldNote]] is a different note and stays as it is. A plain
      // link is only rewritten if it resolves to the renamed note from this source note.
      return !parsed.folder && plainLinkPointsAtRenamedNote(parsed.target) ? normNewTitle : null;
    }
    return parsed.folder ? `${parsed.folder}/${normNewTitle}` : normNewTitle;
  });

  // 2. Markdown links to the note's file
  let newText: string;
  if (contextual) {
    newText = rewriteMarkdownLinks(withWikilinks, {
      from: writtenFrom!,
      to: sourceNotePath,
      moved: (target) => (target.toLowerCase() === oldMdFile ? `${normNewPath}.md` : target),
      exists
    });
  } else {
    const oldFileName = `${normOldTitle}.md`;
    newText = mapOutsideCode(withWikilinks, (part) =>
      part.replace(/\[([^\]]+)\]\(([^)\n]+)\)/g, (whole: string, linkText: string, href: string) => {
        const cleanHref = href.trim().replace(/\\/g, '/');
        const lowerHref = cleanHref.toLowerCase();

        let newHref: string | null = null;
        if (lowerHref === oldMdFile || lowerHref === `./${oldMdFile}`) {
          newHref = `${normNewPath}.md`;
        } else if (lowerHref.endsWith(`/${oldFileName}`)) {
          newHref = cleanHref.slice(0, cleanHref.length - oldFileName.length) + `${normNewTitle}.md`;
        } else if (lowerHref === oldFileName) {
          newHref = `${normNewTitle}.md`;
        }
        return newHref !== null && newHref !== cleanHref ? `[${linkText}](${newHref})` : whole;
      })
    );
  }

  return { changed: newText !== text, newText };
}

/**
 * Rewrites links when a folder is renamed or moved: path-style wikilinks into it, links and images
 * that point into it, and the relative ones of the notes inside it.
 */
export function planFolderRenameLinks(
  text: string,
  params: FolderRenameJobParams,
  noteRelPath?: string,
  exists?: PathExists
): { changed: boolean; newText: string } {
  if (!text || typeof text !== 'string') {
    return { changed: false, newText: text };
  }

  const oldFolder = normalizeSlashes(params.oldFolderRelPath);
  const newFolder = normalizeSlashes(params.newFolderRelPath);

  if (oldFolder === newFolder) {
    return { changed: false, newText: text };
  }

  const moved = (target: string): string => rewriteFolderPrefix(target, oldFolder, newFolder);

  // [[oldFolder/...]] only: a bare [[Name]] means a note, even one named like the folder
  const withWikilinks = rewriteWikilinks(text, (parsed) => {
    const target = normalizeSlashes(parsed.target);
    return target.toLowerCase().startsWith(`${oldFolder.toLowerCase()}/`) ? moved(target) : null;
  });

  const notePath = noteRelPath ?? '';
  const newText = rewriteMarkdownLinks(withWikilinks, {
    // The note was inside the old folder if it is inside the new one now
    from: rewriteFolderPrefix(notePath, newFolder, oldFolder),
    to: notePath,
    moved,
    exists,
    rootPaths: true
  });

  return { changed: newText !== text, newText };
}

/**
 * Rewrites links when a note is moved between folders: the relative links and images of the moved
 * note, and the links in other notes that point at it.
 */
export function planNoteMoveLinks(
  text: string,
  params: NoteMoveJobParams,
  isMovedNote: boolean,
  holderPath?: string,
  exists?: PathExists
): { changed: boolean; newText: string } {
  if (!text || typeof text !== 'string') {
    return { changed: false, newText: text };
  }

  const oldPath = normalizeSlashes(params.oldNoteRelPath);
  const newPath = normalizeSlashes(params.newNoteRelPath);
  const oldPathWithoutMd = oldPath.replace(/\.md$/i, '');
  const newPathWithoutMd = newPath.replace(/\.md$/i, '');
  const oldName = oldPathWithoutMd.slice(oldPathWithoutMd.lastIndexOf('/') + 1);
  const newName = newPathWithoutMd.slice(newPathWithoutMd.lastIndexOf('/') + 1);

  let newText = rewriteWikilinks(text, (parsed) => {
    const target = normalizeSlashes(parsed.target);
    if (samePath(target, oldPathWithoutMd)) return newPathWithoutMd;
    // The moved note's link to itself, when the move had to add a number to its name
    return isMovedNote && samePath(target, oldName) && !samePath(oldName, newName) ? newName : null;
  });

  const from = isMovedNote ? oldPath : holderPath;
  if (from !== undefined) {
    newText = rewriteMarkdownLinks(newText, {
      from,
      to: isMovedNote ? newPath : from,
      moved: (target) => (samePath(target, oldPath) ? newPath : target),
      exists
    });
  }

  return { changed: newText !== text, newText };
}

/** One note of a move of several at once */
export interface BatchMove {
  readonly from: string; // e.g. "Work/Note.md"
  readonly to: string; // e.g. "Archive/Note.md"
  /** Set when the note gets a number: the other notes with its old name, as they were before the move */
  readonly sameNameNotes?: readonly { readonly path: string; readonly modified: number }[];
  /** Modified time of the note, used when a plain link could point at several notes */
  readonly modified?: number;
}

interface BatchIndex {
  readonly byFrom: ReadonlyMap<string, BatchMove>;
  readonly byTo: ReadonlyMap<string, BatchMove>;
  /** The moves that change a note's name, under the old name */
  readonly renamed: ReadonlyMap<string, readonly BatchMove[]>;
}

const fileName = (notePath: string): string =>
  notePath.slice(notePath.lastIndexOf('/') + 1).replace(/\.md$/i, '');

/** Built once for a list of moves: a job asks about every note in the vault */
const batchIndexes = new WeakMap<readonly BatchMove[], BatchIndex>();

function indexBatch(moves: readonly BatchMove[]): BatchIndex {
  const known = batchIndexes.get(moves);
  if (known) return known;
  const byFrom = new Map<string, BatchMove>();
  const byTo = new Map<string, BatchMove>();
  const renamed = new Map<string, BatchMove[]>();
  for (const move of moves) {
    byFrom.set(move.from.toLowerCase(), move);
    byTo.set(move.to.toLowerCase(), move);
    const oldName = fileName(move.from).toLowerCase();
    if (oldName !== fileName(move.to).toLowerCase()) {
      renamed.set(oldName, [...(renamed.get(oldName) ?? []), move]);
    }
  }
  const index = { byFrom, byTo, renamed };
  batchIndexes.set(moves, index);
  return index;
}

/**
 * Rewrites links when several notes are moved at once, in one pass over each note: the links that
 * point at a moved note, and the relative links and images of a moved one.
 */
export function planBatchMoveLinks(
  text: string,
  moves: readonly BatchMove[],
  holderPath: string,
  exists?: PathExists
): { changed: boolean; newText: string } {
  if (!text || typeof text !== 'string') {
    return { changed: false, newText: text };
  }

  const { byFrom, byTo, renamed } = indexBatch(moves);
  // The links of a moved note were written where it was
  const writtenFrom = byTo.get(holderPath.toLowerCase())?.from ?? holderPath;

  const withWikilinks = rewriteWikilinks(text, (parsed) => {
    const target = normalizeSlashes(parsed.target);
    const direct = byFrom.get(`${target.toLowerCase()}.md`);
    if (direct) return direct.to.replace(/\.md$/i, '');

    // A plain link to a note that got a number needs the new name
    if (parsed.folder) return null;
    for (const move of renamed.get(parsed.noteName.toLowerCase()) ?? []) {
      const resolved = resolveLink(target, writtenFrom, [
        { path: move.from, modified: move.modified ?? 0 },
        ...(move.sameNameNotes ?? [])
      ]);
      if (resolved.resolved && samePath(resolved.path ?? '', move.from)) return fileName(move.to);
    }
    return null;
  });

  const newText = rewriteMarkdownLinks(withWikilinks, {
    from: writtenFrom,
    to: holderPath,
    moved: (target) => byFrom.get(target.toLowerCase())?.to ?? target,
    exists
  });

  return { changed: newText !== text, newText };
}

/**
 * Rewrites a note for tag.rename jobs: the tags in its properties block and those typed in its text.
 */
export function planTagRename(
  text: string,
  params: TagRenameJobParams
): { changed: boolean; newText: string } {
  const fm = parseFrontmatter(text);
  if (fm.isBroken) {
    return { changed: false, newText: text };
  }

  // Only the tags key and the typed tags change; every other byte stays
  const listed = fm.tags.some((t) => isUnderTag(t, params.oldTag))
    ? updateFrontmatter(text, { tags: renameTagInList(fm.tags, params.oldTag, params.newTag) })
    : text;
  const newText = rewriteInlineTags(listed, (t) => renamedTag(t, params.oldTag, params.newTag));
  return { changed: newText !== text, newText };
}

/**
 * Takes a tag, and the tags inside it, off a note for tag.delete jobs. A typed tag keeps its word.
 */
export function planTagDelete(
  text: string,
  params: TagDeleteJobParams
): { changed: boolean; newText: string } {
  const fm = parseFrontmatter(text);
  if (fm.isBroken) {
    return { changed: false, newText: text };
  }

  const listed = fm.tags.some((t) => isUnderTag(t, params.tag))
    ? updateFrontmatter(text, { tags: fm.tags.filter((t) => !isUnderTag(t, params.tag)) })
    : text;
  const newText = rewriteInlineTags(listed, (t) => (isUnderTag(t, params.tag) ? null : t));
  return { changed: newText !== text, newText };
}
