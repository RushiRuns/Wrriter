import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { tagColorClass } from '../tag-color';
import { cleanTag, normalizeTag, parseTagsInput } from '../../../shared/domain/tags';
import { findInlineTags, uniqueTags } from '../../../shared/domain/inline-tags';

/** The box for typing a tag: a new one, or the new name of a tag of this note */
export interface TagAdder {
  readonly replacing: string | null;
}

export interface PropertiesLineState {
  /** The tags in the note's properties block */
  tags: readonly string[];
  status: string | null;
  /** The tags typed in the text */
  typed: readonly string[];
  adding: TagAdder | null;
  /** Colours the typed tags in the text */
  marks: DecorationSet;
}

export const propertiesLinePluginKey = new PluginKey<PropertiesLineState>('propertiesLine');

export interface PropertiesLineOptions {
  onTagClick?: (tag: string) => void;
  onStatusClick?: () => void;
  onAddTagClick?: () => void;
  onAddTag?: (value: string, keepOpen: boolean, replacing: string | null) => void;
  onRemoveTag?: (tag: string) => void;
  onCloseAdder?: () => void;
  onTagMenu?: (tag: string, x: number, y: number) => void;
  /** Every tag of the vault, to suggest while typing one */
  suggestTags?: () => Promise<readonly string[]>;
}

export interface TypedTagRange {
  readonly tag: string;
  readonly from: number;
  readonly to: number;
}

/** Tags found in one block, by the block: unchanged blocks are not searched again */
const blockCache = new WeakMap<ProseMirrorNode, readonly TypedTagRange[]>();

function typedInBlock(node: ProseMirrorNode): readonly TypedTagRange[] {
  const cached = blockCache.get(node);
  if (cached) return cached;

  // One character for each position in the block, so what is found has the right place
  let text = '';
  node.forEach((child) => {
    const isLinkOrCode = child.marks.some((mark) => mark.type.spec.code || /code|link/i.test(mark.type.name));
    if (child.isText) text += isLinkOrCode ? ' '.repeat(child.nodeSize) : (child.text ?? '');
    else text += child.type.name === 'hardBreak' ? '\n' : '￼'.repeat(child.nodeSize);
  });

  const found = node.type.spec.code
    ? []
    : findInlineTags(text).map((t) => ({ tag: t.tag, from: t.start, to: t.end }));
  blockCache.set(node, found);
  return found;
}

/** Where each tag typed in the document is */
export function typedTagRanges(doc: ProseMirrorNode): TypedTagRange[] {
  const ranges: TypedTagRange[] = [];
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    for (const found of typedInBlock(node)) {
      ranges.push({ tag: found.tag, from: pos + 1 + found.from, to: pos + 1 + found.to });
    }
    return false;
  });
  return ranges;
}

/**
 * The word under the cursor is not a tag until it is finished, so half typed names are not listed.
 * One that was a tag already stays one while the cursor is on it.
 */
function finishedTags(ranges: readonly TypedTagRange[], caret: number | null, known: readonly string[]): string[] {
  const before = new Set(known.map(normalizeTag));
  return uniqueTags(
    ranges
      .filter((r) => caret === null || caret <= r.from || caret > r.to || before.has(normalizeTag(r.tag)))
      .map((r) => r.tag)
  );
}

function marksFor(doc: ProseMirrorNode, ranges: readonly TypedTagRange[]): DecorationSet {
  return DecorationSet.create(
    doc,
    ranges.map((r) => Decoration.inline(r.from, r.to, { class: `itag ${tagColorClass(r.tag)}` }))
  );
}

const sameList = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value, i) => value === b[i]);

