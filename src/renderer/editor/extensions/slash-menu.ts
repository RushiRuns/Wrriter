import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import {
  SLASH_MENU_ITEMS,
  filterSlashItems,
  type FilterResult
} from './slash-menu-items';

export interface SlashMenuState {
  readonly isOpen: boolean;
  readonly query: string;
  readonly filterResult: FilterResult;
  readonly selectedIndex: number;
  readonly linePos: number;
  readonly coords: {
    readonly top: number;
    readonly bottom: number;
    readonly left: number;
    readonly flipAbove: boolean;
  } | null;
}

export const slashMenuPluginKey = new PluginKey<SlashMenuState>('slashMenu');

/** The list inside the menu is capped at this height and scrolls (see .sml in components.css) */
export const SLASH_MENU_MAX_LIST_HEIGHT = 388;

// Sizes of the parts of the menu as the stylesheet draws them, used to know how tall it will be
// before it is on screen: padding of the list, a group title, an item, and the key hints below.
const LIST_PADDING = 16;
const GROUP_TITLE_HEIGHT = 28;
const ITEM_HEIGHT = 44;
const FOOTER_HEIGHT = 35;
/** The room left between the caret line and the menu */
const MENU_GAP = 8;

/** How tall the menu is with this many items in this many groups */
export function estimateSlashMenuHeight(itemCount: number, groupCount: number): number {
  const list = LIST_PADDING + groupCount * GROUP_TITLE_HEIGHT + itemCount * ITEM_HEIGHT;
  return Math.min(list, SLASH_MENU_MAX_LIST_HEIGHT) + FOOTER_HEIGHT;
}

/**
 * Whether the menu goes above the caret line. It does only when it does not fit below and there is
 * more room above than below, so it never moves to the smaller side.
 */
export function shouldFlipAbove(input: {
  caretTop: number;
  caretBottom: number;
  viewportHeight: number;
  menuHeight: number;
}): boolean {
  const roomBelow = input.viewportHeight - input.caretBottom;
  const roomAbove = input.caretTop;
  return roomBelow < input.menuHeight + MENU_GAP && roomAbove > roomBelow;
}

/** Moves the selection to an item (used when the mouse moves over it). A no-op for the same or a missing item. */
export function setSlashMenuSelection(
  view: { state: EditorState; dispatch: (tr: Transaction) => void },
  index: number
): void {
  const menu = slashMenuPluginKey.getState(view.state);
  if (!menu || !menu.isOpen) return;
  if (index < 0 || index >= menu.filterResult.items.length || index === menu.selectedIndex) return;
  view.dispatch(view.state.tr.setMeta(slashMenuPluginKey, { selectedIndex: index }));
}

export interface SlashMenuOptions {
  onStateChange?: ((state: SlashMenuState | null) => void) | undefined;
  /** The path of the note being edited, for items that save a file next to it (Image) */
  getActiveNotePath?: (() => string) | undefined;
  /** A short message for the user when an item could not do its job */
  onNotice?: ((message: string) => void) | undefined;
}

