import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { IndexSearchResultItem, IndexSnippetItem } from '../../shared/ipc/contracts';
import { VirtualList } from './VirtualList';
import { SearchIcon, CloseIcon } from './icons';

export interface SearchViewProps {
  selectedNotePath: string | null;
  onSelectNote: (relPath: string, openInNewTab?: boolean) => void;
  onContextMenu?: (e: React.MouseEvent, path: string, title: string) => void;
}

/**
 * Safely escapes HTML characters while keeping only <mark> and <b> highlight tags.
 */
function sanitizeSnippetHtml(raw: string): string {
  if (!raw) return '';
  const escaped = raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return escaped
    .replace(/&lt;mark&gt;/g, '<mark class="sr-mark">')
    .replace(/&lt;\/mark&gt;/g, '</mark>')
    .replace(/&lt;b&gt;/g, '<b>')
    .replace(/&lt;\/b&gt;/g, '</b>');
}

/**
 * Coordinates asynchronous search request sequencing to eliminate race conditions
 * where earlier slow search queries finish after later fast queries and overwrite fresher results.
 */
export class SearchCoordinator {
  private seq = 0;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Generates a new monotonically increasing request sequence ID and cancels any pending debounce.
   */
  startNewSearch(): number {
    this.cancelPendingDebounce();
    return ++this.seq;
  }

  /**
   * Determines whether the given sequence ID is still the most recent active search.
   */
  isLatest(seq: number): boolean {
    return seq === this.seq;
  }

  /**
   * Cancels any pending debounce timer and invalidates all current in-flight searches.
   */
  cancel(): void {
    this.cancelPendingDebounce();
    this.seq++;
  }

  /**
   * Schedules a debounced search execution, cancelling any previous scheduled timer.
   */
  scheduleDebounced(fn: () => void, delayMs = 40): void {
    this.cancelPendingDebounce();
    this.pendingTimer = setTimeout(() => {
      this.pendingTimer = null;
      fn();
    }, delayMs);
  }

  private cancelPendingDebounce(): void {
    if (this.pendingTimer) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
  }

  getCurrentSeq(): number {
    return this.seq;
  }
}

/**
 * Executes a search query while verifying sequence freshness upon resolution to prevent stale overwrites.
 */
export async function executeSearchQuery(
  searchQuery: string,
  coordinator: SearchCoordinator,
  searchApi: (args: { query: string; limit: number }) => Promise<{ ok: boolean; value?: readonly IndexSearchResultItem[] }>,
  onResults: (results: readonly IndexSearchResultItem[]) => void,
  onSearchingChange: (isSearching: boolean) => void
): Promise<boolean> {
  const seq = coordinator.startNewSearch();

  if (!searchQuery.trim()) {
    onResults([]);
    onSearchingChange(false);
    return false;
  }

  onSearchingChange(true);
  try {
    const res = await searchApi({ query: searchQuery, limit: 100 });
    // If a newer search was dispatched while this query was in flight, ignore this stale response
    if (!coordinator.isLatest(seq)) {
      return false;
    }
    if (res.ok && res.value) {
      onResults(res.value);
    } else {
      onResults([]);
    }
    return true;
  } catch {
    if (coordinator.isLatest(seq)) {
      onResults([]);
    }
    return false;
  } finally {
    // Only clear isSearching if this request is still the latest active one
    if (coordinator.isLatest(seq)) {
      onSearchingChange(false);
    }
  }
}

export type SnippetsApi = (args: {
  query: string;
  paths: string[];
}) => Promise<{ ok: boolean; value?: readonly IndexSnippetItem[] }>;

/**
 * Fetches the snippets (the matching text) of the rows from `start` to `end` that have none yet.
 * A search returns its rows without snippets, because building them for up to 100 rows is work nobody
 * sees; the rows on screen ask for theirs, and again as the list scrolls. A row is asked for once.
 * Returns what arrived, or nothing when the search changed while the request was out.
 */
