/**
 * Fractional Indexing for Manual Reordering
 * Pure domain logic (shared/domain/ordering.ts).
 * Enables O(1) manual drag & drop without renumbering adjacent items.
 */

// In the order of their character codes, which is the order keys are compared in
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';

/**
 * A key between two keys, `low` (empty for none) and `high` (null for none). It never ends in the
 * lowest digit, so there is always room for another key before it.
 */
function midpoint(low: string, high: string | null): string {
  if (high) {
    // Keep what the two share, taking a missing digit of `low` as the lowest one
    let same = 0;
    while (same < high.length && (low[same] ?? DIGITS[0]) === high[same]) same++;
    if (same > 0) return high.slice(0, same) + midpoint(low.slice(same), high.slice(same));
  }

  const from = low ? DIGITS.indexOf(low[0]!) : 0;
  const to = high ? DIGITS.indexOf(high[0]!) : DIGITS.length;
  if (to - from > 1) return DIGITS[Math.round((from + to) / 2)]!;
  // Neighbouring digits: `high` cut short is between them, otherwise go one digit deeper
  if (high && high.length > 1) return high.slice(0, 1);
  return DIGITS[from]! + midpoint(low.slice(1), null);
}

/**
 * Generates a fractional key strictly between `before` and `after`.
 * If `before` is null, generates a key before `after`.
 * If `after` is null, generates a key after `before`.
 * If both are null, returns initial key 'a0'.
 */
export function generateKeyBetween(before: string | null, after: string | null): string {
  if (!before && !after) {
    return 'a0';
  }
  if (before && after && before >= after) {
    throw new Error(`Invalid fractional index order: before ("${before}") must be < after ("${after}")`);
  }
  return midpoint(before ?? '', after);
}

/** `count` keys in ascending order between two keys, spread out so that they stay short */
function keysBetween(low: string, high: string | null, count: number): string[] {
  if (count === 0) return [];
  const half = Math.floor(count / 2);
  const middle = midpoint(low, high);
  return [...keysBetween(low, middle, half), middle, ...keysBetween(middle, high, count - 1 - half)];
}

/**
 * The keys to write so that `ordered` (a list as it should now show) sorts that way by hand, after
 * `movedPath` was put at a new place in it. Notes without a key show above all the others, newest
 * first, so only a run at the top that is already in that order can stay without one. Below it,
 * keys that still fit are kept; the moved note and the rest get new ones.
 */
export function planManualOrder(
  ordered: readonly { readonly path: string; readonly modified: number }[],
  movedPath: string,
  keys: Readonly<Record<string, string>>
): Record<string, string> {
  let start = 0;
  while (start < ordered.length) {
    const note = ordered[start]!;
    if (note.path === movedPath || keys[note.path]) break;
    if (start > 0 && note.modified >= ordered[start - 1]!.modified) break;
    start++;
  }

  const changes: Record<string, string> = {};
  let previous = '';
  let waiting: string[] = [];
  const giveKeys = (next: string | null) => {
    const fresh = keysBetween(previous, next, waiting.length);
    waiting.forEach((notePath, i) => (changes[notePath] = fresh[i]!));
    waiting = [];
  };

  for (const note of ordered.slice(start)) {
    const key = keys[note.path];
    // A key ending in the lowest digit may leave no room before it, so it is replaced
    if (note.path !== movedPath && key && key > previous && !key.endsWith('0')) {
      giveKeys(key);
      previous = key;
    } else {
      waiting.push(note.path);
    }
  }
  giveKeys(null);
  return changes;
}

/**
 * Sorts items per SCHEMA.md rule:
 * Notes with no order key appear at the top sorted by modified time descending.
 * Notes with order keys sort by fractional key ascending.
 */
export function sortNotesWithManualOrder<T extends { path: string; modified: number }>(
  notes: T[],
  orderMap: Record<string, string>
): T[] {
  return [...notes].sort((a, b) => {
    const keyA = orderMap[a.path];
    const keyB = orderMap[b.path];

    if (keyA && keyB) {
      // By character code, as the keys are made: a locale puts a before V, which is the wrong way
      return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
    }
    if (!keyA && !keyB) {
      // Both unranked: newer modified time first
      return b.modified - a.modified;
    }
    // Unranked notes appear at the top
    return keyA ? 1 : -1;
  });
}
