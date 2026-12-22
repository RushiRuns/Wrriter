import { Extension, type Editor } from '@tiptap/core';
import type { Fragment, Node as ProseMirrorNode, ResolvedPos } from '@tiptap/pm/model';
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { canJoin } from '@tiptap/pm/transform';

/**
 * Backspace, Delete and Tab where the editor's own handling damages a note.
 *
 * Backspace at the start of a list point joins it onto the line above (and Delete at the end of a
 * line does the same from the other side). The editor's own join would put the point inside the one
 * above as a hidden second paragraph, glue text into a code block, or remove a callout with its title.
 * Tab stays in the note: it indents in lists and code, and does nothing elsewhere.
 */

const LISTS = new Set(['bulletList', 'orderedList', 'taskList']);
const ITEMS = new Set(['listItem', 'taskItem']);
const INDENT = '  ';

interface Block {
  node: ProseMirrorNode;
  pos: number;
}

const isTextLine = (node: ProseMirrorNode): boolean => node.type.name === 'paragraph' || node.type.name === 'heading';

/** The line of text, rule or picture that ends last before `pos` */
function blockAbove(doc: ProseMirrorNode, pos: number): Block | null {
  let found: Block | null = null;
  doc.nodesBetween(0, pos, (node, nodePos) => {
    if (!node.isTextblock && !(node.isBlock && node.isLeaf)) return true;
    if (nodePos + node.nodeSize <= pos) found = { node, pos: nodePos };
    return false;
  });
  return found;
}

/** The first line of text, rule or picture that starts at or after `pos` */
function blockBelow(doc: ProseMirrorNode, pos: number): Block | null {
  let found: Block | null = null;
  doc.nodesBetween(pos, doc.content.size, (node, nodePos) => {
    if (found) return false;
    if (!node.isTextblock && !(node.isBlock && node.isLeaf)) return true;
    if (nodePos >= pos) found = { node, pos: nodePos };
    return false;
  });
  return found;
}

/** The box a position sits in: the page, a quote, a callout or a table row. Lists do not count. */
function boxOf($pos: ResolvedPos): number {
  for (let depth = $pos.depth; depth > 0; depth--) {
    const name = $pos.node(depth).type.name;
    if (!LISTS.has(name) && !ITEMS.has(name)) return $pos.before(depth);
  }
  return -1;
}

/** Whether the line starting at `pos` belongs to a list: the first line of a point, or the line after a list */
function followsListRule(doc: ProseMirrorNode, pos: number): 'item' | 'afterList' | null {
  const $pos = doc.resolve(pos);
  const parent = $pos.parent;
  const index = $pos.index();
  if (ITEMS.has(parent.type.name) && index === 0) return 'item';
  if (index > 0 && LISTS.has(parent.child(index - 1).type.name)) return 'afterList';
  return null;
}

/** Joins two lists of the same kind that have come to touch at `pos` */
function joinListsAt(tr: Transaction, pos: number): void {
  const $pos = tr.doc.resolve(pos);
  const before = $pos.nodeBefore;
  const after = $pos.nodeAfter;
  if (before && after && before.type === after.type && LISTS.has(before.type.name) && canJoin(tr.doc, pos)) {
    tr.join(pos);
  }
}

/**
 * Removes the line at `pos` from where it is. For the first line of a list point the point goes too,
 * and its sub-points stay in order: they move to the point before, or up into its place.
 */
function removeLine(tr: Transaction, pos: number): void {
  const $pos = tr.doc.resolve(pos);
  const line = $pos.parent.child($pos.index());

  if (!ITEMS.has($pos.parent.type.name) || $pos.index() !== 0) {
    const parent = $pos.parent;
    if (parent.childCount === 1) {
      tr.delete($pos.before(), $pos.after());
    } else {
      tr.delete(pos, pos + line.nodeSize);
      joinListsAt(tr, pos);
    }
    return;
  }

  const item = $pos.parent;
  const itemPos = $pos.before();
  const $item = tr.doc.resolve(itemPos);
  const list = $item.parent;
  const listPos = $item.before();
  const rest = item.content.cut(line.nodeSize);

  if ($item.index() > 0) {
    tr.delete(itemPos, itemPos + item.nodeSize);
    if (rest.size > 0) {
      // The end of the point before, just inside its closing edge
      const end = itemPos - 1;
      tr.insert(end, rest);
      joinListsAt(tr, end);
    }
    return;
  }

  // The first point of its list: sub-points of the same kind of list take its place
  const raised: ProseMirrorNode[] = [];
  const others: ProseMirrorNode[] = [];
  rest.forEach((child) => {
    if (child.type === list.type) child.forEach((sub) => raised.push(sub));
    else others.push(child);
  });

  if (raised.length === 0 && list.childCount === 1) {
    if (others.length > 0) tr.replaceWith(listPos, listPos + list.nodeSize, others);
    else {
      tr.delete(listPos, listPos + list.nodeSize);
      joinListsAt(tr, listPos);
    }
    return;
  }
  tr.replaceWith(itemPos, itemPos + item.nodeSize, raised);
  if (others.length > 0) tr.insert(listPos, others);
}

