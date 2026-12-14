import { Node, mergeAttributes, type Command } from '@tiptap/core';
import { Plugin, PluginKey, type Selection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

/** The narrowest a dragged column can get, in pixels */
const MIN_COL_WIDTH = 60;
/** How close to a column's edge the pointer must be to grab it, in pixels */
const EDGE_GRAB = 5;

/** The saved column widths when they are usable: one positive number per column */
function usableWidths(value: unknown, columnCount: number): number[] | null {
  if (!Array.isArray(value) || value.length !== columnCount || columnCount === 0) return null;
  return value.every((w) => typeof w === 'number' && w > 0) ? (value as number[]) : null;
}

function parseWidthsAttr(text: string | null): number[] | null {
  if (!text) return null;
  const widths = text.split(/\s+/).map((n) => parseInt(n, 10));
  return widths.length > 0 && widths.every((w) => w > 0) ? widths : null;
}

/**
 * Draws column widths on a table's element. Sets the numbers as CSS variables and the stylesheet
 * decides what they mean: pixels in scroll mode, shares of the note's width in narrow mode.
 */
function paintColWidths(table: HTMLTableElement, widths: number[] | null): void {
  const wrapper = table.parentElement;
  let colgroup = table.querySelector(':scope > colgroup');
  if (!widths) {
    colgroup?.remove();
    table.style.removeProperty('--sum');
    wrapper?.classList.remove('sized');
    return;
  }
  if (!colgroup) {
    colgroup = document.createElement('colgroup');
    table.insertBefore(colgroup, table.firstChild);
  }
  while (colgroup.children.length > widths.length) colgroup.lastElementChild?.remove();
  while (colgroup.children.length < widths.length) colgroup.appendChild(document.createElement('col'));
  widths.forEach((w, i) => (colgroup!.children[i] as HTMLElement).style.setProperty('--w', String(w)));
  table.style.setProperty('--sum', String(widths.reduce((a, b) => a + b, 0)));
  wrapper?.classList.add('sized');
}

/** Which column border the pointer is on: the column to its left, and the table */
function columnEdgeAt(event: MouseEvent): { table: HTMLTableElement; col: number } | null {
  const target = event.target;
  if (!(target instanceof Element)) return null;
  const cell = target.closest('td, th') as HTMLTableCellElement | null;
  if (!cell) return null;
  const table = cell.closest('table');
  if (!table) return null;
  const rect = cell.getBoundingClientRect();
  if (Math.abs(event.clientX - rect.right) <= EDGE_GRAB) return { table, col: cell.cellIndex };
  if (event.clientX - rect.left <= EDGE_GRAB && cell.cellIndex > 0) return { table, col: cell.cellIndex - 1 };
  return null;
}

const columnResizeKey = new PluginKey('wrColumnResize');

/** Dragging a column border: the widths follow the pointer, and the note is changed on release */
function startColumnDrag(view: EditorView, table: HTMLTableElement, col: number, startEvent: MouseEvent): void {
  const firstRow = table.rows[0];
  if (!firstRow) return;
  const startWidths = Array.from(firstRow.cells).map((c) => Math.round(c.getBoundingClientRect().width));
  if (col >= startWidths.length) return;

  // Narrow mode always wins: the table has to fit the note, so a column cannot take more than that
  const narrow = document.documentElement.getAttribute('data-table-mode') === 'narrow';
  const containerWidth = table.parentElement?.clientWidth ?? 0;
  const maxWidth = narrow && containerWidth > 0
    ? Math.max(MIN_COL_WIDTH, containerWidth - MIN_COL_WIDTH * (startWidths.length - 1))
    : 2000;

  const startX = startEvent.clientX;
  const startWidth = startWidths[col]!;
  let widths = startWidths;

  const tbody = table.tBodies[0];
  // Where the table sits in the note, found before the drag so the release does not depend on the pointer
  const innerPos = tbody ? view.posAtDOM(tbody, 0) : -1;

  document.body.classList.add('wr-col-resizing');

  const onMove = (e: MouseEvent) => {
    const next = Math.min(maxWidth, Math.max(MIN_COL_WIDTH, startWidth + (e.clientX - startX)));
    widths = startWidths.map((w, i) => (i === col ? Math.round(next) : w));
    paintColWidths(table, widths);
  };
  const finish = () => {
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('mouseup', onUp, true);
    window.removeEventListener('blur', finish);
    document.body.classList.remove('wr-col-resizing');
  };
  const onUp = () => {
    finish();
    if (widths[col] === startWidth || innerPos < 0) return;
    const $pos = view.state.doc.resolve(innerPos);
    for (let d = $pos.depth; d > 0; d--) {
      const node = $pos.node(d);
      if (node.type.name === 'table') {
        view.dispatch(
          view.state.tr.setNodeMarkup($pos.before(d), undefined, { ...node.attrs, colWidths: widths })
        );
        return;
      }
    }
  };

  window.addEventListener('mousemove', onMove, true);
  window.addEventListener('mouseup', onUp, true);
  window.addEventListener('blur', finish);
}

function goToNextTableCell(direction: 1 | -1): Command {
  return ({ state, dispatch }) => {
    const { selection } = state;
    const { $from } = selection;
    let tableDepth = -1;
    for (let d = $from.depth; d > 0; d--) {
      if ($from.node(d).type.name === 'table') {
        tableDepth = d;
        break;
      }
    }
    if (tableDepth === -1) return false;

    const tablePos = $from.start(tableDepth);
    const tableNode = $from.node(tableDepth);
    const cellPositions: number[] = [];

    tableNode.descendants((node, pos) => {
      if (node.type.name === 'tableCell' || node.type.name === 'tableHeader') {
        cellPositions.push(tablePos + pos + 1);
      }
    });

    const currentCellIdx = cellPositions.findIndex((pos, i) => {
      const nextPos = cellPositions[i + 1] ?? (tablePos + tableNode.nodeSize);
      return $from.pos >= pos && $from.pos < nextPos;
    });

    if (currentCellIdx === -1) return false;

    const targetIdx = currentCellIdx + direction;
    if (targetIdx >= 0 && targetIdx < cellPositions.length) {
      if (dispatch) {
        const nextPos = cellPositions[targetIdx]!;
        const tr = state.tr.setSelection((state.selection.constructor as typeof Selection).near(state.doc.resolve(nextPos)));
        dispatch(tr);
      }
      return true;
    }

    // If at last cell and pressing Tab, append a new row
    if (targetIdx >= cellPositions.length && direction === 1) {
      if (dispatch) {
        const tr = state.tr;
        const schema = state.schema;
        const lastRow = tableNode.lastChild;
        const cols = lastRow ? lastRow.childCount : 3;
        const pNode = schema.nodes['paragraph']!;
        const cells = Array.from({ length: cols }, () =>
          schema.nodes['tableCell']!.create(null, pNode.create())
        );
        const newRow = schema.nodes['tableRow']!.create(null, cells);
        const insertPos = tablePos + tableNode.nodeSize - 2;
        tr.insert(insertPos, newRow);
        tr.setSelection((state.selection.constructor as typeof Selection).near(tr.doc.resolve(insertPos + 2)));
        dispatch(tr);
      }
      return true;
    }

    return false;
  };
}

export const TableNode = Node.create({
  name: 'table',
  group: 'block',
  content: 'tableRow+',
  isolating: true,

  addAttributes() {
    return {
      // Widths in pixels the user dragged the columns to; null lets the table lay itself out
      colWidths: {
        default: null,
        parseHTML: (element) => parseWidthsAttr(element.getAttribute('data-colwidths')),
        renderHTML: (attributes) => {
          const widths = attributes['colWidths'];
          return Array.isArray(widths) && widths.length > 0 ? { 'data-colwidths': widths.join(' ') } : {};
        }
      }
    };
  },

  addNodeView() {
    return ({ node: initialNode }) => {
      const dom = document.createElement('div');
      dom.className = 'tw';
      const table = document.createElement('table');
      const tbody = document.createElement('tbody');
      table.appendChild(tbody);
      dom.appendChild(table);

      const paint = (n: typeof initialNode) =>
        paintColWidths(table, usableWidths(n.attrs['colWidths'], n.firstChild?.childCount ?? 0));
      paint(initialNode);

      return {
        dom,
        contentDOM: tbody,
        update: (updated) => {
          if (updated.type !== initialNode.type) return false;
          paint(updated);
          return true;
        },
        // The widths are drawn on the table around the rows: only changes inside the rows are the note's
        ignoreMutation: (mutation) =>
          mutation.type === 'selection' ? false : !tbody.contains(mutation.target)
      };
    };
  },

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: columnResizeKey,
        props: {
          handleDOMEvents: {
            mousemove: (view, event) => {
              view.dom.classList.toggle('wr-col-edge', columnEdgeAt(event as MouseEvent) !== null);
              return false;
            },
            mouseleave: (view) => {
              view.dom.classList.remove('wr-col-edge');
              return false;
            },
            mousedown: (view, event) => {
              const e = event as MouseEvent;
              if (e.button !== 0 || !view.editable) return false;
              const edge = columnEdgeAt(e);
              if (!edge) return false;
              e.preventDefault();
              startColumnDrag(view, edge.table, edge.col, e);
              return true;
            }
          }
        }
      })
    ];
  },

  parseHTML() {
    return [
      {
        tag: 'table'
      },
      {
        tag: 'div.tw',
        // Straight to the rows: reading the <table> inside would put a table in the table
        contentElement: (node) => {
          const wrapper = node as HTMLElement;
          return wrapper.querySelector('tbody') ?? wrapper.querySelector('table') ?? wrapper;
        },
        getAttrs: (node) => {
          if (typeof node === 'string') return null;
          const table = (node as HTMLElement).querySelector('table');
          return table ? { colWidths: parseWidthsAttr(table.getAttribute('data-colwidths')) } : false;
        }
      }
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      { class: 'tw' },
      ['table', mergeAttributes(HTMLAttributes), ['tbody', 0]]
    ];
  }
});

