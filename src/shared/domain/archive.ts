/** Archived notes live in one folder at the top of the vault (UI hand-off, decision 4). */
export const ARCHIVE_FOLDER = 'Archive';

/**
 * The name to use for the archive folder: the vault's own spelling when it already has one, since
 * Windows treats "archive" and "Archive" as the same folder.
 */
export function archiveFolderName(topFolderNames: readonly string[]): string {
  const wanted = ARCHIVE_FOLDER.toLowerCase();
  return topFolderNames.find((name) => name.toLowerCase() === wanted) ?? ARCHIVE_FOLDER;
}

/** Whether a note (path from the vault's top folder) is in the archive folder or below it */
export function isArchived(notePath: string): boolean {
  const parts = notePath.replace(/\\/g, '/').split('/');
  return parts.length > 1 && parts[0]!.toLowerCase() === ARCHIVE_FOLDER.toLowerCase();
}
