import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import {
  findMatchesInDoc,
  matchIndexAt,
  nextReplaceable,
  replaceOneMatch,
  replaceAllMatches,
  type FindOptions,
  type FindMatch,
  type FindResult
} from '../find-replace-core';

export interface FindReplacePluginState {
  searchTerm: string;
  replaceText: string;
  options: FindOptions;
  matches: FindMatch[];
  activeIndex: number;
  skippedMatches: number;
}

export const findReplacePluginKey = new PluginKey<FindReplacePluginState>('findReplace');

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    findReplace: {
      /** `activeFrom` makes the first match at or after that place the current one */
      setFindState: (patch: Partial<FindReplacePluginState> & { activeFrom?: number }) => ReturnType;
      findNext: () => ReturnType;
      findPrev: () => ReturnType;
      replaceCurrent: (replacement: string) => ReturnType;
      replaceAll: (replacement: string) => ReturnType;
      clearFind: () => ReturnType;
    };
  }
}

/** The classes that mark the matches */
export function findDecorations(state: EditorState): Decoration[] {
  const find = findReplacePluginKey.getState(state);
  if (!find || !find.searchTerm) return [];

  return find.matches.map((match, index) => {
    const isActive = index === find.activeIndex;
    if (match.inCalloutTitle) {
      const callout = state.doc.nodeAt(match.from)!;
      const cls = isActive ? 'wr-find-title wr-find-title-active' : 'wr-find-title';
      return Decoration.node(match.from, match.from + callout.nodeSize, { class: cls });
    }
    let cls = 'wr-find-match';
    if (match.isProtected) {
      cls = isActive ? 'wr-find-match-protected wr-find-match-active' : 'wr-find-match-protected';
    } else if (isActive) {
      cls = 'wr-find-match-active';
    }
    return Decoration.inline(match.from, match.to, { class: cls, 'data-find-index': String(index) });
  });
}

/**
 * Opens the folded callouts around a place, so that a match there can be seen; null when none is
 * folded. The note's file does not hold whether a callout is open, so this is not an edit of the
 * note: nothing is saved for it and undo does not step through it.
 */
export function openCalloutsAt(state: EditorState, pos: number): Transaction | null {
  const tr = state.tr;
  const $pos = state.doc.resolve(pos);
  for (let depth = $pos.depth; depth > 0; depth--) {
    const node = $pos.node(depth);
    if (node.type.name === 'callout' && node.attrs['folded']) {
      tr.setNodeMarkup($pos.before(depth), undefined, { ...node.attrs, folded: false });
    }
  }
  return tr.docChanged ? tr.setMeta('addToHistory', false).setMeta('isMetadataSync', true) : null;
}

export const FindReplaceExtension = Extension.create({
  name: 'findReplace',

  addProseMirrorPlugins() {
    return [
      new Plugin<FindReplacePluginState>({
        key: findReplacePluginKey,

        state: {
          init(): FindReplacePluginState {
            return {
              searchTerm: '',
              replaceText: '',
              options: {
                matchCase: false,
                wholeWord: false
              },
              matches: [],
              activeIndex: 0,
              skippedMatches: 0
            };
          },

          apply(tr, prevState, _oldDocState, newDocState): FindReplacePluginState {
            const meta = tr.getMeta(findReplacePluginKey);

            if (meta) {
              const { activeFrom, ...patch } = meta as Partial<FindReplacePluginState> & { activeFrom?: number };
              const updated: FindReplacePluginState = {
                ...prevState,
                ...patch
              };

              // Recompute matches on doc or search changes
              const findRes: FindResult = findMatchesInDoc(
                newDocState.doc,
                updated.searchTerm,
                updated.options
              );

              let active = activeFrom === undefined ? updated.activeIndex : matchIndexAt(findRes.matches, activeFrom);
              if (active >= findRes.matches.length) {
                active = Math.max(0, findRes.matches.length - 1);
              }

              return {
                ...updated,
                matches: [...findRes.matches],
                activeIndex: active,
                skippedMatches: findRes.skippedMatches
              };
            }

            if (tr.docChanged && prevState.searchTerm) {
              const findRes: FindResult = findMatchesInDoc(
                newDocState.doc,
                prevState.searchTerm,
                prevState.options
              );

              let active = prevState.activeIndex;
              if (active >= findRes.matches.length) {
                active = Math.max(0, findRes.matches.length - 1);
              }

              return {
                ...prevState,
                matches: [...findRes.matches],
                activeIndex: active,
                skippedMatches: findRes.skippedMatches
              };
            }

            return prevState;
          }
        },

        props: {
          decorations(state) {
            const decos = findDecorations(state);
            return decos.length > 0 ? DecorationSet.create(state.doc, decos) : DecorationSet.empty;
          }
        }
      })
    ];
  },

  addCommands() {
    return {
      setFindState:
        (patch: Partial<FindReplacePluginState> & { activeFrom?: number }) =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(findReplacePluginKey, patch);
          }
          return true;
        },

      findNext:
        () =>
        ({ editor, tr, dispatch }) => {
          const state = findReplacePluginKey.getState(editor.state);
          if (!state || state.matches.length === 0) return false;

          const nextIndex = (state.activeIndex + 1) % state.matches.length;
          if (dispatch) {
            tr.setMeta(findReplacePluginKey, { activeIndex: nextIndex });
          }
          return true;
        },

      findPrev:
        () =>
        ({ editor, tr, dispatch }) => {
          const state = findReplacePluginKey.getState(editor.state);
          if (!state || state.matches.length === 0) return false;

          const prevIndex = (state.activeIndex - 1 + state.matches.length) % state.matches.length;
          if (dispatch) {
            tr.setMeta(findReplacePluginKey, { activeIndex: prevIndex });
          }
          return true;
        },

      replaceCurrent:
        (replacement: string) =>
        ({ editor, tr, dispatch }) => {
          const state = findReplacePluginKey.getState(editor.state);
          if (!state || state.matches.length === 0) return false;

          const currentMatch = state.matches[state.activeIndex];
          if (!currentMatch) return false;

          // A link or a callout title is not rewritten: Replace moves on to one that can be
          if (currentMatch.isProtected) {
            const next = nextReplaceable(state.matches, state.activeIndex);
            if (next < 0) return false;
            if (dispatch) tr.setMeta(findReplacePluginKey, { activeIndex: next });
            return true;
          }

          if (dispatch) {
            const ok = replaceOneMatch(tr, editor.state.schema, currentMatch, replacement);
            if (!ok) {
              tr.setMeta('preventDispatch', true);
              return false;
            }
            // On to the match after the new text, which may itself hold the term
            tr.setMeta(findReplacePluginKey, { activeFrom: tr.mapping.map(currentMatch.to) });
          }
          return true;
        },

      replaceAll:
        (replacement: string) =>
        ({ editor, tr, dispatch }) => {
          const state = findReplacePluginKey.getState(editor.state);
          if (!state || state.matches.length === 0) return false;

          if (dispatch) {
            const res = replaceAllMatches(tr, editor.state.schema, state.matches, replacement);
            if (!res.changed) {
              tr.setMeta('preventDispatch', true);
              return false;
            }
          }
          return true;
        },

      clearFind:
        () =>
        ({ tr, dispatch }) => {
          if (dispatch) {
            tr.setMeta(findReplacePluginKey, {
              searchTerm: '',
              matches: [],
              activeIndex: 0,
              skippedMatches: 0
            });
          }
          return true;
        }
    };
  }
});
