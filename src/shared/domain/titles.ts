import { sanitizeFileName } from './names';
import {
  LINK_DESTINATION,
  LINK_LABEL,
  splitDestination,
  unescapeLinkLabel
} from '../markdown/link-patterns';

/** ![alt](address), the address in group 1 */
const IMAGE_PATTERN = `!\\[${LINK_LABEL}\\]\\((${LINK_DESTINATION})\\)`;
const IMAGE_ONLY_LINE = new RegExp(`^${IMAGE_PATTERN}$`);
const IMAGES = new RegExp(IMAGE_PATTERN, 'g');
/** [label](address), the label in group 1 */
const LINKS = new RegExp(`\\[(${LINK_LABEL})\\]\\(${LINK_DESTINATION}\\)`, 'g');
const linkText = (_match: string, label: string): string => unescapeLinkLabel(label);

/**
 * Extracts a note title from its first line:
 * - Removes leading ATX heading markers (# to ######) and surrounding whitespace.
 * - If the line is empty or whitespace-only, returns empty string.
 */
export function extractTitleFromFirstLine(firstLine: string | undefined): string {
  if (!firstLine) return '';
  const trimmed = firstLine.trim();
  // Strip 1-6 leading hashes followed by optional whitespace
  const match = trimmed.match(/^#{1,6}\s*(.*)$/);
  if (match && match[1] !== undefined) {
    return match[1].trim();
  }
  return trimmed;
}

/** A horizontal rule written as three or more dashes, asterisks or underscores */
export function isSeparatorLine(line: string): boolean {
  return /^(?:-{3,}|\*{3,}|_{3,})$/.test(line.trim());
}

/** A line that holds only an image: it is a picture, not a title */
function isImageOnlyLine(line: string): boolean {
  return IMAGE_ONLY_LINE.test(line) ||/^!\[\[[^\]]+\]\]$/.test(line);
}

/** A task's bullet and box (`- [ ]`, `- [x]` or a custom state) at the start of a line */
const TASK_MARKER = /^[-*+]\s+\[[^\]]\](?:\s+|$)/;

/** A task's box left without its bullet, as older versions saved it in a preview */
const LEFTOVER_TASK_BOX = /^\[[ xX/]\](?:\s+|$)/;

/**
 * A preview saved by an older version can still start with a task's box. The search index keeps
 * previews until the note changes, so the list removes it when it draws the row.
 */
export function stripTaskBox(preview: string): string {
  return preview.replace(LEFTOVER_TASK_BOX, '');
}

/** A line that is only an HTML comment, such as the one that keeps a table's column widths */
const COMMENT_ONLY_LINE = /^<!--(?:(?!-->).)*-->$/;
/** The line of dashes under a table's first row */
const TABLE_RULE = /^\|[\s:|-]*-[\s:|-]*\|$/;

/** Lines the title and the preview both pass over */
function isSkippedTitleLine(line: string): boolean {
  return !line || isSeparatorLine(line) || isImageOnlyLine(line) || /^#{1,6}\s*$/.test(line) || COMMENT_ONLY_LINE.test(line);
}

/**
 * Index of the line that is the note's title: the first line that is not empty, a separator,
 * an image on its own, or an empty heading. -1 when there is none. The title and the preview
 * both use this, so they never disagree about which line is the title.
 */
export function findTitleLineIndex(lines: readonly string[]): number {
  for (let i = 0; i < lines.length; i++) {
    if (!isSkippedTitleLine((lines[i] ?? '').trim())) return i;
  }
  return -1;
}

/** The text of a markdown line as it reads in the editor: block markers and inline marks removed */
export function cleanTitleText(line: string): string {
  return line
    .trim()
    .replace(/^(?:>\s*|#{1,6}\s*|[-*+]\s+(?:\[[ xX]\]\s*)?|\d+[.)]\s+)+/, '')
    .replace(/^\[![^\]]+\][+-]?\s*/, '')
    .replace(IMAGES, '')
    .replace(/!\[\[[^\]]+\]\]/g, '')
    .replace(/<[^>]+>/g, '')
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, '$1')
    .replace(LINKS, linkText)
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/_([^_]+)_/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * The title of a note from its markdown body (without the properties block). It is the same text
 * the editor shows in the first line of the note: separators and lone images are passed over, and
 * heading, list and quote markers and bold, italic and link marks are removed.
 */
