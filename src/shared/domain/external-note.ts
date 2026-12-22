/**
 * A markdown file opened from outside every vault ("Open with Wrriter" in File Explorer) is shown
 * in a tab of its own, as a temporary view: it is not in the note list or the index, it is not
 * remembered for the next start, and what is typed is saved back to the file where it is.
 *
 * The window never sees the file's real path. A tab holds a stand-in path that the main process
 * made for that one file when the user opened it. `:` cannot be in a Windows file or folder name,
 * so the stand-in can never be the path of a note in a vault.
 */
export const EXTERNAL_NOTE_PREFIX = 'external:';

/** The stand-in path for the file with this number, ending in the file's own name */
export function externalNotePath(id: number, fileName: string): string {
  return `${EXTERNAL_NOTE_PREFIX}${id}/${fileName}`;
}

/** The path is a stand-in for a file outside the vaults, not a note of a vault */
export function isExternalNotePath(notePath: string | null | undefined): boolean {
  return typeof notePath === 'string' && notePath.startsWith(EXTERNAL_NOTE_PREFIX);
}
