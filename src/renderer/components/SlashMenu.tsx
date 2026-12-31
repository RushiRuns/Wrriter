import React, { useEffect, useRef } from 'react';
import type { Editor } from '@tiptap/core';
import {
  closeSlashMenu,
  removeSlashCommand,
  setSlashMenuSelection,
  type SlashMenuState
} from '../editor/extensions/slash-menu';
import type { SlashMenuItem } from '../editor/extensions/slash-menu-items';
import {
  SlashHeadingIcon,
  SlashSubheadingIcon,
  SlashHeading3Icon,
  SlashHeading4Icon,
  SlashHeading5Icon,
  SlashQuoteIcon,
  BulletListIcon,
  SlashNumberedListIcon,
  SlashTaskListIcon,
  SlashTableIcon,
  SlashCodeIcon,
  SlashCalloutIcon,
  CalloutWarnIcon,
  SlashDividerIcon,
  SlashImageIcon
} from './icons';

export interface SlashMenuProps {
  editor: Editor | null;
  menuState: SlashMenuState | null;
  onClose: () => void;
}

export const SlashMenu: React.FC<SlashMenuProps> = ({
  editor,
  menuState,
  onClose
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        // The editor's menu is closed too, or Enter would still run the hidden item
        if (editor) closeSlashMenu(editor.view);
        onClose();
      }
    };

    window.addEventListener('mousedown', handleOutsideClick);
    return () => window.removeEventListener('mousedown', handleOutsideClick);
  }, [editor, onClose]);

  // Keep the selected item in view when the arrow keys move it past the edge of the list
  const selectedIndex = menuState?.isOpen ? menuState.selectedIndex : -1;
  const itemCount = menuState?.filterResult.items.length ?? 0;
  useEffect(() => {
    const container = containerRef.current;
    if (!container || selectedIndex < 0) return;
    if (selectedIndex === 0) {
      // The first item: show the first group title above it too
      const list = container.querySelector<HTMLElement>('.sml');
      if (list) list.scrollTop = 0;
      return;
    }
    container.querySelector<HTMLElement>('.smi.sel')?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex, itemCount]);

  if (!menuState || !menuState.isOpen || !editor) {
    return null;
  }

  const { filterResult, coords } = menuState;
  const { items, activeGroups, hasMatches } = filterResult;

  const handleSelectItem = (item: SlashMenuItem) => {
    if (removeSlashCommand(editor.view)) item.action(editor);
    onClose();
  };

  const renderIcon = (iconName: string) => {
    switch (iconName) {
      case 'SlashHeadingIcon':
        return <SlashHeadingIcon />;
      case 'SlashSubheadingIcon':
        return <SlashSubheadingIcon />;
      case 'SlashHeading3Icon':
        return <SlashHeading3Icon />;
      case 'SlashHeading4Icon':
        return <SlashHeading4Icon />;
      case 'SlashHeading5Icon':
        return <SlashHeading5Icon />;
      case 'SlashQuoteIcon':
        return <SlashQuoteIcon />;
      case 'BulletListIcon':
        return <BulletListIcon />;
      case 'SlashNumberedListIcon':
        return <SlashNumberedListIcon />;
      case 'SlashTaskListIcon':
        return <SlashTaskListIcon />;
      case 'SlashTableIcon':
        return <SlashTableIcon />;
      case 'SlashCodeIcon':
        return <SlashCodeIcon />;
      case 'SlashCalloutIcon':
        return <SlashCalloutIcon />;
      case 'CalloutWarnIcon':
        return <CalloutWarnIcon />;
      case 'SlashDividerIcon':
        return <SlashDividerIcon />;
      case 'SlashImageIcon':
        return <SlashImageIcon />;
      default:
        return <SlashHeadingIcon />;
    }
  };

  const flipAbove = coords?.flipAbove ?? false;
  const style: React.CSSProperties = {
    position: 'fixed',
    left: Math.max(16, Math.min(coords?.left ?? 100, window.innerWidth - 360)),
    ...(flipAbove
      ? { bottom: window.innerHeight - (coords?.top ?? 0) + 8 }
      : { top: (coords?.bottom ?? 0) + 8 }),
    zIndex: 1000
  };

  return (
    <div
      ref={containerRef}
      className={`sm ${flipAbove ? 'flip-above' : ''}`}
      style={style}
      role="menu"
      aria-label="Insert blocks"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="sml">
        {!hasMatches ? (
          <div className="smo">Nothing matches that</div>
        ) : (
          activeGroups.map((group) => {
            const groupItems = items.filter((i) => i.group === group);
            if (groupItems.length === 0) return null;

            return (
              <div key={group} className="sm-group">
                <div className="smg">{group}</div>
                {groupItems.map((item) => {
                  const globalIdx = items.indexOf(item);
                  const isSelected = globalIdx === selectedIndex;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`smi ${isSelected ? 'sel' : ''}`}
                      onClick={() => handleSelectItem(item)}
                      // Moving the mouse over an item selects it. This is mouse move and not mouse
                      // enter, so a list that scrolls under a resting pointer (arrow keys) does not
                      // hand the selection to whatever item passes beneath it.
                      onMouseMove={() => setSlashMenuSelection(editor.view, globalIdx)}
                      role="menuitem"
                      aria-selected={isSelected}
                    >
                      <div className="smt">{renderIcon(item.iconName)}</div>
                      <div className="smx">
                        <span className="smn">{item.title}</span>
                        <span className="smd">{item.description}</span>
                      </div>
                      {item.shortcut && <span className="smk">{item.shortcut}</span>}
                    </button>
                  );
                })}
              </div>
            );
          })
        )}
      </div>

      <div className="smf">
        <span>↑↓ to navigate</span>
        <span>↵ to insert</span>
        <span>Esc to close</span>
      </div>
    </div>
  );
};