export async function loadSnippetsForRange(input: {
  query: string;
  results: readonly IndexSearchResultItem[];
  start: number;
  end: number;
  alreadyAsked: Set<string>;
  api: SnippetsApi;
  isCurrent: () => boolean;
}): Promise<ReadonlyMap<string, string>> {
  const wanted: string[] = [];
  for (let i = Math.max(0, input.start); i < Math.min(input.end, input.results.length); i++) {
    const row = input.results[i]!;
    if (row.snippet || input.alreadyAsked.has(row.path)) continue;
    wanted.push(row.path);
  }
  const arrived = new Map<string, string>();
  if (wanted.length === 0 || !input.query.trim()) return arrived;

  wanted.forEach((path) => input.alreadyAsked.add(path));
  try {
    const res = await input.api({ query: input.query, paths: wanted });
    if (!input.isCurrent() || !res.ok || !res.value) return arrived;
    for (const item of res.value) arrived.set(item.path, item.snippet);
  } catch {
    // The rows keep their first line instead of a snippet
  }
  return arrived;
}

export const SearchView: React.FC<SearchViewProps> = ({
  selectedNotePath,
  onSelectNote,
  onContextMenu
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<readonly IndexSearchResultItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [snippets, setSnippets] = useState<ReadonlyMap<string, string>>(new Map());
  // The query the rows on screen belong to, the rows already asked for, and the rows on screen
  const resultsQueryRef = useRef('');
  const askedRef = useRef<Set<string>>(new Set());
  const rangeRef = useRef<[number, number]>([0, 0]);
  const resultsRef = useRef<readonly IndexSearchResultItem[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const coordinatorRef = useRef<SearchCoordinator>(new SearchCoordinator());

  // Focus search input on mount and on wrriter:focus-search event
  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();

    const handleFocusSearch = () => {
      inputRef.current?.focus();
      inputRef.current?.select();
    };

    window.addEventListener('wrriter:focus-search', handleFocusSearch);
    return () => {
      window.removeEventListener('wrriter:focus-search', handleFocusSearch);
      coordinatorRef.current.cancel();
    };
  }, []);

  const executeSearch = useCallback(async (searchQuery: string) => {
    const coordinator = coordinatorRef.current;
    const searchApi = window.wrriter?.index?.search;
    if (!searchApi) {
      if (!searchQuery.trim()) {
        setResults([]);
        setIsSearching(false);
      }
      return;
    }

    await executeSearchQuery(
      searchQuery,
      coordinator,
      searchApi,
      (newResults) => {
        // New rows: none has a snippet yet, and the rows on screen ask for theirs
        resultsQueryRef.current = searchQuery;
        resultsRef.current = newResults;
        askedRef.current = new Set();
        setSnippets(new Map());
        setResults(newResults);
      },
      (searching) => setIsSearching(searching)
    );
  }, []);

  const requestVisibleSnippets = useCallback(async () => {
    const api = window.wrriter?.index?.snippets;
    if (!api) return;
    const query = resultsQueryRef.current;
    const results = resultsRef.current;
    const [start, end] = rangeRef.current;
    const arrived = await loadSnippetsForRange({
      query,
      results,
      start,
      end,
      alreadyAsked: askedRef.current,
      api,
      isCurrent: () => resultsRef.current === results
    });
    if (arrived.size > 0) {
      setSnippets((current) => {
        const next = new Map(current);
        arrived.forEach((snippet, path) => next.set(path, snippet));
        return next;
      });
    }
  }, []);

  const handleVisibleRangeChange = useCallback(
    (start: number, end: number) => {
      rangeRef.current = [start, end];
      void requestVisibleSnippets();
    },
    [requestVisibleSnippets]
  );

  const handleQueryChange = (val: string) => {
    setQuery(val);
    const coordinator = coordinatorRef.current;

    if (!val.trim()) {
      coordinator.cancel();
      setResults([]);
      setIsSearching(false);
      return;
    }

    // Debounce live search typing by 40ms for fast, buttery smooth responsiveness
    coordinator.scheduleDebounced(() => {
      void executeSearch(val);
    }, 40);
  };

  const handleAppendFilter = (filterPrefix: string) => {
    coordinatorRef.current.cancel();
    const updated = query ? `${query.trim()} ${filterPrefix}` : filterPrefix;
    setQuery(updated);
    inputRef.current?.focus();
    void executeSearch(updated);
  };

  const handleClear = () => {
    coordinatorRef.current.cancel();
    setQuery('');
    setResults([]);
    setIsSearching(false);
    inputRef.current?.focus();
  };

  return (
    <div className="search-view" style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* Top Search Input Bar */}
      <div className="search-bar-wrap">
        <div className="search-input-box">
          <span className="search-input-icon">
            <SearchIcon style={{ width: 14, height: 14, color: 'var(--tx3)' }} />
          </span>
          <input
            ref={inputRef}
            type="text"
            className="search-input"
            value={query}
            onChange={(e) => handleQueryChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                if (query) {
                  e.preventDefault();
                  handleClear();
                }
              }
            }}
            placeholder="Search notes, tag:, status:, folder:..."
            spellCheck={false}
          />
          {query && (
            <button
              type="button"
              className="search-clear-btn"
              onClick={handleClear}
              title="Clear search"
              aria-label="Clear search"
            >
              <CloseIcon className="ic xs" style={{ width: 12, height: 12 }} />
            </button>
          )}
        </div>

        {/* Filter Suggestion Badges */}
        <div className="search-filters-row">
          <span className="search-filters-label">Filters:</span>
          <button
            type="button"
            className="search-filter-pill"
            onClick={() => handleAppendFilter('tag:')}
            title="Add tag filter"
          >
            tag:
          </button>
          <button
            type="button"
            className="search-filter-pill"
            onClick={() => handleAppendFilter('status:')}
            title="Add status filter"
          >
            status:
          </button>
          <button
            type="button"
            className="search-filter-pill"
            onClick={() => handleAppendFilter('folder:')}
            title="Add folder filter"
          >
            folder:
          </button>
        </div>
      </div>

      {/* Results Header / Count */}
      <div className="search-status-bar">
        {query.trim() ? (
          <span>
            {isSearching ? 'Searching...' : `${results.length} result${results.length === 1 ? '' : 's'}`}
          </span>
        ) : (
          <span>Type to search across the vault</span>
        )}
      </div>

      {/* Results List */}
      <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
        {query.trim() && results.length === 0 && !isSearching ? (
          <div className="search-empty">
            No notes match "{query}" in this vault.
          </div>
        ) : (
          <div className="notes-scroll" style={{ flex: 1, overflowY: 'auto' }}>
            <VirtualList
              items={results}
              onVisibleRangeChange={handleVisibleRangeChange}
              getKey={(item) => item.path}
              renderItem={(item) => {
                const isSelected = selectedNotePath === item.path;
                const dateStr = item.mtime_ms
                  ? new Date(item.mtime_ms).toLocaleDateString(undefined, {
                      month: 'short',
                      day: 'numeric'
                    })
                  : '';

                const snippetText = snippets.get(item.path) || item.snippet || item.preview;

                return (
                  <div
                    key={item.path}
                    className={`row search-result-row ${isSelected ? 'sel' : ''}`}
                    onClick={(e) => {
                      const isNewTab = e.ctrlKey || e.metaKey || e.button === 1;
                      onSelectNote(item.path, isNewTab);
                    }}
                    onAuxClick={(e) => {
                      if (e.button === 1) {
                        e.preventDefault();
                        onSelectNote(item.path, true);
                      }
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      onContextMenu?.(e, item.path, item.title);
                    }}
                    style={{
                      height: 80,
                      boxSizing: 'border-box',
                      cursor: 'pointer',
                      userSelect: 'none'
                    }}
                    tabIndex={0}
                    role="button"
                    aria-selected={isSelected}
                  >
                    <div className="rtx" style={{ flex: 1, minWidth: 0 }}>
                      {/* Title and Folder path */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                        <span className="t1" style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.title || 'Untitled Note'}
                        </span>
                        {item.folder && (
                          <span className="sr-folder-badge">
                            {item.folder}
                          </span>
                        )}
                      </div>

                      {/* Date */}
                      {dateStr && <span className="dt">{dateStr}</span>}

                      {/* Snippet / Preview */}
                      {snippetText && (
                        <span
                          className="pv sr-snippet"
                          dangerouslySetInnerHTML={{
                            __html: sanitizeSnippetHtml(snippetText)
                          }}
                        />
                      )}
                    </div>
                  </div>
                );
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
};
