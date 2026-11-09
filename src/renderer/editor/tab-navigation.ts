/**
 * Which tab a note opens in (Tabs, navigation and the palette):
 * a click on a note opens it in the current tab, and Ctrl+click or middle-click opens a new tab.
 */

import type { TabHistories, TabHistory } from '../../shared/domain/tab-history';

export type { TabHistories, TabHistory };

export type TabOpenPlan =
  /** The note already has a tab: show it, and close nothing */
  | { readonly kind: 'switch' }
  /** Add a tab for the note and keep the current one */
  | { readonly kind: 'open-new' }
  /** Load the note in the place of the current tab, which is closed once it is saved */
  | { readonly kind: 'replace'; readonly replaceIndex: number };

export interface TabOpenInput {
  /** The paths of the tabs that are open, in strip order */
  readonly openPaths: readonly string[];
  /** The tab that is showing now */
  readonly currentPath: string | null;
  /** The note being opened */
  readonly targetPath: string;
  /** True for a plain click, false for Ctrl+click and middle-click */
  readonly replaceCurrent: boolean;
  /** True if the current tab still holds text that is not on disk (a save failed) */
  readonly currentHasUnsavedText: boolean;
}

export function planTabOpen(input: TabOpenInput): TabOpenPlan {
  if (input.openPaths.includes(input.targetPath)) {
    return { kind: 'switch' };
  }
  const currentIndex = input.currentPath === null ? -1 : input.openPaths.indexOf(input.currentPath);
  // Nothing to replace, or replacing would throw away text that is not saved: open a new tab
  if (!input.replaceCurrent || currentIndex === -1 || input.currentHasUnsavedText) {
    return { kind: 'open-new' };
  }
  return { kind: 'replace', replaceIndex: currentIndex };
}

export interface RestoredTab {
  readonly path: string;
  readonly title: string;
}

/**
 * The tabs to draw again after a restart: every note that was open when Wrriter closed, in the
 * saved order. The note that was active is always among them. A tab's title is the note's title
 * when the first-page summaries know it, and otherwise its file name.
 */
export function buildRestoredTabs(input: {
  openTabs: readonly string[] | undefined;
  activeTabPath: string | null | undefined;
  knownTitles?: readonly { readonly path: string; readonly title: string }[] | undefined;
}): RestoredTab[] {
  const paths: string[] = [];
  const add = (value: unknown): void => {
    if (typeof value === 'string' && value !== '' && !paths.includes(value)) paths.push(value);
  };
  for (const saved of input.openTabs ?? []) add(saved);
  add(input.activeTabPath);

  const titles = new Map((input.knownTitles ?? []).map((n) => [n.path, n.title]));
  return paths.map((path) => ({
    path,
    title: titles.get(path) || path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/i, '')
  }));
}

/**
 * Back and forward, per tab. A tab's history is the notes it has shown and where it is in them.
 * The histories are kept under the path of the note the tab shows now, so whenever a tab moves to
 * another note its history has to move to the new path with it. If it stays behind, the tab shows
 * a note with no history: forward is dimmed and a second back does nothing.
 */
/**
 * Where a step back (-1) or forward (1) lands: the nearest entry in that direction whose note
 * still exists. -1 when there is none, which is when the button is dimmed.
 */
export function findStepIndex(
  history: TabHistory | undefined,
  direction: -1 | 1,
  isAvailable: (path: string) => boolean
): number {
  if (!history) return -1;
  for (let i = history.index + direction; i >= 0 && i < history.stack.length; i += direction) {
    const path = history.stack[i];
    if (path !== undefined && isAvailable(path)) return i;
  }
  return -1;
}

/**
 * A plain click opened `toPath` from the tab showing `fromPath`. The note is added after the
 * current place (anything ahead of it is dropped) and the history moves to the new path.
 * If `toPath` already has a tab the click only switches to it, and both histories stay as they are.
 */
export function recordOpen(
  histories: TabHistories,
  fromPath: string | null,
  toPath: string,
  openPaths: readonly string[]
): void {
  if (fromPath && fromPath !== toPath && !openPaths.includes(toPath)) {
    const history = histories.get(fromPath) ?? { stack: [fromPath], index: 0 };
    const stack = history.stack.slice(0, history.index + 1).concat(toPath);
    histories.delete(fromPath);
    histories.set(toPath, { stack, index: stack.length - 1 });
    return;
  }
  if (!histories.has(toPath)) histories.set(toPath, { stack: [toPath], index: 0 });
}

/**
 * Back or forward moved the tab showing `fromPath` to the entry at `index`. The history moves to
 * that note's path and keeps the new place. Returns the note to show, or null if there is no such
 * entry. If that note already has a tab, the move only switches to it and the histories stay.
 */
export function recordStep(
  histories: TabHistories,
  fromPath: string,
  index: number,
  openPaths: readonly string[]
): string | null {
  const history = histories.get(fromPath);
  const target = history?.stack[index];
  if (!history || target === undefined) return null;
  if (target !== fromPath && openPaths.includes(target)) return target;
  history.index = index;
  histories.delete(fromPath);
  histories.set(target, history);
  return target;
}

/** A copy of the tabs with one of them moved to the given position (the others keep their order) */
export function moveToIndex<T>(tabs: ReadonlyMap<string, T>, key: string, index: number): Map<string, T> {
  const entries = Array.from(tabs.entries());
  const from = entries.findIndex(([k]) => k === key);
  if (from === -1) return new Map(entries);
  const [moved] = entries.splice(from, 1);
  entries.splice(Math.max(0, Math.min(index, entries.length)), 0, moved!);
  return new Map(entries);
}
