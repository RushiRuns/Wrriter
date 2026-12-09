import { describe, it, expect } from 'vitest';
import { blockSplitter } from '../../src/shared/markdown/blocks';
import {
  markdownToTipTapDoc,
  tipTapDocToMarkdown
} from '../../src/renderer/editor/markdown-converter';

const PLAIN = '| A | B | C |\n| --- | --- | --- |\n| 1 | 2 | 3 |';
const SIZED = `<!-- wr-cols: 140 220 180 -->\n${PLAIN}`;

describe('Table column widths in the note file', () => {
  it('keeps the widths comment in the same block as its table', () => {
    const blocks = blockSplitter(`Intro\n\n${SIZED}\n\nAfter`);
    const table = blocks.filter((b) => b.type === 'table');
    expect(table).toHaveLength(1);
    expect(table[0]!.raw).toBe(`${SIZED}\n`);
    expect(blocks.map((b) => b.raw).join('')).toBe(`Intro\n\n${SIZED}\n\nAfter`);
  });

  it('reads the widths into the table and writes them back unchanged', () => {
    const doc = markdownToTipTapDoc(SIZED);
    const table = doc.content!.find((n) => n.type === 'table')!;
    expect(table.attrs?.['colWidths']).toEqual([140, 220, 180]);
    expect(tipTapDocToMarkdown(doc).trimEnd()).toBe(SIZED);
  });

  it('writes no comment for a table that was never resized', () => {
    const doc = markdownToTipTapDoc(PLAIN);
    const table = doc.content!.find((n) => n.type === 'table')!;
    expect(table.attrs?.['colWidths']).toBeUndefined();
    expect(tipTapDocToMarkdown(doc).trimEnd()).toBe(PLAIN);
  });

  it('ignores widths that do not match the number of columns', () => {
    const doc = markdownToTipTapDoc(`<!-- wr-cols: 140 220 -->\n${PLAIN}`);
    const table = doc.content!.find((n) => n.type === 'table')!;
    expect(table.attrs?.['colWidths']).toBeUndefined();
    expect(tipTapDocToMarkdown(doc).trimEnd()).toBe(PLAIN);
  });

  it('leaves an ordinary HTML comment above a paragraph alone', () => {
    const blocks = blockSplitter('<!-- wr-cols: 140 -->\nnot a table');
    expect(blocks.some((b) => b.type === 'table')).toBe(false);
  });
});
