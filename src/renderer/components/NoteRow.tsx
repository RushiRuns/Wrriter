import React, { useState } from 'react';
import type { NoteListItem } from '../../shared/ipc/contracts';
import { toMessage } from '../../shared/result';
import { pictureSources } from '../editor/asset-vault';
import { stripTaskBox } from '../../shared/domain/titles';
import { PinIcon } from './icons';
import { extendByWords, offsetAtPoint, wordAt } from '../editor/word-select';

export interface NoteRowProps {
  note: NoteListItem;
  isSelected: boolean;
  showDates: boolean;
  showPreviews: boolean;
  showImages: boolean;
  onSelect: (e?: React.MouseEvent) => void;
  onContextMenu: (e: React.MouseEvent, note: NoteListItem) => void;
  onReorder?: ((draggedPath: string, targetPath: string, position: 'before' | 'after') => void) | undefined;
  onNotice?: ((message: string) => void) | undefined;
  /** Set while notes are being selected: whether this one is ticked */
  ticked?: boolean | undefined;
}

export function handleNoteDragStart(
  e: {
    shiftKey?: boolean;
    ctrlKey?: boolean;
    altKey?: boolean;
    preventDefault?: () => void;
    dataTransfer?: { setData: (format: string, data: string) => void };
  },
  note: { path: string; title: string },
  onNotice?: ((message: string) => void) | undefined
): void {
  const isExportDrag = Boolean(e.shiftKey || e.ctrlKey || e.altKey);
  // Option A: Shift/Ctrl/Alt + Drag explicitly initiates native OS file drag to Desktop / File Explorer.
  // A plain drag cannot also be a file drag: it carries the in-app payload that reordering, moving to
  // a folder and link drops read. The key is listed in the shortcut list in Settings.
  if (isExportDrag) {
    if (typeof e.preventDefault === 'function') {
      e.preventDefault();
    }

    // 1. Flush dirty editor buffer if this note is open with unsaved changes
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent('wrriter:flush-note', { detail: { path: note.path } })
      );
    }

    // 2. Initiate native OS file drag for File Explorer / Desktop (main hands Explorer a copy)
    if (typeof window !== 'undefined' && window.wrriter?.note?.startDrag) {
      void window.wrriter.note.startDrag({ path: note.path }).then((res) => {
        if (res && !res.ok && res.error) {
          onNotice?.(toMessage(res.error));
        }
      }).catch(() => {
        onNotice?.('Could not start dragging the note out. Try again, or use Show in File Explorer.');
      });
    }
    return;
  }

  // Standard Click + Drag: purely internal HTML5 drag for reordering, folder moves, and wikilink drops
  // (startDrag is intentionally NOT called here to prevent Windows COM/OLE collision crash)
  if (e.dataTransfer) {
    e.dataTransfer.setData(
      'application/x-wrriter-note',
      JSON.stringify({ path: note.path, title: note.title })
    );
    e.dataTransfer.setData('text/plain', note.title);
  }
}

/** The line of text in a row (title, date or preview) that a point is on */
function textLineAt(row: HTMLElement, x: number, y: number): HTMLElement | null {
  for (const line of Array.from(row.querySelectorAll<HTMLElement>('.t1, .pv, .dt'))) {
    const box = line.getBoundingClientRect();
    if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) return line;
  }
  return null;
}

/**
 * Double-click on a word in a row picks the word, triple-click the whole line, and a double-click
 * held while the pointer moves along the line grows the pick one word at a time. A plain press does
 * what it always did: it opens the note, and it can start a drag.
 */