/** The box with its suggestions. Enter adds and closes; a space or comma adds and stays. */
function createAdderDom(
  replacing: string | null,
  shown: readonly string[],
  options?: PropertiesLineOptions
): HTMLElement {
  const box = document.createElement('span');
  box.className = 'tag-adder';

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'tag-adder-input';
  input.placeholder = 'Tag name';
  input.setAttribute('aria-label', 'Tag name');
  input.value = replacing ?? '';

  const list = document.createElement('div');
  list.className = 'tag-suggest';
  list.hidden = true;
  box.appendChild(input);
  box.appendChild(list);

  const have = new Set(shown.map(normalizeTag));
  let known: readonly string[] = [];

  const commit = (value: string, keepOpen: boolean): void => {
    if (cleanTag(value) && parseTagsInput(value).length === 0) return;
    options?.onAddTag?.(value, keepOpen, replacing);
  };

  const suggest = (): void => {
    const typed = input.value === replacing ? '' : cleanTag(input.value);
    const hits = known
      .filter((t) => !have.has(normalizeTag(t)) && normalizeTag(t).includes(typed.toLowerCase()))
      .slice(0, 6);
    list.textContent = '';
    for (const tag of hits) {
      const item = document.createElement('button');
      item.type = 'button';
      item.textContent = `#${tag}`;
      // Keeps the box focused, so the click is not lost when it closes
      item.addEventListener('mousedown', (e) => e.preventDefault());
      item.addEventListener('click', () => commit(tag, false));
      list.appendChild(item);
    }
    if (typed && parseTagsInput(typed).length === 0) {
      const problem = document.createElement('div');
      problem.className = 'tag-problem';
      problem.textContent = 'Use letters, numbers, - _ or /';
      list.appendChild(problem);
    }
    list.hidden = list.childElementCount === 0;
  };

  input.addEventListener('input', suggest);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ' || e.key === ',') {
      e.preventDefault();
      commit(input.value, e.key !== 'Enter' && !replacing);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      options?.onCloseAdder?.();
    }
  });
  input.addEventListener('blur', () => {
    // Removed by a redraw: that is not the user leaving it
    setTimeout(() => {
      if (input.isConnected && document.activeElement !== input) options?.onCloseAdder?.();
    }, 0);
  });

  setTimeout(() => {
    if (!input.isConnected) return;
    input.focus();
    input.select();
    void options?.suggestTags?.().then((all) => {
      known = all;
      if (input.isConnected) suggest();
    });
  }, 0);

  return box;
}

/**
 * Creates the DOM element for the properties line under the note title.
 * Renders tags with Apple Notes colored pills (.htag.c1-c5) and status pill (.hstatus).
 */
function createPropertiesLineDom(
  tags: readonly string[],
  status: string | null,
  adding: TagAdder | null,
  options?: PropertiesLineOptions
): HTMLElement {
  if (typeof document === 'undefined') {
    return {} as HTMLElement;
  }
  const container = document.createElement('div');
  container.className = 'props';

  // Status pill
  if (status) {
    const statusEl = document.createElement('span');
    statusEl.className = 'hstatus';
    statusEl.textContent = status;
    statusEl.title = `Status: ${status} (click to change)`;
    statusEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      options?.onStatusClick?.();
      window.dispatchEvent(new CustomEvent('wrriter:open-set-status'));
    });
    container.appendChild(statusEl);
  }

  // Tags pills
  for (const tag of tags) {
    // A file may write the tag as "#work": one # is shown, and the file is left as it is
    const name = cleanTag(tag) || tag;
    if (adding?.replacing && normalizeTag(adding.replacing) === normalizeTag(name)) {
      container.appendChild(createAdderDom(name, tags, options));
      continue;
    }
    const tagEl = document.createElement('span');
    tagEl.className = `htag ${tagColorClass(name)}`;
    tagEl.textContent = `#${name}`;
    tagEl.title = `Tag: #${name}`;
    tagEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      options?.onTagClick?.(name);
      window.dispatchEvent(new CustomEvent('wrriter:tag-clicked', { detail: { tag: name } }));
    });
    tagEl.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      options?.onTagMenu?.(name, e.clientX, e.clientY);
    });

    // Its cross is drawn by the stylesheet, so the pill's text stays the tag
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'htag-x';
    remove.title = 'Remove from this note';
    remove.setAttribute('aria-label', `Remove #${name} from this note`);
    remove.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      options?.onRemoveTag?.(name);
    });
    tagEl.appendChild(remove);
    container.appendChild(tagEl);
  }

  if (adding && !adding.replacing) {
    container.appendChild(createAdderDom(null, tags, options));
  } else if (tags.length > 0) {
    // "+" is offered only once the note has a tag; the first one is typed in the text
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'props-add-btn';
    addBtn.title = 'Add tag';
    addBtn.setAttribute('aria-label', 'Add tag');
    addBtn.textContent = '+';
    addBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      options?.onAddTagClick?.();
    });
    container.appendChild(addBtn);
  }

  return container;
}

