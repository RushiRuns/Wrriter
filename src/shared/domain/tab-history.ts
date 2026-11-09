/**
 * Back and forward history of a tab, and how it is saved with the open tabs (SCHEMA.md, saved
 * first-paint state).
 *
 * A tab's history is the notes it has shown, oldest first, and where it is in them. It is kept
 * under the path of the note the tab shows now. Only paths are saved, never note text.
 */

export interface TabHistory {
  stack: string[];
  index: number;
}

export type TabHistories = Map<string, TabHistory>;

/** The most notes saved for one tab; the oldest are dropped first */
export const MAX_TAB_HISTORY_ENTRIES = 50;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A copy of one history that fits the limit and still shows the same note, or null if it is broken */
function cleanHistory(key: string, raw: unknown): TabHistory | null {
  if (!isRecord(raw) || !Array.isArray(raw['stack']) || typeof raw['index'] !== 'number') return null;
  const stack = raw['stack'] as unknown[];
  const index = raw['index'];
  if (stack.length === 0 || !stack.every((p): p is string => typeof p === 'string' && p !== '')) return null;
  if (!Number.isInteger(index) || index < 0 || index >= stack.length) return null;
  // The tab shows the note at its place in the history
  if (stack[index] !== key) return null;

  let entries = stack as string[];
  let position = index;
  let excess = entries.length - MAX_TAB_HISTORY_ENTRIES;
  if (excess > 0) {
    const fromFront = Math.min(excess, position);
    entries = entries.slice(fromFront);
    position -= fromFront;
    excess -= fromFront;
    if (excess > 0) entries = entries.slice(0, entries.length - excess);
  }
  return { stack: entries.slice(), index: position };
}

/**
 * The histories to use from saved or received data. Only tabs that are open keep one, and an
 * entry that is broken (wrong type, a place outside the list, a place that is not the tab's
 * note) is dropped, so bad data can never break Back and Forward.
 */
export function sanitizeTabHistories(raw: unknown, openPaths: readonly string[]): TabHistories {
  const result: TabHistories = new Map();
  if (!isRecord(raw)) return result;
  for (const path of openPaths) {
    if (!Object.prototype.hasOwnProperty.call(raw, path)) continue;
    const history = cleanHistory(path, raw[path]);
    if (history) result.set(path, history);
  }
  return result;
}

/** The histories of the open tabs as plain data, ready to send and save */
export function serializeTabHistories(
  histories: ReadonlyMap<string, TabHistory>,
  openPaths: readonly string[]
): Record<string, TabHistory> {
  const plain: Record<string, TabHistory> = {};
  for (const [key, history] of histories) plain[key] = history;
  return Object.fromEntries(sanitizeTabHistories(plain, openPaths));
}
