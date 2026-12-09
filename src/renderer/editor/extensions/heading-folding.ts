import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, Selection, TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { ReplaceStep } from '@tiptap/pm/transform';
import { Node as ProseMirrorNode, type ResolvedPos } from '@tiptap/pm/model';

export interface BlockInfo {
  index: number;
  pos: number;
  endPos: number;
  node: ProseMirrorNode;
  type: string;
  level?: number | undefined;
}

/**
 * Returns all top-level blocks in the document with their positions.
 */
export function getTopLevelBlocks(doc: ProseMirrorNode): BlockInfo[] {
  const blocks: BlockInfo[] = [];
  let index = 0;
  doc.forEach((node, pos) => {
    const level = node.type.name === 'heading' ? (node.attrs['level'] as number) || 1 : undefined;
    blocks.push({
      index: index++,
      pos,
      endPos: pos + node.nodeSize,
      node,
      type: node.type.name,
      level
    });
  });
  return blocks;
}

/**
 * Given a heading block index, calculates the full section range:
 * everything under it up to the next heading of the same or higher level, sub-headings included.
 */
export function getHeadingSection(doc: ProseMirrorNode, headingIndex: number): {
  heading: BlockInfo;
  sectionBlocks: BlockInfo[];
  from: number;
  to: number;
} {
  const blocks = getTopLevelBlocks(doc);
  const heading = blocks[headingIndex];
  if (!heading || heading.type !== 'heading' || heading.level === undefined) {
    throw new Error('Target block is not a heading');
  }

  const hLevel = heading.level;
  const sectionBlocks: BlockInfo[] = [heading];

  for (let i = headingIndex + 1; i < blocks.length; i++) {
    const nextBlock = blocks[i]!;
    if (nextBlock.type === 'heading' && nextBlock.level !== undefined && nextBlock.level <= hLevel) {
      break; // Reached next heading of same or higher level
    }
    sectionBlocks.push(nextBlock);
  }

  const from = heading.pos;
  const lastBlock = sectionBlocks[sectionBlocks.length - 1]!;
  const to = lastBlock.endPos;

  return { heading, sectionBlocks, from, to };
}

export interface HiddenRange {
  /** Start of the hidden text (a position between blocks, or just inside a folded callout) */
  from: number;
  to: number;
}

/** A hidden range and the fold that hides it: the position of its heading or callout */
interface Fold extends HiddenRange {
  kind: 'heading' | 'callout';
  pos: number;
}

function getFolds(doc: ProseMirrorNode, foldedPositions: ReadonlySet<number>): Fold[] {
  const folds: Fold[] = [];
  const blocks = getTopLevelBlocks(doc);
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (b.type !== 'heading' || !foldedPositions.has(b.pos)) continue;
    const section = getHeadingSection(doc, i);
    if (section.to > b.endPos) folds.push({ kind: 'heading', pos: b.pos, from: b.endPos, to: section.to });
  }
  doc.descendants((node, pos) => {
    if (
      node.type.name === 'callout' &&
      node.attrs['folded'] === true &&
      String(node.attrs['type'] ?? '').trim().toLowerCase() !== 'quote' &&
      node.content.size > 0
    ) {
      folds.push({ kind: 'callout', pos, from: pos + 1, to: pos + node.nodeSize - 1 });
    }
    return true;
  });
  return folds;
}

/**
 * The parts of the note that are hidden because a heading or a callout is folded: the blocks of a
 * folded heading's section, and the body of a folded callout. A pull quote (a callout of type
 * quote) has no fold, so it is never hidden.
 */
export function getHiddenRanges(doc: ProseMirrorNode, foldedPositions: ReadonlySet<number>): HiddenRange[] {
  return getFolds(doc, foldedPositions).map(({ from, to }) => ({ from, to }));
}

const isHidden = (ranges: readonly HiddenRange[], pos: number): HiddenRange | undefined =>
  ranges.find((r) => pos >= r.from && pos < r.to);

