import React from 'react';
import { Menu, MenuList, type MenuItemSpec } from './Menu';

/** An item of a right-click menu, described as data */
export type ContextMenuItem = MenuItemSpec;

export interface ContextMenuProps {
  isOpen: boolean;
  x: number;
  y: number;
  items: readonly ContextMenuItem[];
  onClose: () => void;
  menuId?: string;
  /** The menu this one opens from (a vault in the vault menu): that menu stays open */
  parentMenuId?: string | undefined;
}

export const ContextMenu: React.FC<ContextMenuProps> = ({
  isOpen,
  x,
  y,
  items,
  onClose,
  menuId = 'context-menu',
  parentMenuId
}) => {
  // Clamp within viewport
  const winWidth = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const winHeight = typeof window !== 'undefined' ? window.innerHeight : 800;
  const estimatedHeight = items.reduce((acc, item) => acc + (item.isDivider ? 9 : 36), 16);
  const left = Math.max(8, Math.min(x, winWidth - 220));
  const top = Math.max(8, Math.min(y, winHeight - estimatedHeight - 8));

  return (
    <Menu
      isOpen={isOpen}
      onClose={onClose}
      menuId={menuId}
      parentMenuId={parentMenuId}
      className="ctx"
      closeOnContextMenu
      style={{
        position: 'fixed',
        left: Math.max(8, left),
        top: Math.max(8, top),
        minWidth: 200,
        zIndex: 1000,
        listStyle: 'none',
        margin: 0,
        padding: 'var(--s-2)',
        borderRadius: 'var(--r-l)',
        background: 'var(--pop)',
        boxShadow: '0 0 0 1px var(--line), var(--shadow)'
      }}
    >
      <MenuList items={items} />
    </Menu>
  );
};
