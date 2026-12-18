import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import type { EditorView } from '@tiptap/pm/view';
import { extendByWords, wordAt, type TextRange } from '../word-select';

/** Stands for anything in a line that is not text (a picture, a file chip, a line break) */
const NOT_TEXT = '￼';

/** The word at a place in the note, as positions in the note; null when the place is not on a word */
export function wordRangeInDoc(doc: PMNode, pos: number): TextRange | null {
  const $pos = doc.resolve(pos);
  const block = $pos.parent;
  if (!block.isTextblock) return null;
  const text = block.textBetween(0, block.content.size, undefined, NOT_TEXT);
  const word = wordAt(text, pos - $pos.start());
  if (!word) return null;
  const start = $pos.start();
  return { from: start + word.from, to: start + word.to };
}

/**
 * Double-click selects the word, a triple-click the whole paragraph, and a double-click held while
 * the pointer moves grows the selection one word at a time.
 *
 * The browser has its own idea of a word: it splits "don't" and "well-known" in two and takes the
 * space after the word along. The words here are the ones word-select.ts describes.
 */
export const WordSelectionExtension = Extension.create({
  name: 'wordSelection',

  addProseMirrorPlugins() {
    let stopDrag: (() => void) | null = null;

    const select = (view: EditorView, anchor: number, head: number): void => {
      const doc = view.state.doc;
      const selection = TextSelection.between(doc.resolve(anchor), doc.resolve(head));
      if (selection.eq(view.state.selection)) return;
      view.dispatch(view.state.tr.setSelection(selection));
    };

    const startDrag = (view: EditorView, anchor: TextRange): void => {
      stopDrag?.();
      const onMove = (event: MouseEvent): void => {
        // The button was let go outside the window: the drag is over
        if (event.buttons === 0) {
          stop();
          return;
        }
        const hit = view.posAtCoords({ left: event.clientX, top: event.clientY });
        if (!hit) return;
        const word = wordRangeInDoc(view.state.doc, hit.pos) ?? { from: hit.pos, to: hit.pos };
        const next = extendByWords(anchor, word);
        select(view, next.anchor, next.head);
      };
      const stop = (): void => {
        document.removeEventListener('mousemove', onMove, true);
        document.removeEventListener('mouseup', stop, true);
        if (stopDrag === stop) stopDrag = null;
      };
      document.addEventListener('mousemove', onMove, true);
      document.addEventListener('mouseup', stop, true);
      stopDrag = stop;
    };

    return [
      new Plugin({
        key: new PluginKey('wordSelection'),
        view() {
          // A drag still going when the editor is taken down must not leave its listeners behind
          return { destroy: () => stopDrag?.() };
        },
        props: {
          handleDoubleClick(view, pos, event) {
            if (event.button !== 0 || event.shiftKey || !view.editable) return false;
            const word = wordRangeInDoc(view.state.doc, pos);
            // Not on a word (blank space, punctuation): the browser's own choice stands
            if (!word) return false;
            select(view, word.from, word.to);
            startDrag(view, word);
            return true;
          },

          handleTripleClick(view, pos, event) {
            if (event.button !== 0 || event.shiftKey || !view.editable) return false;
            const $pos = view.state.doc.resolve(pos);
            const block = $pos.parent;
            if (!block.isTextblock || block.content.size === 0) return false;
            stopDrag?.();
            select(view, $pos.start(), $pos.end());
            return true;
          }
        }
      })
    ];
  }
});
