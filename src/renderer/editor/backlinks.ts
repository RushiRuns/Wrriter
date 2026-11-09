/**
 * Backlinks of the open note (SCHEMA.md, the index): which links to ask the index for, and how
 * much of a long list is drawn.
 */

/** A list longer than this is drawn in a scrolling box that shows only the cards on screen */
export const BACKLINKS_WINDOW_THRESHOLD = 50;
/** The height of one card in the scrolling box, including the gap under it (px) */
export const BACKLINK_ROW_HEIGHT = 64;
/** The height of the scrolling box (px) */
export const BACKLINKS_VIEWPORT_HEIGHT = 320;

/**
 * What to ask the index for to find the links that point at a note. A link is written with the
 * file name of the note ([[Note 2]]) or its path ([[Work/Note 2]]), never with the first-line
 * title, so a duplicate or a note whose file name had to be cleaned up is found by its file.
 */
export function backlinkLookup(notePath: string): { target: string; altTarget: string } {
  const withoutMd = notePath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .replace(/\.md$/i, '');
  return { target: withoutMd.slice(withoutMd.lastIndexOf('/') + 1), altTarget: withoutMd };
}

/**
 * Which cards of a long list to draw: the ones inside the scrolling box, plus a few spare cards
 * on each side so scrolling does not show blanks. `end` is one past the last card.
 */
export function visibleBacklinkRange(
  scrollTop: number,
  viewportHeight: number,
  rowHeight: number,
  total: number,
  overscan = 4
): { start: number; end: number } {
  if (total <= 0) return { start: 0, end: 0 };
  const top = Math.max(0, scrollTop);
  const first = Math.floor(top / rowHeight);
  const last = Math.ceil((top + viewportHeight) / rowHeight);
  const clamp = (n: number) => Math.min(total, Math.max(0, n));
  return { start: clamp(first - overscan), end: clamp(last + overscan) };
}
