import { Extension } from '@tiptap/core';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { headingFoldingPluginKey } from './heading-folding';

export const blockHandlesPluginKey = new PluginKey('blockHandles');

// SVG icon for the 6-dot grip handle from UI hand-off 2
const GRIP_ICON_SVG = `
<svg class="ic m grip-dots" viewBox="0 0 24 24" aria-hidden="true" style="fill:currentColor;stroke:none;width:16px;height:16px;">
  <circle cx="9" cy="6" r="1.9"></circle>
  <circle cx="15" cy="6" r="1.9"></circle>
  <circle cx="9" cy="12" r="1.9"></circle>
  <circle cx="15" cy="12" r="1.9"></circle>
  <circle cx="9" cy="18" r="1.9"></circle>
  <circle cx="15" cy="18" r="1.9"></circle>
</svg>`.trim();

// SVG icon for the 16 px fold arrow chevron
const FOLD_ARROW_SVG = `
<svg class="ic fold-arrow-icon" viewBox="0 0 16 16" aria-hidden="true" style="width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round;">
  <polyline points="4 6 8 10 12 6"></polyline>
</svg>`.trim();

export interface HandleTarget {
  /** Position of the block (a list item, a paragraph in a callout, a top-level block ...) */
  pos: number;
  end: number;
  /** heading: fold arrow only. callout: the margin strip. grip: the six-dot grip */
  kind: 'heading' | 'callout' | 'grip';
  /** Inside a callout, a quote or a list item (not a block of the note itself) */
  nested: boolean;
  /** A list or task item: it is dragged among the items of its list, with its nested items */
  item: boolean;
  /** Index among the top-level blocks, for top-level targets */
  topIndex?: number | undefined;
}

/** How long after a click the grips are drawn again: the editor has read the new cursor position by then */
const CLICK_SETTLE_MS = 60;

const LIST_TYPES = new Set(['bulletList', 'orderedList', 'taskList']);
const ITEM_TYPES = new Set(['listItem', 'taskItem']);

/**
 * Every block that has a handle. Top level: a heading has its fold arrow, a callout its margin
 * strip, anything else a grip. A list has no grip of its own; each item has one and carries its
 * nested items. Blocks inside a callout or a quote have a grip each. A block only moves among the
 * blocks of its own container.
 */
export function getHandleTargets(doc: ProseMirrorNode): HandleTarget[] {
  const targets: HandleTarget[] = [];
  let index = 0;
  doc.forEach((node, pos) => collectBlockTargets(node, pos, false, targets, index++));
  return targets;
}

function collectBlockTargets(
  node: ProseMirrorNode,
  pos: number,
  nested: boolean,
  targets: HandleTarget[],
  topIndex?: number
): void {
  const visitList = (list: ProseMirrorNode, listPos: number, listNested: boolean) => {
    list.forEach((item, offset) => {
      const itemPos = listPos + 1 + offset;
      targets.push({ pos: itemPos, end: itemPos + item.nodeSize, kind: 'grip', nested: listNested, item: true });
      // Items inside this item that are lists have their own items
      item.forEach((child, childOffset) => {
        if (LIST_TYPES.has(child.type.name)) visitList(child, itemPos + 1 + childOffset, true);
      });
    });
  };

  const visitBlock = (block: ProseMirrorNode, blockPos: number, blockNested: boolean, index?: number) => {
    const type = block.type.name;
    if (ITEM_TYPES.has(type)) return; // reached through its list
    if (LIST_TYPES.has(type)) {
      visitList(block, blockPos, blockNested);
      return;
    }
    if (type === 'heading') {
      // A heading folds from its arrow. Inside a callout or a quote it has no handle.
      if (!blockNested) {
        targets.push({ pos: blockPos, end: blockPos + block.nodeSize, kind: 'heading', nested: blockNested, item: false, topIndex: index });
      }
      return;
    }
    if (type === 'callout' && !blockNested) {
      targets.push({ pos: blockPos, end: blockPos + block.nodeSize, kind: 'callout', nested: blockNested, item: false, topIndex: index });
    } else {
      targets.push({ pos: blockPos, end: blockPos + block.nodeSize, kind: 'grip', nested: blockNested, item: false, topIndex: index });
    }
    if (type === 'callout' || type === 'blockquote') {
      block.forEach((child, offset) => visitBlock(child, blockPos + 1 + offset, true));
    }
  };

  visitBlock(node, pos, nested, topIndex);
}

