import React, { useState, useEffect } from 'react';
import { CheckIcon, ChevronRightIcon } from './icons';
import { Menu, MenuItem, MenuDivider } from './menu/Menu';

export interface NotesPaneMenuProps {
  isOpen: boolean;
  onClose: () => void;
  sortBy: 'manual' | 'modified' | 'title';
  onSortByChange: (sortBy: 'manual' | 'modified' | 'title') => void;
  showSortIcon: boolean;
  onToggleShowSortIcon: () => void;
  showPreviews: boolean;
  onToggleShowPreviews: () => void;
  showDates: boolean;
  onToggleShowDates: () => void;
  showImages: boolean;
  onToggleShowImages: () => void;
  onNewFolder: () => void;
  onImportNotes?: () => void;
  onImportFolder?: () => void;
}

const SORT_OPTIONS: ReadonlyArray<{ id: NotesPaneMenuProps['sortBy']; label: string }> = [
  { id: 'manual', label: 'Manual' },
  { id: 'modified', label: 'Date modified' },
  { id: 'title', label: 'Title' }
];

/** The look of a row of this menu: 32 px, 8 px corners, label at the left and the check mark at the right */
const ROW_STYLE: React.CSSProperties = {
  height: 32,
  padding: '0 8px',
  borderRadius: 8,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between'
};

export const NotesPaneMenu: React.FC<NotesPaneMenuProps> = ({
  isOpen,
  onClose,
  sortBy,
  onSortByChange,
  showSortIcon,
  onToggleShowSortIcon,
  showPreviews,
  onToggleShowPreviews,
  showDates,
  onToggleShowDates,
  showImages,
  onToggleShowImages,
  onNewFolder,
  onImportNotes,
  onImportFolder
}) => {
  const [showSortSubmenu, setShowSortSubmenu] = useState(false);

  // The sort choices start folded each time the menu opens
  useEffect(() => {
    if (!isOpen) setShowSortSubmenu(false);
  }, [isOpen]);

  const sortLabel = SORT_OPTIONS.find((o) => o.id === sortBy)?.label ?? 'Manual';

  return (
    <Menu
      isOpen={isOpen}
      onClose={onClose}
      menuId="notes-pane-menu"
      style={{
        position: 'absolute',
        top: 44,
        right: 8,
        minWidth: 248,
        zIndex: 50,
        margin: 0,
        padding: 'var(--s-2)',
        listStyle: 'none'
      }}
    >
      {/* 1. Sort by: opens the choices below it, and stays open */}
      <li
        className="vi"
        style={{ ...ROW_STYLE, cursor: 'pointer', position: 'relative' }}
        onClick={() => setShowSortSubmenu((s) => !s)}
      >
        <span className="vn">Sort by</span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
          <span style={{ fontSize: 'var(--fs-small)', color: 'var(--tx3)' }}>{sortLabel}</span>
          <ChevronRightIcon
            style={{
              width: 14,
              height: 14,
              color: 'var(--tx3)',
              transform: showSortSubmenu ? 'rotate(90deg)' : 'none',
              transition: 'transform var(--t-fast) var(--ease-move)'
            }}
          />
        </div>
      </li>

      {showSortSubmenu && (
        <div style={{ paddingLeft: 12, marginBottom: 4, display: 'flex', flexDirection: 'column', gap: 2 }}>
          {SORT_OPTIONS.map((option) => (
            <li
              key={option.id}
              className="vi"
              style={{ ...ROW_STYLE, height: 28, borderRadius: 6, cursor: 'pointer' }}
              onClick={() => {
                onSortByChange(option.id);
                setShowSortSubmenu(false);
              }}
            >
              <span className="vn" style={{ fontSize: 'var(--fs-small)' }}>{option.label}</span>
              <span className={`ck ${sortBy === option.id ? 'on' : ''}`}>
                <CheckIcon />
              </span>
            </li>
          ))}
        </div>
      )}

      {/* 2 to 5. The four Show settings: a choice switches it and the menu stays open */}
      <MenuItem label="Show sort icon" checked={showSortIcon} keepOpen onSelect={onToggleShowSortIcon} style={ROW_STYLE} />
      <MenuItem label="Show previews" checked={showPreviews} keepOpen onSelect={onToggleShowPreviews} style={ROW_STYLE} />
      <MenuItem label="Show dates" checked={showDates} keepOpen onSelect={onToggleShowDates} style={ROW_STYLE} />
      <MenuItem label="Show images" checked={showImages} keepOpen onSelect={onToggleShowImages} style={ROW_STYLE} />

      <MenuDivider style={{ margin: '6px 0' }} />

      {/* 6 to 8. Actions: a choice closes the menu */}
      <MenuItem label="New folder" onSelect={onNewFolder} style={ROW_STYLE} />
      {onImportNotes && <MenuItem label="Import notes..." onSelect={onImportNotes} style={ROW_STYLE} />}
      {onImportFolder && <MenuItem label="Import folder..." onSelect={onImportFolder} style={ROW_STYLE} />}
    </Menu>
  );
};