export const SlashMenuExtension = Extension.create<SlashMenuOptions>({
  name: 'slashMenu',

  addOptions() {
    return {
      onStateChange: undefined,
      getActiveNotePath: undefined,
      onNotice: undefined
    };
  },

  // The items' actions only receive the editor, so what they need from the window is kept here
  addStorage() {
    return {
      getActiveNotePath: this.options.getActiveNotePath,
      onNotice: this.options.onNotice
    };
  },

  addProseMirrorPlugins() {
    let selectedIndex = 0;
    const options = this.options;
    const editor = this.editor;

    return [
      new Plugin({
        key: slashMenuPluginKey,

        state: {
          init(): SlashMenuState {
            return {
              isOpen: false,
              query: '',
              filterResult: filterSlashItems(SLASH_MENU_ITEMS, ''),
              selectedIndex: 0,
              linePos: 0,
              coords: null
            };
          },

          apply(tr, prevState): SlashMenuState {
            const meta = tr.getMeta(slashMenuPluginKey);
            if (meta) {
              return { ...prevState, ...meta };
            }

            // If document or selection changed, check if caret is on a slash line
            const { selection } = tr;
            if (!selection.empty) {
              return {
                isOpen: false,
                query: '',
                filterResult: filterSlashItems(SLASH_MENU_ITEMS, ''),
                selectedIndex: 0,
                linePos: 0,
                coords: null
              };
            }

            const $from = selection.$from;
            const parent = $from.parent;

            // Only trigger in paragraphs
            if (parent.type.name !== 'paragraph') {
              return {
                isOpen: false,
                query: '',
                filterResult: filterSlashItems(SLASH_MENU_ITEMS, ''),
                selectedIndex: 0,
                linePos: 0,
                coords: null
              };
            }

            const text = parent.textContent;
            // Check if paragraph starts with '/'
            if (text.startsWith('/')) {
              const query = text.slice(1);
              const filterResult = filterSlashItems(SLASH_MENU_ITEMS, query);
              const itemsCount = filterResult.items.length;
              const newIndex = itemsCount === 0 ? 0 : Math.min(prevState.selectedIndex, itemsCount - 1);

              return {
                isOpen: true,
                query,
                filterResult,
                selectedIndex: newIndex,
                linePos: $from.start(),
                coords: prevState.coords
              };
            }

            return {
              isOpen: false,
              query: '',
              filterResult: filterSlashItems(SLASH_MENU_ITEMS, ''),
              selectedIndex: 0,
              linePos: 0,
              coords: null
            };
          }
        },

        props: {
          handleKeyDown(view, event) {
            const pluginState = slashMenuPluginKey.getState(view.state);
            if (!pluginState || !pluginState.isOpen) {
              return false;
            }

            const items = pluginState.filterResult.items;
            const itemsCount = items.length;

            if (event.key === 'ArrowDown') {
              event.preventDefault();
              if (itemsCount === 0) return true;
              selectedIndex = (pluginState.selectedIndex + 1) % itemsCount;
              view.dispatch(view.state.tr.setMeta(slashMenuPluginKey, { selectedIndex }));
              return true;
            }

            if (event.key === 'ArrowUp') {
              event.preventDefault();
              if (itemsCount === 0) return true;
              selectedIndex = (pluginState.selectedIndex - 1 + itemsCount) % itemsCount;
              view.dispatch(view.state.tr.setMeta(slashMenuPluginKey, { selectedIndex }));
              return true;
            }

            if (event.key === 'Enter' || event.key === 'Tab') {
              event.preventDefault();

              if (itemsCount === 0) {
                // "Nothing matching that": Enter makes a normal new line
                const { state } = view;
                const $from = state.selection.$from;
                const start = $from.start();
                const end = $from.end();
                const pNode = state.schema.nodes['paragraph'];
                if (pNode) {
                  const tr = state.tr.delete(start, end).insert(start, pNode.create());
                  view.dispatch(tr);
                }
                return true;
              }

              const chosen = items[pluginState.selectedIndex];
              if (chosen) {
                // Remove the slash and query text
                const { state } = view;
                const $from = state.selection.$from;
                const start = $from.start();
                const end = $from.end();
                const tr = state.tr.delete(start, end);
                view.dispatch(tr);

                // Execute block insertion
                const editorInstance = editor ?? (view as any).editor;
                if (editorInstance) {
                  chosen.action(editorInstance);
                }
              }
              return true;
            }

            if (event.key === 'Escape') {
              event.preventDefault();
              view.dispatch(view.state.tr.setMeta(slashMenuPluginKey, { isOpen: false }));
              return true;
            }

            if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
              // Close menu on cursor navigation keys
              view.dispatch(view.state.tr.setMeta(slashMenuPluginKey, { isOpen: false }));
              return false;
            }

            return false;
          }
        },

        view() {
          return {
            update(view) {
              const state = slashMenuPluginKey.getState(view.state);
              if (!state || !state.isOpen) {
                options.onStateChange?.(null);
                return;
              }

              // Calculate DOM coordinates for positioning
              try {
                const pos = view.state.selection.$from.pos;
                const coords = view.coordsAtPos(pos);
                const flipAbove = shouldFlipAbove({
                  caretTop: coords.top,
                  caretBottom: coords.bottom,
                  viewportHeight: window.innerHeight,
                  menuHeight: estimateSlashMenuHeight(
                    state.filterResult.items.length,
                    state.filterResult.activeGroups.length
                  )
                });

                const updatedCoords = {
                  top: coords.top,
                  bottom: coords.bottom,
                  left: coords.left,
                  flipAbove
                };

                options.onStateChange?.({
                  ...state,
                  coords: updatedCoords
                });
              } catch {
                options.onStateChange?.(state);
              }
            }
          };
        }
      })
    ];
  }
});