/** Puts the text of the line at `pos` on the end of the line above, with the caret at the join */
function joinOntoAbove(state: EditorState, above: Block, pos: number): Transaction {
  const tr = state.tr;
  const content: Fragment = state.doc.nodeAt(pos)!.content;
  const end = above.pos + above.node.nodeSize - 1;
  // Removed first: everything it touches comes after the join point, so `end` stays put
  removeLine(tr, pos);
  tr.insert(end, content);
  tr.setSelection(TextSelection.create(tr.doc, end));
  return tr;
}

/** Removes a blank line above, so the line below moves up and keeps what it is (a point, a tick) */
function removeBlankAbove(state: EditorState, above: Block, pos: number): Transaction | null {
  if (above.node.type.name !== 'paragraph' || above.node.content.size > 0) return null;
  const $above = state.doc.resolve(above.pos);
  // A blank line that carries sub-points or more text is joined like any other line
  if (ITEMS.has($above.parent.type.name) && $above.parent.childCount > 1) return null;
  const tr = state.tr;
  removeLine(tr, above.pos);
  tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(pos) + 1));
  return tr;
}

/** What Backspace at the start of the line at `pos` does when a list is involved, or null */
function listBackspace(state: EditorState, pos: number): { tr?: Transaction; lift?: string } | null {
  const rule = followsListRule(state.doc, pos);
  if (!rule) return null;

  const line = state.doc.nodeAt(pos)!;
  const $pos = state.doc.resolve(pos);
  const above = blockAbove(state.doc, rule === 'item' ? $pos.before() : pos);
  const sameBox = above !== null && boxOf(state.doc.resolve(above.pos)) === boxOf($pos);

  if (above && sameBox && isTextLine(above.node)) {
    if (line.content.size > 0) {
      const tr = removeBlankAbove(state, above, pos);
      if (tr) return { tr };
    }
    return { tr: joinOntoAbove(state, above, pos) };
  }

  // Nothing to join onto. An empty line goes, and the caret moves to what is above.
  const isBare = line.content.size === 0 && (rule === 'afterList' || $pos.parent.childCount === 1);
  if (above && sameBox && isBare) {
    const tr = state.tr;
    removeLine(tr, pos);
    tr.setSelection(Selection.near(tr.doc.resolve(above.pos + above.node.nodeSize), -1));
    return { tr };
  }
  if (rule === 'item') return { lift: $pos.parent.type.name };
  // The line after a list, below a code block or the like: only the caret moves
  if (!above) return null;
  return { tr: state.tr.setSelection(Selection.near(state.doc.resolve(above.pos + above.node.nodeSize), -1)) };
}

function dispatch(editor: Editor, tr: Transaction): true {
  editor.view.dispatch(tr.scrollIntoView());
  return true;
}

export function handleBackspace(editor: Editor): boolean {
  const { state } = editor;
  const { $from, empty } = state.selection;
  if (!empty || $from.parentOffset !== 0 || !$from.parent.isTextblock || $from.depth === 0) return false;

  const pos = $from.before();
  const list = listBackspace(state, pos);
  if (list?.tr) return dispatch(editor, list.tr);
  if (list?.lift) return editor.commands.liftListItem(list.lift);

  const above = blockAbove(state.doc, pos);
  const toEndOfAbove = () =>
    state.tr.setSelection(Selection.near(state.doc.resolve(above!.pos + above!.node.nodeSize), -1));

  if ($from.parent.type.name === 'codeBlock') {
    // Code is never glued onto another line
    if ($from.parent.content.size === 0) {
      if (!above) return editor.commands.setParagraph();
      const tr = toEndOfAbove();
      tr.delete(pos, pos + $from.parent.nodeSize);
      return dispatch(editor, tr);
    }
    if (above && above.node.type.name === 'paragraph' && above.node.content.size === 0) {
      return dispatch(editor, state.tr.delete(above.pos, above.pos + above.node.nodeSize));
    }
    return above ? dispatch(editor, toEndOfAbove()) : true;
  }

  // The first line of a callout: the box and its title stay
  for (let depth = $from.depth - 1; depth > 0; depth--) {
    if ($from.index(depth) !== 0) break;
    const node = $from.node(depth);
    if (node.type.name !== 'callout') continue;
    if (String(node.attrs['type']).toLowerCase() === 'quote') break;
    const isBlank = node.childCount === 1 && $from.parent.content.size === 0 && !node.attrs['title'];
    if (!isBlank) return true;
    const tr = state.tr.replaceWith($from.before(depth), $from.after(depth), state.schema.nodes['paragraph']!.create());
    tr.setSelection(TextSelection.create(tr.doc, $from.before(depth) + 1));
    return dispatch(editor, tr);
  }

  // A heading on the first line has nothing to join, so it becomes ordinary text
  if ($from.parent.type.name === 'heading' && !above) return editor.commands.setParagraph();

  // The line under a code block or a folded callout: its text must not move inside
  const index = $from.index($from.depth - 1);
  if (index > 0) {
    const before = $from.node($from.depth - 1).child(index - 1);
    const isCode = before.type.name === 'codeBlock';
    if (isCode || (before.type.name === 'callout' && before.attrs['folded'])) {
      if (!above) return true;
      const tr = toEndOfAbove();
      if ($from.parent.content.size === 0) tr.delete(pos, pos + $from.parent.nodeSize);
      // A folded callout hides its lines, so the caret does not go in either
      else if (!isCode) return true;
      return dispatch(editor, tr);
    }
  }
  return false;
}

