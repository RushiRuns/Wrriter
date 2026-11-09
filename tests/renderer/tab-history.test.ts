import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  findStepIndex,
  recordOpen,
  recordStep,
  type TabHistories
} from '../../src/renderer/editor/tab-navigation';

/**
 * Regression tests for "Forward and a second Back do not work".
 *
 * A tab's history is kept under the path of the note the tab shows. Back changed the note but left
 * the history under the old path, so the tab showed a note with no history: Forward stayed dimmed
 * and a second Back did nothing.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src/renderer', p), 'utf-8');

const everythingExists = () => true;

/** One tab showing `start`; the helpers below act on it the way the main window does */
function startTab(start: string) {
  const histories: TabHistories = new Map([[start, { stack: [start], index: 0 }]]);
  const tab = {
    histories,
    shown: start,
    openPaths: [start] as string[],
    click(path: string) {
      recordOpen(histories, tab.shown, path, tab.openPaths);
      if (!tab.openPaths.includes(path)) {
        tab.openPaths = tab.openPaths.map((p) => (p === tab.shown ? path : p));
      }
      tab.shown = path;
    },
    step(direction: -1 | 1, isAvailable: (path: string) => boolean = everythingExists) {
      const index = findStepIndex(histories.get(tab.shown), direction, isAvailable);
      if (index === -1) return false;
      const target = recordStep(histories, tab.shown, index, tab.openPaths);
      if (target === null) return false;
      if (!tab.openPaths.includes(target)) {
        tab.openPaths = tab.openPaths.map((p) => (p === tab.shown ? target : p));
      }
      tab.shown = target;
      return true;
    },
    canBack: (isAvailable: (path: string) => boolean = everythingExists) =>
      findStepIndex(histories.get(tab.shown), -1, isAvailable) !== -1,
    canForward: (isAvailable: (path: string) => boolean = everythingExists) =>
      findStepIndex(histories.get(tab.shown), 1, isAvailable) !== -1
  };
  return tab;
}

describe('Back and forward keep working after the first Back', () => {
  it('after Back, Forward is available and returns to the note we left', () => {
    const tab = startTab('a.md');
    tab.click('b.md');

    expect(tab.step(-1)).toBe(true);
    expect(tab.shown).toBe('a.md');
    expect(tab.canForward()).toBe(true);

    expect(tab.step(1)).toBe(true);
    expect(tab.shown).toBe('b.md');
    expect(tab.canForward()).toBe(false);
  });

  it('a second Back goes on to the note before that', () => {
    const tab = startTab('a.md');
    tab.click('b.md');
    tab.click('c.md');

    expect(tab.step(-1)).toBe(true);
    expect(tab.shown).toBe('b.md');
    expect(tab.canBack()).toBe(true);

    expect(tab.step(-1)).toBe(true);
    expect(tab.shown).toBe('a.md');
    expect(tab.canBack()).toBe(false);
  });

  it('walks all the way back and all the way forward again', () => {
    const tab = startTab('n0.md');
    for (let i = 1; i <= 5; i++) tab.click(`n${i}.md`);

    for (let i = 4; i >= 0; i--) {
      expect(tab.step(-1)).toBe(true);
      expect(tab.shown).toBe(`n${i}.md`);
    }
    expect(tab.step(-1)).toBe(false);

    for (let i = 1; i <= 5; i++) {
      expect(tab.step(1)).toBe(true);
      expect(tab.shown).toBe(`n${i}.md`);
    }
    expect(tab.step(1)).toBe(false);
  });

  it('a click after Back drops the forward entries and goes on from there', () => {
    const tab = startTab('a.md');
    tab.click('b.md');
    tab.click('c.md');
    tab.step(-1);
    tab.step(-1);

    tab.click('d.md');

    expect(tab.canForward()).toBe(false);
    expect(tab.step(-1)).toBe(true);
    expect(tab.shown).toBe('a.md');
    expect(tab.canBack()).toBe(false);
  });

  it('keeps the history under the note the tab shows, and nowhere else', () => {
    const tab = startTab('a.md');
    tab.click('b.md');
    tab.click('c.md');
    tab.step(-1);

    expect(Array.from(tab.histories.keys())).toEqual(['b.md']);
    expect(tab.histories.get('b.md')).toEqual({ stack: ['a.md', 'b.md', 'c.md'], index: 1 });
  });
});

