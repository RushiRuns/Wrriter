import { Extension, type Editor } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { ReplaceStep } from '@tiptap/pm/transform';
import { isHistoryTransaction } from '@tiptap/pm/history';
import type { EditorView } from '@tiptap/pm/view';
import {
  SLASH_MENU_ITEMS,
  filterSlashItems,
  slashItemsAt,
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

/** Where the menu goes: at the caret line, above it when it does not fit below */
export function slashMenuCoords(
  view: Pick<EditorView, 'state' | 'coordsAtPos'>,
  filterResult: FilterResult,
  viewportHeight: number
): NonNullable<SlashMenuState['coords']> {
  const { top, bottom, left } = view.coordsAtPos(view.state.selection.$from.pos);
  const flipAbove = shouldFlipAbove({
    caretTop: top,
    caretBottom: bottom,
    viewportHeight,
    menuHeight: estimateSlashMenuHeight(filterResult.items.length, filterResult.activeGroups.length)
  });
  return { top, bottom, left, flipAbove };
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

/** Closes the menu and leaves the text as it is */
export function closeSlashMenu(view: { state: EditorState; dispatch: (tr: Transaction) => void }): void {
  if (!slashMenuPluginKey.getState(view.state)?.isOpen) return;
  view.dispatch(view.state.tr.setMeta(slashMenuPluginKey, { isOpen: false }));
}

/**
 * Removes the command (the "/" and what was typed after it, up to the caret) before an item is run.
 * Text after the caret is not part of the command and stays. False when the menu is not open.
 */
export function removeSlashCommand(view: { state: EditorState; dispatch: (tr: Transaction) => void }): boolean {
  const menu = slashMenuPluginKey.getState(view.state);
  if (!menu || !menu.isOpen) return false;
  view.dispatch(view.state.tr.delete(menu.linePos, view.state.selection.from));
  return true;
}

function closedState(): SlashMenuState {
  return {
    isOpen: false,
    query: '',
    filterResult: filterSlashItems(SLASH_MENU_ITEMS, ''),
    selectedIndex: 0,
    linePos: 0,
    coords: null
  };
}

/** The command the caret is in: a paragraph that starts with "/", and what is between it and the caret */
function commandAt(selection: EditorState['selection']): { query: string; linePos: number } | null {
  if (!selection.empty) return null;
  const { $from } = selection;
  if ($from.parent.type.name !== 'paragraph' || $from.parentOffset < 1) return null;
  const typed = $from.parent.textBetween(0, $from.parentOffset);
  // "/ " is a slash in a sentence, not a command
  if (!typed.startsWith('/') || /^\/\s/.test(typed)) return null;
  return { query: typed.slice(1), linePos: $from.start() };
}

/** Whether this change is the user typing the "/" that starts a command (not a paste, drop or undo) */
function isTypedSlash(tr: Transaction, linePos: number): boolean {
  if (!tr.docChanged || tr.getMeta('uiEvent') || isHistoryTransaction(tr)) return false;
  const step = tr.steps[tr.steps.length - 1];
  return (
    step instanceof ReplaceStep &&
    step.from === linePos &&
    step.slice.content.textBetween(0, step.slice.content.size) === '/'
  );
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
            return closedState();
          },

          apply(tr, prevState, oldState): SlashMenuState {
            const meta = tr.getMeta(slashMenuPluginKey);
            if (meta) {
              return { ...prevState, ...meta };
            }

            // The menu opens when "/" is typed at the start of a paragraph, and never because the
            // caret arrives on a line that happens to start with one
            const command = commandAt(tr.selection);
            if (!command) return closedState();
            if (!prevState.isOpen) {
              if (!isTypedSlash(tr, command.linePos)) return closedState();
            } else {
              // Open: it stays only while the caret is in that same command
              const movedAway = !tr.docChanged && tr.selection.from !== oldState.selection.from;
              if (movedAway || command.linePos !== tr.mapping.map(prevState.linePos, -1)) return closedState();
            }

            const filterResult = filterSlashItems(slashItemsAt(tr.selection.$from), command.query);
            const itemsCount = filterResult.items.length;
            // Nothing matches and the user is writing on: it was not a command
            if (itemsCount === 0 && /\s/.test(command.query)) return closedState();

            return {
              isOpen: true,
              query: command.query,
              filterResult,
              selectedIndex: itemsCount === 0 ? 0 : Math.min(prevState.selectedIndex, itemsCount - 1),
              linePos: command.linePos,
              coords: prevState.coords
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

            if (event.key === 'Escape') {
              event.preventDefault();
              closeSlashMenu(view);
              return true;
            }

            // "Nothing matches that": there is nothing to choose, so the key does what it always does
            if (itemsCount === 0) {
              if (event.key === 'Enter' || event.key === 'Tab') closeSlashMenu(view);
              return false;
            }

            if (event.key === 'ArrowDown') {
              event.preventDefault();
              selectedIndex = (pluginState.selectedIndex + 1) % itemsCount;
              view.dispatch(view.state.tr.setMeta(slashMenuPluginKey, { selectedIndex }));
              return true;
            }

            if (event.key === 'ArrowUp') {
              event.preventDefault();
              selectedIndex = (pluginState.selectedIndex - 1 + itemsCount) % itemsCount;
              view.dispatch(view.state.tr.setMeta(slashMenuPluginKey, { selectedIndex }));
              return true;
            }

            if (event.key === 'Enter' || event.key === 'Tab') {
              event.preventDefault();

              const chosen = items[pluginState.selectedIndex];
              if (chosen && removeSlashCommand(view)) {
                const editorInstance = editor ?? (view as EditorView & { editor?: Editor }).editor;
                if (editorInstance) {
                  chosen.action(editorInstance);
                }
              }
              return true;
            }

            if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
              // Close menu on cursor navigation keys
              closeSlashMenu(view);
              return false;
            }

            return false;
          }
        },

        view(editorView) {
          const show = (view: EditorView) => {
            const state = slashMenuPluginKey.getState(view.state);
            if (!state || !state.isOpen) {
              options.onStateChange?.(null);
              return;
            }

            // Calculate DOM coordinates for positioning
            try {
              options.onStateChange?.({
                ...state,
                coords: slashMenuCoords(view, state.filterResult, window.innerHeight)
              });
            } catch {
              options.onStateChange?.(state);
            }
          };

          // The menu is placed in the window, so it is moved with the caret when the note scrolls.
          // Scrolling does not bubble: it is heard on the way down.
          const follow = (event: Event) => {
            // Its own list scrolling moves nothing
            if ((event.target as Element | null)?.closest?.('.sm')) return;
            if (slashMenuPluginKey.getState(editorView.state)?.isOpen) show(editorView);
          };
          window.addEventListener('scroll', follow, true);
          window.addEventListener('resize', follow);

          return {
            update: show,
            destroy() {
              window.removeEventListener('scroll', follow, true);
              window.removeEventListener('resize', follow);
            }
          };
        }
      })
    ];
  }
});