/**
 * A position outside every hidden range, near `pos`: the nearest text after the hidden part when
 * moving forward (down), the nearest text before it when moving back (up). When there is nothing
 * in that direction the other direction is used.
 */
function visiblePositionNear(
  doc: ProseMirrorNode,
  ranges: readonly HiddenRange[],
  pos: number,
  forward: boolean
): number {
  let current = pos;
  for (let guard = 0; guard <= ranges.length + 1; guard++) {
    const range = isHidden(ranges, current);
    if (!range) return current;
    const after = Selection.findFrom(doc.resolve(range.to), 1, true);
    const before = Selection.findFrom(doc.resolve(range.from), -1, true);
    const first = forward ? after : before;
    const second = forward ? before : after;
    const next = first && !isHidden(ranges, first.from) ? first : second;
    if (!next) return current;
    current = next.from;
  }
  return current;
}

/** The positions where hidden text would start for a join with the block after or before `$pos` */
function edgesBeside($pos: ResolvedPos, side: -1 | 1): number[] {
  const doc = $pos.doc;
  for (let depth = $pos.depth; depth > 0; depth--) {
    let edge = side < 0 ? $pos.before(depth) : $pos.after(depth);
    const $edge = doc.resolve(edge);
    let node = side < 0 ? $edge.nodeBefore : $edge.nodeAfter;
    if (!node) continue;
    // The boundary itself, then each level inside the neighbour: a join reaches into a callout
    const edges = [edge];
    while (node && !node.isLeaf && !node.isTextblock) {
      edge += side;
      edges.push(edge);
      node = side < 0 ? node.lastChild : node.firstChild;
    }
    return edges;
  }
  return [];
}

/**
 * The folds that Backspace, Delete or Enter would reach into from the cursor. Backspace and Enter
 * at the start of a block reach back, Delete at the end of a block reaches forward.
 */
function foldsBesideCursor(state: EditorState, foldedPositions: ReadonlySet<number>, key: string): Fold[] {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock) return [];

  const side = key === 'Delete' ? 1 : -1;
  if ($from.parentOffset !== (side < 0 ? 0 : $from.parent.content.size)) return [];

  const edges = edgesBeside($from, side);
  const beside = getFolds(state.doc, foldedPositions).filter((f) => edges.includes(side < 0 ? f.to : f.from));

  // A folded heading with nothing under it hides nothing yet, but would hide what is joined to it
  const heading =
    side > 0
      ? $from.depth === 1
        ? $from.before(1)
        : null
      : edges.length > 0
        ? edges[0]! - (state.doc.resolve(edges[0]!).nodeBefore?.nodeSize ?? 0)
        : null;
  if (heading !== null && foldedPositions.has(heading) && !beside.some((f) => f.pos === heading)) {
    beside.push({ kind: 'heading', pos: heading, from: heading, to: heading });
  }
  return beside;
}

/** Opens the given folds. A callout keeps its fold in the node, which undo does not step through */
function openFolds(state: EditorState, foldedPositions: ReadonlySet<number>, folds: readonly Fold[]): Transaction {
  const tr = state.tr;
  const headings = new Set(foldedPositions);
  for (const fold of folds) {
    if (fold.kind === 'heading') {
      headings.delete(fold.pos);
    } else {
      const node = tr.doc.nodeAt(fold.pos)!;
      tr.setNodeMarkup(fold.pos, undefined, { ...node.attrs, folded: false });
      tr.setMeta('addToHistory', false);
    }
  }
  return tr.setMeta(headingFoldingPluginKey, { type: 'setFolded', positions: headings });
}

/**
 * Where the folds are after a change. A heading keeps its fold wherever it goes (Alt+arrows, drag,
 * undo): a moved block is the same node object, which a position mapped through the move is not.
 */
