/**
 * Pure domain logic for Drag and Drop processing (M4: Capture and files).
 * Strictly pure logic: no Node.js, Electron, or DOM imports (ARCHITECTURE.md rule 4).
 */

import { formatAttachmentMarkdown, isInlineImageExtension } from './attachments';

export interface BrowserLinkPayload {
  readonly url: string;
  readonly title: string;
}

export interface BrowserImagePayload {
  readonly imageUrl: string;
  readonly altText: string;
}

/** The words a piece of HTML shows: no tags, no comments, entities read, spaces collapsed */
function visibleText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;/g, "'")
    .replace(/&amp;/gi, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Parses browser dropped link data (recorded from real Chrome and Edge drags: see
 * tests/fixtures/browser-drags).
 * Extracts URL and page title when provided by the browser.
 */
export function parseBrowserLinkDrop(
  html = '',
  plainText = '',
  uriList = '',
  mozUrl = ''
): BrowserLinkPayload | null {
  // 1. Firefox specific: text/x-moz-url contains "URL\nTitle"
  if (mozUrl && mozUrl.trim()) {
    const lines = mozUrl.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const url = lines[0];
    if (url && /^https?:\/\//i.test(url)) {
      const title = lines[1] || '';
      return { url, title: title !== url ? title : '' };
    }
  }

  // 2. HTML drop from Chrome / Edge / Firefox: <a href="url">Title</a>
  // Only when the link is all there is. Selected text that holds a link ("Some <b>bold</b> words with a
  // <a href>link</a> in them") is text, and must keep its words.
  if (html && html.trim()) {
    const anchorMatch = html.match(/<a\b[^>]*\bhref=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (anchorMatch && anchorMatch[1] !== undefined) {
      const url = anchorMatch[1].trim();
      const rawTitle = visibleText(anchorMatch[2] ?? '');
      if (visibleText(html) === rawTitle) {
        return {
          url,
          title: rawTitle && rawTitle !== url ? rawTitle : ''
        };
      }
    }
  }

  // 3. text/uri-list
  if (uriList && uriList.trim()) {
    const firstLine = uriList.split(/\r?\n/).map((l) => l.trim()).find((l) => !l.startsWith('#'));
    if (firstLine && /^https?:\/\//i.test(firstLine)) {
      return { url: firstLine, title: '' };
    }
  }

  // 4. Plain text URL fallback
  const trimmedText = plainText.trim();
  if (/^https?:\/\/[^\s]+$/i.test(trimmedText)) {
    return { url: trimmedText, title: '' };
  }

  return null;
}

/**
 * Parses browser dropped image data (HTML <img src="...">, data URL, or image link).
 * Compatible with Chrome, Edge, and Firefox on Windows.
 */
/** Whether dragged HTML shows any words, beside its tags, comments and style sheets */
function hasWords(html: string): boolean {
  return html
    .replace(/<!--[\s\S]*?-->|<(head|style|script|title)\b[\s\S]*?<\/\1>|<[^>]*>/gi, '')
    .replace(/&nbsp;|&#160;/gi, '')
    .trim().length > 0;
}

export function parseBrowserImageDrop(
  html = '',
  plainText = '',
  uriList = '',
  mozUrl = ''
): BrowserImagePayload | null {
  // 1. HTML drop containing <img src="..."> (handles http, https, and data: URLs). Text with a
  // picture in it is text being dragged, not a picture: taking the picture alone would lose the words
  if (html && html.trim() && !hasWords(html)) {
    const imgMatch = html.match(/<img\b[^>]*\bsrc=["']([^"']+)["'][^>]*>/i);
    if (imgMatch && imgMatch[1]) {
      const imageUrl = imgMatch[1].trim();
      if (/^(https?:\/\/|data:image\/)/i.test(imageUrl)) {
        const altMatch = imgMatch[0].match(/\balt=["']([^"']*)["']/i);
        const altText = altMatch?.[1]?.trim() || '';
        return { imageUrl, altText };
      }
    }
  }

  // 2. Firefox specific text/x-moz-url: "URL\nTitle"
  if (mozUrl && mozUrl.trim()) {
    const firstLine = mozUrl.split(/\r?\n/)[0]?.trim();
    if (firstLine && /^https?:\/\//i.test(firstLine)) {
      const pathname = firstLine.split('?')[0]?.split('#')[0] || '';
      if (isInlineImageExtension(pathname)) {
        return { imageUrl: firstLine, altText: '' };
      }
    }
  }

  // 3. text/uri-list
  if (uriList && uriList.trim()) {
    const lines = uriList.split(/\r?\n/).map((l) => l.trim()).filter((l) => l && !l.startsWith('#'));
    const first = lines[0];
    if (first && /^https?:\/\//i.test(first)) {
      const pathname = first.split('?')[0]?.split('#')[0] || '';
      if (isInlineImageExtension(pathname)) {
        return { imageUrl: first, altText: '' };
      }
    }
  }

  // 4. Plain text URL fallback
  const trimmed = plainText.trim();
  if (/^https?:\/\/[^\s]+$/i.test(trimmed)) {
    const pathname = trimmed.split('?')[0]?.split('#')[0] || '';
    if (isInlineImageExtension(pathname)) {
      return { imageUrl: trimmed, altText: '' };
    }
  } else if (/^data:image\/[a-zA-Z0-9+.-]+;base64,/i.test(trimmed)) {
    return { imageUrl: trimmed, altText: '' };
  }

  return null;
}

/**
 * Formats multiple dropped attachments into separate lines in Explorer's order.
 */
export function formatDroppedFilesMarkdown(
  items: ReadonlyArray<{
    readonly fileName: string;
    readonly relativePath: string;
    readonly isImage: boolean;
  }>
): string {
  if (!items || items.length === 0) return '';
  return items
    .map((item) => formatAttachmentMarkdown(item.fileName, item.relativePath, item.isImage))
    .join('\n\n');
}

/**
 * Derives default note title from a dropped file name (without extension).
 * e.g. "quarterly-report.pdf" -> "quarterly-report"
 */
export function deriveNoteTitleFromFileName(fileName: string): string {
  const dotIdx = fileName.lastIndexOf('.');
  const base = dotIdx >= 0 ? fileName.slice(0, dotIdx) : fileName;
  return base.trim() || 'Untitled';
}
