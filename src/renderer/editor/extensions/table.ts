import { Node, mergeAttributes, type Command } from '@tiptap/core';
import { Plugin, PluginKey, type Selection, type Transaction } from '@tiptap/pm/state';
import { isHistoryTransaction } from '@tiptap/pm/history';
import { Fragment, Slice, type Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { insertColumn, insertRow, tableAt, tableMenuItems, type TableMenuItem } from './table-commands';

/** The table options menu to show, and where */
export interface TableMenuRequest {
  x: number;
  y: number;
  items: TableMenuItem[];
}

export interface TableOptions {
  onOpenMenu: (menu: TableMenuRequest) => void;
}

const PLUS_SVG = '<svg class="ic xs" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
const DOTS_SVG =
  '<svg class="ic m" viewBox="0 0 24 24" aria-hidden="true" style="fill:currentColor;stroke:none"><circle cx="5" cy="12" r="2.1"/><circle cx="12" cy="12" r="2.1"/><circle cx="19" cy="12" r="2.1"/></svg>';

/** A button around a table. A press on it leaves the caret where it is. */
function tableButton(className: string, label: string, icon: string, onPress: (button: HTMLElement) => void): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.tabIndex = -1;
  button.contentEditable = 'false';
  button.title = label;
  button.setAttribute('aria-label', label);
  const face = document.createElement('span');
  face.innerHTML = icon;
  button.appendChild(face);
  button.addEventListener('mousedown', (event) => event.preventDefault());
  button.addEventListener('click', (event) => {
    event.preventDefault();
    onPress(button);
  });
  return button;
}

/**
 * Whether a change made inside a table would leave it in pieces, which is what the editor does when
 * a block that a cell cannot hold is put into one. Undo and redo only give back what was there.
 */
export function splitsATable(tr: Transaction): boolean {
  if (!tr.docChanged || isHistoryTransaction(tr)) return false;
  const inside = tr.steps.some((step, i) => 'from' in step && tableAt(tr.docs[i]!.resolve(step.from as number)));
  return Boolean(inside) && tablesIn(tr.doc) > tablesIn(tr.before);
}

function tablesIn(doc: ProseMirrorNode): number {
  let count = 0;
  doc.descendants((node) => {
    if (node.type.name === 'table') count++;
    return !node.isTextblock;
  });
  return count;
}

/** Pasted blocks a cell cannot hold, as lines of text. The words of a pasted table's cells too. */
export function asCellLines(slice: Slice): Slice {
  const blocks: ProseMirrorNode[] = [];
  slice.content.forEach((node) => void blocks.push(node));
  const fits = (node: ProseMirrorNode) => node.isInline || node.type.isInGroup('cellBlock');
  if (blocks.every(fits)) return slice;

  const lines: ProseMirrorNode[] = [];
  const add = (node: ProseMirrorNode, mark: string) => {
    const { schema } = node.type;
    const name = node.type.name;
    if (node.isTextblock) {
      const content = mark ? Fragment.from(schema.text(mark)).append(node.content) : node.content;
      lines.push(schema.nodes['paragraph']!.create(null, content));
    } else if (node.type.isInGroup('cellBlock')) {
      lines.push(node);
    } else {
      // A callout's title is not one of its children
      const title = name === 'callout' ? (node.attrs['title'] as string) : '';
      if (title) lines.push(schema.nodes['paragraph']!.create(null, schema.text(title)));
      // The dash, number or box goes on a point's first line only
      const isItem = name === 'listItem' || name === 'taskItem';
      node.forEach((child, _offset, index) => {
        let childMark = isItem && index === 0 ? mark : '';
        if (name === 'bulletList') childMark = '- ';
        if (name === 'orderedList') childMark = `${((node.attrs['start'] as number | undefined) ?? 1) + index}. `;
        if (name === 'taskList') childMark = `- [${child.attrs['checked'] ? 'x' : ((child.attrs['stateChar'] as string) || ' ')}] `;
        add(child, childMark);
      });
    }
  };
  blocks.forEach((node) => add(node, ''));
  return Slice.maxOpen(Fragment.from(lines));
}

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
      const tr = insertRow(state, $from.before(tableDepth), tableNode.childCount);
      if (tr && dispatch) dispatch(tr);
      return true;
    }

    // Shift+Tab in the first cell: stay there, not out of the note
    return true;
  };
}

