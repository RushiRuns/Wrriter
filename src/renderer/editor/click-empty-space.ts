import type { EditorView } from '@tiptap/pm/view';
import { TextSelection } from '@tiptap/pm/state';

interface Press {
  readonly clientX: number;
  readonly clientY: number;
  readonly target: EventTarget | null;
}

/**
 * A press on blank space in the note puts the caret at the nearest place to write. Beside a line
 * that is the line; below the note it is the end; next to a divider or under a last block that
 * holds no plain text, an empty line is made to write on. Returns false for a press on anything
 * that has its own job, which is then left alone.
 */
export function placeCaretNear(view: EditorView, scroller: HTMLElement, press: Press): boolean {
  const target = press.target as HTMLElement | null;
  if (!target) return false;
  const onDivider = view.dom.contains(target) && target !== view.dom && target.closest('hr, .hr, .dots') !== null;
  const blank =
    target === scroller ||
    target === view.dom ||
    target === view.dom.parentElement ||
    target.classList.contains('col') ||
    target.classList.contains('editor-container');
  if (!blank && !onDivider) return false;

  const doc = view.state.doc;
  const blocks: { pos: number; node: typeof doc; top: number; bottom: number }[] = [];
  doc.forEach((node, pos) => {
    const dom = view.nodeDOM(pos);
    if (dom instanceof HTMLElement) {
      const box = dom.getBoundingClientRect();
      if (box.height > 0) blocks.push({ pos, node, top: box.top, bottom: box.bottom });
    }
  });
  const last = blocks[blocks.length - 1];
  if (!last) return false;

  const y = press.clientY;
  const isDivider = (node: typeof doc | undefined) => node?.type.name === 'horizontalRule';
  const isEmptyLine = (node: typeof doc | undefined) => node?.type.name === 'paragraph' && node.content.size === 0;

  const caretAt = (pos: number, bias: 1 | -1) => {
    view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos), bias)).scrollIntoView());
    view.focus();
    return true;
  };
  const newLineAt = (pos: number) => {
    const tr = view.state.tr.insert(pos, view.state.schema.nodes['paragraph']!.create());
    view.dispatch(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView());
    view.focus();
    return true;
  };

  if (y > last.bottom) {
    return last.node.type.name === 'paragraph' ? caretAt(doc.content.size, -1) : newLineAt(doc.content.size);
  }

  // The first block that ends below the pointer: it is on that block, or in the space above it
  const index = blocks.findIndex((b) => y <= b.bottom);
  const block = blocks[index]!;
  const above = blocks[index - 1];
  const inSpaceAbove = y < block.top;
  if (isDivider(block.node) || (inSpaceAbove && isDivider(above?.node))) {
    if (isEmptyLine(above?.node)) return caretAt(above!.pos + 1, 1);
    if (inSpaceAbove && isEmptyLine(block.node)) return caretAt(block.pos + 1, 1);
    if (above?.node.type.name === 'paragraph') return caretAt(block.pos, -1);
    return newLineAt(block.pos);
  }

  const box = view.dom.getBoundingClientRect();
  const left = Math.min(Math.max(press.clientX, box.left + 2), box.right - 2);
  // In the space between two blocks, the nearer of the two
  let top = y;
  if (inSpaceAbove && above) top = y - above.bottom < block.top - y ? above.bottom - 2 : block.top + 2;
  else if (inSpaceAbove) top = block.top + 2;
  const hit = view.posAtCoords({ left, top });
  return hit ? caretAt(hit.pos, 1) : false;
}
