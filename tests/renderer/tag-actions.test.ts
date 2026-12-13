import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tagActionQuestion, tagActionStartedNotice } from '../../src/renderer/components/tag-actions';
import { buildTagTree } from '../../src/shared/domain/tags';

/**
 * Regression tests for the window side of "Tag rename and merge: blocks the app, wrong
 * confirmation count, no progress".
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src', p), 'utf-8');

describe('The confirmation question', () => {
  it('names the exact number of notes', () => {
    expect(tagActionQuestion('rename', 'work', 12)).toBe(
      'Rename #work across 12 notes? Tags typed in the notes change too.'
    );
    expect(tagActionQuestion('merge', 'work', 12)).toBe(
      'Merge #work across 12 notes into another tag? Tags typed in the notes change too.'
    );
  });

  it('says note for one note', () => {
    expect(tagActionQuestion('rename', 'work', 1)).toContain('across 1 note?');
  });

  it('puts thousands separators in a big count', () => {
    expect(tagActionQuestion('rename', 'work', 12400)).toContain('across 12,400 notes');
  });

  it('asks without a number while the count is still being worked out', () => {
    expect(tagActionQuestion('rename', 'work', null)).toBe('Rename #work? Tags typed in the notes change too.');
    expect(tagActionQuestion('merge', 'work', null)).toBe(
      'Merge #work into another tag? Tags typed in the notes change too.'
    );
  });
});

describe('The notice when the job has started', () => {
  it('says the job is running, since the notes are not changed yet', () => {
    expect(tagActionStartedNotice('rename', 'work', 3400)).toBe('Renaming tag #work across 3,400 notes');
    expect(tagActionStartedNotice('merge', 'work', 1)).toBe('Merging tag #work across 1 note');
  });

  it('says so when no note has the tag', () => {
    expect(tagActionStartedNotice('rename', 'ghost', 0)).toBe('No notes have the tag #ghost');
  });

  it('does not claim it is done', () => {
    expect(tagActionStartedNotice('rename', 'work', 5)).not.toMatch(/^Renamed/);
  });
});

describe('Why the old confirmation count was wrong', () => {
  it('the tree total adds a note with a parent tag and a child tag twice', () => {
    // One note tagged work and work/x: 1 note, but the tree adds count(work)=1 and count(work/x)=1
    const tree = buildTagTree([
      { tag: 'work', count: 1 },
      { tag: 'work/x', count: 1 }
    ]);

    expect(tree[0]?.totalCount).toBe(2);
  });
});

describe('The tag list asks for the exact count and refreshes (wiring)', () => {
  // TagTree and MainWindow cannot be mounted in these tests, so this reads the source
  it('TagTree gets the count from the index, not from the tree total', () => {
    const source = read('renderer/components/TagTree.tsx');

    expect(source).toMatch(/window\.wrriter\??\.tag\??\.countNotes/);
    expect(source).not.toMatch(/node\.totalCount\} \$\{/);
    expect(source).not.toContain('Updating {actionModal.node.totalCount}');
    expect(source).toContain('tagActionQuestion(');
  });

  it('TagTree no longer says the tag was renamed before the job has run', () => {
    const source = read('renderer/components/TagTree.tsx');

    expect(source).toContain('tagActionStartedNotice(');
    expect(source).not.toMatch(/\$\{verb\} tag #/);
  });

  it('the main window reads the tag counts again when the index changes', () => {
    const source = read('renderer/windows/main/MainWindow.tsx');

    expect(source).toMatch(/index\??\.onChanged\?\.\(/);
    expect(source).toMatch(/refreshTags\(\)/);
  });

  it('the bridge carries tag.countNotes', () => {
    expect(read('preload/index.ts')).toContain("invoke('tag.countNotes'");
  });
});