export const TableNode = Node.create<TableOptions>({
  name: 'table',
  group: 'block',
  content: 'tableRow+',
  isolating: true,

  addOptions() {
    return { onOpenMenu: () => {} };
  },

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
    return ({ node: initialNode, editor, getPos }) => {
      // The wrapper holds the scroll box and the buttons: inside the box they would be cut off
      const dom = document.createElement('div');
      dom.className = 'twx';
      const scroller = document.createElement('div');
      scroller.className = 'tw';
      const table = document.createElement('table');
      const tbody = document.createElement('tbody');
      table.appendChild(tbody);
      scroller.appendChild(table);
      dom.appendChild(scroller);

      /** This table as it is now, or null when it cannot be changed */
      const current = () => {
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (typeof pos !== 'number' || !editor.isEditable) return null;
        const node = editor.state.doc.nodeAt(pos);
        return node?.type.name === 'table' ? { pos, node } : null;
      };
      const dispatch = (tr: Parameters<EditorView['dispatch']>[0]) => {
        editor.view.dispatch(tr);
        editor.view.focus();
      };

      const addColumn = tableButton('tw-add tw-add-col', 'Add column', PLUS_SVG, () => {
        const at = current();
        if (!at) return;
        const tr = insertColumn(editor.state, at.pos, at.node.child(0).childCount);
        if (!tr) return;
        dispatch(tr);
        // A wide table scrolls only as far as the caret: show the whole new column
        scroller.scrollLeft = scroller.scrollWidth;
      });
      const addRow = tableButton('tw-add tw-add-row', 'Add row', PLUS_SVG, () => {
        const at = current();
        if (!at) return;
        const tr = insertRow(editor.state, at.pos, at.node.childCount);
        if (tr) dispatch(tr);
      });
      const options = tableButton('tw-more', 'Table options', DOTS_SVG, (button) => {
        const at = current();
        if (!at) return;
        const rect = button.getBoundingClientRect();
        this.options.onOpenMenu({
          x: rect.left,
          y: rect.bottom + 4,
          items: tableMenuItems(() => editor.state, dispatch, at.pos)
        });
      });
      const buttons = [addColumn, addRow, options];
      dom.append(...buttons);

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
        // A press on a button is the button's, not a click in the note
        stopEvent: (event) => buttons.some((b) => b.contains(event.target as globalThis.Node)),
        // The widths are drawn on the table around the rows: only changes inside the rows are the note's
        ignoreMutation: (mutation) =>
          mutation.type === 'selection' ? false : !tbody.contains(mutation.target)
      };
    };
  },

  addProseMirrorPlugins() {
    return [
      // Marks the table holding the caret, which keeps its buttons on screen
      new Plugin({
        key: new PluginKey('wrTableCaret'),
        props: {
          decorations: (state) => {
            const at = tableAt(state.selection.$from);
            if (!at) return null;
            return DecorationSet.create(state.doc, [
              Decoration.node(at.pos, at.pos + at.node.nodeSize, { class: 'has-caret' })
            ]);
          }
        }
      }),
      // A cell holds text and pictures: pasted lists, headings and the like go in as lines of text
      new Plugin({
        key: new PluginKey('wrTablePaste'),
        // A table, divider or callout put in from a cell (palette, typed "---", a drop) is refused
        filterTransaction: (tr) => !splitsATable(tr),
        props: {
          transformPasted: (slice, view) => (tableAt(view.state.selection.$from) ? asCellLines(slice) : slice)
        }
      }),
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
  content: 'paragraph cellBlock*',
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
  content: 'paragraph cellBlock*',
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
