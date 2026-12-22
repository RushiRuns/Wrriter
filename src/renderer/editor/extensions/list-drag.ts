/**
 * Dragging one point of a list. It can be dropped among the points of any list, under another point
 * as its sub-point, or between other blocks. It takes its sub-points with it, and a checkbox stays a
 * checkbox: dropped among bullets or numbers it splits that list rather than losing its tick.
 */
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { Transaction } from '@tiptap/pm/state';
import { canJoin } from '@tiptap/pm/transform';

const LIST_TYPES = new Set(['bulletList', 'orderedList', 'taskList']);
const ITEM_TYPES = new Set(['listItem', 'taskItem']);
const BOX_TYPES = new Set(['callout', 'blockquote']);

/** How far to the right of a point the line for "make it a sub-point" sits */
export const SUB_POINT_INDENT = 28;
/** Places this close in height are told apart by where the pointer is from left to right */
const SAME_HEIGHT = 8;

/** A place the dragged point can go: a position in the note, and where the drop line shows for it */
export interface DropPlace {
  pos: number;
  top: number;
  left: number;
  right: number;
  /** The point would go under the one above, not beside it */
  sub?: boolean;
}

/** The part of an element's box the drop line needs */
export interface PlaceRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
}

/** Every place the point at itemPos could be dropped. rectOf gives the box of the block at a position. */
export function listDropPlaces(
  doc: ProseMirrorNode,
  itemPos: number,
  rectOf: (pos: number) => PlaceRect | null
): DropPlace[] {
  const item = doc.nodeAt(itemPos);
  if (!item) return [];
  const itemEnd = itemPos + item.nodeSize;
  const places: DropPlace[] = [];

  const add = (node: ProseMirrorNode, pos: number, subPoint: boolean) => {
    const rect = rectOf(pos);
    // A block hidden in a folded section has no place to drop on
    if (!rect || (rect.width === 0 && rect.height === 0)) return;
    places.push({ pos, top: rect.top, left: rect.left, right: rect.right });
    places.push({ pos: pos + node.nodeSize, top: rect.bottom, left: rect.left, right: rect.right });
    // A point with no sub-points yet has no line of its own to drop "under" it
    if (subPoint && !LIST_TYPES.has(node.lastChild!.type.name)) {
      places.push({ pos: pos + node.nodeSize - 1, top: rect.bottom, left: rect.left + SUB_POINT_INDENT, right: rect.right, sub: true });
    }
  };

  doc.descendants((node, pos, parent) => {
    if (pos >= itemPos && pos < itemEnd) return false;
    const name = node.type.name;
    if (ITEM_TYPES.has(name)) {
      add(node, pos, true);
      return true;
    }
    if (LIST_TYPES.has(name)) return true;
    if (parent && (parent === doc || BOX_TYPES.has(parent.type.name))) add(node, pos, false);
    return BOX_TYPES.has(name);
  });
  return places;
}

/** The place the pointer means: the nearest in height, then the nearest from left to right */
export function nearestDropPlace(places: DropPlace[], x: number, y: number): DropPlace | null {
  let best: DropPlace | null = null;
  let closest = Infinity;
  for (const place of places) closest = Math.min(closest, Math.abs(place.top - y));
  for (const place of places) {
    if (Math.abs(place.top - y) > closest + SAME_HEIGHT) continue;
    if (!best || Math.abs(place.left - x) < Math.abs(best.left - x)) best = place;
  }
  return best;
}

/** Whether a list of this kind can hold the item */
function holds(list: ProseMirrorNode, item: ProseMirrorNode): boolean {
  if (!LIST_TYPES.has(list.type.name)) return false;
  return (list.type.name === 'taskList') === (item.type.name === 'taskItem');
}

/** Joins the list at `pos` to a neighbour of the same kind, on both sides */
function joinNeighbours(tr: Transaction, pos: number): void {
  const node = tr.doc.nodeAt(pos);
  if (!node || !LIST_TYPES.has(node.type.name)) return;
  const end = pos + node.nodeSize;
  if (tr.doc.resolve(end).nodeAfter?.type === node.type && canJoin(tr.doc, end)) tr.join(end);
  if (tr.doc.resolve(pos).nodeBefore?.type === node.type && canJoin(tr.doc, pos)) tr.join(pos);
}

/**
 * Moves the point at itemPos to targetPos (a place from listDropPlaces) inside tr. Returns where the
 * point now starts, or null when nothing moves.
 */
export function applyListItemMove(tr: Transaction, itemPos: number, targetPos: number): number | null {
  const item = tr.doc.nodeAt(itemPos);
  if (!item || !ITEM_TYPES.has(item.type.name)) return null;
  const $item = tr.doc.resolve(itemPos);
  const list = $item.parent;
  const only = list.childCount === 1;
  // The list goes too when this was its only point
  const from = only ? $item.before() : itemPos;
  const to = only ? $item.after() : itemPos + item.nodeSize;
  if (targetPos >= from && targetPos <= to) return null;
  // Already the last sub-point of the point it was dropped under
  if (targetPos === to + 1 && tr.doc.resolve(targetPos).parent.type === list.type) return null;

  const start = tr.steps.length;
  tr.delete(from, to);
  let at = tr.mapping.slice(start).map(targetPos);
  const listOf = (content: ProseMirrorNode) =>
    list.type.create(list.type.name === 'orderedList' ? { ...list.attrs, start: 1 } : list.attrs, content);

  let $at = tr.doc.resolve(at);
  // A block place next to a list of the same kind is a place in that list
  if (!LIST_TYPES.has($at.parent.type.name)) {
    if ($at.nodeBefore?.type === list.type) at -= 1;
    else if ($at.nodeAfter?.type === list.type) at += 1;
    $at = tr.doc.resolve(at);
  }

  let moved: number;
  if (LIST_TYPES.has($at.parent.type.name)) {
    const target = $at.parent;
    if (holds(target, item)) {
      tr.insert(at, item);
      moved = at;
    } else {
      const index = $at.index();
      let insertAt: number;
      if (index === 0) insertAt = $at.before();
      else if (index === target.childCount) insertAt = $at.after();
      else {
        tr.split(at);
        insertAt = at + 1;
        // A numbered list goes on counting after the split
        if (target.type.name === 'orderedList') {
          const start = (target.attrs['start'] as number) || 1;
          tr.setNodeMarkup(insertAt, undefined, { ...target.attrs, start: start + index });
        }
      }
      tr.insert(insertAt, listOf(item));
      moved = insertAt + 1;
    }
  } else {
    if (!$at.parent.canReplaceWith($at.index(), $at.index(), list.type)) return null;
    tr.insert(at, listOf(item));
    moved = at + 1;
  }

  // Lists of one kind that now touch become one: around the point, and where it was taken from
  const map = tr.steps.length;
  const listStart = tr.doc.resolve(moved).before();
  joinNeighbours(tr, listStart);
  moved = tr.mapping.slice(map).map(moved);

  const left = tr.mapping.slice(start).map(from, -1);
  const $left = tr.doc.resolve(left);
  if ($left.nodeBefore && $left.nodeAfter && $left.nodeBefore.type === $left.nodeAfter.type &&
      LIST_TYPES.has($left.nodeBefore.type.name) && canJoin(tr.doc, left)) {
    const beforeJoin = tr.steps.length;
    tr.join(left);
    moved = tr.mapping.slice(beforeJoin).map(moved);
  }
  return moved;
}