export function extractTitleFromBody(body: string | undefined): string {
  if (!body) return '';
  const lines = body.split(/\r?\n/);
  const at = findTitleLineIndex(lines);
  if (at < 0) return '';
  const first = (lines[at] ?? '').trim();
  if (/^(?:```|~~~)/.test(first)) {
    // A note that starts with a code block takes the first line of the code
    for (let i = at + 1; i < lines.length; i++) {
      const inner = (lines[i] ?? '').trim();
      if (/^(?:```|~~~)/.test(inner)) break;
      if (inner) return inner;
    }
    return '';
  }
  return cleanTitleText(first);
}

/**
 * Computes default Untitled, Untitled 2, Untitled 3... based on existing note titles.
 */
export function formatDefaultTitle(existingTitles: readonly string[]): string {
  const titlesSet = new Set(existingTitles.map((t) => t.toLowerCase()));
  if (!titlesSet.has('untitled')) {
    return 'Untitled';
  }

  let counter = 2;
  while (titlesSet.has(`untitled ${counter}`)) {
    counter++;
  }
  return `Untitled ${counter}`;
}

/** The name a new note has before it has a title: Untitled, Untitled 2 and so on */
function isPlaceholderName(name: string): boolean {
  return /^untitled(?: [1-9]\d*)?$/i.test(name);
}

/**
 * Whether the file is named after this title (case-insensitive). A number added to avoid a clash
 * counts as a match, and a file still called Untitled has no name of its own yet (SCHEMA.md, Title).
 */
export function fileFollowsTitle(fileName: string, title: string): boolean {
  const base = fileName.replace(/\.md$/i, '').toLowerCase();
  if (isPlaceholderName(base)) return true;
  const sanitized = sanitizeFileName(title).toLowerCase();
  if (base === sanitized) return true;
  const suffix = base.startsWith(`${sanitized} `) ? base.slice(sanitized.length + 1) : '';
  return /^[1-9]\d*$/.test(suffix) && suffix !== '1';
}

/**
 * The name a note is shown under. Its first line, while the file is named after it (the line can
 * hold characters a file name cannot). Otherwise the file name: the note was renamed.
 */
export function noteTitle(firstLine: string, pathOrName: string): string {
  const base = pathOrName.slice(pathOrName.lastIndexOf('/') + 1).replace(/\.md$/i, '');
  if (!firstLine) return base;
  return fileFollowsTitle(base, firstLine) ? firstLine : base;
}

export interface TitleRenameCheckParams {
  readonly initialFileName: string;
  readonly initialTitle: string;
  readonly currentTitle: string;
  readonly isJournal?: boolean | undefined;
  readonly isManualRenamed?: boolean | undefined;
}

/**
 * Determines whether a file should automatically follow its first line title when leaving the note:
 * - File follows first line only if initial file name matched initial title when note opened.
 * - Does not rename if note was renamed by hand.
 * - Does not rename journal notes (YYYY-MM-DD.md).
 * - Does not rename if title is empty.
 */
export function shouldRenameFileOnLeave(params: TitleRenameCheckParams): boolean {
  if (params.isJournal || params.isManualRenamed) {
    return false;
  }

  const currentTrimmed = params.currentTitle.trim();
  if (!currentTrimmed) {
    return false;
  }

  // Strip .md extension from initial file name for comparison
  const initialBase = params.initialFileName.replace(/\.md$/i, '').toLowerCase();
  const sanitizedInitial = sanitizeFileName(params.initialTitle).toLowerCase();

  // Names must have matched when opened
  if (!fileFollowsTitle(params.initialFileName, params.initialTitle)) {
    return false;
  }

  // The new title must call for another name than the file and its title already have
  const sanitizedCurrent = sanitizeFileName(currentTrimmed).toLowerCase();
  // One Untitled is not traded for another
  if (isPlaceholderName(initialBase) && isPlaceholderName(sanitizedCurrent)) return false;
  return sanitizedCurrent !== initialBase && sanitizedCurrent !== sanitizedInitial;
}

/**
 * Derives a valid Windows file name from title with .md extension, capped at 100 characters.
 */
export function deriveFileNameFromTitle(title: string): string {
  const sanitized = sanitizeFileName(title);
  const base = sanitized || 'Untitled';
  return `${base}.md`;
}