/**
 * The handles of the top-level block holding pos: that block's own handle (a heading's arrow, a
 * callout's strip, a grip) and the innermost block, list item or callout child around pos. Only these
 * have handles on screen, so a note of ten thousand blocks has two or three decorations, not twenty
 * thousand.
 */
export function getHandleTargetsAt(doc: ProseMirrorNode, pos: number): HandleTarget[] {
  if (pos < 0 || pos > doc.content.size || doc.childCount === 0) return [];
  const $pos = doc.resolve(pos);
  let blockPos: number;
  let block: ProseMirrorNode | null | undefined;
  if ($pos.depth >= 1) {
    blockPos = $pos.before(1);
    block = $pos.node(1);
  } else {
    block = $pos.nodeAfter ?? $pos.nodeBefore;
    if (!block) return [];
    blockPos = $pos.nodeAfter ? pos : pos - block.nodeSize;
  }

  const targets: HandleTarget[] = [];
  collectBlockTargets(block, blockPos, false, targets, $pos.index(0));

  // pos is inside the block or at its start (a block that ends here belongs to the one before)
  const containing = targets.filter((t) => pos >= t.pos && pos < t.end);
  if (containing.length === 0) return [];
  const innermost = containing.reduce((best, t) => (t.end - t.pos < best.end - best.pos ? t : best));
  const own = containing.find((t) => !t.nested && !t.item);
  return own && own !== innermost ? [own, innermost] : [innermost];
}

export interface BlockHandlesOptions {
  getDragHintShown?: () => boolean;
  onSetDragHintShown?: () => void;
}

interface BlockHandlesState {
  /** Start of the block under the pointer, or null */
  hoveredPos: number | null;
}

/**
 * Handles are drawn only for the block under the pointer (and for folded headings, whose arrow
 * stays visible). They used to be drawn for every block, which made
 * twenty thousand decorations in a note of ten thousand blocks and slowed every key press and every
 * Replace all (ProseMirror looks through all of them for each block it draws). Only one handle is ever
 * visible, so nothing is lost.
 */
