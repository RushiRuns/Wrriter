import { describe, it, expect } from 'vitest';
import { getSchema } from '@tiptap/core';
import { Fragment, Slice } from '@tiptap/pm/model';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import * as N from '../../src/renderer/editor/extensions/nodes';
import { TableNode, TableRowNode, TableHeaderNode, TableCellNode, asCellLines, splitsATable } from '../../src/renderer/editor/extensions/table';
import { ImageNode } from '../../src/renderer/editor/extensions/image';
import { CalloutNode } from '../../src/renderer/editor/extensions/callout';
import { PasteHandlerExtension } from '../../src/renderer/editor/extensions/paste-handler';
import { markdownToTipTapDoc, tipTapDocToMarkdown } from '../../src/renderer/editor/markdown-converter';

/** What a table cell, a quote and a new line keep when a note is saved and opened again */

const schema = getSchema([
  N.DocNode, N.ParagraphNode, N.TextNode, N.HeadingNode, N.CodeBlockNode, N.BlockquoteNode, TableNode, TableRowNode,
  TableHeaderNode, TableCellNode, ImageNode, N.BulletListNode, N.OrderedListNode, N.ListItemNode, N.TaskListNode,
  N.TaskItemNode, N.HorizontalRuleNode, CalloutNode
]);

const load = (markdown: string) => schema.nodeFromJSON(markdownToTipTapDoc(markdown) as any);
const save = (doc: { toJSON(): unknown }) => tipTapDocToMarkdown(doc.toJSON() as any).trimEnd();
const kinds = (markdown: string) => {
  const found: string[] = [];
  load(markdown).descendants((node) => void found.push(node.type.name));
  return found;
};

describe('a picture in a table cell', () => {
  const table = '| a |\n| --- |\n| ![cat](cat.png) |';

  it('is a picture when the note is opened again, and saves as it was', () => {
    load(table).check();
    expect(kinds(table)).toContain('image');
    expect(save(load(table))).toBe(table);
  });

  it('is read with its alignment, whose pipe is escaped in a table', () => {
    const aligned = '| a |\n| --- |\n| ![dot.png\\|center](dot.png) |';
    expect(kinds(aligned)).toContain('image');
    expect(save(load(aligned))).toBe(aligned);
  });

  it('keeps the text around it', () => {
    const mixed = '| a |\n| --- |\n| before<br>![cat](cat.png)<br>after |';
    expect(save(load(mixed))).toBe(mixed);
  });

  it('leaves a link in a sentence as a link', () => {
    const read = markdownToTipTapDoc('| a |\n| --- |\n| see [this](https://x.test) here |');
    expect(JSON.stringify(read)).not.toContain('"image"');
  });

  it('takes no list or divider into a cell, and keeps their words', () => {
    const doc = load('| a |\n| --- |\n| x |');
    let at = 0;
    doc.descendants((node, pos) => void (node.isText && node.text === 'x' && (at = pos + 1)));
    const state = EditorState.create({ schema, doc });
    const pasted = load('- one\n\n---\n\ntwo').content;
    const next = state.apply(state.tr.setSelection(TextSelection.create(doc, at)).replaceSelection(new Slice(Fragment.from(pasted), 0, 0))).doc;
    next.check();
    expect(next.textContent).toContain('one');
    expect(next.textContent).toContain('two');
    expect(save(next).split('\n')[0]).toBe('| a |');
  });
});

