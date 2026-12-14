import React from 'react';
import { Menu, MenuItem, MenuDivider, MenuList } from './menu/Menu';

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
  onSelectNotes?: () => void;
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
  onSelectNotes,
  onImportNotes,
  onImportFolder
}) => {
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
      {/* 1. Sort by: a flyout beside the row, to the left so it stays over the notes list */}
      <MenuList
        flyout="left"
        items={[
          {
            id: 'sort-by',
            label: 'Sort by',
            hint: sortLabel,
            children: SORT_OPTIONS.map((option) => ({
              id: `sort-${option.id}`,
              label: option.label,
              checked: sortBy === option.id,
              onClick: () => onSortByChange(option.id)
            }))
          }
        ]}
      />

      {/* 2 to 5. The four Show settings: a choice switches it and the menu stays open */}
      <MenuItem label="Show sort icon" checked={showSortIcon} keepOpen onSelect={onToggleShowSortIcon} style={ROW_STYLE} />
      <MenuItem label="Show previews" checked={showPreviews} keepOpen onSelect={onToggleShowPreviews} style={ROW_STYLE} />
      <MenuItem label="Show dates" checked={showDates} keepOpen onSelect={onToggleShowDates} style={ROW_STYLE} />
      <MenuItem label="Show images" checked={showImages} keepOpen onSelect={onToggleShowImages} style={ROW_STYLE} />

      <MenuDivider style={{ margin: '6px 0' }} />

      {/* 6 to 8. Actions: a choice closes the menu */}
      {onSelectNotes && <MenuItem label="Select notes" onSelect={onSelectNotes} style={ROW_STYLE} />}
      <MenuItem label="New folder" onSelect={onNewFolder} style={ROW_STYLE} />
      {onImportNotes && <MenuItem label="Import notes..." onSelect={onImportNotes} style={ROW_STYLE} />}
      {onImportFolder && <MenuItem label="Import folder..." onSelect={onImportFolder} style={ROW_STYLE} />}
    </Menu>
  );
};
