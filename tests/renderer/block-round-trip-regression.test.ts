import { describe, it, expect } from 'vitest';
import {
  markdownToTipTapDoc,
  tipTapDocToMarkdown,
  type TipTapDocJSON,
  type TipTapNodeJSON
} from '../../src/renderer/editor/markdown-converter';
import { planEditorSave } from '../../src/renderer/editor/note-save';
import { blockSplitter } from '../../src/shared/markdown/blocks';
import { parseWikilinkContent, rewriteWikilinkTarget } from '../../src/shared/domain/wikilinks';

/** Opens the note, replaces one text in the document, and saves as the app does */
function editAndSave(source: string, from: string, to: string): string {
  const doc = markdownToTipTapDoc(source);
  let found = false;
  const visit = (node: TipTapNodeJSON) => {
    if (!found && node.text?.includes(from)) {
      node.text = node.text.replace(from, to);
      found = true;
    }
    node.content?.forEach(visit);
  };
  doc.content.forEach(visit);
  expect(found).toBe(true);
  return planEditorSave({ original: source, lastSavedText: source, doc }).text;
}

/** What the editor shows after saving and opening again */
const reopened = (doc: TipTapDocJSON) => markdownToTipTapDoc(tipTapDocToMarkdown(doc));

const shape = (node: TipTapNodeJSON): string =>
  node.type === 'text'
    ? JSON.stringify(node.text)
    : `${node.type}(${(node.content ?? []).map(shape).join(',')})`;
const shapes = (doc: TipTapDocJSON) => doc.content.map(shape);

const p = (t: string): TipTapNodeJSON => ({ type: 'paragraph', content: t ? [{ type: 'text', text: t }] : [] });

describe('code blocks that hold a fence (bug 9)', () => {
  const source = 'intro\n\n````md\n```js\nx\n```\n````\n\n## Next\n';

  it('keeps the block and what follows when another block is edited', () => {
    expect(editAndSave(source, 'intro', 'intro!')).toBe(source.replace('intro', 'intro!'));
  });

  it('writes a longer fence when the block itself is edited', () => {
    const saved = editAndSave(source, 'x', 'y');
    expect(saved).toBe(source.replace('\nx\n', '\ny\n'));
    expect(shapes(markdownToTipTapDoc(saved))).toEqual(shapes(markdownToTipTapDoc(source.replace('\nx\n', '\ny\n'))));
  });

  it('handles a ``` line typed into a code block, and a ~~~ block', () => {
    const doc: TipTapDocJSON = {
      type: 'doc',
      content: [
        { type: 'codeBlock', attrs: { language: null }, content: [{ type: 'text', text: 'a\n```\nb' }] },
        p('after')
      ]
    };
    expect(shapes(reopened(doc))).toEqual(['codeBlock("a\\n```\\nb")', 'paragraph("after")']);
    const tilde = markdownToTipTapDoc('~~~\n```\n~~~\n\nafter\n');
    expect(shapes(reopened(tilde))).toEqual(shapes(tilde));
  });
});

describe('table cells (bug 10)', () => {
  const table = (...cells: TipTapNodeJSON[][]): TipTapDocJSON => ({
    type: 'doc',
    content: [
      {
        type: 'table',
        content: [
          { type: 'tableRow', content: [{ type: 'tableHeader', content: [p('A')] }] },
          ...cells.map((content) => ({ type: 'tableRow', content: [{ type: 'tableCell', content }] }))
        ]
      }
    ]
  });
  const cellShapes = (doc: TipTapDocJSON) => (doc.content[0]!.content ?? []).slice(1).map((r) => shape(r));

  it('keeps a typed pipe inside its cell', () => {
    const doc = table([p('x | y')]);
    expect(tipTapDocToMarkdown(doc)).toContain('| x \\| y |');
    expect(cellShapes(reopened(doc))).toEqual(['tableRow(tableCell(paragraph("x | y")))']);
  });

  it('keeps two paragraphs and pasted lines in a cell as line breaks', () => {
    const doc = table([p('line1'), p('line2')], [p('one\ntwo')]);
    const md = tipTapDocToMarkdown(doc);
    expect(md).toContain('| line1<br>line2 |');
    expect(md).toContain('| one<br>two |');
    expect(cellShapes(reopened(doc))).toEqual([
      'tableRow(tableCell(paragraph("line1\\nline2")))',
      'tableRow(tableCell(paragraph("one\\ntwo")))'
    ]);
    expect(tipTapDocToMarkdown(reopened(doc))).toBe(md);
  });

  it('shows and keeps the last cell of a row with no closing pipe', () => {
    const source = '| a | b |\n| --- | --- |\n| 1 | 2\n';
    const saved = editAndSave(source, '1', '9');
    expect(saved).toBe('| a | b |\n| --- | --- |\n| 9 | 2 |\n');
  });

  it('reads \\| as one cell, and keeps a link with other text', () => {
    const source = '| a | b |\n| --- | --- |\n| x \\| y | [[Note\\|alias]] |\n';
    const row = markdownToTipTapDoc(source).content[0]!.content![1]!;
    expect(row.content).toHaveLength(2);
    expect(shape(row)).toBe('tableRow(tableCell(paragraph("x | y")),tableCell(paragraph("alias")))');
    expect(editAndSave(source, 'x', 'z')).toBe(source.replace('x \\|', 'z \\|'));
  });

  it('keeps an escaped pipe when a link in a table is renamed', () => {
    expect(parseWikilinkContent('Note#Head\\|alias')).toMatchObject({ target: 'Note', heading: 'Head', alias: 'alias' });
    expect(rewriteWikilinkTarget('[[Old\\|alias]]', 'New')).toBe('[[New\\|alias]]');
    expect(rewriteWikilinkTarget('[[Old|alias]]', 'New')).toBe('[[New|alias]]');
  });

  it('writes a heading with a line break in it as one line', () => {
    const doc: TipTapDocJSON = {
      type: 'doc',
      content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'one\ntwo' }] }]
    };
    expect(tipTapDocToMarkdown(doc)).toBe('## one two\n');
  });
});