export function createBlockHandlesPlugin(options?: BlockHandlesOptions): Plugin<BlockHandlesState> {
  void options;
  let lastKey = '';
  let lastDoc: ProseMirrorNode | null = null;
  let lastSet: DecorationSet = DecorationSet.empty;

  return new Plugin<BlockHandlesState>({
    key: blockHandlesPluginKey as PluginKey<BlockHandlesState>,

    state: {
      init: () => ({ hoveredPos: null }),
      apply(tr, prev) {
        const meta = tr.getMeta(blockHandlesPluginKey) as { hover: number | null } | undefined;
        if (meta) return { hoveredPos: meta.hover };
        if (tr.docChanged && prev.hoveredPos !== null) return { hoveredPos: tr.mapping.map(prev.hoveredPos) };
        return prev;
      }
    },

    view(view) {
      // The pointer is followed over the whole column, not only the text: the handles sit in its margin
      const area: HTMLElement = (view.dom.closest('.col') as HTMLElement | null) ?? (view.dom as HTMLElement);
      let frame = 0;
      let last: MouseEvent | null = null;

      const setHover = (hover: number | null) => {
        const current = blockHandlesPluginKey.getState(view.state) as BlockHandlesState | undefined;
        if ((current?.hoveredPos ?? null) === hover) return;
        view.dispatch(view.state.tr.setMeta(blockHandlesPluginKey, { hover }));
      };

      // While a click is in progress nothing is redrawn: a redraw before the editor has read where the
      // click put the cursor would write the old cursor position back over it
      let held = false;
      let releaseTimer = 0;

      // In a list the point is the one on the pointer's row: left of the text, where the handle is,
      // the editor's own answer is the list and not a point of it
      const listPointAt = (pos: number, y: number): number | null => {
        const $pos = view.state.doc.resolve(pos);
        const topPos = $pos.depth >= 1 ? $pos.before(1) : pos;
        const top = view.state.doc.nodeAt(topPos);
        if (!top || !LIST_TYPES.has(top.type.name)) return null;
        let found: number | null = null;
        view.state.doc.nodesBetween(topPos, topPos + top.nodeSize, (node, nodePos) => {
          if (!ITEM_TYPES.has(node.type.name)) return true;
          const dom = view.nodeDOM(nodePos);
          const box = dom instanceof HTMLElement ? dom.getBoundingClientRect() : null;
          if (!box || y < box.top || y > box.bottom) return false;
          // A sub-point found later is the better answer
          found = nodePos;
          return true;
        });
        return found;
      };

      const run = () => {
        frame = 0;
        const event = last;
        if (!event || held) return;
        const rect = view.dom.getBoundingClientRect();
        const left = Math.min(Math.max(event.clientX, rect.left + 2), rect.right - 2);
        // Above or below the text there is no block under the pointer
        const outside = event.clientY < rect.top || event.clientY > rect.bottom;
        const hit = outside ? null : view.posAtCoords({ left, top: event.clientY });
        if (!hit) {
          setHover(null);
          return;
        }
        const targets = getHandleTargetsAt(view.state.doc, hit.pos);
        const own = targets.length > 0 ? targets[targets.length - 1]!.pos : null;
        setHover(listPointAt(hit.pos, event.clientY) ?? own);
      };

      const onMove = (event: MouseEvent) => {
        // Not while a button is down: a drag is going on and the handles must stay as they are
        if (event.buttons !== 0) return;
        // No button is down, yet no release was seen (a native drag swallows it): the press is over
        if (held && !releaseTimer) held = false;
        last = event;
        if (!held && !frame) frame = requestAnimationFrame(run);
      };
      const onLeave = () => {
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
        last = null;
        if (!held) setHover(null);
      };
      const onDown = () => {
        held = true;
        window.clearTimeout(releaseTimer);
        releaseTimer = 0;
        if (frame) cancelAnimationFrame(frame);
        frame = 0;
      };
      // Seen on the window: the button can be let go outside the note
      const onUp = () => {
        if (!held) return;
        window.clearTimeout(releaseTimer);
        releaseTimer = window.setTimeout(() => {
          releaseTimer = 0;
          held = false;
          if (last) run();
          else setHover(null);
        }, CLICK_SETTLE_MS);
      };

      area.addEventListener('mousemove', onMove);
      area.addEventListener('mouseleave', onLeave);
      area.addEventListener('mousedown', onDown, true);
      window.addEventListener('mouseup', onUp, true);
      return {
        destroy() {
          area.removeEventListener('mousemove', onMove);
          area.removeEventListener('mouseleave', onLeave);
          area.removeEventListener('mousedown', onDown, true);
          window.removeEventListener('mouseup', onUp, true);
          window.clearTimeout(releaseTimer);
          if (frame) cancelAnimationFrame(frame);
        }
      };
    },

    props: {
      decorations(state) {
        const pluginState = blockHandlesPluginKey.getState(state) as BlockHandlesState | undefined;
        const hoveredPos = pluginState?.hoveredPos ?? null;
        const foldedPositions = headingFoldingPluginKey.getState(state)?.foldedPositions ?? new Set<number>();

        // Nothing changed that the handles depend on: the same decorations as last time
        const key = `${hoveredPos}|${[...foldedPositions].join(',')}`;
        if (state.doc === lastDoc && key === lastKey) return lastSet;

        const wanted = new Map<number, HandleTarget>();
        const add = (targets: HandleTarget[]) => targets.forEach((t) => wanted.set(t.pos, t));

        if (hoveredPos !== null) {
          add(getHandleTargetsAt(state.doc, hoveredPos));
        }
        // A folded heading keeps its arrow, so a folded section is never hidden without a sign
        for (const pos of foldedPositions) {
          const node = state.doc.nodeAt(pos);
          if (node?.type.name === 'heading') {
            wanted.set(pos, { pos, end: pos + node.nodeSize, kind: 'heading', nested: false, item: false, topIndex: state.doc.resolve(pos).index(0) });
          }
        }

        const decos: Decoration[] = [];
        for (const b of wanted.values()) {
          const i = b.topIndex ?? -1;
          if (b.kind === 'heading') {
            // Headings show ONLY fold arrow in the margin, NEVER a grip
            const isFolded = foldedPositions.has(b.pos);
            decos.push(
              Decoration.widget(
                b.pos + 1,
                () => {
                  const btn = document.createElement('button');
                  btn.type = 'button';
                  btn.className = `heading-fold-arrow ${isFolded ? 'is-folded' : ''}`;
                  btn.setAttribute('data-handle-type', 'heading');
                  btn.setAttribute('data-pos', String(b.pos));
                  btn.setAttribute('data-index', String(i));
                  btn.setAttribute('aria-expanded', isFolded ? 'false' : 'true');
                  btn.setAttribute('title', isFolded ? 'Unfold section (Click) / Drag to move' : 'Fold section (Click) / Drag to move');
                  btn.innerHTML = FOLD_ARROW_SVG;
                  return btn;
                },
                { side: -1, key: `hfold-${b.pos}-${isFolded ? 'f' : 'o'}` }
              )
            );
          } else if (b.kind === 'callout') {
            // Callouts show NO grip. They have an invisible 24 px margin strip beside them that grabs
            decos.push(
              Decoration.widget(
                b.pos + 1,
                () => {
                  const strip = document.createElement('div');
                  strip.className = 'co-margin-grab';
                  strip.setAttribute('data-handle-type', 'callout');
                  strip.setAttribute('data-pos', String(b.pos));
                  strip.setAttribute('data-index', String(i));
                  strip.setAttribute('title', 'Drag to move');
                  return strip;
                },
                { side: -1, key: `comargin-${b.pos}` }
              )
            );
          } else {
            // Other blocks (paragraphs, lists, code, tables, quotes, images, file chips) show 24 px grip
            decos.push(
              Decoration.widget(
                b.pos + 1,
                () => {
                  const grip = document.createElement('button');
                  grip.type = 'button';
                  grip.className = `grip-handle${b.item ? ' grip-item' : ''}${b.nested ? ' grip-nested' : ''}`;
                  grip.setAttribute('data-handle-type', 'block');
                  grip.setAttribute('data-pos', String(b.pos));
                  grip.setAttribute('data-index', String(i));
                  grip.setAttribute('title', 'Drag to move');
                  grip.innerHTML = GRIP_ICON_SVG;
                  return grip;
                },
                { side: -1, key: `grip-${b.pos}` }
              )
            );
          }
        }

        lastDoc = state.doc;
        lastKey = key;
        lastSet = DecorationSet.create(state.doc, decos);
        return lastSet;
      }
    }
  });
}

export const BlockHandlesExtension = Extension.create<BlockHandlesOptions>({
  name: 'blockHandles',

  addOptions() {
    return {
      getDragHintShown: () => true,
      onSetDragHintShown: () => {}
    };
  },

  addProseMirrorPlugins() {
    return [createBlockHandlesPlugin(this.options)];
  }
});
