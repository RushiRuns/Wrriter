/**
 * Domain rules and helpers for attachments and file chips (M4).
 * Strictly pure logic: no Node.js, Electron, or DOM imports (ARCHITECTURE.md rule 4).
 */

import { isReservedWindowsName, MAX_FILE_NAME_LENGTH } from './names';
import { getParentDir, normalizeSlashes, resolvePosix } from './image-paths';
import { escapeLinkLabel, LINK_DESTINATION, LINK_LABEL, splitDestination } from '../markdown/link-patterns';

/**
 * Image extensions supported for inline display in the renderer.
 * Built-in Chromium engine supports PNG, JPEG, GIF, WebP, SVG, BMP, and AVIF.
 * HEIC and every other format is displayed as a file chip.
 */
export const INLINE_IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.avif'
]);

/**
 * Returns the file extension including the dot, lowercased (e.g. ".pdf").
 * Returns empty string if no extension exists.
 */
export function getFileExtension(fileNameOrPath: string): string {
  const norm = normalizeSlashes(fileNameOrPath);
  const base = norm.split('/').pop() ?? '';
  const idx = base.lastIndexOf('.');
  return idx >= 0 ? base.slice(idx).toLowerCase() : '';
}

/**
 * Returns the file name without its extension (e.g. "report.pdf" -> "report").
 */
export function getFileNameWithoutExtension(fileNameOrPath: string): string {
  const norm = normalizeSlashes(fileNameOrPath);
  const base = norm.split('/').pop() ?? '';
  const idx = base.lastIndexOf('.');
  return idx >= 0 ? base.slice(0, idx) : base;
}

/**
 * Checks whether a file or path is an inline image type.
 */
export function isInlineImageExtension(fileNameOrPath: string): boolean {
  const ext = getFileExtension(fileNameOrPath);
  return INLINE_IMAGE_EXTENSIONS.has(ext);
}

/**
 * Returns a short badge string for a file chip (e.g. "PDF", "XLS", "DOC", "HEIC").
 */
export function getFileTypeBadge(fileNameOrPath: string): string {
  const ext = getFileExtension(fileNameOrPath).replace(/^\./, '').toUpperCase();
  if (!ext) return 'FILE';
  if (ext === 'DOCX') return 'DOC';
  if (ext === 'XLSX') return 'XLS';
  if (ext === 'PPTX') return 'PPT';
  if (ext === 'JPEG') return 'JPG';
  return ext;
}

/**
 * Formats a byte size into user-friendly units (e.g. 512 B, 24 KB, 1.2 MB).
 */