/**
 * Creates the ProseMirror plugin for the Properties line.
 */
export function createPropertiesLinePlugin(options?: PropertiesLineOptions): Plugin<PropertiesLineState> {
  return new Plugin<PropertiesLineState>({
    key: propertiesLinePluginKey,
    state: {
      init: (_config, state) => {
        const ranges = typedTagRanges(state.doc);
        return {
          tags: [],
          status: null,
          typed: finishedTags(ranges, null, []),
          adding: null,
          marks: marksFor(state.doc, ranges)
        };
      },
      apply: (tr, prev, _oldState, newState) => {
        const meta = tr.getMeta(propertiesLinePluginKey);
        // New properties mean a note was loaded or its tags were changed: nothing is half typed
        const settled = Boolean(meta && (meta.tags !== undefined || meta.commit));
        if (!meta && !tr.docChanged && !tr.selectionSet) return prev;

        const ranges = tr.docChanged || settled || tr.selectionSet ? typedTagRanges(newState.doc) : null;
        const caret = settled || !newState.selection.empty ? null : newState.selection.head;
        const typed = ranges ? finishedTags(ranges, caret, prev.typed) : prev.typed;
        return {
          tags: meta?.tags ?? prev.tags,
          status: meta?.status !== undefined ? meta.status : prev.status,
          typed: sameList(typed, prev.typed) ? prev.typed : typed,
          adding: meta?.adding !== undefined ? meta.adding : meta?.tags !== undefined ? null : prev.adding,
          marks: tr.docChanged && ranges ? marksFor(newState.doc, ranges) : prev.marks
        };
      }
    },
    props: {
      handleDOMEvents: {
        // Leaving the text finishes the word under the cursor
        blur: (view) => {
          setTimeout(() => {
            if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(propertiesLinePluginKey, { commit: true }));
          }, 0);
          return false;
        }
      },
      decorations(state) {
        const pluginState = propertiesLinePluginKey.getState(state);
        if (!pluginState) return DecorationSet.empty;

        const { tags, status, typed, adding, marks } = pluginState;
        const shown = uniqueTags([...tags, ...typed]);

        // Renders nothing when there is nothing to show (M3 Properties requirement)
        if (shown.length === 0 && !status && !adding) {
          return marks;
        }

        // Must position immediately under the title (after first block)
        const titleNode = state.doc.firstChild;
        if (!titleNode) {
          return marks;
        }

        const key = `props-${status ?? ''}-${shown.join(',')}-${adding ? `add:${adding.replacing ?? ''}` : ''}`;
        const widget = Decoration.widget(
          titleNode.nodeSize,
          () => createPropertiesLineDom(shown, status, adding, options),
          {
            key,
            side: 1,
            stopEvent: () => true,
            ignoreMutation: () => true
          }
        );

        return marks.add(state.doc, [widget]);
      }
    }
  });
}

/**
 * TipTap Extension for Properties Line under title.
 */
export const PropertiesLineExtension = Extension.create<PropertiesLineOptions>({
  name: 'propertiesLine',

  addOptions() {
    return {};
  },

  addProseMirrorPlugins() {
    return [createPropertiesLinePlugin(this.options)];
  }
});
