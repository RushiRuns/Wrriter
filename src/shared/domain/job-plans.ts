/**
 * Job plans domain logic (M3 Jobs that keep links working).
 * Pure domain functions calculating what changes across notes.
 */

import { parseWikilinkContent, formatWikilink, isUnknownWikilink } from './wikilinks';
import {
  rebaseRelativeImagePath,
  rewriteFolderPrefix,
  rewriteImageHrefsInText,
  getParentDir,
  normalizeSlashes
} from './image-paths';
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
    .split(/(\n[ \t]*\n)/)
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

/** Resolves a markdown link's href against the folder of the note that contains it. */
function resolveHrefFromNote(href: string, sourceNotePath: string): string {
  const folder = getParentDir(sourceNotePath);
  const parts = (folder ? `${folder}/${href}` : href).split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') stack.pop();
    else stack.push(part);
  }
  return stack.join('/');
}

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

/**
 * Rewrites wikilinks in text matching a target name or target path.
 * Only the link target is rewritten; display text (|alias) and headings (#heading) are preserved.
 * Unknown forms such as [[Note#^id]] and embeds ![[...]] are kept byte for byte.
 */
export function planNoteRenameLinks(
  text: string,
  params: NoteRenameJobParams,
  sourceNotePath?: string
): { changed: boolean; newText: string } {
  if (!text || typeof text !== 'string') {
    return { changed: false, newText: text };
  }

  const normOldTitle = params.oldTitle.toLowerCase().trim();
  const normOldPath = normalizeSlashes(params.oldPath).toLowerCase();
  const normNewTitle = params.newTitle.trim();
  const normNewPath = normalizeSlashes(params.newPath);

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
  const plainLinkPointsAtRenamedNote = (target: string): boolean => {
    if (candidateNotes.length === 1) return true;
    const resolved = resolveLink(target, sourceNotePath ?? '', candidateNotes);
    return resolved.resolved && resolved.path?.toLowerCase() === renamedNote.path.toLowerCase();
  };

  let changed = false;

  // 1. Rewrite wikilinks [[...]]
  // Regex matches [[...]] NOT preceded by '!'
  const wikiRegex = /(^|[^!])\[\[([^\]\n]+)\]\]/g;

  let intermediateText = mapOutsideCode(text, (part) => part.replace(wikiRegex, (fullMatch, prefix, inner) => {
    // Check if inner is an unknown form like #^id
    if (isUnknownWikilink(inner)) {
      return fullMatch;
    }

    const parsed = parseWikilinkContent(inner);
    if (!parsed) {
      return fullMatch;
    }

    const targetLower = parsed.target.toLowerCase();
    const noteNameLower = parsed.noteName.toLowerCase();

    let newTarget: string | null = null;

    if (targetLower === normOldPath) {
      // Path-style link: [[Folder/OldNote]] -> [[Folder/NewNote]]
      newTarget = normNewPath;
    } else if (noteNameLower === normOldTitle) {
      if (contextual) {
        // A link with a folder in it names exactly one note, and the exact path was checked
        // above, so [[OtherFolder/OldNote]] is a different note and stays as it is. A plain
        // link is only rewritten if it resolves to the renamed note from this source note.
        if (!parsed.folder && plainLinkPointsAtRenamedNote(parsed.target)) {
          newTarget = normNewTitle;
        }
      } else if (parsed.folder) {
        // Plain link or disambiguated note name: [[OldNote]] -> [[NewNote]]
        newTarget = `${parsed.folder}/${normNewTitle}`;
      } else {
        newTarget = normNewTitle;
      }
    }

    if (newTarget !== null && newTarget !== parsed.target) {
      changed = true;
      const formatted = formatWikilink(newTarget, {
        heading: parsed.heading,
        alias: parsed.alias,
        escapedPipe: parsed.escapedPipe
      });
      return `${prefix}${formatted}`;
    }

    return fullMatch;
  }));

  // 2. Rewrite vault markdown links [text](oldPath.md)
  const mdLinkRegex = /\[([^\]]+)\]\(([^)\n]+)\)/g;
  const oldMdFile = `${normOldPath}.md`;
  const oldFileName = `${normOldTitle}.md`;

  const newText = mapOutsideCode(intermediateText, (part) => part.replace(mdLinkRegex, (fullMatch, linkText, href) => {
    const cleanHref = href.trim().replace(/\\/g, '/');
    const lowerHref = cleanHref.toLowerCase();

    // Check if href links to the old note
    let newHref: string | null = null;
    if (contextual) {
      // The href is relative to the folder of the note that holds the link
      if (resolveHrefFromNote(cleanHref, sourceNotePath!).toLowerCase() === oldMdFile) {
        newHref =
          lowerHref === oldMdFile || lowerHref === `./${oldMdFile}`
            ? `${normNewPath}.md`
            : cleanHref.slice(0, cleanHref.length - oldFileName.length) + `${normNewTitle}.md`;
      }
    } else if (lowerHref === oldMdFile || lowerHref === `./${oldMdFile}`) {
      newHref = `${normNewPath}.md`;
    } else if (lowerHref.endsWith(`/${oldFileName}`)) {
      newHref = cleanHref.slice(0, cleanHref.length - oldFileName.length) + `${normNewTitle}.md`;
    } else if (lowerHref === oldFileName) {
      newHref = `${normNewTitle}.md`;
    }

    if (newHref !== null && newHref !== cleanHref) {
      changed = true;
      return `[${linkText}](${newHref})`;
    }

    return fullMatch;
  }));

  return { changed, newText };
}

