// Tells the editor that notes changed place or were removed by an action outside it
// (rename, move, folder rename, folder move, folder delete), so open tabs follow the files.

export const PATH_MOVED_EVENT = 'wrriter:path-moved';

/** Another vault is about to be shown; the editor answers with whether every note is saved */
export const LEAVE_VAULT_EVENT = 'wrriter:leave-vault';
/** The vault did not change after all */
export const STAY_IN_VAULT_EVENT = 'wrriter:stay-in-vault';
export const FOLDER_DELETED_EVENT = 'wrriter:folder-deleted';
/** A note is about to be deleted; the editor saves it and holds back later saves */
export const NOTE_DELETING_EVENT = 'wrriter:note-deleting';
/** The delete did not work: the note stays open as it was */
export const NOTE_DELETE_FAILED_EVENT = 'wrriter:note-delete-failed';

/** The next time this note is loaded, the cursor goes on the line below its title */
export const CARET_BELOW_TITLE_EVENT = 'wrriter:caret-below-title';

export interface NoteDeleteDetail {
  readonly path: string;
}

export interface NoteDeletingDetail extends NoteDeleteDetail {
  /** The editor adds the save of the note here; it resolves false when the note could not be saved */
  readonly pending: Promise<boolean>[];
}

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

/** What to tell the user when a note got a number because its name was taken, else null */
export function numberedNameNotice(wantedPath: string, finalPath: string): string | null {
  const name = (p: string) => norm(p).split('/').pop()!.replace(/\.md$/i, '');
  const wanted = name(wantedPath);
  const given = name(finalPath);
  if (wanted.toLowerCase() === given.toLowerCase()) return null;
  return `Named "${given}", because a note called "${wanted}" is already there.`;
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