describe('what a cell cannot hold, pasted into it', () => {
  const pasteInto = (markdown: string) => {
    const doc = load('| a |\n| --- |\n| x |');
    let end = 0;
    doc.descendants((node, pos) => void (node.isText && node.text === 'x' && (end = pos + 1)));
    const state = EditorState.create({ schema, doc });
    const lines = asCellLines(new Slice(load(markdown).content, 0, 0));
    const next = state.apply(state.tr.setSelection(TextSelection.create(doc, end)).replaceSelection(lines)).doc;
    next.check();
    return next;
  };

  it('keeps the ticks of a checklist', () => {
    expect(save(pasteInto('- [x] done\n- [ ] not'))).toContain('- [x] done<br>- [ ] not');
  });

  it('keeps the title of a callout', () => {
    const next = pasteInto('> [!note] Heads up\n> body');
    expect(next.textContent).toContain('Heads up');
    expect(next.textContent).toContain('body');
  });

  it('keeps the words of a pasted table, in the one table', () => {
    const next = pasteInto('| p | q |\n| --- | --- |\n| r | s |');
    for (const word of ['x', 'p', 'q', 'r', 's']) expect(next.textContent).toContain(word);
    expect(next.childCount).toBe(1);
  });
});

describe('a block put into a cell from anywhere else', () => {
  const insert = (type: string) => {
    const doc = load('| a | b |\n| --- | --- |\n| word | other |');
    let end = 0;
    doc.descendants((node, pos) => void (node.isText && node.text === 'word' && (end = pos + 4)));
    const state = EditorState.create({ schema, doc });
    const node = schema.nodes[type]!.createAndFill()!;
    return state.tr.setSelection(TextSelection.create(doc, end)).replaceSelectionWith(node);
  };

  it.each(['horizontalRule', 'table'])('is refused when it would cut the table in two: %s', (type) => {
    expect(splitsATable(insert(type))).toBe(true);
  });

  it('lets ordinary typing through', () => {
    const doc = load('| a |\n| --- |\n| word |');
    expect(splitsATable(EditorState.create({ schema, doc }).tr.insertText('!', 3))).toBe(false);
  });
});

describe('a list pasted into a cell as plain text', () => {
  it('goes into the cell as lines, not below the table', () => {
    const doc = load('| a |\n| --- |\n| x |');
    let end = 0;
    doc.descendants((node, pos) => void (node.isText && node.text === 'x' && (end = pos + 1)));
    let state = EditorState.create({ schema, doc });
    state = state.apply(state.tr.setSelection(TextSelection.create(doc, end)));
    const view = {
      get state() {
        return state;
      },
      dispatch: (tr: Transaction) => void (state = state.apply(tr))
    };
    const plugin = (PasteHandlerExtension as any).config.addProseMirrorPlugins.call({ options: {} })[0];
    const event = {
      clipboardData: { getData: (type: string) => (type === 'text/plain' ? '- one\n- two' : ''), types: ['text/plain'], items: [] },
      preventDefault: () => {}
    };
    expect(plugin.props.handlePaste(view, event, Slice.empty)).toBe(true);
    state.doc.check();
    expect(save(state.doc)).toBe('| a |\n| --- |\n| x- one<br>- two |');
  });
});

describe('a quote', () => {
  it.each([
    ['a list', '> - one\n> - two', 'bulletList'],
    ['a picture', '> ![cat](cat.png)', 'image'],
    ['code', '> ```\n> a = 1\n> ```', 'codeBlock'],
    ['a divider', '> a\n>\n> ---\n>\n> b', 'horizontalRule']
  ])('keeps %s', (_name, markdown, kind) => {
    expect(kinds(markdown)).toContain(kind);
    expect(save(load(markdown))).toBe(markdown);
  });

  it('still reads wrapped lines as one paragraph', () => {
    expect(save(load('> a\n> b\n>\n> c'))).toBe('> a\n> b\n>\n> c');
  });
});

describe('a line break (Shift+Enter)', () => {
  it.each([
    ['in a paragraph', 'a\nb'],
    ['in a bullet', '- a\\\n  b'],
    ['in a task', '- [ ] a\\\n  b'],
    ['in a table cell', '| a<br>b |\n| --- |']
  ])('is kept %s', (_name, markdown) => {
    const doc = load(markdown);
    expect(doc.textContent).toBe('a\nb');
    expect(save(doc)).toBe(markdown);
  });

  it('leaves a wrapped list line as one line of words', () => {
    expect(load('- a\n  b').textContent).toBe('a b');
  });
});
