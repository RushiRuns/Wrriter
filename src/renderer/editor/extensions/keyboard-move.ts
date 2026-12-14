import { Extension } from '@tiptap/core';
import { EditorView } from '@tiptap/pm/view';
import { EditorState, NodeSelection, TextSelection, type Transaction } from '@tiptap/pm/state';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { getTopLevelBlocks, getHeadingSection } from './heading-folding';

export interface EditorDispatcher {
  state: EditorState;
  dispatch: (tr: Transaction) => void;
}

/**
 * Moves the block or section under the caret up or down.
 * - A heading always carries its entire section (subheadings included).
 * - A callout, paragraph, table, list, code block, etc. moves as a single block.
 * - Done in a single ProseMirror transaction so one Ctrl+Z undoes the move with no animation.
 */
export function moveBlockUnderCaret(view: EditorDispatcher, direction: 'up' | 'down'): boolean {
  const { state } = view;
  const { doc, selection } = state;

  const $from = selection.$from;
  // A selected image, divider or file chip may be a block of the note itself, with no depth
  const selectedNode = selection instanceof NodeSelection;
  if ($from.depth < 1 && !selectedNode) return false;

  const blockStart = $from.depth < 1 ? selection.from : $from.before(1);
  // What was selected stays selected where it lands, so the key can be pressed again
  const selectionAt = (moved: ProseMirrorNode, pos: number) =>
    selectedNode ? NodeSelection.create(moved, pos) : TextSelection.near(moved.resolve(pos));
  const blocks = getTopLevelBlocks(doc);
  const blockIndex = blocks.findIndex((b) => b.pos === blockStart);
  if (blockIndex === -1) return false;

  const currentBlock = blocks[blockIndex]!;

  let moveFrom: number;
  let moveTo: number;
  let blocksInMove: number;

  if (currentBlock.type === 'heading') {
    const sec = getHeadingSection(doc, blockIndex);
    moveFrom = sec.from;
    moveTo = sec.to;
    blocksInMove = sec.sectionBlocks.length;
  } else {
    moveFrom = currentBlock.pos;
    moveTo = currentBlock.endPos;
    blocksInMove = 1;
  }

  if (direction === 'up') {
    if (blockIndex === 0) return false; // Already at top

    let targetPos = blocks[blockIndex - 1]!.pos;
    if (currentBlock.type === 'heading') {
      // A section goes above the previous heading of its own or a higher level, never between a
      // heading and its sub-headings. With only lower headings above, it goes above all of them.
      const earlier = blocks.slice(0, blockIndex).filter((b) => b.type === 'heading');
      const peer = [...earlier].reverse().find((b) => b.level! <= currentBlock.level!);
      targetPos = (peer ?? earlier[0])?.pos ?? targetPos;
    }

    const slice = doc.slice(moveFrom, moveTo);
    const tr = state.tr;
    tr.delete(moveFrom, moveTo);
    tr.insert(targetPos, slice.content);

    const relativeOffset = selection.from - moveFrom;
    const newSelPos = Math.min(targetPos + relativeOffset, tr.doc.content.size);
    tr.setSelection(selectionAt(tr.doc, newSelPos));

    view.dispatch(tr);
    return true;
  }

  if (direction === 'down') {
    const nextBlockIndex = blockIndex + blocksInMove;
    if (nextBlockIndex >= blocks.length) return false; // Already at bottom

    // A section steps over the whole next section (what follows it is always a heading). Any
    // other block steps over one block, a heading included, just as it does going up.
    const targetPos =
      currentBlock.type === 'heading'
        ? getHeadingSection(doc, nextBlockIndex).to
        : blocks[nextBlockIndex]!.endPos;

    const slice = doc.slice(moveFrom, moveTo);
    const tr = state.tr;
    tr.insert(targetPos, slice.content);
    tr.delete(moveFrom, moveTo);

    const sliceSize = moveTo - moveFrom;
    const newFrom = targetPos - sliceSize;
    const relativeOffset = selection.from - moveFrom;
    const newSelPos = Math.min(newFrom + relativeOffset, tr.doc.content.size);
    tr.setSelection(selectionAt(tr.doc, newSelPos));

    view.dispatch(tr);
    return true;
  }

  return false;
}

export const KeyboardMoveExtension = Extension.create({
  name: 'keyboardMove',

  addKeyboardShortcuts() {
    return {
      'Alt-ArrowUp': ({ editor }) => {
        return moveBlockUnderCaret(editor.view, 'up');
      },
      'Alt-ArrowDown': ({ editor }) => {
        return moveBlockUnderCaret(editor.view, 'down');
      }
    };
  }
});
