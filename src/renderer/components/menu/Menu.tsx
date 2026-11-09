import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { CheckIcon, ChevronRightIcon } from '../icons';
import { useMenuBehaviour } from './useMenuBehaviour';

/**
 * The one Menu (checklist: "one look for every menu, one open at a time, closed by a click outside
 * or a choice"). Menu is the box: it is the only menu open (menu-manager), it closes on Escape and
 * on a click outside, and a choice closes it. MenuItem and MenuDivider are the rows. MenuList draws
 * a list of items from data, with submenus.
 *
 * Where the box sits (fixed at the pointer for a right-click, anchored under a button for a
 * three-dot menu) is the style the caller passes in; the menu does not decide it.
 */

const MenuContext = createContext<{ onClose: () => void }>({ onClose: () => {} });

export interface MenuProps {
  isOpen: boolean;
  onClose: () => void;
  /** Names the menu to the menu manager */
  menuId: string;
  /** Added to the "lmenu" class: "ctx" for a right-click menu, "ed" for the editor menu */
  className?: string;
  style?: React.CSSProperties;
  ariaLabel?: string;
  /** A right-click elsewhere closes it, and a right-click inside it does not open the browser menu */
  closeOnContextMenu?: boolean;
  /** The menu this one opens from: it stays open while this one is */
  parentMenuId?: string | undefined;
  children: React.ReactNode;
}

export const Menu: React.FC<MenuProps> = ({
  isOpen,
  onClose,
  menuId,
  className,
  style,
  ariaLabel,
  closeOnContextMenu = false,
  parentMenuId,
  children
}) => {
  const ref = useRef<HTMLUListElement | null>(null);
  useMenuBehaviour({ isOpen, onClose, menuId, menuRef: ref, closeOnContextMenu, parentMenuId });

  if (!isOpen) return null;

  return (
    <MenuContext.Provider value={{ onClose }}>
      <ul
        ref={ref}
        className={className ? `lmenu ${className}` : 'lmenu'}
        style={style}
        role="menu"
        aria-label={ariaLabel}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={closeOnContextMenu ? (e) => e.stopPropagation() : undefined}
      >
        {children}
      </ul>
    </MenuContext.Provider>
  );
};

export interface MenuItemProps {
  label: string;
  icon?: React.ReactNode;
  shortcut?: string;
  isDanger?: boolean;
  isDisabled?: boolean;
  /** A check mark at the right: on or off. Left out, there is none. */
  checked?: boolean;
  /** Leave the menu open after the choice (a setting that is switched on or off) */
  keepOpen?: boolean;
  onSelect?: () => void;
  style?: React.CSSProperties;
}

/** A row. A choice closes the menu and then runs onSelect. */
export const MenuItem: React.FC<MenuItemProps> = ({
  label,
  icon,
  shortcut,
  isDanger = false,
  isDisabled = false,
  checked,
  keepOpen = false,
  onSelect,
  style
}) => {
  const { onClose } = useContext(MenuContext);
  return (
    <li
      className={`vi ${isDisabled ? 'disabled' : ''}`.trim()}
      role="menuitem"
      aria-disabled={isDisabled || undefined}
      style={{
        cursor: isDisabled ? 'default' : 'pointer',
        color: isDanger ? 'var(--dgr)' : undefined,
        opacity: isDisabled ? 0.5 : undefined,
        ...style
      }}
      onClick={() => {
        if (isDisabled) return;
        if (!keepOpen) onClose();
        onSelect?.();
      }}
    >
      {icon}
      <span className="vn" style={isDanger ? { color: 'var(--dgr)' } : undefined}>
        {label}
      </span>
      {shortcut && (
        <span style={{ marginLeft: 'auto', fontSize: 'var(--fs-small)', color: 'var(--tx3)' }}>{shortcut}</span>
      )}
      {checked !== undefined && (
        <span className={`ck ${checked ? 'on' : ''}`.trim()}>
          <CheckIcon />
        </span>
      )}
    </li>
  );
};