export function handleDelete(editor: Editor): boolean {
  const { state } = editor;
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parentOffset !== $from.parent.content.size || $from.depth === 0) {
    return false;
  }
  const below = blockBelow(state.doc, $from.after());
  if (!below) return false;
  const current = $from.parent;

  if (isTextLine(below.node) && isTextLine(current) && followsListRule(state.doc, below.pos)) {
    const list = listBackspace(state, below.pos);
    // Only a real join onto this line. Anything else would change a line the caret is not on.
    const above = blockAbove(state.doc, below.pos);
    const sameBox = above !== null && boxOf(state.doc.resolve(above.pos)) === boxOf(state.doc.resolve(below.pos));
    if (list?.tr && above?.pos === $from.before() && sameBox) return dispatch(editor, list.tr);
    return true;
  }

  if (current.content.size === 0) return false;
  // Code below, or a callout below, stays as it is
  if (below.node.type.name === 'codeBlock') return true;
  if (current.type.name === 'codeBlock') return isTextLine(below.node) && below.node.content.size > 0;
  const $below = state.doc.resolve(below.pos);
  // Both measured from just before the line: from inside it, the line would count as its own box
  const $line = state.doc.resolve($from.before());
  for (let depth = $below.depth; depth > 0; depth--) {
    if ($below.node(depth).type.name === 'callout') return boxOf($below) !== boxOf($line);
  }
  return false;
}

/** Tab and Shift+Tab inside a code block: two spaces on each selected line */
function indentCode(editor: Editor, outdent: boolean): void {
  const { state } = editor;
  const { $from, $to, empty } = state.selection;
  if (!$from.sameParent($to)) return;
  if (empty && !outdent) {
    dispatch(editor, state.tr.insertText(INDENT));
    return;
  }
  const text = $from.parent.textContent;
  const first = $from.parentOffset === 0 ? 0 : text.lastIndexOf('\n', $from.parentOffset - 1) + 1;
  const starts = [first];
  for (let i = first; i < $to.parentOffset; i++) if (text[i] === '\n' && i + 1 < $to.parentOffset) starts.push(i + 1);

  const tr = state.tr;
  // From the last line back, so the earlier positions stay true
  for (const start of starts.reverse()) {
    const at = $from.start() + start;
    if (!outdent) {
      tr.insertText(INDENT, at);
      continue;
    }
    const lead = /^(\t| {1,2})/.exec(text.slice(start));
    if (lead) tr.delete(at, at + lead[0].length);
  }
  if (tr.docChanged) dispatch(editor, tr);
}

/** The keys that join lines. Runs ahead of the editor's own handling. */
export const LineKeysExtension = Extension.create({
  name: 'lineKeys',
  priority: 150,

  addKeyboardShortcuts() {
    // Right after a shortcut such as "- ", Backspace still gives the typed characters back
    const back = () => this.editor.commands.undoInputRule() || handleBackspace(this.editor);
    const forward = () => handleDelete(this.editor);
    // A new line inside the same text. A heading is one line, so there it does what Enter does.
    const newLine = () => {
      const { state, view } = this.editor;
      const type = state.selection.$from.parent.type.name;
      if (type === 'heading') return this.editor.commands.splitBlock();
      if (type !== 'paragraph' && type !== 'codeBlock') return false;
      view.dispatch(state.tr.insertText('\n').scrollIntoView());
      return true;
    };
    return {
      'Shift-Enter': newLine,
      Backspace: back,
      'Mod-Backspace': back,
      'Shift-Backspace': back,
      Delete: forward,
      'Mod-Delete': forward
    };
  }
});

/**
 * Tab that nothing else wanted (lists, tables and the suggestion menus come first). It stays in the
 * note instead of jumping to the next control. Escape then Tab still moves on, so the keyboard is
 * never held in the editor.
 */
export const TabKeyExtension = Extension.create({
  name: 'tabKey',
  priority: 50,

  addProseMirrorPlugins() {
    const editor = this.editor;
    let leaving = false;
    return [
      new Plugin({
        key: new PluginKey('tabKey'),
        props: {
          handleKeyDown(view, event) {
            if (event.key === 'Escape') {
              leaving = true;
              return false;
            }
            if (event.key === 'Shift') return false;
            const wasLeaving = leaving;
            leaving = false;
            if (event.key !== 'Tab' || event.ctrlKey || event.metaKey || event.altKey || view.composing) return false;
            if (wasLeaving) return false;
            if (view.state.selection.$from.parent.type.name === 'codeBlock') indentCode(editor, event.shiftKey);
            return true;
          }
        }
      })
    ];
  }
});
