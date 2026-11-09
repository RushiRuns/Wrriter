import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildRestoredTabs } from '../../src/renderer/editor/tab-navigation';

/**
 * Regression tests for "Only the active tab comes back after a restart".
 *
 * The main process saves every open tab per vault and returns them at startup, but the main window
 * only read the active tab's path, and the editor could only hold a tab for a note it had loaded.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src/renderer', p), 'utf-8');

describe('The tabs saved at the last close are rebuilt', () => {
  it('gives back every saved tab, in the saved order', () => {
    const tabs = buildRestoredTabs({
      openTabs: ['Work/Plan.md', 'Ideas.md', 'Journal/2026.md'],
      activeTabPath: 'Ideas.md'
    });

    expect(tabs.map((t) => t.path)).toEqual(['Work/Plan.md', 'Ideas.md', 'Journal/2026.md']);
  });

  it('includes the active note even if the saved list does not have it, and never twice', () => {
    expect(buildRestoredTabs({ openTabs: ['a.md'], activeTabPath: 'b.md' }).map((t) => t.path)).toEqual(['a.md', 'b.md']);
    expect(buildRestoredTabs({ openTabs: ['a.md', 'b.md', 'a.md'], activeTabPath: 'a.md' }).map((t) => t.path)).toEqual([
      'a.md',
      'b.md'
    ]);
  });

  it('works with only the active note (older saved state)', () => {
    expect(buildRestoredTabs({ openTabs: undefined, activeTabPath: 'solo.md' }).map((t) => t.path)).toEqual(['solo.md']);
    expect(buildRestoredTabs({ openTabs: [], activeTabPath: null })).toEqual([]);
    expect(buildRestoredTabs({ openTabs: undefined, activeTabPath: undefined })).toEqual([]);
  });

  it('ignores empty and non-text entries in the saved list', () => {
    const tabs = buildRestoredTabs({
      openTabs: ['a.md', '', 42 as unknown as string, null as unknown as string, 'b.md'],
      activeTabPath: null
    });

    expect(tabs.map((t) => t.path)).toEqual(['a.md', 'b.md']);
  });

  it('shows the note title when the first-page summaries have it, otherwise the file name', () => {
    const tabs = buildRestoredTabs({
      openTabs: ['Work/Plan.md', 'Journal/2026-01-05.md'],
      activeTabPath: null,
      knownTitles: [{ path: 'Work/Plan.md', title: 'Quarterly plan' }]
    });

    expect(tabs).toEqual([
      { path: 'Work/Plan.md', title: 'Quarterly plan' },
      { path: 'Journal/2026-01-05.md', title: '2026-01-05' }
    ]);
  });
});

describe('The app restores them (wiring)', () => {
  // MainWindow and EditorHost cannot be mounted in these tests, so this reads the source
  it('MainWindow reads the saved tab list, not only the active tab, and gives it to the editor', () => {
    const source = read('windows/main/MainWindow.tsx');

    expect(source).toContain('state.openTabs');
    expect(source).toContain('buildRestoredTabs(');
    expect(source).toContain('restoredTabs={restoredTabs}');
  });

  it('EditorHost makes a tab for each one straight away and loads a note only when it is opened', () => {
    const source = read('editor/EditorHost.tsx');

    expect(source).toContain('restoredTabs?:');
    expect(source).toMatch(/isStub:\s*true/);
    // a tab that is only a placeholder is loaded from disk when it becomes the active one
    expect(source).toMatch(/!targetTab\s*\|\|\s*targetTab\.isStub/);
    // and the background check of open notes skips it
    expect(source).toMatch(/if \(tab\.isStub\) continue;/);
  });
});