function followFoldedHeadings(tr: Transaction, foldedPositions: ReadonlySet<number>): Set<number> {
  const oldBlocks = getTopLevelBlocks(tr.before);
  const oldNodes = new Set(oldBlocks.map((b) => b.node));
  const blocks = getTopLevelBlocks(tr.doc);
  const headings = blocks.filter((b) => b.type === 'heading');
  const next = new Set<number>();

  for (const oldPos of foldedPositions) {
    const old = oldBlocks.find((b) => b.pos === oldPos);
    if (!old || old.type !== 'heading') continue;
    const mapped = tr.mapping.map(oldPos);
    const distance = (b: BlockInfo) => Math.abs(b.pos - mapped);
    const moved = headings.filter((b) => b.node === old.node).sort((a, b) => distance(a) - distance(b))[0];

    if (!moved) {
      // The heading itself was edited. Another heading that slid into its place stays open.
      const edited = headings.find((b) => b.pos === mapped);
      if (edited && !oldNodes.has(edited.node)) next.add(mapped);
      continue;
    }

    if (moved.pos !== mapped) {
      // Dropped in the middle of another section, it would take that text with it: open it instead
      const was = new Set(getHeadingSection(tr.before, old.index).sectionBlocks.map((b) => b.node));
      const hidesMore = getHeadingSection(tr.doc, moved.index).sectionBlocks.some(
        (b) => !was.has(b.node) && !(b.type === 'paragraph' && b.node.content.size === 0)
      );
      if (hidesMore) continue;
    }
    next.add(moved.pos);
  }
  return next;
}

export interface HeadingFoldingState {
  // Set of heading positions that are folded
  foldedPositions: Set<number>;
}

export const headingFoldingPluginKey = new PluginKey<HeadingFoldingState>('headingFolding');

