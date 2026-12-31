import { describe, it, expect } from 'vitest';
import { foldersAbove, openAfterDelete, openAfterMove } from '../../src/renderer/windows/main/use-open-folders';

const open = new Set(['Work', 'Work/Ideas', 'Workshop']);

describe('the open folders of the sidebar', () => {
  it('names the folders above a folder, and none above a top one', () => {
    expect(foldersAbove('Work/Ideas/Old')).toEqual(['Work', 'Work/Ideas']);
    expect(foldersAbove('Work')).toEqual([]);
    expect(foldersAbove(null)).toEqual([]);
  });

  it('keeps a renamed folder and those inside it open, and leaves one that only starts the same', () => {
    const after = openAfterMove(open, { kind: 'folder', oldPath: 'Work', newPath: 'Office' });
    expect([...after]).toEqual(['Office', 'Office/Ideas', 'Workshop']);
  });

  it('is not changed by a note that moved', () => {
    expect(openAfterMove(open, { kind: 'note', oldPath: 'Work/A.md', newPath: 'B.md' })).toBe(open);
  });

  it('forgets a deleted folder and those inside it', () => {
    expect([...openAfterDelete(open, 'Work')]).toEqual(['Workshop']);
  });
});
