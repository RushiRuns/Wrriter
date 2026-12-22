import { Extension } from '@tiptap/core';
import { EditorView } from '@tiptap/pm/view';
import { Plugin, PluginKey, TextSelection, type Transaction } from '@tiptap/pm/state';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { getHeadingSection, headingFoldingPluginKey, type BlockInfo } from './heading-folding';
import {
  DURATION_BASE,
  EASE_ARRIVE,
  EASE_LEAVE,
  getEffectiveDuration,
  isReducedMotionActive
} from '../../motion';
import { applyListItemMove, listDropPlaces, nearestDropPlace } from './list-drag';

export const blockDragPluginKey = new PluginKey('blockDrag');

export interface BlockDragOptions {
  getDragHintShown?: () => boolean;
  onSetDragHintShown?: () => void;
}

/**
 * The block being dragged, and the blocks it can be dropped among: its siblings, the other blocks
 * of the same container (the note, a callout, a quote or a list). A block only moves inside its own
 * container, so a list item stays in a list and a callout always keeps its blocks.
 */
export interface BlockContext {
  parent: ProseMirrorNode;
  /** Position where the container's content starts (0 for the note itself) */
  parentStart: number;
  siblings: BlockInfo[];
  source: BlockInfo;
  /** For a top-level heading: its whole section (the heading and everything under it) */
  section: { from: number; to: number; blocks: BlockInfo[] } | null;
}

export function getBlockContext(doc: ProseMirrorNode, pos: number): BlockContext | null {
  const node = doc.nodeAt(pos);
  if (!node) return null;

  const $pos = doc.resolve(pos);
  const parent = $pos.parent;
  const parentStart = $pos.start();

  const siblings: BlockInfo[] = [];
  parent.forEach((child, offset, index) => {
    const childPos = parentStart + offset;
    siblings.push({
      index,
      pos: childPos,
      endPos: childPos + child.nodeSize,
      node: child,
      type: child.type.name,
      level: child.type.name === 'heading' ? (child.attrs['level'] as number) || 1 : undefined
    });
  });

  const source = siblings.find((s) => s.pos === pos);
  if (!source) return null;

  let section: BlockContext['section'] = null;
  if ($pos.depth === 0 && source.type === 'heading') {
    const sec = getHeadingSection(doc, source.index);
    section = { from: sec.from, to: sec.to, blocks: sec.sectionBlocks };
  }

  return { parent, parentStart, siblings, source, section };
}

/**
 * Moves the range moveFrom..moveTo to targetPos (a boundary between sibling blocks) inside tr.
 * Returns where the moved range now starts, or null when nothing moves (dropped in place, or
 * inside the range itself).
 */
export function applyBlockMove(
  tr: Transaction,
  moveFrom: number,
  moveTo: number,
  targetPos: number
): number | null {
  if (targetPos === moveFrom || targetPos === moveTo) return null;
  if (targetPos > moveFrom && targetPos < moveTo) return null;

  const slice = tr.doc.slice(moveFrom, moveTo);
  if (targetPos < moveFrom) {
    tr.delete(moveFrom, moveTo);
    tr.insert(targetPos, slice.content);
    return targetPos;
  }
  tr.insert(targetPos, slice.content);
  tr.delete(moveFrom, moveTo);
  return targetPos - (moveTo - moveFrom);
}

/**
 * While a heading or a callout is dragged, an open one folds to a single row: a heading hides its
 * section, a callout hides its body. Returns the function that puts every class back, so Escape,
 * a drop in place and a drop elsewhere all leave the note as it was.
 */
export function foldForDrag(input: {
  sourceDom: HTMLElement | null;
  type: string;
  wasFolded: boolean;
  sectionDoms: HTMLElement[];
}): () => void {
  const added: Array<[HTMLElement, string]> = [];
  const add = (el: HTMLElement, cls: string) => {
    el.classList.add(cls);
    added.push([el, cls]);
  };

  if (input.sourceDom) {
    add(input.sourceDom, 'wr-block-lifted');
    const folds = input.type === 'heading' || input.type === 'callout';
    if (folds && !input.wasFolded) {
      add(input.sourceDom, 'wr-drag-folded');
      if (input.type === 'heading') input.sectionDoms.forEach((el) => add(el, 'wr-drag-hidden'));
    }
  }

  return () => {
    for (const [el, cls] of added) el.classList.remove(cls);
  };
}