export const MenuDivider: React.FC<{ style?: React.CSSProperties }> = ({ style }) => (
  <li className="vmd" style={{ height: 1, margin: 'var(--s-2) 0', backgroundColor: 'var(--line)', ...style }} />
);

/** An item described as data (the right-click menus build their items this way) */
export interface MenuItemSpec {
  readonly id: string;
  readonly label: string;
  readonly icon?: React.ReactNode;
  readonly shortcut?: string;
  readonly isDanger?: boolean;
  readonly isDisabled?: boolean;
  readonly isDivider?: boolean;
  /** A check mark at the right, on or off. Left out, there is none. */
  readonly checked?: boolean;
  /** The current value, in quiet text at the right (Sort by: Manual) */
  readonly hint?: string;
  readonly onClick?: () => void;
  readonly children?: readonly MenuItemSpec[];
}

const SUBMENU_CLOSE_DELAY_MS = 150;

const listItemStyle = (isDisabled: boolean, isDanger: boolean, extra?: React.CSSProperties): React.CSSProperties => ({
  cursor: isDisabled ? 'default' : 'pointer',
  height: 'var(--ctl)',
  padding: '0 var(--s-2)',
  borderRadius: 'var(--r-s)',
  display: 'flex',
  alignItems: 'center',
  gap: 'var(--s-3)',
  color: isDanger ? 'var(--dgr)' : isDisabled ? 'var(--tx3)' : 'var(--tx)',
  opacity: isDisabled ? 0.5 : 1,
  ...extra
});