/**
 * Rewrites path-style wikilinks and relative image paths when a folder is renamed.
 */
export function planFolderRenameLinks(
  text: string,
  params: FolderRenameJobParams,
  noteRelPath?: string
): { changed: boolean; newText: string } {
  if (!text || typeof text !== 'string') {
    return { changed: false, newText: text };
  }

  const oldFolder = normalizeSlashes(params.oldFolderRelPath);
  const newFolder = normalizeSlashes(params.newFolderRelPath);

  if (oldFolder === newFolder) {
    return { changed: false, newText: text };
  }

  let changed = false;

  // 1. Rewrite path-style wikilinks [[oldFolder/...]] -> [[newFolder/...]]
  const wikiRegex = /(^|[^!])\[\[([^\]\n]+)\]\]/g;
  let intermediate = mapOutsideCode(text, (part) => part.replace(wikiRegex, (fullMatch, prefix, inner) => {
    if (isUnknownWikilink(inner)) return fullMatch;
    const parsed = parseWikilinkContent(inner);
    if (!parsed) return fullMatch;

    const normTarget = normalizeSlashes(parsed.target);
    if (normTarget.startsWith(`${oldFolder}/`) || normTarget === oldFolder) {
      const updatedTarget = rewriteFolderPrefix(normTarget, oldFolder, newFolder);
      if (updatedTarget !== normTarget) {
        changed = true;
        const formatted = formatWikilink(updatedTarget, {
          heading: parsed.heading,
          alias: parsed.alias,
          escapedPipe: parsed.escapedPipe
        });
        return `${prefix}${formatted}`;
      }
    }
    return fullMatch;
  }));

  // 2. Rewrite markdown links and image paths
  const mdLinkRegex = /(!?)\[([^\]]*)\]\(([^)\n]+)\)/g;
  const newText = mapOutsideCode(intermediate, (part) => part.replace(mdLinkRegex, (fullMatch, isBang, label, href) => {
    const cleanHref = href.trim().replace(/\\/g, '/');
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(cleanHref)) {
      return fullMatch;
    }

    const normHref = normalizeSlashes(cleanHref);
    if (normHref.startsWith(`${oldFolder}/`) || normHref === oldFolder) {
      const updatedHref = rewriteFolderPrefix(normHref, oldFolder, newFolder);
      if (updatedHref !== normHref) {
        changed = true;
        return `${isBang}[${label}](${updatedHref})`;
      }
    }

    return fullMatch;
  }));

  return { changed, newText };
}

/**
 * Rewrites path-style links and relative image paths when a note is moved between folders.
 */
export function planNoteMoveLinks(
  text: string,
  params: NoteMoveJobParams,
  isMovedNote: boolean
): { changed: boolean; newText: string } {
  if (!text || typeof text !== 'string') {
    return { changed: false, newText: text };
  }

  const oldPathWithoutMd = normalizeSlashes(params.oldNoteRelPath).replace(/\.md$/i, '');
  const newPathWithoutMd = normalizeSlashes(params.newNoteRelPath).replace(/\.md$/i, '');
  const oldDir = getParentDir(params.oldNoteRelPath);
  const newDir = getParentDir(params.newNoteRelPath);

  let changed = false;
  let currentText = text;

  // 1. If this is another note linking to the moved note via path-style wikilink:
  if (!isMovedNote) {
    const wikiRegex = /(^|[^!])\[\[([^\]\n]+)\]\]/g;
    currentText = mapOutsideCode(currentText, (part) => part.replace(wikiRegex, (fullMatch, prefix, inner) => {
      if (isUnknownWikilink(inner)) return fullMatch;
      const parsed = parseWikilinkContent(inner);
      if (!parsed) return fullMatch;

      const normTarget = normalizeSlashes(parsed.target);
      if (normTarget.toLowerCase() === oldPathWithoutMd.toLowerCase()) {
        changed = true;
        const formatted = formatWikilink(newPathWithoutMd, {
          heading: parsed.heading,
          alias: parsed.alias,
          escapedPipe: parsed.escapedPipe
        });
        return `${prefix}${formatted}`;
      }
      return fullMatch;
    }));
  }

  // 2. If this is the moved note itself, rebase its relative image paths:
  if (isMovedNote && oldDir !== newDir) {
    const imgRes = rewriteImageHrefsInText(currentText, (rawHref) => {
      return rebaseRelativeImagePath(oldDir, newDir, rawHref);
    });
    if (imgRes.changed) {
      changed = true;
      currentText = imgRes.newText;
    }
  }

  return { changed, newText: currentText };
}

/**
 * Rewrites tags in note frontmatter for tag.rename jobs.
 */
export function planTagRename(
  text: string,
  params: TagRenameJobParams
): { changed: boolean; newText: string } {
  const fm = parseFrontmatter(text);
  if (fm.isBroken) {
    return { changed: false, newText: text };
  }

  const updatedTags = renameTagInList(fm.tags, params.oldTag, params.newTag);
  const newText = updateFrontmatter(text, { tags: updatedTags });
  return {
    changed: newText !== text,
    newText
  };
}
