/**
 * What counts as one word, shared by the note and the note list.
 *
 * A word is letters, digits and underscores. An apostrophe or a hyphen inside a word keeps it in
 * one piece ("don't", "well-known", "it’s"); at either end of a word it does not belong to it. The
 * space after a word is not part of the word either (Windows' own double-click takes it along).
 */

const WORD = /[\p{L}\p{N}\p{M}_]+(?:['’‐‑-][\p{L}\p{N}\p{M}_]+)*/gu;

export interface TextRange {
  readonly from: number;
  readonly to: number;
}

/** The word at a place in a text. `offset` is a gap between two characters, as a caret sits in. */
export function wordAt(text: string, offset: number): TextRange | null {
  let touching: TextRange | null = null;
  for (const match of text.matchAll(WORD)) {
    const from = match.index;
    const to = from + match[0].length;
    if (from > offset) break;
    // On the word, or on its left edge
    if (offset < to) return { from, to };
    // On its right edge: used only when no word starts right there
    if (offset === to) touching = { from, to };
  }
  return touching;
}

/**
 * Where a drag ends when a double-click was held and the pointer moves: whole words, from the word
 * that was double-clicked to the word under the pointer.
 */
export function extendByWords(
  anchor: TextRange,
  pointer: TextRange
): { readonly anchor: number; readonly head: number } {
  if (pointer.from < anchor.from) return { anchor: anchor.to, head: pointer.from };
  if (pointer.to > anchor.to) return { anchor: anchor.from, head: pointer.to };
  return { anchor: anchor.from, head: anchor.to };
}

/** The gap between two characters that a point is nearest to, in a piece of text on the page */
export function offsetAtPoint(element: HTMLElement, x: number, y: number): { node: Text; offset: number } | null {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let best: { node: Text; offset: number; distance: number } | null = null;
  for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null) {
    for (let i = 0; i < node.length; i++) {
      range.setStart(node, i);
      range.setEnd(node, i + 1);
      for (const box of Array.from(range.getClientRects())) {
        if (y < box.top || y > box.bottom) continue;
        const inside = x >= box.left && x <= box.right;
        const distance = inside ? 0 : Math.min(Math.abs(x - box.left), Math.abs(x - box.right));
        if (best && distance >= best.distance) continue;
        // The nearer edge of the character
        const offset = x > (box.left + box.right) / 2 ? i + 1 : i;
        best = { node, offset, distance };
      }
    }
  }
  return best ? { node: best.node, offset: best.offset } : null;
}
