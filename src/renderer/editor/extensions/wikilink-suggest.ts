import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { ReplaceStep } from '@tiptap/pm/transform';
import { isHistoryTransaction } from '@tiptap/pm/history';
import type { EditorView } from '@tiptap/pm/view';

export interface WikilinkSuggestState {
  readonly isOpen: boolean;
  readonly query: string;
  readonly fromPos: number;
  readonly toPos: number;
  readonly selectedIndex: number;
  readonly coords: {
    readonly top: number;
    readonly bottom: number;
    readonly left: number;
    readonly flipAbove: boolean;
  } | null;
}

export const wikilinkSuggestPluginKey = new PluginKey<WikilinkSuggestState>('wikilinkSuggest');

export interface WikilinkSuggestOptions {
  onStateChange?: ((state: WikilinkSuggestState | null) => void) | undefined;
  onSelectCurrent?: (() => void) | undefined;
}

/**
 * Inserts a wikilink at the specified document range.
 */
export function insertWikilink(
  view: EditorView,
  from: number,
  to: number,
  target: string,
  alias?: string
): void {
  const mark = view.state.schema.marks['wikilink'];
  const displayText = alias || (target.includes('/') ? target.slice(target.lastIndexOf('/') + 1) : target);

  let tr = view.state.tr;
  if (mark) {
    const textNode = view.state.schema.text(displayText, [
      mark.create({ target, alias: alias ?? '' })
    ]);
    tr = tr.replaceWith(from, to, textNode);
  } else {
    tr = tr.insertText(`[[${target}]]`, from, to);
  }

  view.dispatch(tr);
  view.focus();
}

/**
 * The "[[name" the caret is at the end of, or null. Code is never a link: a code block, inline
 * code, and text after a backtick that is not closed yet. "[[ " with a space is a shell test.
 */
function linkBeingTyped(selection: EditorState['selection']): { query: string; fromPos: number; toPos: number } | null {
  if (!selection.empty) return null;
  const { $from } = selection;
  const parent = $from.parent;
  if (!parent.isTextblock || parent.type.spec.code) return null;

  const textBefore = parent.textBetween(0, $from.parentOffset);
  // Match [[ followed by non-bracket text up to cursor, not preceded by !
  const match = textBefore.match(/(?:^|[^!])\[\[([^\]\n]*)$/);
  if (!match) return null;
  const query = match[1] ?? '';
  if (/^\s/.test(query)) return null;

  // Start of [[
  const matchStartInParent = match.index! + (match[0].startsWith('[[') ? 0 : 1);
  if ((textBefore.slice(0, matchStartInParent).split('`').length - 1) % 2 === 1) return null;

  const fromPos = $from.start() + matchStartInParent;
  const code = parent.type.schema.marks['code'];
  if (code && $from.doc.rangeHasMark(fromPos, fromPos + 2, code)) return null;

  return { query, fromPos, toPos: $from.pos };
}

/** Whether this change is the user typing at the caret (not a paste, drop or undo) */
function isTyping(tr: Transaction): boolean {
  if (!tr.docChanged || tr.getMeta('uiEvent') || tr.getMeta('paste') || isHistoryTransaction(tr)) return false;
  return tr.steps.some((step) => {
    if (!(step instanceof ReplaceStep) || step.from + step.slice.size !== tr.selection.from) return false;
    const { content } = step.slice;
    return content.size > 0 && content.textBetween(0, content.size).length === content.size;
  });
}

/** Closes the suggestions; they stay closed until something is typed */
export function closeWikilinkSuggest(view: EditorView): void {
  if (!wikilinkSuggestPluginKey.getState(view.state)?.isOpen) return;
  view.dispatch(view.state.tr.setMeta(wikilinkSuggestPluginKey, { isOpen: false }));
}

export const WikilinkSuggestExtension = Extension.create<WikilinkSuggestOptions>({
  name: 'wikilinkSuggest',

  addOptions() {
    return {
      onStateChange: undefined,
      onSelectCurrent: undefined
    };
  },

  addProseMirrorPlugins() {
    const options = this.options;

    return [
      new Plugin({
        key: wikilinkSuggestPluginKey,

        state: {
          init(): WikilinkSuggestState {
            return {
              isOpen: false,
              query: '',
              fromPos: 0,
              toPos: 0,
              selectedIndex: 0,
              coords: null
            };
          },

          apply(tr, prevState, oldState): WikilinkSuggestState {
            const meta = tr.getMeta(wikilinkSuggestPluginKey);
            if (meta) {
              return { ...prevState, ...meta };
            }

            // The suggestions open as a link is typed, never because the caret arrives after a
            // "[[" that is already there: Enter would then replace what is written
            const link = linkBeingTyped(tr.selection);
            const movedAway = !tr.docChanged && tr.selection.from !== oldState.selection.from;
            const stays = prevState.isOpen && !movedAway && link?.fromPos === tr.mapping.map(prevState.fromPos, -1);
            if (!link || (!stays && !isTyping(tr))) {
              return {
                isOpen: false,
                query: '',
                fromPos: 0,
                toPos: 0,
                selectedIndex: 0,
                coords: null
              };
            }
            const { query, fromPos, toPos } = link;

            return {
              isOpen: true,
              query,
              fromPos,
              toPos,
              selectedIndex: prevState.isOpen && prevState.query === query ? prevState.selectedIndex : 0,
              coords: prevState.coords
            };
          }
        },

        props: {
          handleKeyDown(view, event) {
            const pluginState = wikilinkSuggestPluginKey.getState(view.state);
            if (!pluginState || !pluginState.isOpen) {
              return false;
            }

            if (event.key === 'ArrowDown') {
              event.preventDefault();
              view.dispatch(
                view.state.tr.setMeta(wikilinkSuggestPluginKey, {
                  selectedIndex: pluginState.selectedIndex + 1
                })
              );
              return true;
            }

            if (event.key === 'ArrowUp') {
              event.preventDefault();
              view.dispatch(
                view.state.tr.setMeta(wikilinkSuggestPluginKey, {
                  selectedIndex: Math.max(0, pluginState.selectedIndex - 1)
                })
              );
              return true;
            }

            if (event.key === 'Enter' || event.key === 'Tab') {
              if (options.onSelectCurrent) {
                event.preventDefault();
                options.onSelectCurrent();
                return true;
              }
            }

            if (event.key === 'Escape') {
              event.preventDefault();
              view.dispatch(
                view.state.tr.setMeta(wikilinkSuggestPluginKey, {
                  isOpen: false
                })
              );
              return true;
            }

            return false;
          }
        },

        view() {
          return {
            update(view: EditorView, prevState: EditorState) {
              const prev = wikilinkSuggestPluginKey.getState(prevState);
              let curr = wikilinkSuggestPluginKey.getState(view.state);

              if (curr && curr.isOpen) {
                try {
                  const domCoords = view.coordsAtPos(curr.toPos);
                  const flipAbove = domCoords.bottom > window.innerHeight - 220;
                  const newCoords = {
                    top: domCoords.top,
                    bottom: domCoords.bottom,
                    left: domCoords.left,
                    flipAbove
                  };

                  if (
                    !curr.coords ||
                    curr.coords.left !== newCoords.left ||
                    curr.coords.bottom !== newCoords.bottom
                  ) {
                    curr = { ...curr, coords: newCoords };
                  }
                } catch {
                  // Coordinate lookup safe fallback
                }
              }

              if (prev !== curr && options.onStateChange) {
                options.onStateChange(curr?.isOpen ? curr : null);
              }
            }
          };
        }
      })
    ];
  }
});