describe('Back and forward skip notes that are gone', () => {
  it('skips a deleted note in both directions', () => {
    const tab = startTab('a.md');
    tab.click('deleted.md');
    tab.click('c.md');
    const alive = (p: string) => p !== 'deleted.md';

    expect(tab.step(-1, alive)).toBe(true);
    expect(tab.shown).toBe('a.md');
    expect(tab.step(1, alive)).toBe(true);
    expect(tab.shown).toBe('c.md');
  });

  it('dims the button when every note in that direction is gone', () => {
    const tab = startTab('a.md');
    tab.click('b.md');

    expect(tab.canBack((p) => p !== 'a.md')).toBe(false);
  });
});

describe('Tabs do not share or lose each other\'s history', () => {
  it('a click on a note that already has a tab only switches and leaves both histories alone', () => {
    const histories: TabHistories = new Map([
      ['a.md', { stack: ['a.md', 'x.md'], index: 0 }],
      ['b.md', { stack: ['b.md'], index: 0 }]
    ]);

    recordOpen(histories, 'a.md', 'b.md', ['a.md', 'b.md']);

    expect(histories.get('a.md')).toEqual({ stack: ['a.md', 'x.md'], index: 0 });
    expect(histories.get('b.md')).toEqual({ stack: ['b.md'], index: 0 });
  });

  it('a click on a note with a tab but no history gives that tab its own history', () => {
    const histories: TabHistories = new Map([['a.md', { stack: ['a.md'], index: 0 }]]);

    recordOpen(histories, 'a.md', 'b.md', ['a.md', 'b.md']);

    expect(histories.get('b.md')).toEqual({ stack: ['b.md'], index: 0 });
  });

  it('a step to a note that already has a tab only switches and leaves the histories alone', () => {
    const histories: TabHistories = new Map([
      ['b.md', { stack: ['a.md', 'b.md'], index: 1 }],
      ['a.md', { stack: ['a.md'], index: 0 }]
    ]);

    const target = recordStep(histories, 'b.md', 0, ['a.md', 'b.md']);

    expect(target).toBe('a.md');
    expect(histories.get('b.md')).toEqual({ stack: ['a.md', 'b.md'], index: 1 });
    expect(histories.get('a.md')).toEqual({ stack: ['a.md'], index: 0 });
  });

  it('a step with no history, or past its ends, does nothing', () => {
    const histories: TabHistories = new Map([['a.md', { stack: ['a.md'], index: 0 }]]);

    expect(recordStep(histories, 'missing.md', 0, [])).toBeNull();
    expect(recordStep(histories, 'a.md', 5, [])).toBeNull();
    expect(findStepIndex(undefined, -1, everythingExists)).toBe(-1);
  });
});

describe('The main window uses the history rules (wiring)', () => {
  // MainWindow cannot be mounted in these tests, so this reads the source
  const source = read('windows/main/MainWindow.tsx');

  it('moves the history with the tab on a click, on Back and on Forward', () => {
    expect(source).toMatch(/recordOpen\(\s*tabHistoriesRef\.current/);
    expect(source).toMatch(/recordStep\(\s*tabHistoriesRef\.current/);
  });

  it('works out the Back and Forward buttons with findStepIndex', () => {
    expect(source).toMatch(/findStepIndex\(currentHistory,\s*-1/);
    expect(source).toMatch(/findStepIndex\(currentHistory,\s*1/);
  });

  it('asks the editor to reuse the current tab when it steps, as a plain click does', () => {
    expect(source).toMatch(/replaceTargetRef\.current\s*=\s*target/);
  });

  it('no longer changes the history index by hand', () => {
    expect(source).not.toMatch(/currentHistory\.index\s*=/);
  });
});

describe('The main window saves and restores the histories (wiring)', () => {
  // MainWindow cannot be mounted in these tests, so this reads the source
  const source = read('windows/main/MainWindow.tsx');

  it('sends the histories with the open tabs', () => {
    expect(source).toMatch(/serializeTabHistories\(\s*tabHistoriesRef\.current/);
    expect(source).toMatch(/activeTabPath:\s*activePath,\s*tabHistories\s*\}/);
  });

  it('puts the histories in the "same as last save" check, so a click alone is saved', () => {
    expect(source).toMatch(/signature\s*=\s*`[^`]*\$\{[^}]*histor/i);
  });

  it('gives every restored tab its saved history at startup', () => {
    expect(source).toMatch(/sanitizeTabHistories\(\s*state\.tabHistories/);
  });

  it('checks that a history note still exists against the whole vault, not the folder on screen', () => {
    expect(source).toMatch(/noteStillExists/);
    expect(source).not.toMatch(/notes\.some\(\(n\) => n\.path === p\)/);
  });
});
