import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { Node as ProseMirrorNode } from '@tiptap/pm/model';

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

/**
 * The parts of the note that are hidden because a heading or a callout is folded: the blocks of a
 * folded heading's section, and the body of a folded callout. A pull quote (a callout of type
 * quote) has no fold, so it is never hidden.
 */
export function getHiddenRanges(doc: ProseMirrorNode, foldedPositions: ReadonlySet<number>): HiddenRange[] {
  const ranges: HiddenRange[] = [];
  const blocks = getTopLevelBlocks(doc);
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]!;
    if (b.type !== 'heading' || !foldedPositions.has(b.pos)) continue;
    const section = getHeadingSection(doc, i);
    if (section.to > b.endPos) ranges.push({ from: b.endPos, to: section.to });
  }
  doc.descendants((node, pos) => {
    if (
      node.type.name === 'callout' &&
      node.attrs['folded'] === true &&
      String(node.attrs['type'] ?? '').trim().toLowerCase() !== 'quote' &&
      node.content.size > 0
    ) {
      ranges.push({ from: pos + 1, to: pos + node.nodeSize - 1 });
    }
    return true;
  });
  return ranges;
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

            // Remap positions if doc changed
            if (tr.docChanged && oldState.foldedPositions.size > 0) {
              const remapped = new Set<number>();
              const currentBlocks = getTopLevelBlocks(tr.doc);
              const validHeadingPositions = new Set(
                currentBlocks.filter((b) => b.type === 'heading').map((b) => b.pos)
              );

              for (const oldPos of oldState.foldedPositions) {
                const newPos = tr.mapping.map(oldPos);
                if (validHeadingPositions.has(newPos)) {
                  remapped.add(newPos);
                }
              }
              return { foldedPositions: remapped };
            }

            return oldState;
          }
        },

        // The cursor skips folded text. Hidden blocks are only display:none, so the browser and
        // ProseMirror can still put the caret in them (arrow keys, a click on a find result, folding
        // a section the caret is in). Any selection that ends up in hidden text is moved out: down
        // lands after the folded part, up lands at the end of the heading, and folding while the
        // caret is inside also lands at the end of the heading.
        appendTransaction(transactions, oldState, newState) {
          const folding = headingFoldingPluginKey.getState(newState);
          if (!folding) return null;
          const ranges = getHiddenRanges(newState.doc, folding.foldedPositions);
          if (ranges.length === 0) return null;

          const selection = newState.selection;
          if (!isHidden(ranges, selection.anchor) && !isHidden(ranges, selection.head)) return null;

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

  addProseMirrorPlugins() {
    return [createHeadingFoldingPlugin()];
  }
});
