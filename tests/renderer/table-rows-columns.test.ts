import { describe, it, expect } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { DocNode, ParagraphNode, TextNode } from '../../src/renderer/editor/extensions/nodes';
import {
  TableNode,
  TableRowNode,
  TableHeaderNode,
  TableCellNode
} from '../../src/renderer/editor/extensions/table';
import {
  insertRow,
  insertColumn,
  deleteRow,
  deleteColumn,
  deleteTable,
  tableAt,
  tableMenuItems
} from '../../src/renderer/editor/extensions/table-commands';
import {
  markdownToTipTapDoc,
  tipTapDocToMarkdown
} from '../../src/renderer/editor/markdown-converter';

const schema = getSchema([DocNode, ParagraphNode, TextNode, TableNode, TableRowNode, TableHeaderNode, TableCellNode]);

const TABLE = '| Name | Qty |\n| --- | ---: |\n| Milk | 2 |\n| Eggs | 12 |';

function load(markdown: string): EditorState {
  return EditorState.create({ doc: schema.nodeFromJSON(markdownToTipTapDoc(markdown)), plugins: [history()] });
}

const save = (state: EditorState) => tipTapDocToMarkdown(state.doc.toJSON()).trimEnd();

/** The state after a change, which must exist */
function apply(state: EditorState, tr: Transaction | null): EditorState {
  expect(tr).not.toBeNull();
  tr!.doc.check();
  return state.apply(tr!);
}

/** The caret just inside the text given */
function caretAt(state: EditorState, text: string): EditorState {
  let found = -1;
  state.doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text === text) found = pos;
  });
  return state.apply(state.tr.setSelection(TextSelection.create(state.doc, found)));
}

function undone(state: EditorState): EditorState {
  let next = state;
  undo(state, (tr) => (next = state.apply(tr)));
  return next;
}

describe('Adding and removing table rows and columns', () => {
  it('adds a row at the end and in the middle, keeping the column alignment', () => {
    const atEnd = apply(load(TABLE), insertRow(load(TABLE), 0, 99));
    expect(save(atEnd)).toBe(`${TABLE}\n|  |  |`);
    expect(atEnd.doc.child(0).child(3).child(1).attrs['align']).toBe('right');
    expect(tableAt(atEnd.selection.$from)).toMatchObject({ row: 3, col: 0 });

    const middle = apply(load(TABLE), insertRow(load(TABLE), 0, 2, 1));
    expect(save(middle)).toBe('| Name | Qty |\n| --- | ---: |\n| Milk | 2 |\n|  |  |\n| Eggs | 12 |');
    expect(tableAt(middle.selection.$from)).toMatchObject({ row: 2, col: 1 });
  });

  it('never puts a row above the header', () => {
    const state = apply(load(TABLE), insertRow(load(TABLE), 0, 0));
    expect(save(state)).toBe('| Name | Qty |\n| --- | ---: |\n|  |  |\n| Milk | 2 |\n| Eggs | 12 |');
  });

  it('adds a column anywhere, header included', () => {
    const left = apply(load(TABLE), insertColumn(load(TABLE), 0, 0));
    expect(save(left)).toBe('|  | Name | Qty |\n| --- | --- | ---: |\n|  | Milk | 2 |\n|  | Eggs | 12 |');
    const right = apply(load(TABLE), insertColumn(load(TABLE), 0, 2));
    expect(save(right)).toBe('| Name | Qty |  |\n| --- | ---: | --- |\n| Milk | 2 |  |\n| Eggs | 12 |  |');
    expect(tableAt(right.selection.$from)).toMatchObject({ row: 0, col: 2 });
  });

  it('keeps dragged column widths in step with the columns', () => {
    const sized = `<!-- wr-cols: 140 220 -->\n${TABLE}`;
    const added = apply(load(sized), insertColumn(load(sized), 0, 1));
    expect(save(added).split('\n')[0]).toBe('<!-- wr-cols: 140 220 220 -->');
    const removed = apply(load(sized), deleteColumn(load(sized), 0, 0));
    expect(save(removed).split('\n')[0]).toBe('<!-- wr-cols: 220 -->');
  });

  it('deletes rows and columns, but not the header row', () => {
    expect(deleteRow(load(TABLE), 0, 0)).toBeNull();
    const row = apply(load(TABLE), deleteRow(load(TABLE), 0, 2));
    expect(save(row)).toBe('| Name | Qty |\n| --- | ---: |\n| Milk | 2 |');
    const headerOnly = apply(row, deleteRow(row, 0, 1));
    expect(save(headerOnly)).toBe('| Name | Qty |\n| --- | ---: |');
    const column = apply(load(TABLE), deleteColumn(load(TABLE), 0, 1));
    expect(save(column)).toBe('| Name |\n| --- |\n| Milk |\n| Eggs |');
  });

  it('removes the table with its last column, and leaves a line to type on', () => {
    const one = apply(load(TABLE), deleteColumn(load(TABLE), 0, 1));
    const gone = apply(one, deleteColumn(one, 0, 0));
    expect(gone.doc.childCount).toBe(1);
    expect(gone.doc.child(0).type.name).toBe('paragraph');

    const between = load(`Before\n\n${TABLE}\n\nAfter`);
    const deleted = apply(between, deleteTable(between, between.doc.child(0).nodeSize));
    expect(save(deleted)).toBe('Before\n\nAfter');
  });

  it('undoes each change on its own', () => {
    const start = load(TABLE);
    const one = apply(start, insertRow(start, 0, 99));
    const two = apply(one, insertColumn(one, 0, 99));
    expect(save(undone(two))).toBe(save(one));
    expect(save(undone(undone(two)))).toBe(TABLE);
  });

  it('offers only what the cell with the caret allows', () => {
    let state = caretAt(load(TABLE), 'Name');
    const items = () => tableMenuItems(() => state, (tr) => (state = state.apply(tr)), 0);
    const enabled = () => items().filter((i) => !i.isDivider && !i.isDisabled).map((i) => i.id);

    expect(enabled()).toEqual(['row-below', 'col-left', 'col-right', 'delete-col', 'delete-table']);
    state = caretAt(state, 'Milk');
    expect(enabled()).toEqual(['row-above', 'row-below', 'col-left', 'col-right', 'delete-row', 'delete-col', 'delete-table']);

    items().find((i) => i.id === 'delete-row')!.onClick!();
    expect(save(state)).toBe('| Name | Qty |\n| --- | ---: |\n| Eggs | 12 |');
  });
});