export function pickWordsInRow(event: React.MouseEvent<HTMLElement>): void {
  if (event.button !== 0 || event.detail < 2 || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return;
  const line = textLineAt(event.currentTarget, event.clientX, event.clientY);
  const textNode = line?.firstChild;
  if (!line || !textNode || textNode.nodeType !== Node.TEXT_NODE) return;
  const text = textNode as Text;
  // The press is the pick: it must not also start a drag of the row or a pick of the browser's own
  event.preventDefault();

  const pick = (anchor: number, head: number) => {
    window.getSelection()?.setBaseAndExtent(text, anchor, text, head);
  };

  if (event.detail >= 3) {
    pick(0, text.length);
    return;
  }

  const here = offsetAtPoint(line, event.clientX, event.clientY);
  const word = here && here.node === text ? wordAt(text.data, here.offset) : null;
  if (!word) return;
  pick(word.from, word.to);

  const box = line.getBoundingClientRect();
  const onMove = (move: MouseEvent) => {
    if (move.buttons === 0) {
      stop();
      return;
    }
    // Along the line only: above or below it is still on this line
    const x = Math.min(Math.max(move.clientX, box.left), box.right - 1);
    const y = Math.min(Math.max(move.clientY, box.top + 1), box.bottom - 1);
    const hit = offsetAtPoint(line, x, y);
    if (!hit || hit.node !== text) return;
    const under = wordAt(text.data, hit.offset) ?? { from: hit.offset, to: hit.offset };
    // Past the end of the text, the last word
    const next = extendByWords(word, move.clientX >= box.right ? { from: text.length, to: text.length } : under);
    pick(next.anchor, next.head);
  };
  const stop = () => {
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('mouseup', stop, true);
  };
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('mouseup', stop, true);
}

export const NoteRow: React.FC<NoteRowProps> = ({
  note,
  isSelected,
  showDates,
  showPreviews,
  showImages,
  onSelect,
  onContextMenu,
  onReorder,
  onNotice,
  ticked
}) => {
  const selecting = ticked !== undefined;
  const [dropIndicator, setDropIndicator] = useState<'top' | 'bottom' | null>(null);

  const dateStr = note.modified
    ? new Date(note.modified).toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric'
      })
    : '';

  const hasImageThumbnail = showImages && Boolean(note.hasImage);

  return (
    <div
      className={`row ${isSelected ? 'sel' : ''}`}
      data-note-path={note.path}
      draggable={!selecting}
      onDragStart={(e) => handleNoteDragStart(e, note, onNotice)}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('application/x-wrriter-note')) {
          e.preventDefault();
          const rect = e.currentTarget.getBoundingClientRect();
          const isTop = e.clientY - rect.top < rect.height / 2;
          setDropIndicator(isTop ? 'top' : 'bottom');
        }
      }}
      onDragLeave={() => {
        setDropIndicator(null);
      }}
      onDrop={(e) => {
        if (e.dataTransfer.types.includes('application/x-wrriter-note')) {
          e.preventDefault();
          e.stopPropagation();
          const pos = dropIndicator ?? 'before';
          setDropIndicator(null);
          try {
            const data = JSON.parse(e.dataTransfer.getData('application/x-wrriter-note'));
            if (data.path && data.path !== note.path && onReorder) {
              onReorder(data.path, note.path, pos === 'top' ? 'before' : 'after');
            }
          } catch {
            // Ignore invalid drag payload
          }
        }
      }}
      onMouseDown={pickWordsInRow}
      onClick={(e) => onSelect(e)}
      onAuxClick={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          onSelect(e);
        }
      }}
      onContextMenu={(e) => onContextMenu(e, note)}
      onKeyDown={(e) => {
        if (selecting && (e.key === ' ' || e.key === 'Enter')) {
          e.preventDefault();
          onSelect();
        }
      }}
      style={{
        height: 80,
        boxSizing: 'border-box',
        cursor: 'pointer',
        userSelect: 'none',
        borderTop: dropIndicator === 'top' ? '2px solid var(--accent)' : undefined,
        borderBottom: dropIndicator === 'bottom' ? '2px solid var(--accent)' : undefined
      }}
      tabIndex={0}
      role={selecting ? 'checkbox' : 'button'}
      aria-checked={ticked}
      aria-selected={selecting ? undefined : isSelected}
    >
      {selecting && <span className={`row-tick ${ticked ? 'on' : ''}`} aria-hidden="true" />}
      <div className="rtx" style={{ userSelect: 'none', WebkitUserSelect: 'none', pointerEvents: 'none' }}>
        {/* Title line */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {note.pinned && (
            <PinIcon
              style={{
                width: 14,
                height: 14,
                flex: 'none',
                color: isSelected ? 'var(--pick-1)' : 'var(--tx3)'
              }}
            />
          )}
          <span className="t1" style={{ flex: 1 }}>
            {note.title || 'Untitled Note'}
          </span>
        </div>

        {/* Date line */}
        {showDates && (
          <span className="dt">
            {dateStr}
          </span>
        )}

        {/* Preview line */}
        {showPreviews && (
          <span className="pv">
            {stripTaskBox(note.preview) || 'No preview text'}
          </span>
        )}
      </div>

      {/* 48px square thumbnail on right if image present */}
      {hasImageThumbnail && (
        <div className="thumb" style={{ pointerEvents: 'none' }}>
          {note.imageSrc ? (
            <img
              src={pictureSources(note.imageSrc, note.path)[0]}
              alt=""
              loading="lazy"
              decoding="async"
              style={{
                width: '100%',
                height: '100%',
                objectFit: 'cover',
                borderRadius: 'inherit',
                display: 'block'
              }}
              onError={(e) => {
                const image = e.currentTarget;
                const sources = pictureSources(note.imageSrc!, note.path);
                const next = sources[sources.indexOf(image.getAttribute('src') ?? '') + 1];
                if (next && next !== sources[0]) image.setAttribute('src', next);
                else image.style.display = 'none';
              }}
            />
          ) : (
            <div
              style={{
                width: '100%',
                height: '100%',
                background: 'linear-gradient(180deg, var(--sk1), var(--sk2))',
                display: 'grid',
                placeItems: 'center'
              }}
            >
              <span style={{ fontSize: 10, color: 'var(--tx3)' }}>IMG</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
