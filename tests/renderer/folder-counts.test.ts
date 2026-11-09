import { describe, it, expect } from 'vitest';
import { applyFolderCounts, totalNoteCount } from '../../src/renderer/windows/main/folder-counts';
import type { FolderNode, IndexFolderCount } from '../../src/shared/ipc/contracts';

/**
 * Regression tests for "The folder tree reads every folder in the vault every 2.5 seconds".
 *
 * The folder list was read again from disk on a timer just to keep the note counts current. The
 * counts now come from the index when it changes, and are put into the folders that are already
 * on screen, so saving a note never makes a scan of the vault's folders.
 */

const folder = (relPath: string, noteCount: number, children: FolderNode[] = []): FolderNode => ({
  name: relPath.slice(relPath.lastIndexOf('/') + 1),
  relPath,
  parentPath: relPath.includes('/') ? relPath.slice(0, relPath.lastIndexOf('/')) : '',
  noteCount,
  children
});

const counts = (entries: Array<[string, number]>): IndexFolderCount[] =>
  entries.map(([f, count]) => ({ folder: f, count }));

describe('applyFolderCounts', () => {
  const tree: FolderNode[] = [
    folder('Work', 3, [folder('Work/Plans', 1)]),
    folder('Home', 2)
  ];

  it('puts the new count into each folder, at any depth', () => {
    const next = applyFolderCounts(tree, counts([['Work', 4], ['Work/Plans', 7], ['Home', 2]]));

    expect(next[0]?.noteCount).toBe(4);
    expect(next[0]?.children[0]?.noteCount).toBe(7);
    expect(next[1]?.noteCount).toBe(2);
  });

  it('keeps the folders themselves: names, paths, order and children', () => {
    const next = applyFolderCounts(tree, counts([['Work', 9]]));

    expect(next.map((f) => f.relPath)).toEqual(['Work', 'Home']);
    expect(next[0]?.children.map((c) => c.relPath)).toEqual(['Work/Plans']);
  });

  it('a folder the index has no notes for has none', () => {
    const next = applyFolderCounts(tree, counts([['Work', 3]]));

    expect(next[0]?.children[0]?.noteCount).toBe(0);
    expect(next[1]?.noteCount).toBe(0);
  });

  it('ignores counts for folders that are not in the tree, such as the top folder', () => {
    const next = applyFolderCounts(tree, counts([['', 12], ['Elsewhere', 5], ['Work', 3], ['Work/Plans', 1], ['Home', 2]]));

    expect(next.map((f) => f.relPath)).toEqual(['Work', 'Home']);
  });

  it('gives back the same tree when no count changed, so nothing is drawn again', () => {
    const same = applyFolderCounts(tree, counts([['Work', 3], ['Work/Plans', 1], ['Home', 2]]));

    expect(same).toBe(tree);
  });

  it('does not change the tree it was given', () => {
    const before = JSON.stringify(tree);

    applyFolderCounts(tree, counts([['Work', 99]]));

    expect(JSON.stringify(tree)).toBe(before);
  });

  it('works for an empty tree', () => {
    expect(applyFolderCounts([], counts([['Work', 1]]))).toEqual([]);
  });
});

describe('totalNoteCount', () => {
  it('adds up the notes in every folder, including the top folder', () => {
    expect(totalNoteCount(counts([['', 4], ['Work', 3], ['Work/Plans', 1]]))).toBe(8);
  });

  it('is 0 when the index has nothing', () => {
    expect(totalNoteCount([])).toBe(0);
  });
});
