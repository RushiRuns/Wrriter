// Tells the editor that notes changed place or were removed by an action outside it
// (rename, move, folder rename, folder move, folder delete), so open tabs follow the files.

export const PATH_MOVED_EVENT = 'wrriter:path-moved';
export const FOLDER_DELETED_EVENT = 'wrriter:folder-deleted';

export interface PathMovedDetail {
  readonly kind: 'note' | 'folder';
  readonly oldPath: string;
  readonly newPath: string;
}

export interface FolderDeletedDetail {
  readonly path: string;
}

function norm(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

/** Where a note path ends up after the move, or null when the move does not touch it. */
export function remapMovedPath(notePath: string, move: PathMovedDetail): string | null {
  const note = norm(notePath);
  const from = norm(move.oldPath);
  const to = norm(move.newPath);
  if (move.kind === 'note') {
    return note === from ? to : null;
  }
  return note.startsWith(`${from}/`) ? `${to}/${note.slice(from.length + 1)}` : null;
}

/** True when the note lives in the deleted folder or any folder below it. */
export function isInsideDeletedFolder(notePath: string, folderPath: string): boolean {
  return norm(notePath).startsWith(`${norm(folderPath)}/`);
}

export function announceNoteMoved(oldPath: string, newPath: string): void {
  window.dispatchEvent(
    new CustomEvent<PathMovedDetail>(PATH_MOVED_EVENT, { detail: { kind: 'note', oldPath, newPath } })
  );
}

export function announceFolderMoved(oldPath: string, newPath: string): void {
  window.dispatchEvent(
    new CustomEvent<PathMovedDetail>(PATH_MOVED_EVENT, { detail: { kind: 'folder', oldPath, newPath } })
  );
}

export function announceFolderDeleted(path: string): void {
  window.dispatchEvent(new CustomEvent<FolderDeletedDetail>(FOLDER_DELETED_EVENT, { detail: { path } }));
}
