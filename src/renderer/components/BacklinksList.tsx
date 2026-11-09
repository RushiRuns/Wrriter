import React, { useState } from 'react';
import type { BacklinkRecord } from '../../shared/ipc/contracts';
import {
  BACKLINKS_VIEWPORT_HEIGHT,
  BACKLINKS_WINDOW_THRESHOLD,
  BACKLINK_ROW_HEIGHT,
  visibleBacklinkRange
} from '../editor/backlinks';

export interface BacklinksListProps {
  items: readonly BacklinkRecord[];
  /** Opens the note that holds the link */
  onOpen: (sourcePath: string) => void;
}

/**
 * The cards under a note: where each link to it is, with the line it is on. Up to
 * BACKLINKS_WINDOW_THRESHOLD cards are all drawn. A longer list is drawn in a scrolling box that
 * holds only the cards on screen, so a note with thousands of backlinks opens as fast as one with a few.
 */
export const BacklinksList: React.FC<BacklinksListProps> = ({ items, onOpen }) => {
  const [scrollTop, setScrollTop] = useState(0);

  if (items.length <= BACKLINKS_WINDOW_THRESHOLD) {
    return (
      <div className="note-backlinks-list">
        {items.map((bl, idx) => (
          <button
            key={`${bl.sourcePath}:${idx}:${bl.lineText}`}
            type="button"
            className="note-backlink-card"
            onClick={() => onOpen(bl.sourcePath)}
          >
            <div className="note-backlink-source-title">{bl.sourceTitle || bl.sourcePath}</div>
            <div className="note-backlink-snippet">{bl.lineText}</div>
          </button>
        ))}
      </div>
    );
  }

  const { start, end } = visibleBacklinkRange(scrollTop, BACKLINKS_VIEWPORT_HEIGHT, BACKLINK_ROW_HEIGHT, items.length);

  return (
    <div
      className="note-backlinks-list note-backlinks-scroll"
      style={{ height: BACKLINKS_VIEWPORT_HEIGHT, overflowY: 'auto' }}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
    >
      <div style={{ position: 'relative', height: items.length * BACKLINK_ROW_HEIGHT }}>
        {items.slice(start, end).map((bl, offset) => {
          const idx = start + offset;
          return (
            <button
              key={`${bl.sourcePath}:${idx}`}
              type="button"
              className="note-backlink-card note-backlink-card-fixed"
              style={{ position: 'absolute', top: idx * BACKLINK_ROW_HEIGHT, left: 0, right: 0 }}
              onClick={() => onOpen(bl.sourcePath)}
            >
              <div className="note-backlink-source-title">{bl.sourceTitle || bl.sourcePath}</div>
              <div className="note-backlink-snippet">{bl.lineText}</div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
