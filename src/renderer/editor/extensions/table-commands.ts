/**
 * Adding and removing the rows and columns of a table. Each change is one transaction and its own
 * undo step. The first row is the header, which a markdown table cannot do without: no row goes above
 * it and it cannot be deleted.
 */
import { TextSelection, Selection, type EditorState, type Transaction } from '@tiptap/pm/state';
import type { Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';

export interface TableSpot {
  /** Position of the table itself */
  pos: number;
  node: ProseMirrorNode;
  row: number;
  col: number;
}

/** The table around a position, with the row and column the position is in */
export function tableAt($pos: ResolvedPos): TableSpot | null {
  for (let d = $pos.depth; d > 0; d--) {
    if ($pos.node(d).type.name === 'table') {
      return {
        pos: $pos.before(d),
        node: $pos.node(d),
        row: $pos.depth > d ? $pos.index(d) : 0,
        col: $pos.depth > d + 1 ? $pos.index(d + 1) : 0
      };
    }
  }
  return null;
}

function tableNodeAt(state: EditorState, tablePos: number): ProseMirrorNode | null {
  const node = state.doc.nodeAt(tablePos);
  return node && node.type.name === 'table' ? node : null;
}

function rowStart(table: ProseMirrorNode, tablePos: number, row: number): number {
  let pos = tablePos + 1;
  for (let r = 0; r < row; r++) pos += table.child(r).nodeSize;
  return pos;
}

/** Position of a cell; a short row (a hand-written table) gives the end of that row */
function cellStart(table: ProseMirrorNode, tablePos: number, row: number, col: number): number {
  const rowNode = table.child(row);
  let pos = rowStart(table, tablePos, row) + 1;
  for (let c = 0; c < Math.min(col, rowNode.childCount); c++) pos += rowNode.child(c).nodeSize;
  return pos;
}

/** Puts the caret at the start of a cell of the table now at tablePos */
function caretInCell(tr: Transaction, tablePos: number, row: number, col: number): void {
  const table = tr.doc.nodeAt(tablePos);
  if (!table) return;
  const r = Math.min(row, table.childCount - 1);
  const c = Math.min(col, table.child(r).childCount - 1);
  // +1 is inside the cell, +2 inside its first paragraph
  tr.setSelection(TextSelection.create(tr.doc, cellStart(table, tablePos, r, c) + 2));
}

/** The dragged column widths, when they are in use: one for each column */
function widthsOf(table: ProseMirrorNode): number[] | null {
  const widths = table.attrs['colWidths'] as unknown;
  return Array.isArray(widths) && widths.length === table.child(0).childCount ? (widths as number[]) : null;
}

function finish(tr: Transaction): Transaction {
  // Its own undo step, not merged with the typing just before it
  return closeHistory(tr).scrollIntoView();
}

/** A new empty row before the row at index (table.childCount adds it at the end) */
export function insertRow(state: EditorState, tablePos: number, index: number, col = 0): Transaction | null {
  const table = tableNodeAt(state, tablePos);
  if (!table) return null;
  const { tableCell, paragraph } = state.schema.nodes;
  const header = table.child(0);
  const at = Math.max(1, Math.min(index, table.childCount));

  const cells: ProseMirrorNode[] = [];
  header.forEach((cell) => cells.push(tableCell!.create({ align: cell.attrs['align'] }, paragraph!.create())));

  const tr = state.tr.insert(rowStart(table, tablePos, at), header.type.create(null, cells));
  caretInCell(tr, tablePos, at, col);
  return finish(tr);
}

/** A new empty column before the column at index (the column count adds it at the end) */
export function insertColumn(state: EditorState, tablePos: number, index: number, row = 0): Transaction | null {
  const table = tableNodeAt(state, tablePos);
  if (!table) return null;
  const { paragraph } = state.schema.nodes;
  const columns = table.child(0).childCount;
  const at = Math.max(0, Math.min(index, columns));

  const tr = state.tr;
  // Last row first, so the positions of the rows before it stay right
  for (let r = table.childCount - 1; r >= 0; r--) {
    const type = table.child(r).child(0).type;
    tr.insert(cellStart(table, tablePos, r, at), type.create(null, paragraph!.create()));
  }

  const widths = widthsOf(table);
  if (widths) {
    const next = [...widths];
    next.splice(at, 0, widths[Math.min(at, widths.length - 1)]!);
    tr.setNodeMarkup(tablePos, undefined, { ...table.attrs, colWidths: next });
  }

  caretInCell(tr, tablePos, row, at);
  return finish(tr);
}

export function deleteRow(state: EditorState, tablePos: number, row: number, col = 0): Transaction | null {
  const table = tableNodeAt(state, tablePos);
  if (!table || row < 1 || row >= table.childCount) return null;
  const from = rowStart(table, tablePos, row);
  const tr = state.tr.delete(from, from + table.child(row).nodeSize);
  caretInCell(tr, tablePos, row, col);
  return finish(tr);
}

export function deleteTable(state: EditorState, tablePos: number): Transaction | null {
  const table = tableNodeAt(state, tablePos);
  if (!table) return null;
  const end = tablePos + table.nodeSize;
  // A note (or callout, or cell) cannot be left with nothing in it
  const alone = state.doc.resolve(tablePos).parent.childCount === 1;
  const tr = alone
    ? state.tr.replaceWith(tablePos, end, state.schema.nodes['paragraph']!.create())
    : state.tr.delete(tablePos, end);
  tr.setSelection(Selection.near(tr.doc.resolve(Math.min(tablePos, tr.doc.content.size))));
  return finish(tr);
}

/** Removes a column; removing the only one removes the table */
export function deleteColumn(state: EditorState, tablePos: number, col: number, row = 0): Transaction | null {
  const table = tableNodeAt(state, tablePos);
  if (!table) return null;
  const columns = table.child(0).childCount;
  if (col < 0 || col >= columns) return null;
  if (columns === 1) return deleteTable(state, tablePos);

  const tr = state.tr;
  for (let r = table.childCount - 1; r >= 0; r--) {
    const rowNode = table.child(r);
    if (col >= rowNode.childCount) continue;
    const from = cellStart(table, tablePos, r, col);
    const cell = rowNode.child(col);
    // A row must keep a cell: a short row with only this one gets an empty cell instead
    if (rowNode.childCount === 1) {
      tr.replaceWith(from, from + cell.nodeSize, cell.type.create(cell.attrs, state.schema.nodes['paragraph']!.create()));
    } else {
      tr.delete(from, from + cell.nodeSize);
    }
  }

  const widths = widthsOf(table);
  if (widths) {
    tr.setNodeMarkup(tablePos, undefined, { ...table.attrs, colWidths: widths.filter((_, i) => i !== col) });
  }

  caretInCell(tr, tablePos, row, col);
  return finish(tr);
}

/** A row of the table options menu (the shape the app's right-click menus take) */
export interface TableMenuItem {
  id: string;
  label: string;
  isDisabled?: boolean;
  isDanger?: boolean;
  isDivider?: boolean;
  onClick?: () => void;
}

/**
 * The table options for the table at tablePos. The row and column are the ones holding the caret,
 * read again when a choice is made.
 */
export function tableMenuItems(
  state: () => EditorState,
  dispatch: (tr: Transaction) => void,
  tablePos: number
): TableMenuItem[] {
  const spot = tableAt(state().selection.$from);
  const inside = spot !== null && spot.pos === tablePos;
  const header = !inside || spot.row === 0;

  const run = (change: (s: EditorState, at: TableSpot) => Transaction | null) => () => {
    const current = state();
    const at = tableAt(current.selection.$from);
    if (!at) return;
    const tr = change(current, at);
    if (tr) dispatch(tr);
  };

  return [
    { id: 'row-above', label: 'Insert row above', isDisabled: header, onClick: run((s, t) => insertRow(s, t.pos, t.row, t.col)) },
    { id: 'row-below', label: 'Insert row below', isDisabled: !inside, onClick: run((s, t) => insertRow(s, t.pos, t.row + 1, t.col)) },
    { id: 'col-left', label: 'Insert column left', isDisabled: !inside, onClick: run((s, t) => insertColumn(s, t.pos, t.col, t.row)) },
    { id: 'col-right', label: 'Insert column right', isDisabled: !inside, onClick: run((s, t) => insertColumn(s, t.pos, t.col + 1, t.row)) },
    { id: 'divider-delete', label: '', isDivider: true },
    { id: 'delete-row', label: 'Delete row', isDisabled: header, onClick: run((s, t) => deleteRow(s, t.pos, t.row, t.col)) },
    { id: 'delete-col', label: 'Delete column', isDisabled: !inside || spot.node.child(0).childCount === 1, onClick: run((s, t) => deleteColumn(s, t.pos, t.col, t.row)) },
    { id: 'delete-table', label: 'Delete table', isDanger: true, onClick: () => {
      const tr = deleteTable(state(), tablePos);
      if (tr) dispatch(tr);
    } }
  ];
}
