import { useEffect, useRef, type RefObject } from 'react';
import { openMenu } from './menu-manager';

export interface MenuBehaviourOptions {
  isOpen: boolean;
  onClose: () => void;
  /** Names the menu to the manager: opening another menu closes this one */
  menuId: string;
  /** The element of the menu: a click inside it is not a click outside */
  menuRef: RefObject<HTMLElement | null>;
  /** A right-click elsewhere also closes it (right-click menus) */
  closeOnContextMenu?: boolean;
  /** The menu this one opens from: it stays open while this one is */
  parentMenuId?: string | undefined;
}

/**
 * What every menu does: it is the only one open, it closes on Escape, on a click outside it and on
 * a choice (the menu calls onClose itself for a choice). One copy instead of one per menu.
 */
export function useMenuBehaviour({
  isOpen,
  onClose,
  menuId,
  menuRef,
  closeOnContextMenu = false,
  parentMenuId
}: MenuBehaviourOptions): void {
  // The latest onClose, so a new function each render does not reopen the menu's listeners
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;

    const close = () => closeRef.current();
    const unregister = openMenu(menuId, close, parentMenuId);

    const onOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) close();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };

    // After the click that opened the menu, so that click does not close it at once
    const timer = setTimeout(() => {
      window.addEventListener('click', onOutside);
      if (closeOnContextMenu) window.addEventListener('contextmenu', onOutside);
      window.addEventListener('keydown', onKey);
    }, 0);

    return () => {
      clearTimeout(timer);
      window.removeEventListener('click', onOutside);
      window.removeEventListener('contextmenu', onOutside);
      window.removeEventListener('keydown', onKey);
      unregister();
    };
  }, [isOpen, menuId, menuRef, closeOnContextMenu, parentMenuId]);
}
