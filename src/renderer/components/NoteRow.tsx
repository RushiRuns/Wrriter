import React, { useState } from 'react';
import type { NoteListItem } from '../../shared/ipc/contracts';
import { toMessage } from '../../shared/result';
import { vaultAssetPath } from '../../shared/domain/attachments';
import { PinIcon } from './icons';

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
}

function resolveThumbnailSrc(src: string): string {
  if (
    src.startsWith('data:') ||
    src.startsWith('http://') ||
    src.startsWith('https://') ||
    src.startsWith('wrriter-vault://') ||
    src.startsWith('file://')
  ) {
    return src;
  }
  return `wrriter-vault://${vaultAssetPath(src)}`;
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
    if (typeof window !== 'undefined' && (window as any).wrriter?.note?.startDrag) {
      void (window as any).wrriter.note.startDrag({ path: note.path }).then((res: any) => {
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

export const NoteRow: React.FC<NoteRowProps> = ({
  note,
  isSelected,
  showDates,
  showPreviews,
  showImages,
  onSelect,
  onContextMenu,
  onReorder,
  onNotice
}) => {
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
      draggable={true}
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
      onClick={(e) => onSelect(e)}
      onAuxClick={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          onSelect(e);
        }
      }}
      onContextMenu={(e) => onContextMenu(e, note)}
      style={{
        height: 80,
        boxSizing: 'border-box',
        cursor: 'pointer',
        userSelect: 'none',
        borderTop: dropIndicator === 'top' ? '2px solid var(--accent)' : undefined,
        borderBottom: dropIndicator === 'bottom' ? '2px solid var(--accent)' : undefined
      }}
      tabIndex={0}
      role="button"
      aria-selected={isSelected}
    >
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
            {note.preview || 'No preview text'}
          </span>
        )}
      </div>

      {/* 48px square thumbnail on right if image present */}
      {hasImageThumbnail && (
        <div className="thumb" style={{ pointerEvents: 'none' }}>
          {note.imageSrc ? (
            <img
              src={resolveThumbnailSrc(note.imageSrc)}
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
                (e.currentTarget as HTMLElement).style.display = 'none';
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
