import { parseFrontmatter, stripBom } from '../domain/frontmatter';
import { extractNotePreviewAndImage, extractTitleFromBody, noteTitle } from '../domain/titles';
import { cleanTag, isValidTag, normalizeTag } from '../domain/tags';
import { extractWikilinksWithLines } from '../domain/wikilinks';
import { extractImageAttachments } from '../domain/attachments';

export interface LightIndexResult {
  readonly title: string;
  readonly folder: string;
  readonly tags: readonly string[];
  readonly wikilinks: readonly string[];
  readonly linkItems: readonly { target: string; lineText: string }[];
  readonly imageAttachments: readonly string[];
  readonly preview: string;
  readonly coverPath: string | null;
  readonly created: string | null;
  readonly status: string | null;
  readonly hasFrontmatter: boolean;
  readonly bodyForSearch: string;
}

/**
 * Extracts a normalized folder path from a relative note path (forward slashes).
 * e.g. "Work/Projects/Note.md" -> "Work/Projects"
 * e.g. "Note.md" -> ""
 */
function extractFolderFromPath(relPath: string): string {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const lastSlash = normalized.lastIndexOf('/');
  if (lastSlash === -1) {
    return '';
  }
  return normalized.slice(0, lastSlash);
}

/**
 * Extracts the fallback title from the relative file path.
 * e.g. "Work/Project.md" -> "Project"
 */
function extractFallbackTitle(relPath: string): string {
  const normalized = relPath.replace(/\\/g, '/');
  const base = normalized.slice(normalized.lastIndexOf('/') + 1);
  return base.replace(/\.md$/i, '') || 'Untitled';
}

/**
 * The notes that markdown links in `body` point at. A link is [text](href) where href is a path to
 * a .md file in the vault, relative to the folder of the note it is in. Web links, other file
 * types, anchors, pictures (![..](..)) and links that go above the top folder are skipped. The
 * target is the vault path of the note without .md, such as "Work/Note 2".
 */
function extractMarkdownNoteLinks(body: string, sourceFolder: string): { target: string; lineText: string }[] {
  const results: { target: string; lineText: string }[] = [];
  const linkRegex = /(!?)\[[^\]\n]*\]\(([^\s)]+)(?:\s+"[^"\n]*")?\)/g;

  for (const line of body.split(/\r?\n/)) {
    linkRegex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = linkRegex.exec(line)) !== null) {
      if (match[1] === '!') continue;

      let href = match[2] ?? '';
      if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) continue;
      const hash = href.indexOf('#');
      if (hash >= 0) href = href.slice(0, hash);
      try {
        href = decodeURIComponent(href);
      } catch {
        // Keep the text as written
      }
      if (!/\.md$/i.test(href)) continue;

      const stack: string[] = [];
      let aboveTop = false;
      for (const part of (sourceFolder ? `${sourceFolder}/${href}` : href).split('/')) {
        if (part === '' || part === '.') continue;
        if (part === '..') {
          if (stack.length === 0) aboveTop = true;
          stack.pop();
        } else {
          stack.push(part);
        }
      }
      if (aboveTop || stack.length === 0) continue;

      results.push({ target: stack.join('/').replace(/\.md$/i, ''), lineText: line.trim() });
    }
  }
  return results;
}

/**
 * Light pattern-matching indexer:
 * Extracts frontmatter, tags, wikilinks, the first lines and the first image.
 * Never the editor, never a full parse (M3, UTILITIES.md).
 */
export function lightIndexNote(relPath: string, text: string): LightIndexResult {
  const normalizedRelPath = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const folder = extractFolderFromPath(normalizedRelPath);
  const fallbackTitle = extractFallbackTitle(normalizedRelPath);

  // 1. Frontmatter parsing
  const fm = parseFrontmatter(text);
  const hasValidFrontmatter = fm.hasFrontmatter && !fm.isBroken;

  // Tags: not case sensitive, first spelling preserved, deduplicated
  const tags: string[] = [];
  const seenTagNormalized = new Set<string>();
  if (hasValidFrontmatter && fm.tags.length > 0) {
    for (const rawTag of fm.tags) {
      const cleaned = cleanTag(rawTag);
      if (cleaned && isValidTag(cleaned)) {
        const norm = normalizeTag(cleaned);
        if (!seenTagNormalized.has(norm)) {
          seenTagNormalized.add(norm);
          tags.push(cleaned);
        }
      }
    }
  }

  const status = hasValidFrontmatter ? fm.status : null;
  const created = hasValidFrontmatter ? fm.created : null;

  // Content for title, preview, and wikilinks: the text after the properties block. A note without
  // one, or whose opening --- is never closed, is all body text (the editor reads it the same way).
  const body = fm.isUnclosed || !fm.hasFrontmatter ? stripBom(text) : fm.body;

  // 2. Title: the first line as the editor reads it, or the file name of a note renamed since
  const title = noteTitle(extractTitleFromBody(body), fallbackTitle);

  // 3. Preview and cover image
  const previewInfo = extractNotePreviewAndImage(body);
  const preview = previewInfo.preview;
  const coverPath = previewInfo.imageSrc ?? null;

  // 4. Wikilinks extraction: [[Target]], [[Target|Alias]], [[Target#Heading]], [[Folder/Target]]
  // Captures target and snippet line while ignoring embeds like ![[pic.png]] and block links [[Note#^id]]
  const extracted = extractWikilinksWithLines(body);
  const linkSet = new Set<string>();
  const linkItems: { target: string; lineText: string }[] = [];

  for (const item of extracted) {
    linkSet.add(item.link.target);
    linkItems.push({ target: item.link.target, lineText: item.lineText });
  }
  const wikilinks = Array.from(linkSet);

  // Markdown links to other notes, [text](Note.md), count as links too, stored as the path of the
  // note without .md, which is how a backlink lookup by path finds them
  linkItems.push(...extractMarkdownNoteLinks(body, folder));

  // 5. Image attachments extraction
  const imageAttachments = extractImageAttachments(normalizedRelPath, text);

  return {
    title,
    folder,
    tags,
    wikilinks,
    linkItems,
    imageAttachments,
    preview,
    coverPath,
    created,
    status,
    hasFrontmatter: fm.hasFrontmatter,
    bodyForSearch: body
  };
}