/** Escape: the faint copy glides back to where the block is, at Base. With reduced motion it is just gone. */
export function glideGhostBack(
  ghost: HTMLElement,
  target: { left: number; top: number }
): Animation | null {
  if (isReducedMotionActive() || typeof ghost.animate !== 'function') {
    ghost.remove();
    return null;
  }
  const dx = target.left - (parseFloat(ghost.style.left) || 0);
  const dy = target.top - (parseFloat(ghost.style.top) || 0);
  const animation = ghost.animate(
    [
      { transform: 'translate(0, 0)', opacity: 0.7 },
      { transform: `translate(${dx}px, ${dy}px)`, opacity: 0 }
    ],
    { duration: getEffectiveDuration(DURATION_BASE), easing: EASE_LEAVE, fill: 'forwards' }
  );
  animation.onfinish = () => ghost.remove();
  return animation;
}

/** A dropped block (in place or elsewhere) settles from its lifted look at Base. Instant with reduced motion. */
export function settleBlock(el: HTMLElement): Animation | null {
  if (isReducedMotionActive() || typeof el.animate !== 'function') return null;
  return el.animate(
    [
      { transform: 'translateY(-4px)', boxShadow: 'var(--sh-2)' },
      { transform: 'translateY(0)', boxShadow: '0 0 0 transparent' }
    ],
    { duration: getEffectiveDuration(DURATION_BASE), easing: EASE_ARRIVE }
  );
}

/** The fold arrow of a heading, the grab area of a callout and the callout's icon: where the tooltip is shown */
export function hintTargetFor(target: Element | null): HTMLElement | null {
  return (target?.closest('.heading-fold-arrow, .co-margin-grab, .ch-icon') as HTMLElement | null) ?? null;
}

/** Starts the wait for the pointer to rest on a handle; the "Drag to move" tooltip shows after it, once ever. */
export function scheduleDragHint(anchorEl: HTMLElement, options: BlockDragOptions): void {
  if (options.getDragHintShown?.()) return;
  showDragTooltip(
    anchorEl,
    () => options.onSetDragHintShown?.(),
    () => !options.getDragHintShown?.()
  );
}

/** The pointer left the handle (or pressed it) before it rested: no tooltip. */
export function cancelDragHint(): void {
  if (tooltipTimer) clearTimeout(tooltipTimer);
  tooltipTimer = null;
}