export function formatFileSize(bytes: number): string {
  if (typeof bytes !== 'number' || isNaN(bytes) || bytes < 0) {
    return '0 B';
  }
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  if (bytes < 1024 * 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${mb.toFixed(1)} MB`;
  }
  const gb = bytes / (1024 * 1024 * 1024);
  return `${gb.toFixed(1)} GB`;
}

const WINDOWS_FORBIDDEN_CHARS_GLOBAL = /[\\/:*?"<>|]/g;
const TRAILING_DOTS_SPACES_REGEX = /[. ]+$/;

/**
 * Sanitizes an attachment file name for Windows:
 * - Forbidden characters (\ / : * ? " < > |) are replaced with a hyphen (-).
 * - Trailing periods and spaces before the extension are trimmed.
 * - Windows reserved names (CON, PRN, etc.) receive a leading underscore.
 * - Base name capped at MAX_FILE_NAME_LENGTH (100 characters).
 * - Empty names default to "attachment".
 */
export function sanitizeAttachmentName(originalName: string): string {
  if (!originalName || originalName.trim().length === 0) {
    return 'attachment';
  }

  // Preserve the original extension (case and all)
  const norm = normalizeSlashes(originalName);
  const baseAndExt = norm.split('/').pop() ?? '';
  const dotIdx = baseAndExt.lastIndexOf('.');

  let base = dotIdx >= 0 ? baseAndExt.slice(0, dotIdx) : baseAndExt;
  const ext = dotIdx >= 0 ? baseAndExt.slice(dotIdx) : '';

  // Replace forbidden characters with hyphen
  base = base.replace(WINDOWS_FORBIDDEN_CHARS_GLOBAL, '-');
  // Trim spaces and trailing dots/spaces
  base = base.trim().replace(TRAILING_DOTS_SPACES_REGEX, '');

  if (!base) {
    base = 'attachment';
  }

  if (base.length > MAX_FILE_NAME_LENGTH) {
    base = base.slice(0, MAX_FILE_NAME_LENGTH).replace(TRAILING_DOTS_SPACES_REGEX, '');
  }

  if (isReservedWindowsName(base)) {
    base = `_${base}`;
  }

  return `${base}${ext}`;
}

/**
 * Generates clash name for an attachment: e.g. "report 2.pdf", "report 3.pdf".
 */
export function formatAttachmentClashName(sanitizedName: string, clashIndex: number): string {
  if (clashIndex <= 1) return sanitizedName;

  const dotIdx = sanitizedName.lastIndexOf('.');
  const base = dotIdx >= 0 ? sanitizedName.slice(0, dotIdx) : sanitizedName;
  const ext = dotIdx >= 0 ? sanitizedName.slice(dotIdx) : '';

  return `${base} ${clashIndex}${ext}`;
}

/**
 * Computes relative path from a note to the vault root's `attachments/` folder.
 * e.g. note at root "Note.md" -> "attachments/name.png"
 * e.g. note in "Inbox/Note.md" -> "../attachments/name.png"
 * e.g. note in "Work/Projects/Note.md" -> "../../attachments/name.png"
 */
export function computeAttachmentRelativePath(noteRelPath: string, attachmentFileName: string): string {
  const dir = getParentDir(noteRelPath);
  if (!dir) {
    return `attachments/${attachmentFileName}`;
  }

  const depth = dir.split('/').filter(Boolean).length;
  const upSegments = Array(depth).fill('..').join('/');
  return `${upSegments}/attachments/${attachmentFileName}`;
}

/**
 * Percent-encodes relative path for markdown links while preserving path slashes.
 * e.g. "attachments/report 2.pdf" -> "attachments/report%202.pdf"
 * Parentheses would end the link early and # and ? would cut the file name short, so they are
 * encoded too (encodeURI leaves them).
 */
export function encodeAttachmentPath(relativePath: string): string {
  return encodeURI(relativePath.replace(/\\/g, '/')).replace(
    /[()#?]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

/**
 * What goes where a wrriter-vault address has its host name. A path cannot start there: a host name
 * cannot hold "Dépenses", and turns a folder called "2024" into an IP address.
 */
export const VAULT_ASSET_HOST = 'vault-files';

/**
 * The path inside the vault of a reference written in a note, ready for a wrriter-vault URL.
 * The reference may be percent-encoded or, in older notes, the file name as it is.
 */
export function vaultAssetPath(reference: string): string {
  return reference
    .replace(/\\/g, '/')
    .replace(/^(\.\.\/)+/, '')
    .replace(/^\/+/, '')
    .split('/')
    .map((segment) => encodeURIComponent(decodeAttachmentPath(segment)))
    .join('/');
}

/**
 * Decodes a percent-encoded attachment reference from markdown.
 * e.g. "attachments/report%202.pdf" -> "attachments/report 2.pdf"
 */
export function decodeAttachmentPath(encodedPath: string): string {
  try {
    return decodeURIComponent(encodedPath);
  } catch {
    return encodedPath;
  }
}

/**
 * Resolves a note-relative attachment reference back to its vault-relative path.
 * e.g. note "Work/Projects/Note.md" + "../../attachments/report 2.pdf" -> "attachments/report 2.pdf"
 */
export function resolveAttachmentVaultPath(noteRelPath: string, attachmentRef: string): string {
  const decodedRef = decodeAttachmentPath(attachmentRef.trim());
  const noteDir = getParentDir(noteRelPath);
  return resolvePosix(noteDir, decodedRef);
}

/**
 * Formats standard markdown for an attachment:
 * - Inline image: `![alt](encodedPath)`
 * - File chip: `[name](encodedPath)`
 */
export function formatAttachmentMarkdown(
  fileName: string,
  relativePath: string,
  isImage: boolean,
  imageWidth?: number | null,
  imageAlignment?: 'left' | 'center' | 'right'
): string {
  const encodedPath = encodeAttachmentPath(relativePath);
  const label = escapeLinkLabel(fileName);
  if (isImage) {
    let descriptor = label;
    if (imageWidth) {
      descriptor += `|${imageWidth}`;
      if (imageAlignment && imageAlignment !== 'center') {
        descriptor += `|${imageAlignment}`;
      }
    } else if (imageAlignment && imageAlignment !== 'center') {
      descriptor += `||${imageAlignment}`;
    }
    return `![${descriptor}](${encodedPath})`;
  }
  return `[${label}](${encodedPath})`;
}

/**
 * Formats a custom protocol URL for local assets in the active vault.
 */
export function formatVaultAssetUrl(vaultRelPath: string): string {
  const clean = normalizeSlashes(vaultRelPath);
  return `wrriter-vault:///${clean}`;
}

/**
 * Resolves an attachment reference inside a note to a canonical vault-relative path.
 * 1. Decodes percent-encoded characters (e.g. %20 -> space).
 * 2. Normalizes slashes to forward slashes.
 * 3. Strips any wrriter-vault:/// protocol prefix.
 * 4. Resolves relative "../" segments from the note's folder directory.
 * 5. Returns canonical path lowercased (for case-insensitive Windows matching).
 */
export function canonicalizeAttachmentPath(noteRelPath: string, rawRef: string): string | null {
  if (!rawRef || typeof rawRef !== 'string') return null;
  const trimmed = rawRef.trim();
  if (!trimmed) return null;

  // Reject external protocols and data URIs
  if (/^(https?:\/\/|data:|file:\/\/)/i.test(trimmed)) {
    return null;
  }

  // Strip wrriter-vault protocol if present
  let cleanRef = trimmed.replace(/^wrriter-vault:\/\/(vault-files\/|\/)?/i, '');

  // Strip query string and hashes, unless the # is part of a file name written as it is
  const withoutQuery = cleanRef.split('?')[0]?.split('#')[0] || cleanRef;
  if (getFileExtension(withoutQuery)) cleanRef = withoutQuery;

  // Percent-decode path components (e.g. %20 -> space)
  cleanRef = decodeAttachmentPath(cleanRef);

  // Normalize slashes
  cleanRef = normalizeSlashes(cleanRef);

  // Resolve against note directory
  const noteDir = getParentDir(noteRelPath);
  const resolved = resolvePosix(noteDir, cleanRef);

  // Strip leading slashes
  const canonical = resolved.replace(/^\/+/, '').toLowerCase();
  return canonical || null;
}

/**
 * Extracts all canonical image attachment paths referenced inside a note:
 * - Standard markdown images: ![alt](src) or ![alt|400|center](src)
 * - Wikilink image embeds: ![[attachments/photo.png]] or ![[attachments/photo.png|400]]
 * - HTML img tags: <img src="...">
 * - Frontmatter cover image: cover: attachments/cover.png
 * Filters strictly to inline image types (PNG, JPG, WebP, SVG, AVIF, GIF, BMP).
 */
export function extractImageAttachments(noteRelPath: string, text: string): string[] {
  if (!text || typeof text !== 'string') return [];

  const foundCanonical = new Set<string>();

  const checkAndAdd = (rawSrc: string) => {
    if (!rawSrc) return;
    const cleanSrc = rawSrc.trim();
    if (!cleanSrc) return;
    const canonical = canonicalizeAttachmentPath(noteRelPath, cleanSrc);
    if (canonical && isInlineImageExtension(canonical)) {
      foundCanonical.add(canonical);
    }
  };

  // 1. Markdown image syntax: ![alt](src)
  const mdImgRegex = new RegExp(`!\\[${LINK_LABEL}\\]\\((${LINK_DESTINATION})\\)`, 'g');
  let mdMatch: RegExpExecArray | null;
  while ((mdMatch = mdImgRegex.exec(text)) !== null) {
    if (mdMatch[1]) checkAndAdd(splitDestination(mdMatch[1]).href);
  }

  // 2. Wikilink embeds: ![[attachments/pic.png]] or ![[attachments/pic.png|400]]
  const wikiImgRegex = /!\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
  let wikiMatch: RegExpExecArray | null;
  while ((wikiMatch = wikiImgRegex.exec(text)) !== null) {
    if (wikiMatch[1]) checkAndAdd(wikiMatch[1]);
  }

  // 3. HTML img: <img ... src="..." ...>
  const htmlImgRegex = /<img\s+[^>]*src=["']([^"']+)["'][^>]*>/gi;
  let htmlMatch: RegExpExecArray | null;
  while ((htmlMatch = htmlImgRegex.exec(text)) !== null) {
    if (htmlMatch[1]) checkAndAdd(htmlMatch[1]);
  }

  // 4. Frontmatter cover image: cover: attachments/cover.png
  const coverMatch = text.match(/^cover:\s*([^\r\n]+)/m);
  if (coverMatch && coverMatch[1]) {
    checkAndAdd(coverMatch[1].trim());
  }

  return Array.from(foundCanonical);
}

/**
 * Supported dropped image types.
 */
export type DetectedImageType = 'png' | 'jpg' | 'webp' | 'svg' | 'avif' | 'gif' | 'bmp' | 'unknown';

/**
 * Inspects real magic bytes to decide image type, ignoring URL extensions or HTTP headers.
 */
export function detectImageTypeFromBytes(bytes: Uint8Array): DetectedImageType {
  if (!bytes || bytes.length < 3) return 'unknown';

  // 1. JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpg';
  }

  // 2. PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'png';
  }

  // 3. GIF: 47 49 46 38 37 61 or 47 49 46 38 39 61
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'gif';
  }

  // 4. WebP: 52 49 46 46 .... 57 45 42 50 (RIFF....WEBP)
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'webp';
  }

  // 5. BMP: 42 4D
  if (bytes.length >= 2 && bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return 'bmp';
  }

  // 6. AVIF: offset 4 'ftyp' followed by avif/avis/mif1/miaf
  if (bytes.length >= 12) {
    const ftyp = String.fromCharCode(bytes[4]!, bytes[5]!, bytes[6]!, bytes[7]!);
    if (ftyp === 'ftyp') {
      const brand = String.fromCharCode(bytes[8]!, bytes[9]!, bytes[10]!, bytes[11]!);
      if (['avif', 'avis', 'mif1', 'miaf'].includes(brand)) {
        return 'avif';
      }
    }
  }

  // 7. SVG: XML or text starting with <svg or containing xmlns="http://www.w3.org/2000/svg"
  const headLen = Math.min(bytes.length, 1024);
  let text = '';
  for (let i = 0; i < headLen; i++) {
    text += String.fromCharCode(bytes[i]!);
  }
  const trimmed = text.trim();
  if (
    trimmed.startsWith('<svg') ||
    (trimmed.startsWith('<?xml') && trimmed.includes('<svg')) ||
    (trimmed.includes('<svg') && trimmed.includes('xmlns="http://www.w3.org/2000/svg"'))
  ) {
    return 'svg';
  }

  return 'unknown';
}

