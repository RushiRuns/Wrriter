import { Extension } from '@tiptap/core';
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

export interface FloatingToolbarState {
  readonly isVisible: boolean;
  readonly coords: {
    readonly top: number;
    readonly left: number;
  } | null;
  readonly isBold: boolean;
  readonly isItalic: boolean;
  readonly isStrike: boolean;
  readonly isCode: boolean;
  readonly isLink: boolean;
  readonly currentBlockType: string;
  readonly currentListType: string;
}

export const floatingToolbarPluginKey = new PluginKey<FloatingToolbarState>('floatingToolbar');

/** Width of the toolbar pill, used to keep it inside the pane */
const TOOLBAR_WIDTH = 320;
/** Space kept between the toolbar and the edge of the editor pane */
const PANE_MARGIN = 16;
/** The pill sits 12 px above the selection and is about 36 px tall */
const ABOVE_SELECTION = 48;

/**
 * Where the toolbar goes for the current selection: centred above it, and inside the editor
 * pane (the scrolling note area), so it never covers the notes list or the window toolbar.
 * Positions are viewport positions, as the toolbar is drawn fixed.
 */
function placeToolbar(view: EditorView): { top: number; left: number } {
  const pane = view.dom.closest?.('.edscroll');
  const win = view.dom.ownerDocument?.defaultView;
  const bounds = pane
    ? pane.getBoundingClientRect()
    : { left: 0, right: win?.innerWidth ?? 1280, top: 0, bottom: win?.innerHeight ?? 800 };

  const { from, to } = view.state.selection;
  const startCoords = view.coordsAtPos(from);
  const endCoords = view.coordsAtPos(to);

  const centerX = (startCoords.left + endCoords.right) / 2;
  const topY = Math.min(startCoords.top, endCoords.top) - ABOVE_SELECTION;

  return {
    top: Math.max(bounds.top + PANE_MARGIN, topY),
    left: Math.max(
      bounds.left + PANE_MARGIN,
      Math.min(centerX - TOOLBAR_WIDTH / 2, bounds.right - TOOLBAR_WIDTH - PANE_MARGIN)
    )
  };
}

export interface FloatingToolbarOptions {
  onStateChange?: ((state: FloatingToolbarState | null) => void) | undefined;
}

export const FloatingToolbarExtension = Extension.create<FloatingToolbarOptions>({
  name: 'floatingToolbar',

  addOptions() {
    return {
      onStateChange: undefined
    };
  },

  addProseMirrorPlugins() {
    const options = this.options;

    return [
      new Plugin({
        key: floatingToolbarPluginKey,

        state: {
          init(): FloatingToolbarState {
            return {
              isVisible: false,
              coords: null,
              isBold: false,
              isItalic: false,
              isStrike: false,
              isCode: false,
              isLink: false,
              currentBlockType: 'paragraph',
              currentListType: 'none'
            };
          },

          apply(tr, prevState): FloatingToolbarState {
            const meta = tr.getMeta(floatingToolbarPluginKey);
            if (meta) {
              return { ...prevState, ...meta };
            }

            const { selection } = tr;
            // A picture or attached file holds no text, so there is nothing for the buttons to change
            const pickedBlock =
              selection instanceof NodeSelection && ['image', 'fileChip'].includes(selection.node.type.name);
            if (selection.empty || pickedBlock) {
              return {
                ...prevState,
                isVisible: false,
                coords: null
              };
            }

            // Determine active formatting marks
            const state = tr.doc ? tr : null;
            let isBold = false;
            let isItalic = false;
            let isStrike = false;
            let isCode = false;
            let isLink = false;

            if (state) {
              const { from, to } = selection;
              tr.doc.nodesBetween(from, to, (node) => {
                if (node.isText) {
                  node.marks.forEach((mark) => {
                    if (mark.type.name === 'bold') isBold = true;
                    if (mark.type.name === 'italic') isItalic = true;
                    if (mark.type.name === 'strike') isStrike = true;
                    if (mark.type.name === 'code') isCode = true;
                    // The web link mark is named webLink (extensions/links.ts)
                    if (mark.type.name === 'webLink') isLink = true;
                  });
                }
              });
            }

            // Block type
            const parent = selection.$from.parent;
            let currentBlockType = 'paragraph';
            if (parent.type.name === 'heading') {
              currentBlockType = `h${parent.attrs['level'] ?? 1}`;
            } else if (parent.type.name === 'codeBlock') {
              currentBlockType = 'codeBlock';
            } else {
              // A quote holds paragraphs, so it is around the text, not the text's own block
              for (let d = selection.$from.depth - 1; d > 0; d--) {
                if (selection.$from.node(d).type.name === 'blockquote') currentBlockType = 'blockquote';
              }
            }

            // List type
            let currentListType = 'none';
            for (let d = selection.$from.depth; d > 0; d--) {
              const node = selection.$from.node(d);
              if (node.type.name === 'bulletList') {
                currentListType = 'bulletList';
                break;
              } else if (node.type.name === 'orderedList') {
                currentListType = 'orderedList';
                break;
              } else if (node.type.name === 'taskList') {
                currentListType = 'taskList';
                break;
              }
            }

            return {
              isVisible: true,
              coords: prevState.coords, // Kept stable; updated via view update
              isBold,
              isItalic,
              isStrike,
              isCode,
              isLink,
              currentBlockType,
              currentListType
            };
          }
        },

        view() {
          // Where the toolbar was placed when the selection appeared. It never follows the
          // selection after that (UI hand-off section 8).
          let anchored: { top: number; left: number } | null = null;
          let range: { from: number; to: number } | null = null;
          return {
            update(view) {
              const state = floatingToolbarPluginKey.getState(view.state);
              if (!state || !state.isVisible || view.state.selection.empty) {
                anchored = null;
                range = null;
                options.onStateChange?.(null);
                return;
              }
              // A selection that shares nothing with the last one is a new one, placed afresh
              const { from, to } = view.state.selection;
              if (range && (to < range.from || from > range.to)) anchored = null;
              range = { from, to };
              if (!anchored) {
                try {
                  anchored = placeToolbar(view);
                } catch {
                  // Shown without a place for now; placed at the next update
                }
              }
              options.onStateChange?.(anchored ? { ...state, coords: anchored } : state);
            }
          };
        }
      })
    ];
  }
});