/** The rows of a menu drawn from data, with a flyout for an item that has children */
export const MenuList: React.FC<{
  items: readonly MenuItemSpec[];
  /** Which side a flyout opens on: beside the row when it fits (auto), or always to the left */
  flyout?: 'auto' | 'left';
}> = ({ items, flyout = 'auto' }) => {
  const { onClose } = useContext(MenuContext);
  const [activeSubmenuId, setActiveSubmenuId] = useState<string | null>(null);
  const [placement, setPlacement] = useState<{ id: string; openLeft: boolean; openUp: boolean } | null>(null);
  const closeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (closeTimeoutRef.current) clearTimeout(closeTimeoutRef.current);
    },
    []
  );

  const winWidth = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const winHeight = typeof window !== 'undefined' ? window.innerHeight : 800;

  const cancelClose = () => {
    if (closeTimeoutRef.current) {
      clearTimeout(closeTimeoutRef.current);
      closeTimeoutRef.current = null;
    }
  };
  const closeSoon = () => {
    closeTimeoutRef.current = setTimeout(() => setActiveSubmenuId(null), SUBMENU_CLOSE_DELAY_MS);
  };

  const openSubmenu = (item: MenuItemSpec, row: HTMLElement) => {
    const rect = row.getBoundingClientRect();
    const subHeight = (item.children?.length ?? 0) * 36 + 16;
    setPlacement({
      id: item.id,
      openLeft: flyout === 'left' || rect.right + 210 > winWidth,
      openUp: rect.top + subHeight > winHeight
    });
    setActiveSubmenuId(item.id);
  };

  return (
    <>
      {items.map((item, idx) => {
        if (item.isDivider) return <MenuDivider key={`div-${idx}`} />;

        const isDanger = item.isDanger ?? false;
        const isDisabled = item.isDisabled ?? false;
        const hasChildren = Boolean(item.children && item.children.length > 0);
        const isSubmenuOpen = activeSubmenuId === item.id;

        return (
          <li
            key={item.id}
            className={`vi ${isDisabled ? 'disabled' : ''}`}
            role="menuitem"
            aria-disabled={isDisabled}
            aria-haspopup={hasChildren ? 'menu' : undefined}
            aria-expanded={hasChildren ? isSubmenuOpen : undefined}
            style={listItemStyle(isDisabled, isDanger, {
              position: 'relative',
              // .vi clips its content, which cut the flyout off: it hung outside the row and was never seen
              overflow: 'visible',
              backgroundColor: isSubmenuOpen ? 'var(--line)' : undefined
            })}
            onMouseEnter={(e) => {
              cancelClose();
              if (hasChildren) openSubmenu(item, e.currentTarget);
              else setActiveSubmenuId(null);
            }}
            onMouseLeave={() => {
              if (hasChildren) closeSoon();
            }}
            onClick={(e) => {
              if (isDisabled) return;
              if (hasChildren) {
                // A click opens the flyout and keeps it open. It used to close an open flyout, and the
                // pointer has already opened it by hovering, so a click looked like it did nothing.
                e.stopPropagation();
                openSubmenu(item, e.currentTarget);
              } else {
                onClose();
                item.onClick?.();
              }
            }}
          >
            {item.icon && <span style={{ display: 'inline-flex', alignItems: 'center' }}>{item.icon}</span>}
            <span className="vn" style={{ color: isDanger ? 'var(--dgr)' : undefined }}>
              {item.label}
            </span>
            {item.shortcut && (
              <span style={{ marginLeft: 'auto', fontSize: 'var(--fs-small)', color: 'var(--tx3)' }}>
                {item.shortcut}
              </span>
            )}
            {item.hint && (
              <span style={{ marginLeft: 'auto', fontSize: 'var(--fs-small)', color: 'var(--tx3)' }}>{item.hint}</span>
            )}
            {hasChildren && (
              <ChevronRightIcon
                style={{ marginLeft: item.hint ? 0 : 'auto', width: 12, height: 12, opacity: 0.6 }}
              />
            )}
            {item.checked !== undefined && (
              <span className={`ck ${item.checked ? 'on' : ''}`.trim()} style={{ marginLeft: 'auto' }}>
                <CheckIcon />
              </span>
            )}

            {hasChildren && isSubmenuOpen && (
              <ul
                className="lmenu ctx"
                role="menu"
                aria-label={item.label}
                style={{
                  position: 'absolute',
                  top: placement?.openUp ? 'auto' : 0,
                  bottom: placement?.openUp ? 0 : 'auto',
                  left: placement?.openLeft ? 'auto' : 'calc(100% + 4px)',
                  right: placement?.openLeft ? 'calc(100% + 4px)' : 'auto',
                  minWidth: 180,
                  maxWidth: 260,
                  maxHeight: 'min(360px, calc(100vh - 32px))',
                  overflowY: 'auto',
                  zIndex: 1001,
                  listStyle: 'none',
                  margin: 0,
                  padding: 'var(--s-2)',
                  borderRadius: 'var(--r-l)',
                  background: 'var(--pop)',
                  boxShadow: '0 0 0 1px var(--line), var(--shadow)'
                }}
                onMouseEnter={cancelClose}
                onMouseLeave={closeSoon}
                onClick={(e) => e.stopPropagation()}
              >
                {item.children!.map((child, cIdx) => {
                  if (child.isDivider) return <MenuDivider key={`sub-div-${cIdx}`} />;
                  const childDisabled = child.isDisabled ?? false;
                  const childDanger = child.isDanger ?? false;
                  return (
                    <li
                      key={child.id}
                      className={`vi ${childDisabled ? 'disabled' : ''}`}
                      role="menuitem"
                      aria-disabled={childDisabled}
                      style={listItemStyle(childDisabled, childDanger, {
                        whiteSpace: 'nowrap',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis'
                      })}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (childDisabled) return;
                        onClose();
                        child.onClick?.();
                      }}
                    >
                      {child.icon && <span style={{ display: 'inline-flex', alignItems: 'center' }}>{child.icon}</span>}
                      <span
                        className="vn"
                        style={{
                          color: childDanger ? 'var(--dgr)' : undefined,
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap'
                        }}
                      >
                        {child.label}
                      </span>
                      {child.checked !== undefined && (
                        <span className={`ck ${child.checked ? 'on' : ''}`.trim()} style={{ marginLeft: 'auto' }}>
                          <CheckIcon />
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </li>
        );
      })}
    </>
  );
};
