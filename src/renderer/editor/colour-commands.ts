/** What the highlight and text colour commands do, for the toolbar and the palette alike */
import type { Editor } from '@tiptap/core';

/** Runs a command such as wrriter:highlight-2 or wrriter:text-colour-none on the selection */
export function applyColourCommand(editor: Editor, id: string): void {
  const match = /^wrriter:(highlight|text-colour)-(\d|none)$/.exec(id);
  if (!match) return;
  const mark = match[1] === 'highlight' ? 'highlight' : 'textColor';
  const chain = editor.chain().focus();
  // A phrase is one or the other: the marks exclude each other, so setting one takes the other off
  if (match[2] === 'none') chain.unsetMark(mark).run();
  else chain.setMark(mark, { color: Number(match[2]) }).run();
}
