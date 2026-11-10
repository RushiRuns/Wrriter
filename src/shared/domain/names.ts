/**
 * Domain rules for file and folder names on Windows.
 * Strictly pure logic: no Node.js or DOM imports (ARCHITECTURE.md rule 4).
 */

// The characters Windows does not allow in a name: \ / : * ? " < > | and the control characters 0 to 31
const WINDOWS_FORBIDDEN_CHARS_PATTERN = /[\\/:*?"<>|\u0000-\u001f]/;
const CONTROL_CHARS_PATTERN = /[\u0000-\u001f]/;
const WINDOWS_FORBIDDEN_CHARS_GLOBAL = /[\\/:*?"<>|\u0000-\u001f]/g;
const TRAILING_DOTS_SPACES_REGEX = /[. ]+$/;

const WINDOWS_RESERVED_NAMES = new Set([
  'CON', 'PRN', 'AUX', 'NUL',
  'COM1', 'COM2', 'COM3', 'COM4', 'COM5', 'COM6', 'COM7', 'COM8', 'COM9',
  'LPT1', 'LPT2', 'LPT3', 'LPT4', 'LPT5', 'LPT6', 'LPT7', 'LPT8', 'LPT9'
]);

/** The cap on the name of a note file (Features 2): 100 characters, in the file name only */
export const MAX_FILE_NAME_LENGTH = 100;
/** Windows' own limit on one name (a file or a folder) in a path */
export const WINDOWS_MAX_NAME_COMPONENT = 255;
/** The traditional Windows path limit: 260 characters, counting the drive and the end mark, so 259 of text */
export const WINDOWS_MAX_PATH_TRADITIONAL = 260;

/**
 * Checks if a name is a reserved Windows device name (case-insensitive, ignores extension).
 */
export function isReservedWindowsName(name: string): boolean {
  if (!name) return false;
  const base = name.split('.')[0]?.toUpperCase() ?? '';
  return WINDOWS_RESERVED_NAMES.has(base);
}

/**
 * Validates whether a file or folder name is valid on Windows.
 */
export function isValidFileName(name: string): boolean {
  return getFileNameValidationError(name) === null;
}

/**
 * Validates a folder name. The 100-character cap is for the name of a note file only; a folder
 * name is held to Windows' own limit of 255.
 */
export function isValidFolderName(name: string): boolean {
  return getFolderNameValidationError(name) === null;
}

/**
 * Returns a user-friendly error message if a file or folder name is invalid on Windows, or null if valid.
 */
export function getFileNameValidationError(name: string): string | null {
  return nameValidationError(name, MAX_FILE_NAME_LENGTH);
}

/**
 * The same rules for a folder name, without the 100-character cap of a note file (the limit is
 * Windows' own 255).
 */
export function getFolderNameValidationError(name: string): string | null {
  return nameValidationError(name, WINDOWS_MAX_NAME_COMPONENT);
}

function nameValidationError(name: string, maxLength: number): string | null {
  if (!name || name.trim().length === 0) {
    return 'Name cannot be empty';
  }
  if (name.length > maxLength) {
    return `Name cannot exceed ${maxLength} characters`;
  }
  if (CONTROL_CHARS_PATTERN.test(name)) {
    return 'Name cannot contain a control character (a character you cannot see, such as a tab)';
  }
  if (WINDOWS_FORBIDDEN_CHARS_PATTERN.test(name)) {
    return 'Name cannot contain any of these characters: \\ / : * ? " < > |';
  }
  if (name.endsWith('.') || name.endsWith(' ')) {
    return 'Name cannot end with a period or space';
  }
  if (isReservedWindowsName(name)) {
    return `"${name}" is a reserved device name in Windows`;
  }
  return null;
}

/**
 * Whether a full path is too long for Windows without long path support. A path of 260 characters
 * or more cannot be opened by many programs, so a note or folder that would get one is refused, with
 * the reason.
 */
export function getPathLengthError(fullPath: string): string | null {
  if (fullPath.length >= WINDOWS_MAX_PATH_TRADITIONAL) {
    return `The path would be ${fullPath.length} characters long, and Windows allows ${WINDOWS_MAX_PATH_TRADITIONAL - 1}. Use a shorter name or a shallower folder.`;
  }
  return null;
}

/**
 * Sanitizes an arbitrary title into a safe Windows file name:
 * 1. Strips forbidden characters (\ / : * ? " < > |)
 * 2. Trims leading and trailing whitespace
 * 3. Trims trailing dots
 * 4. Truncates to max 100 characters
 * 5. Handles reserved names by appending a safe suffix
 * 6. Defaults to 'Untitled' if empty
 */
export function sanitizeFileName(title: string): string {
  if (!title) return 'Untitled';

  let clean = title.replace(WINDOWS_FORBIDDEN_CHARS_GLOBAL, '').trim();
  clean = clean.replace(/\s+/g, ' ');
  clean = clean.replace(TRAILING_DOTS_SPACES_REGEX, '');

  if (!clean) {
    clean = 'Untitled';
  }

  // 100-character cap on file name
  if (clean.length > MAX_FILE_NAME_LENGTH) {
    clean = clean.slice(0, MAX_FILE_NAME_LENGTH).replace(TRAILING_DOTS_SPACES_REGEX, '');
  }

  // If reserved name, prepend underscore to ensure valid file creation
  if (isReservedWindowsName(clean)) {
    clean = `_${clean}`;
  }

  return clean;
}

/**
 * Generates clash name: e.g. "Note 2.md", "Groceries 3.md"
 */
export function formatClashName(title: string, index: number, ext = '.md'): string {
  if (index <= 1) return `${title}${ext}`;
  return `${title} ${index}${ext}`;
}

/**
 * Windows case-insensitive name comparison.
 */
export function areNamesEqualCaseInsensitive(a: string, b: string): boolean {
  return a.localeCompare(b, undefined, { sensitivity: 'accent' }) === 0;
}

/**
 * Checks if a relative path is a dot-folder (hidden from view/scan),
 * with the sole exception of the official .wrriter metadata directory.
 */
export function isIgnoredDotPath(relativePath: string): boolean {
  const parts = relativePath.split(/[/\\]/);
  return parts.some(part => part.startsWith('.') && part !== '.wrriter');
}

/**
 * Checks if a path points to the attachments/ directory, which is hidden from the folder tree.
 */
export function isAttachmentsFolder(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, '/').toLowerCase();
  return normalized === 'attachments' || normalized.startsWith('attachments/');
}

/**
 * Generates canonical quick note title: "Quick note YYYY-MM-DD HH.mm"
 * Features 3: uses dot instead of colon to ensure valid Windows file names.
 */
export function formatQuickNoteTitle(d: Date = new Date()): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `Quick note ${yyyy}-${mm}-${dd} ${hh}.${min}`;
}

/**
 * Generates canonical pasted image file name: "Pasted image YYYYMMDD-HHmmss.png"
 * Features 5: standard naming for pasted screenshots and images. A screenshot is a PNG; an image of
 * another type is given its own extension (a JPEG is never named .png).
 */
export function formatPastedImageName(d: Date = new Date(), extension = '.png'): string {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `Pasted image ${yyyy}${mm}${dd}-${hh}${min}${ss}${extension}`;
}
