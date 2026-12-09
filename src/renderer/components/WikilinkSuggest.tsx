import React, { useEffect, useRef, useMemo } from 'react';
import type { Editor } from '@tiptap/core';
import {
  type WikilinkSuggestState,
  wikilinkSuggestPluginKey,
  insertWikilink
} from '../editor/extensions/wikilink-suggest';

export interface NoteItemSuggest {
  readonly path: string;
  readonly title: string;
  readonly modified?: number | undefined;
}

export interface SuggestItem {
  readonly type: 'note' | 'create';
  readonly path: string;
  readonly title: string;
  readonly modified?: number | undefined;
}

export interface WikilinkSuggestProps {
  editor: Editor | null;
  suggestState: WikilinkSuggestState | null;
  availableNotes: readonly NoteItemSuggest[];
  onClose: () => void;
  onSelectCurrentRef?: React.MutableRefObject<(() => void) | undefined> | undefined;
}

function getFolder(p: string): string {
  const norm = p.replace(/\\/g, '/');
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(0, idx) : '';
}

function getBaseName(p: string): string {
  const norm = p.replace(/\\/g, '/');
  const name = norm.slice(norm.lastIndexOf('/') + 1);
  return name.replace(/\.md$/i, '');
}

export const WikilinkSuggest: React.FC<WikilinkSuggestProps> = ({
  editor,
  suggestState,
  availableNotes,
  onClose,
  onSelectCurrentRef
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  // Close on outside click
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    window.addEventListener('mousedown', handleOutsideClick);
    return () => window.removeEventListener('mousedown', handleOutsideClick);
  }, [onClose]);

  // Filter and rank available notes based on query, plus "Create" candidate for uncreated notes
  const rawQuery = suggestState?.query?.trim() ?? '';
  const queryLower = rawQuery.toLowerCase();

  const items = useMemo<readonly SuggestItem[]>(() => {
    const list: SuggestItem[] = [];

    let matched: readonly NoteItemSuggest[] = availableNotes || [];
    if (queryLower) {
      matched = matched.filter((n) => {
        const titleMatch = (n.title || getBaseName(n.path)).toLowerCase().includes(queryLower);
        const pathMatch = n.path.toLowerCase().includes(queryLower);
        return titleMatch || pathMatch;
      });
    }

    // Rank: exact match first, prefix match next, then modified descending
    const sorted = matched.slice().sort((a, b) => {
      const aTitle = (a.title || getBaseName(a.path)).toLowerCase();
      const bTitle = (b.title || getBaseName(b.path)).toLowerCase();
      if (queryLower) {
        const aExact = aTitle === queryLower;
        const bExact = bTitle === queryLower;
        if (aExact && !bExact) return -1;
        if (!aExact && bExact) return 1;

        const aStarts = aTitle.startsWith(queryLower);
        const bStarts = bTitle.startsWith(queryLower);
        if (aStarts && !bStarts) return -1;
        if (!aStarts && bStarts) return 1;
      }
      return (b.modified ?? 0) - (a.modified ?? 0);
    }).slice(0, 8); // Top 8 suggestions

    for (const n of sorted) {
      list.push({
        type: 'note',
        path: n.path,
        title: n.title,
        modified: n.modified
      });
    }

    // If query is typed and does not exactly match an existing note title, offer "Create"
    if (rawQuery) {
      const hasExactMatch = (availableNotes || []).some(
        (n) => (n.title || getBaseName(n.path)).toLowerCase() === queryLower
      );
      if (!hasExactMatch) {
        list.push({
          type: 'create',
          path: '',
          title: rawQuery
        });
      }
    }

    return list;
  }, [availableNotes, rawQuery, queryLower]);

  // Identify duplicate note names to disambiguate [[Folder/Note]]
  const hasDuplicateTitle = useMemo(() => {
    const titleCounts = new Map<string, number>();
    for (const n of availableNotes || []) {
      const key = (n.title || getBaseName(n.path)).toLowerCase();
      titleCounts.set(key, (titleCounts.get(key) ?? 0) + 1);
    }
    return (item: SuggestItem) => {
      if (item.type === 'create') return false;
      const key = (item.title || getBaseName(item.path)).toLowerCase();
      return (titleCounts.get(key) ?? 0) > 1;
    };
  }, [availableNotes]);

  const activeIndex = useMemo(() => {
    if (items.length === 0) return 0;
    const rawIdx = suggestState?.selectedIndex ?? 0;
    return rawIdx % items.length;
  }, [suggestState?.selectedIndex, items.length]);

  // Scroll active item into view
  useEffect(() => {
    if (!listRef.current) return;
    const elements = listRef.current.querySelectorAll('.wls-item');
    const activeEl = elements[activeIndex] as HTMLElement | undefined;
    if (activeEl) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex]);

  const handleSelect = (item: SuggestItem) => {
    if (!editor || !suggestState) return;

    if (item.type === 'create') {
      insertWikilink(editor.view, suggestState.fromPos, suggestState.toPos, item.title);
      onClose();
      return;
    }

    const folder = getFolder(item.path);
    const title = item.title || getBaseName(item.path);
    // If two notes share a name, disambiguate as [[Folder/Note]]
    const isDuplicate = hasDuplicateTitle(item);
    // With a folder, the link is looked up by the file's path, so it needs the file name
    const target = isDuplicate && folder ? `${folder}/${getBaseName(item.path)}` : title;

    insertWikilink(editor.view, suggestState.fromPos, suggestState.toPos, target);
    onClose();
  };

  // Wire up Enter / Tab key trigger from EditorHost
  useEffect(() => {
    if (onSelectCurrentRef) {
      if (suggestState?.isOpen && items.length > 0) {
        onSelectCurrentRef.current = () => {
          const selected = items[activeIndex];
          if (selected) {
            handleSelect(selected);
          }
        };
      } else {
        onSelectCurrentRef.current = undefined;
      }
    }
  });

  if (!suggestState || !suggestState.isOpen || !editor) {
    return null;
  }

  const { coords } = suggestState;
  const flipAbove = coords?.flipAbove ?? false;
  const innerWidth = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const innerHeight = typeof window !== 'undefined' ? window.innerHeight : 800;

  const style: React.CSSProperties = {
    position: 'fixed',
    left: Math.max(16, Math.min(coords?.left ?? 100, innerWidth - 300)),
    ...(flipAbove
      ? { bottom: innerHeight - (coords?.top ?? 0) + 8 }
      : { top: (coords?.bottom ?? 0) + 8 }),
    zIndex: 999
  };

  return (
    <div ref={containerRef} className="wls-popover" style={style}>
      <div className="wls-header">Link to note</div>
      <div ref={listRef} className="wls-list">
        {items.length === 0 ? (
          <div className="wls-empty">No matching notes</div>
        ) : (
          items.map((item, idx) => {
            const isSelected = idx === activeIndex;

            if (item.type === 'create') {
              return (
                <button
                  key={`create-${item.title}`}
                  type="button"
                  className={`wls-item wls-create-item ${isSelected ? 'active' : ''}`}
                  onClick={() => handleSelect(item)}
                  onMouseEnter={() => {
                    if (editor && editor.view) {
                      editor.view.dispatch(
                        editor.view.state.tr.setMeta(wikilinkSuggestPluginKey, { selectedIndex: idx })
                      );
                    }
                  }}
                >
                  <div className="wls-item-title" style={{ display: 'flex', alignItems: 'center', gap: 'var(--s-2)' }}>
                    <span style={{ color: 'var(--accent)', fontWeight: 'var(--fw-bold)', fontSize: '15px' }}>+</span>
                    <span>Create "{item.title}"</span>
                  </div>
                  <div className="wls-item-badge">New note</div>
                </button>
              );
            }

            const folder = getFolder(item.path);
            const isDuplicate = hasDuplicateTitle(item);

            return (
              <button
                key={item.path}
                type="button"
                className={`wls-item ${isSelected ? 'active' : ''}`}
                onClick={() => handleSelect(item)}
                onMouseEnter={() => {
                  if (editor && editor.view) {
                    editor.view.dispatch(
                      editor.view.state.tr.setMeta(wikilinkSuggestPluginKey, { selectedIndex: idx })
                    );
                  }
                }}
              >
                <div className="wls-item-title">{item.title || getBaseName(item.path)}</div>
                {folder && (
                  <div className={`wls-item-folder ${isDuplicate ? 'disambiguate' : ''}`}>
                    {folder}
                  </div>
                )}
              </button>
            );
          })
        )}
      </div>
    </div>
  );
};
