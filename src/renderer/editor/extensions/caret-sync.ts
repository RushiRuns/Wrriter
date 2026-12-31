import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

/**
 * Reads where the caret really is before a key, copy, cut or paste does anything.
 *
 * A click moves the caret in the page at once, but the editor is told by a "selectionchange" notice
 * that comes a moment later. A key that gets in first (a busy machine hands over input before
 * notices) acted on the old position: Enter split the title instead of the line clicked on.
 */
export function readCaret(view: EditorView): void {
  // ProseMirror's own reader of the page. It is not part of its public types, and what it does on
  // the notice is what is done here, only sooner
  (view as unknown as { domObserver?: { flush?: () => void } }).domObserver?.flush?.();
}

export const CaretSyncExtension = Extension.create({
  name: 'caretSync',
  // Before every other handler, so that they all see the caret where it is
  priority: 10000,

  addProseMirrorPlugins() {
    // False: nothing is handled here, the event goes on as it would
    const read = (view: EditorView): boolean => {
      readCaret(view);
      return false;
    };
    // The editor also asks the key handlers with a key event of its own, after the browser has
    // already removed a letter. That event was never sent to the page, so it has no target. The
    // caret has moved back by then: reading it there made Backspace on the first letter of a line
    // look like Backspace at its start, which joined the line onto the one above.
    const readOnKey = (view: EditorView, event: KeyboardEvent): boolean => (event.target ? read(view) : false);

    return [
      new Plugin({
        key: new PluginKey('caretSync'),
        props: {
          handleKeyDown: readOnKey,
          handleDOMEvents: { copy: read, cut: read, paste: read }
        }
      })
    ];
  }
});
