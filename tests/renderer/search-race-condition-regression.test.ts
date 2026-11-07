import { describe, it, expect, vi } from 'vitest';
import type { IndexSearchResultItem } from '../../src/shared/ipc/contracts';
import {
  SearchCoordinator,
  executeSearchQuery
} from '../../src/renderer/components/SearchView';

describe('Search Race Condition Regression Test', () => {
  const itemP: IndexSearchResultItem = {
    path: 'p-note.md',
    title: 'Note P',
    preview: 'Matches p',
    folder: null,
    mtime_ms: 1000
  };

  const itemProject: IndexSearchResultItem = {
    path: 'project-note.md',
    title: 'Project Note',
    preview: 'Matches project',
    folder: null,
    mtime_ms: 2000
  };

  it('drops older out-of-order search responses when a newer search resolves first', async () => {
    const coordinator = new SearchCoordinator();
    let currentResults: readonly IndexSearchResultItem[] = [];
    let isSearching = false;

    const setResults = (res: readonly IndexSearchResultItem[]) => {
      currentResults = res;
    };
    const setIsSearching = (searching: boolean) => {
      isSearching = searching;
    };

    let resolveFirstQuery: ((val: any) => void) | null = null;
    let resolveSecondQuery: ((val: any) => void) | null = null;

    const searchApi = vi.fn().mockImplementation(({ query }: { query: string }) => {
      if (query === 'p') {
        return new Promise((resolve) => {
          resolveFirstQuery = resolve;
        });
      }
      if (query === 'project') {
        return new Promise((resolve) => {
          resolveSecondQuery = resolve;
        });
      }
      return Promise.resolve({ ok: true, value: [] });
    });

    // 1. User types 'p' (slow query dispatched)
    const promise1 = executeSearchQuery('p', coordinator, searchApi, setResults, setIsSearching);
    expect(isSearching).toBe(true);

    // 2. User quickly continues typing 'project' (faster query dispatched)
    const promise2 = executeSearchQuery('project', coordinator, searchApi, setResults, setIsSearching);
    expect(isSearching).toBe(true);

    // 3. The second (newer) query finishes FIRST
    resolveSecondQuery!({ ok: true, value: [itemProject] });
    await promise2;

    expect(currentResults).toEqual([itemProject]);
    expect(isSearching).toBe(false);

    // 4. The older (slower) query finishes LATER
    resolveFirstQuery!({ ok: true, value: [itemP] });
    await promise1;

    // CRITICAL: The older query must NOT overwrite the newer query's results!
    expect(currentResults).toEqual([itemProject]);
    expect(currentResults).not.toEqual([itemP]);
    expect(isSearching).toBe(false);
  });

  it('cancels in-flight searches when user clears search or coordinator is cancelled', async () => {
    const coordinator = new SearchCoordinator();
    let currentResults: readonly IndexSearchResultItem[] = [itemProject];
    let isSearching = false;

    let resolveInFlight: ((val: any) => void) | null = null;
    const searchApi = vi.fn().mockImplementation(() => {
      return new Promise((resolve) => {
        resolveInFlight = resolve;
      });
    });

    // Start a search
    const promise = executeSearchQuery('test', coordinator, searchApi, (res) => {
      currentResults = res;
    }, (searching) => {
      isSearching = searching;
    });

    expect(isSearching).toBe(true);

    // User clears search bar
    coordinator.cancel();
    currentResults = [];
    isSearching = false;

    // Late arriving response finishes
    resolveInFlight!({ ok: true, value: [itemP] });
    await promise;

    // Results must remain cleared and not repopulated by the late response
    expect(currentResults).toEqual([]);
    expect(isSearching).toBe(false);
  });

  it('debounces rapid typing via SearchCoordinator scheduleDebounced', async () => {
    vi.useFakeTimers();
    try {
      const coordinator = new SearchCoordinator();
      const fn = vi.fn();

      coordinator.scheduleDebounced(fn, 40);
      vi.advanceTimersByTime(20);
      expect(fn).not.toHaveBeenCalled();

      // Second keystroke before 40ms resets debounce
      coordinator.scheduleDebounced(fn, 40);
      vi.advanceTimersByTime(30);
      expect(fn).not.toHaveBeenCalled();

      vi.advanceTimersByTime(15);
      expect(fn).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

