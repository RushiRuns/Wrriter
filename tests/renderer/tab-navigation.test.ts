import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { planTabOpen, moveToIndex } from '../../src/renderer/editor/tab-navigation';

/**
 * Regression tests for "A plain click on a note opens a new tab every time".
 *
 * The spec: a click opens the note in the current tab; only Ctrl+click and middle-click open a new
 * tab. The editor kept every note it had loaded as a tab and was never told which kind of click it was.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src/renderer', p), 'utf-8');

/** Plays the tab strip through the same plan the editor uses */
function openNote(
  tabs: string[],
  active: string | null,
  target: string,
  options: { replaceCurrent: boolean; currentHasUnsavedText?: boolean }
): { tabs: string[]; active: string } {
  const plan = planTabOpen({
    openPaths: tabs,
    currentPath: active,
    targetPath: target,
    replaceCurrent: options.replaceCurrent,
    currentHasUnsavedText: options.currentHasUnsavedText ?? false
  });
  if (plan.kind === 'switch') return { tabs, active: target };
  if (plan.kind === 'open-new') return { tabs: [...tabs, target], active: target };
  const next = tabs.slice();
  next.splice(plan.replaceIndex, 1, target);
  return { tabs: next, active: target };
}

describe('A plain click opens the note in the current tab', () => {
  it('clicking through ten notes leaves one tab, not ten', () => {
    let state = { tabs: ['n0.md'], active: 'n0.md' as string };
    for (let i = 1; i <= 10; i++) {
      state = openNote(state.tabs, state.active, `n${i}.md`, { replaceCurrent: true });
    }

    expect(state.tabs).toEqual(['n10.md']);
    expect(state.active).toBe('n10.md');
  });

  it('the new note takes the place of the current tab in the strip', () => {
    const state = openNote(['a.md', 'b.md', 'c.md'], 'b.md', 'x.md', { replaceCurrent: true });

    expect(state.tabs).toEqual(['a.md', 'x.md', 'c.md']);
  });

  it('Ctrl+click and middle-click open a new tab and keep the current one', () => {
    const state = openNote(['a.md'], 'a.md', 'b.md', { replaceCurrent: false });

    expect(state.tabs).toEqual(['a.md', 'b.md']);
    expect(state.active).toBe('b.md');
  });

  it('a note that is already open is switched to, and no tab is closed', () => {
    const plan = planTabOpen({
      openPaths: ['a.md', 'b.md'],
      currentPath: 'a.md',
      targetPath: 'b.md',
      replaceCurrent: true,
      currentHasUnsavedText: false
    });

    expect(plan).toEqual({ kind: 'switch' });
  });

  it('never discards a tab whose text could not be saved: the note opens in a new tab instead', () => {
    const state = openNote(['a.md'], 'a.md', 'b.md', { replaceCurrent: true, currentHasUnsavedText: true });

    expect(state.tabs).toEqual(['a.md', 'b.md']);
  });

  it('opens a new tab when there is no current tab to replace', () => {
    expect(openNote([], null, 'a.md', { replaceCurrent: true }).tabs).toEqual(['a.md']);
    // the current note is not in the strip (it was closed): nothing to replace
    expect(openNote(['b.md'], 'gone.md', 'a.md', { replaceCurrent: true }).tabs).toEqual(['b.md', 'a.md']);
  });
});

describe('Putting a tab at a position', () => {
  it('moves a tab to the given place and keeps the others in order', () => {
    const tabs = new Map([
      ['a.md', 1],
      ['b.md', 2],
      ['c.md', 3],
      ['x.md', 9]
    ]);

    expect(Array.from(moveToIndex(tabs, 'x.md', 1).keys())).toEqual(['a.md', 'x.md', 'b.md', 'c.md']);
    expect(Array.from(moveToIndex(tabs, 'x.md', 0).keys())).toEqual(['x.md', 'a.md', 'b.md', 'c.md']);
    expect(Array.from(moveToIndex(tabs, 'x.md', 99).keys())).toEqual(['a.md', 'b.md', 'c.md', 'x.md']);
    expect(moveToIndex(tabs, 'x.md', 1).get('x.md')).toBe(9);
  });
});

describe('The app uses the plan (wiring)', () => {
  // MainWindow and EditorHost cannot be mounted in these tests, so this reads the source
  it('MainWindow tells the editor which note a plain click opened, and not for Ctrl+click', () => {
    const source = read('windows/main/MainWindow.tsx');

    expect(source).toContain('shouldReplaceCurrentTab');
    expect(source).toMatch(/replaceTargetRef\.current\s*=\s*isNewTab\s*\?\s*null\s*:\s*notePath/);
  });

  it('EditorHost plans each open with planTabOpen and closes the replaced tab', () => {
    const source = read('editor/EditorHost.tsx');

    expect(source).toContain('planTabOpen(');
    expect(source).toContain('moveToIndex(');
    expect(source).toMatch(/shouldReplaceCurrentTabRef\.current\?\.\(/);
  });
});
