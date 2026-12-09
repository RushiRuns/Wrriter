import type { FolderNode, IndexFolderCount } from '../ipc/contracts';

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

/** Every note in a folder and its subfolders, or nothing if the list has no such folder */
export function totalNotesOf(folders: readonly FolderNode[], relPath: string): number | undefined {
  for (const folder of folders) {
    if (folder.relPath === relPath) return folder.totalNotes;
    const found = totalNotesOf(folder.children, relPath);
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * The question asked before a folder is deleted. The number covers its subfolders, which go with
 * it, and is left out until it is known.
 */
export function deleteFolderQuestion(name: string, notes: number | undefined): string {
  const what =
    notes === undefined ? 'the notes in it' : `its ${notes} ${notes === 1 ? 'note' : 'notes'}`;
  return `Delete folder "${name}" and ${what}? This will send them to the Recycle Bin.`;
}

/** How many notes the vault has: the notes in every folder, including the top folder, added up */
export function totalNoteCount(counts: readonly IndexFolderCount[]): number {
  return counts.reduce((sum, item) => sum + item.count, 0);
}