export const BlockDragExtension = Extension.create<BlockDragOptions>({
  name: 'blockDrag',

  addOptions() {
    return {
      getDragHintShown: () => true,
      onSetDragHintShown: () => {}
    };
  },

  addProseMirrorPlugins() {
    const options = this.options;

    return [
      new Plugin({
        key: blockDragPluginKey,

        props: {
          handleDOMEvents: {
            mousedown(view, event) {
              const target = event.target as HTMLElement;

              // Pressing a handle starts a click or a drag, not a hover: no tooltip
              cancelDragHint();

              // Check if mousedown is on an eligible drag handle
              const headingArrow = target.closest('.heading-fold-arrow') as HTMLElement | null;
              const coMarginGrab = target.closest('.co-margin-grab') as HTMLElement | null;
              const coIcon = target.closest('.ch-icon') as HTMLElement | null;
              const coLeftBar = target.closest('.co') ? (event.offsetX <= 12 ? (target.closest('.co') as HTMLElement) : null) : null;
              const gripHandle = target.closest('.grip-handle') as HTMLElement | null;

              if (!headingArrow && !coMarginGrab && !coIcon && !coLeftBar && !gripHandle) {
                return false;
              }

              const handleEl = headingArrow || coMarginGrab || coIcon || coLeftBar || gripHandle!;
              const isHeadingArrow = Boolean(headingArrow);
              const isCoIcon = Boolean(coIcon);

              const startX = event.clientX;
              const startY = event.clientY;
              let isDragging = false;
              let ghostEl: HTMLElement | null = null;
              let dropIndicatorEl: HTMLElement | null = null;
              let autoScrollRaf: number | null = null;
              let restoreFold: (() => void) | null = null;

              const editorDom = view.dom as HTMLElement;
              const scrollContainer = editorDom.closest('.edscroll') as HTMLElement | null;
              // The drop line lives beside the note's text, not in it: the editor removes anything it
              // did not draw itself
              const lineHolder = editorDom.parentElement ?? editorDom;

              // Find target block pos
              const posAttr = handleEl.getAttribute('data-pos');
              let targetBlockPos = posAttr !== null ? parseInt(posAttr, 10) : -1;

              if (targetBlockPos === -1) {
                // Resolve from coords
                const coordsPos = view.posAtCoords({ left: event.clientX, top: event.clientY });
                if (coordsPos) {
                  const $p = view.state.doc.resolve(coordsPos.pos);
                  if ($p.depth >= 1) {
                    targetBlockPos = $p.before(1);
                  }
                }
              }

              if (targetBlockPos === -1) return false;

              const context = getBlockContext(view.state.doc, targetBlockPos);
              if (!context) return false;

              const sourceBlock = context.source;
              const isHeading = sourceBlock.type === 'heading';
              // A point of a list is not held to its own list: it goes anywhere in the note
              const isItem = sourceBlock.type === 'listItem' || sourceBlock.type === 'taskItem';

              // The range that moves: a heading carries its whole section, any other block is itself
              // (a list item with its nested items)
              const moveFrom = context.section ? context.section.from : sourceBlock.pos;
              const moveTo = context.section ? context.section.to : sourceBlock.endPos;

              // Check if heading or callout was folded before drag
              const foldingState = headingFoldingPluginKey.getState(view.state);
              const wasHeadingFolded = isHeading && (foldingState?.foldedPositions.has(sourceBlock.pos) ?? false);
              const wasCalloutFolded = sourceBlock.type === 'callout' && Boolean(sourceBlock.node.attrs['folded']);

              const domOf = (pos: number): HTMLElement | null => {
                try {
                  const nodeDom = view.nodeDOM(pos);
                  return nodeDom instanceof HTMLElement ? nodeDom : null;
                } catch {
                  return null;
                }
              };

              // Find the DOM element corresponding to sourceBlock
              const sourceDomNode = domOf(sourceBlock.pos);

              // Puts the note's elements back as they were, and removes the copy and the drop line.
              // glide: the copy glides back to the block first (Escape).
              const cleanupDrag = (glide = false) => {
                restoreFold?.();
                restoreFold = null;

                if (ghostEl) {
                  const ghost = ghostEl;
                  ghostEl = null;
                  const rect = sourceDomNode?.getBoundingClientRect();
                  if (glide && rect) {
                    glideGhostBack(ghost, { left: rect.left, top: rect.top });
                  } else {
                    ghost.remove();
                  }
                }
                if (dropIndicatorEl && dropIndicatorEl.parentNode) {
                  dropIndicatorEl.parentNode.removeChild(dropIndicatorEl);
                  dropIndicatorEl = null;
                }
                if (autoScrollRaf !== null) {
                  cancelAnimationFrame(autoScrollRaf);
                  autoScrollRaf = null;
                }
                document.body.style.cursor = '';
                window.removeEventListener('mousemove', onMouseMove);
                window.removeEventListener('mouseup', onMouseUp);
                window.removeEventListener('keydown', onKeyDown);
              };

              const onKeyDown = (e: KeyboardEvent) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  cleanupDrag(true);
                }
              };

              let currentDropTargetPos: number | null = null;

              const onMouseMove = (moveEvent: MouseEvent) => {
                const dx = moveEvent.clientX - startX;
                const dy = moveEvent.clientY - startY;
                const dist = Math.hypot(dx, dy);

                if (!isDragging) {
                  if (dist > 4) {
                    isDragging = true;
                    document.body.style.cursor = 'grabbing';

                    // 1. Lift the block with a soft shadow, and fold an open heading or callout to one row
                    restoreFold = foldForDrag({
                      sourceDom: sourceDomNode,
                      type: sourceBlock.type,
                      wasFolded: isHeading ? wasHeadingFolded : wasCalloutFolded,
                      sectionDoms: (context.section?.blocks ?? [])
                        .slice(1)
                        .map((b) => domOf(b.pos))
                        .filter((el): el is HTMLElement => el !== null)
                    });

                    // 2. Create faint copy (ghost) following pointer
                    ghostEl = document.createElement('div');
                    ghostEl.className = 'wr-drag-ghost';
                    const label = isHeading
                      ? `Heading (${sourceBlock.node.textContent.slice(0, 30)}) + section`
                      : sourceBlock.type === 'callout'
                        ? `Callout: ${sourceBlock.node.attrs['title'] || 'Notice'}`
                        : (isItem ? sourceBlock.node.firstChild : sourceBlock.node)?.textContent.slice(0, 40) || 'Block';
                    ghostEl.textContent = label;
                    document.body.appendChild(ghostEl);

                    // 3. Create drop indicator line
                    dropIndicatorEl = document.createElement('div');
                    dropIndicatorEl.className = 'wr-drop-indicator';
                    lineHolder.appendChild(dropIndicatorEl);
                  } else {
                    return;
                  }
                }

                // Update ghost position
                if (ghostEl) {
                  ghostEl.style.left = `${moveEvent.clientX + 14}px`;
                  ghostEl.style.top = `${moveEvent.clientY + 14}px`;
                }

                // Auto-scroll when near top/bottom (Speed tuned: 10 px/frame ~600 px/s)
                if (scrollContainer) {
                  const rect = scrollContainer.getBoundingClientRect();
                  const topThreshold = rect.top + 48;
                  const bottomThreshold = rect.bottom - 48;

                  if (autoScrollRaf !== null) {
                    cancelAnimationFrame(autoScrollRaf);
                    autoScrollRaf = null;
                  }

                  if (moveEvent.clientY < topThreshold) {
                    const scrollUp = () => {
                      scrollContainer.scrollTop -= 10;
                      autoScrollRaf = requestAnimationFrame(scrollUp);
                    };
                    autoScrollRaf = requestAnimationFrame(scrollUp);
                  } else if (moveEvent.clientY > bottomThreshold) {
                    const scrollDown = () => {
                      scrollContainer.scrollTop += 10;
                      autoScrollRaf = requestAnimationFrame(scrollDown);
                    };
                    autoScrollRaf = requestAnimationFrame(scrollDown);
                  }
                }

                if (isItem) {
                  const holderBox = lineHolder.getBoundingClientRect();
                  const places = listDropPlaces(view.state.doc, sourceBlock.pos, (pos) => domOf(pos)?.getBoundingClientRect() ?? null);
                  const place = nearestDropPlace(places, moveEvent.clientX, moveEvent.clientY);
                  currentDropTargetPos = place?.pos ?? null;
                  if (dropIndicatorEl && place) {
                    // A line that starts further right, with a faint lead-in: the point goes under the one above
                    dropIndicatorEl.classList.toggle('wr-drop-sub', Boolean(place.sub));
                    dropIndicatorEl.style.top = `${place.top - holderBox.top}px`;
                    dropIndicatorEl.style.left = `${place.left - holderBox.left}px`;
                    dropIndicatorEl.style.right = `${holderBox.right - place.right}px`;
                  }
                  return;
                }

                // Position drop indicator among the blocks of the same container
                const currentBlocks = (getBlockContext(view.state.doc, sourceBlock.pos) ?? context).siblings;
                let closestBoundaryPos = 0;
                let minDeltaY = Infinity;
                let targetTopPx = 0;
                let targetRect: DOMRect | null = null;

                const holderRect = lineHolder.getBoundingClientRect();

                for (let i = 0; i < currentBlocks.length; i++) {
                  const cb = currentBlocks[i]!;
                  const domEl = domOf(cb.pos);
                  if (!domEl) continue;

                  const bRect = domEl.getBoundingClientRect();
                  // A block hidden for the drag (the section of the heading being carried) has no place to drop on
                  if (bRect.width === 0 && bRect.height === 0) continue;
                  const midY = bRect.top + bRect.height / 2;

                  if (moveEvent.clientY < midY) {
                    const delta = Math.abs(moveEvent.clientY - bRect.top);
                    if (delta < minDeltaY) {
                      minDeltaY = delta;
                      closestBoundaryPos = cb.pos;
                      targetTopPx = bRect.top - holderRect.top;
                      targetRect = bRect;
                    }
                    break;
                  } else {
                    const delta = Math.abs(moveEvent.clientY - bRect.bottom);
                    if (delta < minDeltaY) {
                      minDeltaY = delta;
                      closestBoundaryPos = cb.endPos;
                      targetTopPx = bRect.bottom - holderRect.top;
                      targetRect = bRect;
                    }
                  }
                }

                currentDropTargetPos = closestBoundaryPos;
                if (dropIndicatorEl) {
                  dropIndicatorEl.style.top = `${targetTopPx}px`;
                  // Among the blocks of a callout, quote or list the line follows their width and indent
                  if (context.parent.type.name !== 'doc' && targetRect) {
                    dropIndicatorEl.style.left = `${targetRect.left - holderRect.left}px`;
                    dropIndicatorEl.style.right = `${holderRect.right - targetRect.right}px`;
                  }
                }
              };

              const onMouseUp = () => {
                if (!isDragging) {
                  // IT WAS A CLICK WITHOUT DRAGGING (< 4 px)!
                  cleanupDrag();

                  if (isHeadingArrow) {
                    // Toggle fold on heading
                    const tr = view.state.tr.setMeta(headingFoldingPluginKey, {
                      type: 'toggle',
                      pos: sourceBlock.pos
                    });
                    view.dispatch(tr);
                    return;
                  }

                  if (isCoIcon) {
                    // Open Callout type dropdown menu
                    showCalloutTypeDropdown(view, sourceBlock.pos, handleEl);
                    return;
                  }

                  return;
                }

                // IT WAS A DRAG!
                const targetPos = currentDropTargetPos;
                cleanupDrag();

                const tr = view.state.tr;
                const newFrom =
                  targetPos === null
                    ? null
                    : isItem
                      ? applyListItemMove(tr, sourceBlock.pos, targetPos)
                      : applyBlockMove(tr, moveFrom, moveTo, targetPos);

                if (newFrom === null) {
                  // Dropped in place: it opens again where it was and settles at Base
                  if (sourceDomNode) settleBlock(sourceDomNode);
                  return;
                }

                tr.setSelection(TextSelection.near(tr.doc.resolve(newFrom)));
                view.dispatch(tr);

                // The block settles where it landed at Base
                const landed = domOf(newFrom);
                if (landed) settleBlock(landed);
              };

              window.addEventListener('mousemove', onMouseMove);
              window.addEventListener('mouseup', onMouseUp);
              window.addEventListener('keydown', onKeyDown);

              return true;
            },

            // "Drag to move": the first time the pointer rests on a fold arrow or a callout grab area
            mouseover(_view, event) {
              const handle = hintTargetFor(event.target as Element | null);
              if (handle) scheduleDragHint(handle, options);
              return false;
            },

            mouseout(_view, event) {
              const handle = hintTargetFor(event.target as Element | null);
              if (!handle) return false;
              const to = event.relatedTarget as Node | null;
              if (to && handle.contains(to)) return false;
              cancelDragHint();
              return false;
            }
          }
        }
      })
    ];
  }
});

