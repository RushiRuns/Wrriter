import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('Tag Filtering Background Refresh Regression Test', () => {
  it('demonstrates the bug: refreshNotes stale closure uses outdated selectedTag on background refresh', async () => {
    let capturedQuery: { folder?: string; tag?: string; sortBy?: string } | null = null;
    const mockList = vi.fn(async (params: { folder?: string; tag?: string; sortBy?: string }) => {
      capturedQuery = params;
      return { ok: true as const, value: [] };
    });

    // In React:
    // Render 1: initial mount has selectedTag = null
    const selectedFolder_r1: string | null = null;
    const sortBy_r1: 'manual' | 'modified' | 'title' = 'modified';
    const selectedTag_r1: string | null = null;

    // refreshNotes created on Render 1
    const buggyRefreshNotes_r1 = async (
      folderPath: string | null = selectedFolder_r1,
      currentSort: 'manual' | 'modified' | 'title' = sortBy_r1,
      tagFilter: string | null = selectedTag_r1
    ) => {
      await mockList({
        folder: folderPath ?? undefined,
        tag: tagFilter ?? undefined,
        sortBy: currentSort
      });
    };

    // Because [selectedFolder, sortBy] omits selectedTag, useCallback retains buggyRefreshNotes_r1
    // even after selectedTag changes to 'recipes' in component state on Render 2:
    let refreshNotesInComponent = buggyRefreshNotes_r1;

    // User clicks tag 'recipes' in TagTree -> onSelectTag explicitly passes 'recipes'
    await refreshNotesInComponent(null, sortBy_r1, 'recipes');
    expect(capturedQuery).toEqual({ folder: undefined, tag: 'recipes', sortBy: 'modified' });

    // Background refresh or auto-save event occurs (wrriter:note-saved, 2500ms interval, focus)
    // They invoke refreshNotes() with NO arguments:
    await refreshNotesInComponent();

    // BUG: Default argument tagFilter evaluates to Render 1's selectedTag_r1 (null)
    // The query is sent with tag: undefined, which queries ALL vault notes and wipes out the tag filter!
    expect(capturedQuery).toEqual({ folder: undefined, tag: undefined, sortBy: 'modified' });
  });

  it('demonstrates the fix: using selectedTagRef and updated dependencies preserves tag filter on background refresh', async () => {
    let capturedQuery: { folder?: string; tag?: string; sortBy?: string } | null = null;
    const mockList = vi.fn(async (params: { folder?: string; tag?: string; sortBy?: string }) => {
      capturedQuery = params;
      return { ok: true as const, value: [] };
    });

    let selectedFolder: string | null = null;
    let sortBy: 'manual' | 'modified' | 'title' = 'modified';
    let selectedTag: string | null = null;
    const selectedTagRef: { current: string | null } = { current: selectedTag };

    // --- AFTER FIX (Using selectedTagRef.current as default parameter) ---
    const createFixedRefreshNotes = () => async (
      folderPath: string | null = selectedFolder,
      currentSort: 'manual' | 'modified' | 'title' = sortBy,
      tagFilter: string | null = selectedTagRef.current
    ) => {
      await mockList({
        folder: folderPath ?? undefined,
        tag: tagFilter ?? undefined,
        sortBy: currentSort
      });
    };

    let refreshNotesInComponent = createFixedRefreshNotes();

    // User clicks tag 'recipes' in TagTree
    selectedTag = 'recipes';
    selectedTagRef.current = 'recipes';
    // Recreated on render since selectedTag is in dependencies, and ref is also updated
    refreshNotesInComponent = createFixedRefreshNotes();
    await refreshNotesInComponent(null, sortBy, 'recipes');
    expect(capturedQuery).toEqual({ folder: undefined, tag: 'recipes', sortBy: 'modified' });

    // Background refresh / auto-save runs refreshNotes() with NO arguments
    await refreshNotesInComponent();

    // FIXED: tagFilter evaluates to selectedTagRef.current ('recipes'), preserving the tag filter!
    expect(capturedQuery).toEqual({ folder: undefined, tag: 'recipes', sortBy: 'modified' });

    // User switches to another tag 'projects'
    selectedTag = 'projects';
    selectedTagRef.current = 'projects';
    refreshNotesInComponent = createFixedRefreshNotes();
    await refreshNotesInComponent(null, sortBy, 'projects');
    expect(capturedQuery).toEqual({ folder: undefined, tag: 'projects', sortBy: 'modified' });

    // Background auto-save runs again with NO arguments
    await refreshNotesInComponent();
    expect(capturedQuery).toEqual({ folder: undefined, tag: 'projects', sortBy: 'modified' });
  });

  it('verifies MainWindow.tsx source code implements selectedTagRef and includes selectedTag in refreshNotes dependencies', () => {
    const source = readFileSync(
      join(__dirname, '../../src/renderer/windows/main/MainWindow.tsx'),
      'utf-8'
    );

    // 1. Must define selectedTagRef to guard against stale closures
    expect(source).toContain('selectedTagRef = useRef');

    // 2. refreshNotes must default tagFilter to selectedTagRef.current
    expect(source).toMatch(/tagFilter:\s*string\s*\|\s*null\s*=\s*selectedTagRef\.current/);

    // 3. refreshNotes useCallback dependency array must include selectedTag
    expect(source).toMatch(/\[selectedFolder,\s*sortBy,\s*selectedTag\]/);
  });
});