export interface NotePreviewAndImage {
  readonly preview: string;
  readonly imageSrc?: string | undefined;
  readonly hasImage: boolean;
}

/**
 * Extracts preview text (excluding title and markdown formatting) and the first image
 * from a note's raw markdown text.
 */
export function extractNotePreviewAndImage(markdown: string | undefined): NotePreviewAndImage {
  if (!markdown || !markdown.trim()) {
    return { preview: '', imageSrc: undefined, hasImage: false };
  }

  let content = markdown;

  // 1. Skip YAML Frontmatter if present
  if (content.startsWith('---')) {
    const endFmMatch = content.match(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/);
    if (endFmMatch) {
      content = content.slice(endFmMatch[0].length);
    }
  }

  // 2. Find the first image across the entire content
  let imageSrc: string | undefined = undefined;

  // Check markdown image: ![alt](src) or ![alt|400|center](src)
  const mdImgRegex = new RegExp(IMAGE_PATTERN, 'g');
  const mdMatch = mdImgRegex.exec(content);

  // Check HTML image: <img ... src="..." ...>
  const htmlImgRegex = /<img\s+[^>]*src=["']([^"']+)["'][^>]*>/gi;
  const htmlMatch = htmlImgRegex.exec(content);

  // Check wikilink image: ![[attachments/photo.png]]
  const wikiImgRegex = /!\[\[([^\]]+)\]\]/g;
  const wikiMatch = wikiImgRegex.exec(content);

  const candidates: { index: number; src: string }[] = [];
  if (mdMatch && mdMatch[1]) candidates.push({ index: mdMatch.index, src: splitDestination(mdMatch[1]).href });
  if (htmlMatch && htmlMatch[1]) candidates.push({ index: htmlMatch.index, src: htmlMatch[1].trim() });
  if (wikiMatch && wikiMatch[1]) candidates.push({ index: wikiMatch.index, src: wikiMatch[1].trim() });

  if (candidates.length > 0) {
    candidates.sort((a, b) => a.index - b.index);
    imageSrc = candidates[0]?.src;
  }

  // 3. Extract preview text by skipping the first non-empty line (the title)
  const lines = content.split(/\r?\n/).map((l) => l.trim());
  // The title line (see findTitleLineIndex) and anything before it are not part of the preview
  const titleAt = findTitleLineIndex(lines);
  let preview = '';

  for (const [lineIndex, line] of lines.entries()) {
    if (titleAt < 0 || lineIndex <= titleAt) continue;
    if (!line) continue;

    // Skip pure horizontal rules, empty headings, comments and the rule under a table's first row
    if (/^(?:---|\*\*\*|___)$/.test(line)) continue;
    if (/^#{1,6}\s*$/.test(line)) continue;
    if (COMMENT_ONLY_LINE.test(line) || TABLE_RULE.test(line)) continue;

    // Strip markdown formatting to produce clean preview text
    // A table's row reads as the words of its cells
    const words = /^\|.*\|$/.test(line) ? line.slice(1, -1).split(/(?<!\\)\|/).join(' ') : line;
    const cleaned = words
      .replace(/<br\s*\/?>/gi, ' ')
      .replace(/^#{1,6}\s+/, '')
      .replace(/^>\s*/, '')
      // Before the bullet rule, which would leave the task's box behind
      .replace(TASK_MARKER, '')
      .replace(/^[-*+]\s+/, '')
      .replace(/^\d+\.\s+/, '')
      .replace(IMAGES, '')
      .replace(/!\[\[[^\]]+\]\]/g, '')
      .replace(/<img[^>]*>/gi, '')
      .replace(/\[\[(?:[^|\]]*\|)?([^\]]+)\]\]/g, '$1')
      .replace(LINKS, linkText)
      .replace(/\*\*([^*]+)\*\*/g, '$1')
      .replace(/\*([^*]+)\*/g, '$1')
      .replace(/~~([^~]+)~~/g, '$1')
      .replace(/__([^_]+)__/g, '$1')
      .replace(/_([^_]+)_/g, '$1')
      .replace(/`([^`]+)`/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();

    if (cleaned) {
      preview = cleaned.length > 150 ? `${cleaned.slice(0, 147)}...` : cleaned;
      break;
    }
  }

  return {
    preview,
    imageSrc,
    hasImage: Boolean(imageSrc)
  };
}

