import type { FolderNode, IndexFolderCount } from '../../../shared/ipc/contracts';

/**
 * The folder tree keeps the note count of each folder. The index knows those counts and can say
 * them cheaply, so when notes change they are put into the folders already on screen instead of
 * reading every folder of the vault from disk again.
 */

/**
 * The folders with their note count taken from the index (notes in the folder itself, as the
 * folder list gives them). A folder with no notes in the index has none. Folders are not added or
 * removed here; that is the folder list's job. If no count changes, the same tree is returned,
 * so nothing is drawn again.
 */
export function applyFolderCounts(
  folders: readonly FolderNode[],
  counts: readonly IndexFolderCount[]
): readonly FolderNode[] {
  const byFolder = new Map<string, number>();
  for (const item of counts) byFolder.set(item.folder, item.count);

  const apply = (nodes: readonly FolderNode[]): readonly FolderNode[] => {
    let changed = false;
    const next = nodes.map((node) => {
      const noteCount = byFolder.get(node.relPath) ?? 0;
      const children = apply(node.children);
      if (noteCount === node.noteCount && children === node.children) return node;
      changed = true;
      return { ...node, noteCount, children };
    });
    return changed ? next : nodes;
  };

  return apply(folders);
}

/** How many notes the vault has: the notes in every folder, including the top folder, added up */
export function totalNoteCount(counts: readonly IndexFolderCount[]): number {
  return counts.reduce((sum, item) => sum + item.count, 0);
}
