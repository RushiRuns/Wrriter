import React, { useState, useEffect, useRef } from 'react';
import type { Editor } from '@tiptap/core';
import type { FloatingToolbarState } from '../editor/extensions/floating-toolbar';
import {
  ChevronDownIcon,
  BulletListIcon,
  LinkIcon,
  MoreFloatingIcon
} from './icons';
import { applyColourCommand } from '../editor/colour-commands';
import { linkChange } from '../editor/link-edit';
import { HIGHLIGHT_NAMES, TEXT_COLOUR_NAMES } from '../palette/editor-commands';

/** Longer than the slowest fade (slow-motion mode), so the toolbar never stays on screen by mistake */
const FADE_OUT_FALLBACK_MS = 600;

/** The headings the "Block type" menu offers */
const HEADING_LEVELS = [1, 2, 3, 4, 5] as const;

/**
 * Whether a menu of the toolbar has to open above it: there is not room for it below, and there is
 * above. The sizes are in window pixels; the gap is the space around the menu.
 */
export function opensAbove(menuHeight: number, button: { top: number; bottom: number }, windowHeight: number): boolean {
  const needed = menuHeight + 12;
  return button.bottom + needed > windowHeight && button.top >= needed;
}

// The height is read from the layout, so the opening animation does not change it
const placeMenu = (menu: HTMLDivElement | null): void => {
  const holder = menu?.parentElement;
  if (menu && holder) menu.classList.toggle('above', opensAbove(menu.offsetHeight, holder.getBoundingClientRect(), window.innerHeight));
};

export interface FloatingToolbarProps {
  editor: Editor | null;
  toolbarState: FloatingToolbarState | null;
  onClose: () => void;
}