/**
 * Checks if a detected image type is in the accepted whitelist: the same types the editor shows inline
 * (PNG, JPG, WebP, SVG, AVIF, GIF, BMP).
 */
export function isAcceptedDroppedImageType(type: DetectedImageType): boolean {
  return (
    type === 'png' ||
    type === 'jpg' ||
    type === 'webp' ||
    type === 'svg' ||
    type === 'avif' ||
    type === 'gif' ||
    type === 'bmp'
  );
}

/**
 * Returns the default file extension including the dot for a detected image type.
 */
export function getExtensionForImageType(type: DetectedImageType): string {
  switch (type) {
    case 'png': return '.png';
    case 'jpg': return '.jpg';
    case 'webp': return '.webp';
    case 'svg': return '.svg';
    case 'avif': return '.avif';
    case 'gif': return '.gif';
    case 'bmp': return '.bmp';
    default: return '.png';
  }
}

/**
 * Returns the MIME content type for an image buffer based on its detected magic bytes.
 */
export function detectImageMimeType(bytes: Uint8Array): string {
  const type = detectImageTypeFromBytes(bytes);
  switch (type) {
    case 'png': return 'image/png';
    case 'jpg': return 'image/jpeg';
    case 'webp': return 'image/webp';
    case 'svg': return 'image/svg+xml';
    case 'avif': return 'image/avif';
    case 'gif': return 'image/gif';
    case 'bmp': return 'image/bmp';
    default: return 'application/octet-stream';
  }
}
