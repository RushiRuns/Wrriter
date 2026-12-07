import { describe, it, expect } from 'vitest';
import { remapMovedPath, isInsideDeletedFolder } from '../../src/renderer/editor/path-events';
import { rekeyTabMap } from '../../src/renderer/editor/EditorHost';

describe('remapMovedPath', () => {
  it('moves the note that was renamed and nothing else', () => {
    const move = { kind: 'note', oldPath: 'a.md', newPath: 'Work/a.md' } as const;
    expect(remapMovedPath('a.md', move)).toBe('Work/a.md');
    expect(remapMovedPath('b.md', move)).toBeNull();
    expect(remapMovedPath('Work/a.md', move)).toBeNull();
  });

  it('moves every note below a renamed folder, at any depth', () => {
    const move = { kind: 'folder', oldPath: 'Work', newPath: 'Job' } as const;
    expect(remapMovedPath('Work/n.md', move)).toBe('Job/n.md');
    expect(remapMovedPath('Work/Deep/n.md', move)).toBe('Job/Deep/n.md');
    expect(remapMovedPath('Workshop/n.md', move)).toBeNull();
    expect(remapMovedPath('n.md', move)).toBeNull();
  });

  it('handles a folder moved into another folder and backslashes', () => {
    const move = { kind: 'folder', oldPath: 'Work', newPath: 'Archive/Work' } as const;
    expect(remapMovedPath('Work\\n.md', move)).toBe('Archive/Work/n.md');
  });
});

describe('isInsideDeletedFolder', () => {
  it('matches notes below the folder only', () => {
    expect(isInsideDeletedFolder('Work/n.md', 'Work')).toBe(true);
    expect(isInsideDeletedFolder('Work/Deep/n.md', 'Work')).toBe(true);
    expect(isInsideDeletedFolder('Workshop/n.md', 'Work')).toBe(false);
    expect(isInsideDeletedFolder('n.md', 'Work')).toBe(false);
  });
});

describe('rekeyTabMap', () => {
  it('renames keys and keeps every tab in its place', () => {
    const tabs = new Map([
      ['a.md', 1],
      ['b.md', 2],
      ['c.md', 3]
    ]);
    const next = rekeyTabMap(tabs, new Map([['b.md', 'Plan B.md']]));
    expect(Array.from(next.entries())).toEqual([
      ['a.md', 1],
      ['Plan B.md', 2],
      ['c.md', 3]
    ]);
    expect(Array.from(tabs.keys())).toEqual(['a.md', 'b.md', 'c.md']);
  });
});