/**
 * Shows the "Drag to move" tooltip once. It appears after the pointer has rested for 500 ms, and
 * only if shouldShow still says so at that moment.
 */
let activeTooltipEl: HTMLElement | null = null;
let tooltipTimer: ReturnType<typeof setTimeout> | null = null;

export function showDragTooltip(
  anchorEl: HTMLElement,
  onShown: () => void,
  shouldShow: () => boolean = () => true
): void {
  if (tooltipTimer) clearTimeout(tooltipTimer);

  tooltipTimer = setTimeout(() => {
    tooltipTimer = null;
    if (!shouldShow()) return;

    if (activeTooltipEl) {
      activeTooltipEl.remove();
      activeTooltipEl = null;
    }

    const tip = document.createElement('div');
    tip.className = 'wr-drag-tooltip';
    tip.textContent = 'Drag to move';

    const rect = anchorEl.getBoundingClientRect();
    tip.style.left = `${rect.left + rect.width / 2}px`;
    tip.style.top = `${rect.top - 28}px`;

    document.body.appendChild(tip);
    activeTooltipEl = tip;
    onShown();

    setTimeout(() => {
      tip.style.opacity = '0';
      setTimeout(() => tip.remove(), 180);
    }, 2500);
  }, 500);
}

/**
 * Displays the Callout type dropdown menu on icon click.
 */
