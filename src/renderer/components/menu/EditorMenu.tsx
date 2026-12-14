import React from 'react';
import {
  PinIcon,
  DuplicateIcon,
  SearchTileIcon,
  PopOutIcon,
  ShowInExplorerIcon,
  TrashTileIcon,
  ArchiveTileIcon,
  MoveToFolderIcon
} from '../icons';
import { shortcutTextFor } from '../../palette/app-commands';
import { Menu, MenuItem, MenuDivider } from './Menu';

export interface EditorMenuProps {
  isOpen: boolean;
  onClose: () => void;
  isPinned: boolean;
  onTogglePin: () => void;
  onFindInNote: () => void;
  onShowInExplorer: () => void;
  onDeleteNote: () => void;
  onDuplicateNote?: () => void;
  onPopOut?: () => void;
  onMoveToFolder?: () => void;
  /** Left out for a note that is archived already */
  onArchive?: (() => void) | undefined;
}

export const EditorMenu: React.FC<EditorMenuProps> = ({
  isOpen,
  onClose,
  isPinned,
  onTogglePin,
  onFindInNote,
  onShowInExplorer,
  onDeleteNote,
  onDuplicateNote,
  onPopOut,
  onMoveToFolder,
  onArchive
}) => (
  <Menu isOpen={isOpen} onClose={onClose} menuId="editor-menu" className="ed" ariaLabel="Editor note options">
    <MenuItem
      icon={<PinIcon className="ic m" />}
      label={isPinned ? 'Unpin note' : 'Pin note'}
      shortcut={shortcutTextFor('wrriter:pin-note') ?? ''}
      onSelect={onTogglePin}
    />
    <MenuItem icon={<DuplicateIcon />} label="Duplicate" onSelect={() => onDuplicateNote?.()} />
    {onMoveToFolder && <MenuItem icon={<MoveToFolderIcon />} label="Move to folder" onSelect={onMoveToFolder} />}
    <MenuItem
      icon={<SearchTileIcon className="ic m" />}
      label="Find in note"
      shortcut="Ctrl+F"
      onSelect={onFindInNote}
    />
    <MenuItem icon={<PopOutIcon />} label="Pop out" isDisabled={!onPopOut} onSelect={() => onPopOut?.()} />
    <MenuItem icon={<ShowInExplorerIcon />} label="Show in File Explorer" onSelect={onShowInExplorer} />
    <MenuDivider />
    {onArchive && <MenuItem icon={<ArchiveTileIcon className="ic m" />} label="Archive" onSelect={onArchive} />}
    <MenuItem
      icon={<TrashTileIcon className="ic m" style={{ color: 'var(--dgr)' }} />}
      label="Delete note"
      isDanger
      onSelect={onDeleteNote}
    />
  </Menu>
);
