import React from 'react';
import { NotesTileIcon, InboxTileIcon, TagsTileIcon, SearchTileIcon, ArchiveTileIcon } from './icons';

/**
 * The icon tiles at the top of the first pane (UI hand-off section 5): one list in code, three to
 * a row, and one highlight that slides from the active tile to the next at Base.
 *
 * Archive and Trash are not in the list. They wait on open item 9 and did nothing but light up;
 * their icons stay in icons.tsx for when that is decided, and the tile is added here as one more entry.
 */

export type SidebarTileId = 'notes' | 'inbox' | 'tags' | 'search' | 'archive';

export interface SidebarTile {
  readonly id: SidebarTileId;
  /** The name shown as a tooltip */
  readonly title: string;
  readonly icon: React.ReactNode;
}

export const SIDEBAR_TILES: readonly SidebarTile[] = [
  { id: 'notes', title: 'Notes', icon: <NotesTileIcon /> },
  { id: 'inbox', title: 'Inbox', icon: <InboxTileIcon /> },
  { id: 'tags', title: 'Tags', icon: <TagsTileIcon /> },
  { id: 'search', title: 'Search (Ctrl+Shift+F)', icon: <SearchTileIcon /> },
  { id: 'archive', title: 'Archive', icon: <ArchiveTileIcon /> }
];

/** Tiles to a row */
const COLUMNS = 3;

/** The row and column (counted from 0) of the tile at `index` in a grid `columns` wide */
export function tileGridPosition(index: number, columns: number = COLUMNS): { row: number; col: number } {
  return { row: Math.floor(index / columns), col: index % columns };
}

export interface SidebarTilesProps {
  tiles?: readonly SidebarTile[];
  activeId: SidebarTileId;
  onSelect: (id: SidebarTileId) => void;
}

export const SidebarTiles: React.FC<SidebarTilesProps> = ({ tiles = SIDEBAR_TILES, activeId, onSelect }) => {
  const activeIndex = tiles.findIndex((t) => t.id === activeId);
  const { row, col } = tileGridPosition(Math.max(0, activeIndex));

  return (
    <div className="tiles slides" style={{ '--tile-cols': COLUMNS } as React.CSSProperties}>
      {/* One highlight under the active tile. It slides because its place is a CSS variable that
          changes, so the move is a transform transition (see .tile-slider). */}
      {activeIndex >= 0 && (
        <span
          className="tile-slider"
          aria-hidden="true"
          style={{ '--tile-col': col, '--tile-row': row } as React.CSSProperties}
        />
      )}
      {tiles.map((tile) => (
        <button
          key={tile.id}
          type="button"
          className={tile.id === activeId ? 'tile on' : 'tile'}
          aria-pressed={tile.id === activeId}
          title={tile.title}
          onClick={() => onSelect(tile.id)}
        >
          {tile.icon}
        </button>
      ))}
    </div>
  );
};