export const TableRowNode = Node.create({
  name: 'tableRow',
  content: '(tableHeader | tableCell)+',

  parseHTML() {
    return [{ tag: 'tr' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['tr', mergeAttributes(HTMLAttributes), 0];
  }
});

export const TableHeaderNode = Node.create({
  name: 'tableHeader',
  content: 'paragraph block*',
  isolating: true,

  addAttributes() {
    return {
      align: {
        default: null,
        parseHTML: (element) => element.getAttribute('align') || (element.classList.contains('r') ? 'right' : null),
        renderHTML: (attributes) => {
          if (!attributes['align']) return {};
          return {
            align: attributes['align'],
            class: attributes['align'] === 'right' ? 'r' : undefined
          };
        }
      }
    };
  },

  parseHTML() {
    return [{ tag: 'th' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['th', mergeAttributes(HTMLAttributes), 0];
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => this.editor.commands.command(goToNextTableCell(1)),
      'Shift-Tab': () => this.editor.commands.command(goToNextTableCell(-1))
    };
  }
});

export const TableCellNode = Node.create({
  name: 'tableCell',
  content: 'paragraph block*',
  isolating: true,

  addAttributes() {
    return {
      align: {
        default: null,
        parseHTML: (element) => element.getAttribute('align') || (element.classList.contains('r') ? 'right' : null),
        renderHTML: (attributes) => {
          if (!attributes['align']) return {};
          return {
            align: attributes['align'],
            class: attributes['align'] === 'right' ? 'r' : undefined
          };
        }
      }
    };
  },

  parseHTML() {
    return [{ tag: 'td' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['td', mergeAttributes(HTMLAttributes), 0];
  },

  addKeyboardShortcuts() {
    return {
      Tab: () => this.editor.commands.command(goToNextTableCell(1)),
      'Shift-Tab': () => this.editor.commands.command(goToNextTableCell(-1))
    };
  }
});
