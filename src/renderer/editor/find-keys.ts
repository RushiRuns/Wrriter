/**
 * Ctrl+Z and Ctrl+Y pressed while the find bar is in use but outside its text boxes: on one of its
 * buttons, or nowhere at all (a button that has just turned grey lets go of the focus). They are
 * meant for the note. A text box undoes its own typing, and the note has its own keys.
 */
export function historyStepOutsideNote(event: KeyboardEvent): 'undo' | 'redo' | null {
  if (!(event.ctrlKey || event.metaKey) || event.altKey) return null;
  const key = event.key.toLowerCase();
  const step = key === 'z' ? (event.shiftKey ? 'redo' : 'undo') : key === 'y' && !event.shiftKey ? 'redo' : null;
  const target = event.target as Element | null;
  if (!step || !target || target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return null;
  return target.tagName === 'BODY' || target.closest('.wr-find-bar') ? step : null;
}
