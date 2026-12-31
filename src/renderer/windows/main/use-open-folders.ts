import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { SidebarPlace } from '../../../shared/ipc/contracts';
import {
  FOLDER_DELETED_EVENT,
  PATH_MOVED_EVENT,
  isInsideDeletedFolder,
  remapMovedPath,
  type FolderDeletedDetail,
  type PathMovedDetail
} from '../../editor/path-events';

/** The folders that hold this one, outermost first */
export function foldersAbove(folder: string | null): string[] {
  const parts = folder?.split('/') ?? [];
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'));
}

/** The open folders under their new paths, after a folder was renamed or moved */
export function openAfterMove(open: ReadonlySet<string>, move: PathMovedDetail): ReadonlySet<string> {
  if (move.kind !== 'folder') return open;
  return new Set([...open].map((folder) => (folder === move.oldPath ? move.newPath : (remapMovedPath(folder, move) ?? folder))));
}

/** The open folders without a deleted one and those that were inside it */
export function openAfterDelete(open: ReadonlySet<string>, deleted: string): ReadonlySet<string> {
  return new Set([...open].filter((folder) => folder !== deleted && !isInsideDeletedFolder(folder, deleted)));
}

export interface OpenFolders {
  readonly openFolders: ReadonlySet<string>;
  readonly setOpenFolders: Dispatch<SetStateAction<ReadonlySet<string>>>;
  /** Puts back the folders that were open when this vault was last shown */
  readonly restoreOpenFolders: (saved: SidebarPlace) => void;
}

/** Which folders of the sidebar's tree are open */
export function useOpenFolders(selectedFolder: string | null): OpenFolders {
  const [openFolders, setOpenFolders] = useState<ReadonlySet<string>>(new Set());
  // The chosen folder that has been shown already. One that came back from a restart is among them:
  // it may have been left inside a closed folder, which stays closed
  const shownRef = useRef<string | null>(null);

  const restoreOpenFolders = useCallback((saved: SidebarPlace): void => {
    shownRef.current = saved.folder;
    // A place saved without the list, by an older version, shows its chosen folder. The list is read
    // from a file, so it is checked to be one
    setOpenFolders(new Set(Array.isArray(saved.openFolders) ? (saved.openFolders as readonly string[]) : foldersAbove(saved.folder)));
  }, []);

  // A folder chosen from elsewhere opens the folders above it, so it can be seen
  useEffect(() => {
    if (shownRef.current === selectedFolder) return;
    shownRef.current = selectedFolder;
    const above = foldersAbove(selectedFolder);
    setOpenFolders((open) => (above.every((folder) => open.has(folder)) ? open : new Set([...open, ...above])));
  }, [selectedFolder]);

  useEffect(() => {
    const onMoved = (e: Event): void => {
      const move = (e as CustomEvent<PathMovedDetail>).detail;
      setOpenFolders((open) => openAfterMove(open, move));
    };
    const onDeleted = (e: Event): void => {
      const { path } = (e as CustomEvent<FolderDeletedDetail>).detail;
      setOpenFolders((open) => openAfterDelete(open, path));
    };
    window.addEventListener(PATH_MOVED_EVENT, onMoved);
    window.addEventListener(FOLDER_DELETED_EVENT, onDeleted);
    return () => {
      window.removeEventListener(PATH_MOVED_EVENT, onMoved);
      window.removeEventListener(FOLDER_DELETED_EVENT, onDeleted);
    };
  }, []);

  return { openFolders, setOpenFolders, restoreOpenFolders };
}
