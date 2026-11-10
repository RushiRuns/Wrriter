/**
 * The folder that is on screen when the app starts, for the first index to do first.
 *
 * The app does not save which folder was selected in the notes list, but it does save the note that
 * was open (the active tab), and that note's folder is almost always the folder being looked at.
 * Notes in the vault root give '' (no folder preference: the root is not "a folder to do first").
 */
export function folderOnScreen(firstPaint: { readonly activeTabPath: string | null } | null | undefined): string {
  const open = firstPaint?.activeTabPath;
  if (!open) return '';
  const normalized = open.replace(/\\/g, '/').replace(/^\/+/, '');
  const slash = normalized.lastIndexOf('/');
  return slash > 0 ? normalized.slice(0, slash) : '';
}
