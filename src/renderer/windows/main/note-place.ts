import type { SidebarPlace } from '../../../shared/ipc/contracts';
import { isArchived } from '../../../shared/domain/archive';
import type { SidebarTileId } from '../../components/SidebarTiles';

/**
 * Where the sidebar has to be for the list to hold this note: the note's own folder, or every note
 * for one at the top of the vault. Choosing a tab moves the first two panes there.
 */
export function placeOfNote(notePath: string, currentTile: SidebarTileId): Pick<SidebarPlace, 'tile' | 'folder'> {
  const parts = notePath.split('/');
  const folder = parts.length > 1 ? parts.slice(0, -1).join('/') : null;
  // The Inbox and Archive tiles each show one folder; a folder below the archive is in the tree
  if (folder === 'Inbox' && currentTile === 'inbox') return { tile: 'inbox', folder };
  if (parts.length === 2 && isArchived(notePath)) return { tile: 'archive', folder };
  return { tile: 'notes', folder };
}