export const FloatingToolbar: React.FC<FloatingToolbarProps> = ({
  editor,
  toolbarState,
  onClose
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [activeDropdown, setActiveDropdown] = useState<'block' | 'list' | 'link' | 'more' | null>(null);
  const [linkInput, setLinkInput] = useState('');

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setActiveDropdown(null);
      }
    };

    window.addEventListener('mousedown', handleOutsideClick);
    return () => window.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  // The toolbar fades out when the selection clears: the last state is kept on screen with the
  // "leaving" class until the fade ends (or a new selection brings it back)
  const showing = Boolean(toolbarState && toolbarState.isVisible && toolbarState.coords);
  const lastShownRef = useRef<FloatingToolbarState | null>(null);
  const [, setFadeDone] = useState(0);
  if (showing) lastShownRef.current = toolbarState;

  const finishFade = () => {
    lastShownRef.current = null;
    setFadeDone((n) => n + 1);
  };

  useEffect(() => {
    if (showing || !lastShownRef.current) return;
    // The animation end normally finishes the fade; this covers a fade that never runs (reduced motion)
    const timer = window.setTimeout(finishFade, FADE_OUT_FALLBACK_MS);
    return () => window.clearTimeout(timer);
  }, [showing]);

  const shownState = showing ? toolbarState : lastShownRef.current;
  const leaving = !showing && shownState !== null;

  if (!shownState || !shownState.coords || !editor) {
    return null;
  }

  const { coords, isBold, isItalic, isStrike, isCode, isLink, currentBlockType, currentListType } = shownState;

  const getBlockTypeLabel = () => {
    switch (currentBlockType) {
      case 'h1':
        return 'Heading 1';
      case 'h2':
        return 'Heading 2';
      case 'h3':
        return 'Heading 3';
      case 'h4':
        return 'Heading 4';
      case 'h5':
        return 'Heading 5';
      case 'h6':
        return 'Heading 6';
      case 'blockquote':
        return 'Quote';
      case 'codeBlock':
        return 'Code';
      default:
        return 'Text';
    }
  };

  const handleSetBlockType = (type: string) => {
    setActiveDropdown(null);
    if (!editor) return;

    const chain = editor.chain().focus();
    const level = HEADING_LEVELS.find((n) => type === `h${n}`);
    if (type === 'paragraph') {
      chain.setParagraph().run();
    } else if (level !== undefined) {
      chain.setHeading({ level }).run();
    } else if (type === 'blockquote') {
      chain.toggleBlockquote().run();
    } else if (type === 'codeBlock') {
      chain.toggleCodeBlock().run();
    }
  };

  const handleSetListType = (type: string) => {
    setActiveDropdown(null);
    if (!editor) return;

    const chain = editor.chain().focus();
    if (type === 'bulletList') {
      chain.toggleBulletList().run();
    } else if (type === 'orderedList') {
      chain.toggleOrderedList().run();
    } else if (type === 'taskList') {
      chain.toggleTaskList().run();
    } else if (type === 'none') {
      if (currentListType === 'bulletList') chain.toggleBulletList().run();
      else if (currentListType === 'orderedList') chain.toggleOrderedList().run();
      else if (currentListType === 'taskList') chain.toggleTaskList().run();
    }
  };

  const handleToggleBold = () => {
    editor.chain().focus().toggleBold().run();
  };

  const handleToggleItalic = () => {
    editor.chain().focus().toggleItalic().run();
  };

  const handleToggleStrike = () => {
    editor.chain().focus().toggleStrike().run();
  };

  const handleToggleLink = () => {
    if (activeDropdown === 'link') {
      setActiveDropdown(null);
    } else {
      const currentHref = editor ? (editor.getAttributes('webLink')?.href || '') : '';
      setLinkInput(currentHref);
      setActiveDropdown('link');
    }
  };

  const handleApplyLink = () => {
    if (editor) {
      const tr = linkChange(editor.state, linkInput);
      if (tr) editor.view.dispatch(tr);
      editor.commands.focus();
    }
    setActiveDropdown(null);
  };

  const handleRemoveLink = () => {
    if (editor) {
      editor.chain().focus().unsetLink().run();
    }
    setActiveDropdown(null);
  };

  const handleToggleCode = () => {
    setActiveDropdown(null);
    editor.chain().focus().toggleCode().run();
  };

  const handleClearFormatting = () => {
    setActiveDropdown(null);
    editor.chain().focus().unsetAllMarks().clearNodes().run();
  };

  const handleColour = (id: string) => {
    setActiveDropdown(null);
    applyColourCommand(editor, id);
  };

  const colourRow = (label: string, command: 'highlight' | 'text-colour', names: readonly string[]) => {
    const mark = command === 'highlight' ? 'highlight' : 'textColor';
    return (
      <div className="ftb-colours" role="group" aria-label={label}>
        <span className="ftb-colours-name">{label}</span>
        <div className="ftb-swatches">
          {names.map((name, i) => (
            <button
              key={name}
              type="button"
              className={`ftb-swatch ${command}-${i + 1}`}
              title={`${label}: ${name}`}
              aria-label={`${label} ${name}`}
              aria-pressed={editor.isActive(mark, { color: i + 1 })}
              onClick={() => handleColour(`wrriter:${command}-${i + 1}`)}
            >
              {command === 'text-colour' ? 'A' : ''}
            </button>
          ))}
          <button
            type="button"
            className="ftb-swatch none"
            title={`No ${label.toLowerCase()}`}
            aria-label={`No ${label.toLowerCase()}`}
            onClick={() => handleColour(`wrriter:${command}-none`)}
          />
        </div>
      </div>
    );
  };

  return (
    <div
      ref={containerRef}
      className={leaving ? 'ftb leaving' : 'ftb'}
      onAnimationEnd={leaving ? finishFade : undefined}
      style={{
        position: 'fixed',
        top: coords.top,
        left: coords.left,
        zIndex: 1000
      }}
      role="toolbar"
      aria-label="Format selection"
      onClick={(e) => e.stopPropagation()}
    >
      {/* 1. Block type dropdown */}
      <div style={{ position: 'relative' }}>
        <button
          type="button"
          className="ftb-btn"
          onClick={() => setActiveDropdown(activeDropdown === 'block' ? null : 'block')}
          title="Block type"
        >
          <span>{getBlockTypeLabel()}</span>
          <ChevronDownIcon />
        </button>

        {activeDropdown === 'block' && (
          <div ref={placeMenu} className="ftb-dropdown" style={{ minWidth: 130 }}>
            <button type="button" className={`ftb-dd-item ${currentBlockType === 'paragraph' ? 'active' : ''}`} onClick={() => handleSetBlockType('paragraph')}>
              Text
            </button>
            {HEADING_LEVELS.map((n) => (
              <button key={n} type="button" className={`ftb-dd-item ${currentBlockType === `h${n}` ? 'active' : ''}`} onClick={() => handleSetBlockType(`h${n}`)}>
                Heading {n}
              </button>
            ))}
            <button type="button" className={`ftb-dd-item ${currentBlockType === 'blockquote' ? 'active' : ''}`} onClick={() => handleSetBlockType('blockquote')}>
              Quote
            </button>
            <button type="button" className={`ftb-dd-item ${currentBlockType === 'codeBlock' ? 'active' : ''}`} onClick={() => handleSetBlockType('codeBlock')}>
              Code
            </button>
          </div>
        )}
      </div>

      {/* 2. List type dropdown */}
      <div style={{ position: 'relative' }}>
        <button
          type="button"
          className={`ftb-btn ${currentListType !== 'none' ? 'active' : ''}`}
          onClick={() => setActiveDropdown(activeDropdown === 'list' ? null : 'list')}
          title="List format"
        >
          <BulletListIcon />
          <ChevronDownIcon />
        </button>

        {activeDropdown === 'list' && (
          <div ref={placeMenu} className="ftb-dropdown" style={{ minWidth: 140 }}>
            <button type="button" className={`ftb-dd-item ${currentListType === 'none' ? 'active' : ''}`} onClick={() => handleSetListType('none')}>
              None
            </button>
            <button type="button" className={`ftb-dd-item ${currentListType === 'bulletList' ? 'active' : ''}`} onClick={() => handleSetListType('bulletList')}>
              Bullet list
            </button>
            <button type="button" className={`ftb-dd-item ${currentListType === 'orderedList' ? 'active' : ''}`} onClick={() => handleSetListType('orderedList')}>
              Numbered list
            </button>
            <button type="button" className={`ftb-dd-item ${currentListType === 'taskList' ? 'active' : ''}`} onClick={() => handleSetListType('taskList')}>
              Task list
            </button>
          </div>
        )}
      </div>

      <div className="ftb-div" />

      {/* 4. Bold */}
      <button
        type="button"
        className={`ftb-btn ${isBold ? 'active' : ''}`}
        onClick={handleToggleBold}
        title="Bold (Ctrl+B)"
        style={{ fontWeight: 'var(--fw-bold)' }}
      >
        B
      </button>

      {/* 5. Italic */}
      <button
        type="button"
        className={`ftb-btn ${isItalic ? 'active' : ''}`}
        onClick={handleToggleItalic}
        title="Italic (Ctrl+I)"
        style={{ fontStyle: 'italic' }}
      >
        I
      </button>

      {/* 6. Strikethrough */}
      <button
        type="button"
        className={`ftb-btn ${isStrike ? 'active' : ''}`}
        onClick={handleToggleStrike}
        title="Strikethrough (Ctrl+Shift+X)"
        style={{ textDecoration: 'line-through' }}
      >
        S
      </button>

      {/* 7. Link */}
      <div style={{ position: 'relative' }}>
        <button
          type="button"
          className={`ftb-btn ${isLink ? 'active' : ''}`}
          onClick={handleToggleLink}
          title="Link (Ctrl+K)"
        >
          <LinkIcon />
        </button>

        {activeDropdown === 'link' && (
          <div
            className="ftb-dropdown"
            style={{ minWidth: 260, right: 0, left: 'auto', padding: '6px 8px' }}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleApplyLink();
              }}
              style={{ display: 'flex', gap: 6, alignItems: 'center' }}
            >
              <input
                autoFocus
                type="text"
                className="find-input"
                style={{
                  flex: 1,
                  height: 28,
                  padding: '0 8px',
                  borderRadius: 'var(--r-s)',
                  border: '1px solid var(--line)',
                  background: 'var(--bg)',
                  color: 'var(--tx)',
                  fontSize: 'var(--fs-small)'
                }}
                placeholder="Enter link URL..."
                value={linkInput}
                onChange={(e) => setLinkInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setActiveDropdown(null);
                  }
                }}
              />
              <button
                type="submit"
                className="fb"
                style={{
                  height: 28,
                  padding: '0 10px',
                  background: 'var(--accent)',
                  color: 'var(--accent-fg)',
                  fontSize: 'var(--fs-small)',
                  fontWeight: 500
                }}
              >
                {isLink ? 'Update' : 'Link'}
              </button>
              {isLink && (
                <button
                  type="button"
                  className="fb"
                  style={{
                    height: 28,
                    padding: '0 8px',
                    color: 'var(--dgr)',
                    fontSize: 'var(--fs-small)'
                  }}
                  onClick={handleRemoveLink}
                >
                  Unlink
                </button>
              )}
            </form>
          </div>
        )}
      </div>

      <div className="ftb-div" />

      {/* 9. More */}
      <div style={{ position: 'relative' }}>
        <button
          type="button"
          className="ftb-btn"
          onClick={() => setActiveDropdown(activeDropdown === 'more' ? null : 'more')}
          title="More options"
        >
          <MoreFloatingIcon />
        </button>

        {activeDropdown === 'more' && (
          <div ref={placeMenu} className="ftb-dropdown" style={{ minWidth: 140, right: 0, left: 'auto' }}>
            <button type="button" className={`ftb-dd-item ${isCode ? 'active' : ''}`} onClick={handleToggleCode}>
              Inline code
            </button>
            {colourRow('Highlight', 'highlight', HIGHLIGHT_NAMES)}
            {colourRow('Text colour', 'text-colour', TEXT_COLOUR_NAMES)}
            <button type="button" className="ftb-dd-item" onClick={handleClearFormatting}>
              Clear formatting
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
