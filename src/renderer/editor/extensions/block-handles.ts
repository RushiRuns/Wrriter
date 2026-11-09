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

  const visitList = (list: ProseMirrorNode, listPos: number, nested: boolean) => {
    list.forEach((item, offset) => {
      const pos = listPos + 1 + offset;
      targets.push({ pos, end: pos + item.nodeSize, kind: 'grip', nested, item: true });
      // Items inside this item that are lists have their own items
      item.forEach((child, childOffset) => {
        if (LIST_TYPES.has(child.type.name)) visitList(child, pos + 1 + childOffset, true);
      });
    });
  };

  const visitBlock = (node: ProseMirrorNode, pos: number, nested: boolean, topIndex?: number) => {
    const type = node.type.name;
    if (ITEM_TYPES.has(type)) return; // reached through its list
    if (LIST_TYPES.has(type)) {
      visitList(node, pos, nested);
      return;
    }
    if (type === 'heading') {
      // A heading folds from its arrow. Inside a callout or a quote it has no handle.
      if (!nested) targets.push({ pos, end: pos + node.nodeSize, kind: 'heading', nested, item: false, topIndex });
      return;
    }
    if (type === 'callout' && !nested) {
      targets.push({ pos, end: pos + node.nodeSize, kind: 'callout', nested, item: false, topIndex });
    } else {
      targets.push({ pos, end: pos + node.nodeSize, kind: 'grip', nested, item: false, topIndex });
    }
    if (type === 'callout' || type === 'blockquote') {
      node.forEach((child, offset) => visitBlock(child, pos + 1 + offset, true));
    }
  };

  let index = 0;
  doc.forEach((node, pos) => visitBlock(node, pos, false, index++));
  return targets;
}

export interface BlockHandlesOptions {
  getDragHintShown?: () => boolean;
  onSetDragHintShown?: () => void;
}

export function createBlockHandlesPlugin(options?: BlockHandlesOptions): Plugin {
  return new Plugin({
    key: blockHandlesPluginKey,

        props: {
          decorations(state) {
            const decos: Decoration[] = [];
            const targets = getHandleTargets(state.doc);
            const foldingState = headingFoldingPluginKey.getState(state);
            const foldedPositions = foldingState?.foldedPositions || new Set<number>();

            // The innermost block holding the caret is the active one, so its controls also show
            // while typing in it (not those of the callout or list around it)
            const caret = state.selection.from;
            let active: HandleTarget | null = null;
            for (const t of targets) {
              if (caret >= t.pos && caret <= t.end && (!active || t.end - t.pos < active.end - active.pos)) active = t;
            }

            for (const b of targets) {
              const i = b.topIndex ?? -1;
              const isActive = active === b;

              // Mark active block with is-active-block class so controls fade in on caret focus as well as hover
              decos.push(
                Decoration.node(b.pos, b.end, {
                  class: isActive ? 'has-handle is-active-block' : 'has-handle'
                })
              );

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
                    { side: -1, key: `hfold-${b.pos}` }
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

            return DecorationSet.create(state.doc, decos);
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