export function showCalloutTypeDropdown(
  view: EditorView,
  calloutPos: number,
  anchorEl: HTMLElement
): void {
  const existing = document.querySelector('.co-type-dropdown');
  if (existing) existing.remove();

  const types = [
    { type: 'info', label: 'Info' },
    { type: 'tip', label: 'Tip' },
    { type: 'warning', label: 'Warning' },
    { type: 'danger', label: 'Danger' },
    { type: 'note', label: 'Note' },
    { type: 'quote', label: 'Quote' }
  ];

  const menu = document.createElement('div');
  menu.className = 'co-type-dropdown';

  const rect = anchorEl.getBoundingClientRect();
  menu.style.left = `${rect.left}px`;
  menu.style.top = `${rect.bottom + 4}px`;

  for (const item of types) {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = `co-type-item ${item.type}`;
    row.textContent = item.label;
    row.onclick = (e) => {
      e.stopPropagation();
      menu.remove();

      const $pos = view.state.doc.resolve(calloutPos);
      const node = $pos.nodeAfter;
      if (node && node.type.name === 'callout') {
        const tr = view.state.tr.setNodeMarkup(calloutPos, undefined, {
          ...node.attrs,
          type: item.type
        });
        view.dispatch(tr);
      }
    };
    menu.appendChild(row);
  }

  const closeDropdown = (e: MouseEvent) => {
    if (!menu.contains(e.target as Node)) {
      menu.remove();
      window.removeEventListener('click', closeDropdown);
    }
  };

  setTimeout(() => window.addEventListener('click', closeDropdown), 0);
  document.body.appendChild(menu);
}
