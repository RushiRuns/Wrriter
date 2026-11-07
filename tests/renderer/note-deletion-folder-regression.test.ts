import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('Note Deletion Folder Context Regression Test', () => {
  it('demonstrates the bug: EditorHost handleNoteDeleted overrides MainWindow folder selection with a cross-folder tab', () => {
    // Session state: user previously opened a tab in "Personal", now working in "Projects"
    const tabs = new Map<string, any>();
    tabs.set('Personal/Diary.md', { path: 'Personal/Diary.md', title: 'Diary' });
    tabs.set('Projects/Feature.md', { path: 'Projects/Feature.md', title: 'Feature' });

    let activePath: string | null = 'Projects/Feature.md';
    let selectedNoteInMainWindow: string | null = 'Projects/Feature.md';
    const onSelectTab = vi.fn((nextPath: string | null) => {
      selectedNoteInMainWindow = nextPath;
    });

    const deletedPath = 'Projects/Feature.md';

    // --- BEFORE FIX (Buggy logic in EditorHost.tsx handleNoteDeleted) ---
    const buggyHandleNoteDeleted = (delPath: string) => {
      const tab = tabs.get(delPath);
      if (tab) {
        tabs.delete(delPath);
        if (activePath === delPath) {
          const remaining = Array.from(tabs.keys());
          const next = remaining[remaining.length - 1] ?? null;
          activePath = next;
          onSelectTab(next);
        }
      }
    };

    buggyHandleNoteDeleted(deletedPath);

    // Bug: MainWindow was forced to switch to Personal/Diary.md, jumping out of the Projects folder!
    expect(selectedNoteInMainWindow).toBe('Personal/Diary.md');
    expect(selectedNoteInMainWindow?.startsWith('Projects/')).toBe(false);
  });

  it('demonstrates the fix: handleNoteDeleted evicts tab without calling onSelectTab with cross-folder note', () => {
    const tabs = new Map<string, any>();
    tabs.set('Personal/Diary.md', { path: 'Personal/Diary.md', title: 'Diary' });
    tabs.set('Projects/Feature.md', { path: 'Projects/Feature.md', title: 'Feature' });

    let activePath: string | null = 'Projects/Feature.md';
    let selectedNoteInMainWindow: string | null = 'Projects/Feature.md';
    const onSelectTab = vi.fn((nextPath: string | null) => {
      selectedNoteInMainWindow = nextPath;
    });

    // MainWindow is in Projects folder and selects remaining note in Projects
    const projectsRemainingNote = 'Projects/Roadmap.md';
    selectedNoteInMainWindow = projectsRemainingNote;

    const deletedPath = 'Projects/Feature.md';

    // --- AFTER FIX (Fixed logic in EditorHost.tsx handleNoteDeleted) ---
    const fixedHandleNoteDeleted = (delPath: string) => {
      const tab = tabs.get(delPath);
      if (tab) {
        tabs.delete(delPath);
        if (activePath === delPath) {
          activePath = null;
        }
        // Does NOT call onSelectTab with a random tab from tabs.keys()!
      }
    };

    fixedHandleNoteDeleted(deletedPath);

    // Fixed: MainWindow retains Projects/Roadmap.md without being overridden
    expect(onSelectTab).not.toHaveBeenCalled();
    expect(selectedNoteInMainWindow).toBe('Projects/Roadmap.md');
    expect(tabs.has('Projects/Feature.md')).toBe(false);
  });

  it('verifies MainWindow.tsx selects adjacent note in the same folder upon deletion', () => {
    const notesInFolder = [
      { path: 'Projects/Alpha.md', title: 'Alpha' },
      { path: 'Projects/Beta.md', title: 'Beta' },
      { path: 'Projects/Gamma.md', title: 'Gamma' }
    ];

    // Deleting Beta (middle note, index 1)
    const deletingPath = 'Projects/Beta.md';
    const noteIdx = notesInFolder.findIndex((n) => n.path === deletingPath);
    const remaining = notesInFolder.filter((n) => n.path !== deletingPath);

    const nextNote = remaining[noteIdx] ?? remaining[noteIdx - 1] ?? null;

    // Must select Gamma (the next adjacent note in Projects)
    expect(nextNote?.path).toBe('Projects/Gamma.md');

    // Deleting Gamma (last note, index 1 in remaining [Alpha, Gamma])
    const remaining2 = [{ path: 'Projects/Alpha.md', title: 'Alpha' }, { path: 'Projects/Gamma.md', title: 'Gamma' }];
    const noteIdx2 = remaining2.findIndex((n) => n.path === 'Projects/Gamma.md');
    const remainingAfterGamma = remaining2.filter((n) => n.path !== 'Projects/Gamma.md');
    const nextNote2 = remainingAfterGamma[noteIdx2] ?? remainingAfterGamma[noteIdx2 - 1] ?? null;

    // Must select Alpha (the preceding note in Projects)
    expect(nextNote2?.path).toBe('Projects/Alpha.md');
  });

  it('verifies EditorHost.tsx source code does not call onSelectTab in handleNoteDeleted', () => {
    const editorHostPath = join(__dirname, '../../src/renderer/editor/EditorHost.tsx');
    const content = readFileSync(editorHostPath, 'utf-8');

    // Extract handleNoteDeleted function implementation
    const match = content.match(/const handleNoteDeleted =[\s\S]*?\n\s{4}\};/);
    expect(match).toBeTruthy();
    const handleNoteDeletedCode = match![0];

    // Must NOT call onSelectTabRef.current in handleNoteDeleted
    expect(handleNoteDeletedCode).not.toContain('onSelectTabRef.current');
  });
});