describe('list items with more than one block (bug 11)', () => {
  const source = '- item\n\n  second para\n- next\n';

  it('shows two paragraphs in the item', () => {
    expect(shapes(markdownToTipTapDoc(source))).toEqual([
      'bulletList(listItem(paragraph("item"),paragraph("second para")),listItem(paragraph("next")))'
    ]);
  });

  it('keeps them apart when the list is edited', () => {
    expect(editAndSave(source, 'next', 'next!')).toBe('- item\n\n  second para\n- next!\n');
  });

  it.each([
    ['code', '- item\n\n  ```js\n  a\n\n\n  - not a list\n  ```\n- next\n'],
    ['a quote', '- item\n\n  > quoted\n- next\n'],
    ['code right under the text', '- item\n\n  ```\n    indented\n  ```\n- next\n'],
    ['a numbered item', '1. item\n\n   second para\n2. next\n'],
    ['a task', '- [ ] item\n\n  second para\n- [x] next\n'],
    ['a paragraph after a nested list', '- item\n  - sub\n\n  after the sub list\n- next\n'],
    ['a code block as the item itself', '- ```\n  code\n  ```\n- next\n'],
    ['a table', '- item\n\n  | a |\n  | --- |\n  | 1 |\n- next\n']
  ])('keeps %s inside its item', (_name, note) => {
    const doc = markdownToTipTapDoc(note);
    expect(doc.content).toHaveLength(1);
    expect(doc.content[0]!.content).toHaveLength(2);
    expect(tipTapDocToMarkdown(doc)).toBe(note);
    expect(editAndSave(note, 'next', 'next!')).toBe(note.replace('next', 'next!'));
  });

  it('still reads a wrapped line and nested lists as before', () => {
    expect(shapes(markdownToTipTapDoc('- a\n  wrapped\n    - b\n- c\n'))).toEqual([
      'bulletList(listItem(paragraph("a wrapped"),bulletList(listItem(paragraph("b")))),listItem(paragraph("c")))'
    ]);
  });

  it('keeps an empty first line with a second paragraph (Backspace shape)', () => {
    const doc: TipTapDocJSON = {
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [{ type: 'listItem', content: [p('first'), p('was the second item')] }]
        }
      ]
    };
    expect(shapes(reopened(doc))).toEqual(shapes(doc));
  });
});

describe('indented code blocks (bug 67)', () => {
  const source = 'intro\n\n    code line\n    more\n\n        deeper\n\nafter\n';

  it('is read as code, with the extra indentation kept', () => {
    expect(shapes(markdownToTipTapDoc(source))).toEqual([
      'paragraph("intro")',
      'codeBlock("code line\\nmore\\n\\n    deeper")',
      'paragraph("after")'
    ]);
    expect(blockSplitter(source).map((b) => b.raw).join('')).toBe(source);
  });

  it('keeps its bytes when another block is edited', () => {
    expect(editAndSave(source, 'after', 'after!')).toBe(source.replace('after', 'after!'));
  });

  it('stays code when it is edited', () => {
    const saved = editAndSave(source, 'more', 'MORE');
    expect(shapes(markdownToTipTapDoc(saved))[1]).toBe('codeBlock("code line\\nMORE\\n\\n    deeper")');
  });

  it('does not interrupt a paragraph, and typed indentation does not make a paragraph into code', () => {
    expect(shapes(markdownToTipTapDoc('text\n    still text\n'))[0]).toContain('paragraph(');
    const doc: TipTapDocJSON = { type: 'doc', content: [p('    typed spaces')] };
    expect(shapes(reopened(doc))).toEqual(['paragraph("typed spaces")']);
  });
});