export function createHeadingFoldingPlugin(): Plugin<HeadingFoldingState> {
  return new Plugin<HeadingFoldingState>({
    key: headingFoldingPluginKey,
    state: {
      init() {
        // Notes always open fully expanded; fold state is purely a view and never written to disk
        return { foldedPositions: new Set<number>() };
      },
          apply(tr, oldState) {
            const meta = tr.getMeta(headingFoldingPluginKey) as
              | { type: 'toggle'; pos: number }
              | { type: 'foldAll' }
              | { type: 'unfoldAll' }
              | { type: 'unfoldAt'; pos: number }
              | { type: 'setFolded'; positions: Set<number> }
              | undefined;

            if (meta) {
              if (meta.type === 'foldAll') {
                const allHeadings = new Set<number>();
                tr.doc.forEach((node, pos) => {
                  if (node.type.name === 'heading') {
                    allHeadings.add(pos);
                  }
                });
                return { foldedPositions: allHeadings };
              }

              if (meta.type === 'unfoldAll') {
                return { foldedPositions: new Set<number>() };
              }

              if (meta.type === 'toggle') {
                const next = new Set<number>(oldState.foldedPositions);
                if (next.has(meta.pos)) {
                  next.delete(meta.pos);
                } else {
                  next.add(meta.pos);
                }
                return { foldedPositions: next };
              }

              if (meta.type === 'unfoldAt') {
                const blocks = getTopLevelBlocks(tr.doc);
                const next = new Set<number>(oldState.foldedPositions);
                for (let i = 0; i < blocks.length; i++) {
                  const b = blocks[i]!;
                  if (b.type === 'heading' && next.has(b.pos)) {
                    const sec = getHeadingSection(tr.doc, i);
                    if (meta.pos >= sec.from && meta.pos <= sec.to) {
                      next.delete(b.pos);
                    }
                  }
                }
                return { foldedPositions: next };
              }

              if (meta.type === 'setFolded') {
                return { foldedPositions: new Set<number>(meta.positions) };
              }
            }

            if (tr.docChanged && oldState.foldedPositions.size > 0) {
              return { foldedPositions: followFoldedHeadings(tr, oldState.foldedPositions) };
            }

            return oldState;
          }
        },

        // An edit that leaves the cursor in folded text (Enter at the end of a folded heading, a
        // paste, undo) opens the fold, so what was typed is seen.
        //
        // Otherwise the cursor skips folded text. Hidden blocks are only display:none, so the browser and
        // ProseMirror can still put the caret in them (arrow keys, a click on a find result, folding
        // a section the caret is in). Any selection that ends up in hidden text is moved out: down
        // lands after the folded part, up lands at the end of the heading, and folding while the
        // caret is inside also lands at the end of the heading.
        appendTransaction(transactions, oldState, newState) {
          const folding = headingFoldingPluginKey.getState(newState);
          if (!folding) return null;
          const ranges = getFolds(newState.doc, folding.foldedPositions);
          if (ranges.length === 0) return null;

          const selection = newState.selection;
          if (!isHidden(ranges, selection.anchor) && !isHidden(ranges, selection.head)) return null;

          // Folding a callout only changes an attribute: it replaces no content, and size and text
          // stay as they were. A moved image changes neither size nor text, but is replaced.
          const edited =
            transactions.some((tr) => tr.steps.some((step) => step instanceof ReplaceStep)) ||
            (transactions.some((tr) => tr.docChanged) &&
              (newState.doc.content.size !== oldState.doc.content.size ||
                newState.doc.textContent !== oldState.doc.textContent));
          if (edited) {
            const around = ranges.filter((r) => isHidden([r], selection.anchor) || isHidden([r], selection.head));
            return openFolds(newState, folding.foldedPositions, around);
          }

          let previousHead = oldState.selection.head;
          for (const tr of transactions) previousHead = tr.mapping.map(previousHead);
          const forward = selection.head > previousHead;

          const head = visiblePositionNear(newState.doc, ranges, selection.head, forward);
          const anchor = selection.empty
            ? head
            : visiblePositionNear(newState.doc, ranges, selection.anchor, forward);
          if (anchor === selection.anchor && head === selection.head) return null;

          return newState.tr.setSelection(TextSelection.create(newState.doc, anchor, head));
        },

        props: {
          // Backspace and Delete beside folded text only open it: nothing unseen is changed. Enter
          // opens it and then does its usual work.
          handleKeyDown(view, event) {
            const key = event.key;
            if (key !== 'Backspace' && key !== 'Delete' && key !== 'Enter') return false;
            if (event.altKey || view.composing) return false;
            const folding = headingFoldingPluginKey.getState(view.state);
            if (!folding) return false;
            const beside = foldsBesideCursor(view.state, folding.foldedPositions, key);
            if (beside.length === 0) return false;
            view.dispatch(openFolds(view.state, folding.foldedPositions, beside));
            return key !== 'Enter';
          },

          decorations(state) {
            const pluginState = headingFoldingPluginKey.getState(state);
            if (!pluginState) return DecorationSet.empty;

            const decos: Decoration[] = [];
            const blocks = getTopLevelBlocks(state.doc);

            for (let i = 0; i < blocks.length; i++) {
              const b = blocks[i]!;
              if (b.type === 'heading' && pluginState.foldedPositions.has(b.pos)) {
                // Decorate the heading itself with wr-heading-folded
                decos.push(
                  Decoration.node(b.pos, b.endPos, {
                    class: 'wr-heading-folded'
                  })
                );

                // Decorate child section blocks with wr-folded-hidden
                const section = getHeadingSection(state.doc, i);
                for (let j = 1; j < section.sectionBlocks.length; j++) {
                  const childBlock = section.sectionBlocks[j]!;
                  decos.push(
                    Decoration.node(childBlock.pos, childBlock.endPos, {
                      class: 'wr-folded-hidden'
                    })
                  );
                }
              }
            }

            return DecorationSet.create(state.doc, decos);
          }
        }
      });
}

export const HeadingFoldingExtension = Extension.create({
  name: 'headingFolding',
  // Ahead of the editor's own Backspace, Delete and Enter
  priority: 1000,

  addProseMirrorPlugins() {
    return [createHeadingFoldingPlugin()];
  }
});
