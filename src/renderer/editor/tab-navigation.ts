/**
 * Which tab a note opens in (Tabs, navigation and the palette):
 * a click on a note opens it in the current tab, and Ctrl+click or middle-click opens a new tab.
 */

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

/** A copy of the tabs with one of them moved to the given position (the others keep their order) */
export function moveToIndex<T>(tabs: ReadonlyMap<string, T>, key: string, index: number): Map<string, T> {
  const entries = Array.from(tabs.entries());
  const from = entries.findIndex(([k]) => k === key);
  if (from === -1) return new Map(entries);
  const [moved] = entries.splice(from, 1);
  entries.splice(Math.max(0, Math.min(index, entries.length)), 0, moved!);
  return new Map(entries);
}
