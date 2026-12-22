import { describe, it, expect } from 'vitest';
import { extractNotePreviewAndImage, extractTitleFromBody, noteTitle, shouldRenameFileOnLeave } from '../../src/shared/domain/titles';

/** Found by the user on 20 December 2026: a note with a heading still listed as Untitled */
describe('a file still called Untitled', () => {
  it.each(['Untitled.md', 'Daily/Untitled 2.md'])('is shown under its first line: %s', (path) => {
    expect(noteTitle('December 17, 2026', path)).toBe('December 17, 2026');
  });

  it('keeps the name while the note has no first line', () => {
    expect(noteTitle('', 'Untitled 2.md')).toBe('Untitled 2');
  });

  const leave = (initialFileName: string, initialTitle: string, currentTitle: string) =>
    shouldRenameFileOnLeave({ initialFileName, initialTitle, currentTitle });

  it('is renamed once its heading is edited, not by being looked at', () => {
    expect(leave('Untitled.md', 'December 17, 2026', 'December 18, 2026')).toBe(true);
    expect(leave('Untitled.md', 'December 17, 2026', 'December 17, 2026')).toBe(false);
  });

  it('is not renamed from one Untitled to another', () => {
    expect(leave('Untitled 2.md', 'Untitled', 'Untitled')).toBe(false);
    expect(leave('Untitled.md', '', '')).toBe(false);
  });

  it('leaves a name given by hand alone', () => {
    expect(noteTitle('December 17, 2026', 'Journal.md')).toBe('Journal');
    expect(leave('Journal.md', 'December 17, 2026', 'December 17, 2026')).toBe(false);
  });
});

describe('the list preview', () => {
  const preview = (markdown: string) => extractNotePreviewAndImage(markdown).preview;

  it("does not show a table's column widths", () => {
    expect(preview('# Finance\n\n<!-- wr-cols: 299 330 -->\n| asasas | asasa |\n| --- | --- |\n| a | b |')).toBe('asasas asasa');
  });

  it('gives a note that starts with a sized table a title from the table, not from the comment', () => {
    expect(extractTitleFromBody('<!-- wr-cols: 100 200 -->\n| Name | Age |\n| --- | --- |')).toContain('Name');
  });
});
