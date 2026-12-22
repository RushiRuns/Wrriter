import { describe, it, expect } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import * as N from '../../src/renderer/editor/extensions/nodes';
import { CalloutNode } from '../../src/renderer/editor/extensions/callout';
import { applyListItemMove, listDropPlaces, nearestDropPlace } from '../../src/renderer/editor/extensions/list-drag';
import { markdownToTipTapDoc, tipTapDocToMarkdown } from '../../src/renderer/editor/markdown-converter';

/** Dragging one point of a list: within its list, to another list, under a point, or out between blocks */

const schema = getSchema([
  N.DocNode, N.ParagraphNode, N.TextNode, N.HeadingNode, N.CodeBlockNode, N.BlockquoteNode, CalloutNode,
  N.BulletListNode, N.OrderedListNode, N.ListItemNode, N.TaskListNode, N.TaskItemNode, N.HorizontalRuleNode
]);

/** Drags the point reading `point` to a place beside `beside`, and returns the note as saved */
function move(markdown: string, point: string, beside: string, where: 'before' | 'after' | 'under'): string {
  const state = EditorState.create({ schema, doc: schema.nodeFromJSON(markdownToTipTapDoc(markdown) as any) });
  const find = (text: string) => {
    let at = -1;
    state.doc.descendants((node, pos, parent) => {
      const isLine = node.isTextblock && node.textContent === text;
      if (at < 0 && isLine) at = parent!.type.name.endsWith('Item') ? state.doc.resolve(pos).before() : pos;
      return at < 0;
    });
    return at;
  };
  const target = find(beside);
  const size = state.doc.nodeAt(target)!.nodeSize;
  const to = where === 'before' ? target : where === 'after' ? target + size : target + size - 1;
  const tr = state.tr;
  if (applyListItemMove(tr, find(point), to) === null) return markdown;
  return tipTapDocToMarkdown(tr.doc.toJSON() as any).trimEnd();
}

describe('moving a list point', () => {
  it.each([
    ['within its list', '- a\n- b\n- c', 'a', 'c', 'after', '- b\n- c\n- a'],
    ['with its sub-points', '- a\n  - sub\n- b', 'a', 'b', 'after', '- b\n- a\n  - sub'],
    ['under another point', '- a\n- b', 'b', 'a', 'under', '- a\n  - b'],
    ['out of a sub-list', '- a\n  - sub\n- b', 'sub', 'b', 'after', '- a\n- b\n- sub'],
    ['into a numbered list', '- a\n- b\n\n1. one\n2. two', 'a', 'one', 'after', '- b\n\n1. one\n2. a\n3. two'],
    ['a ticked task into bullets, keeping its tick', '- a\n- b\n\n- [x] done', 'done', 'a', 'after', '- a\n\n- [x] done\n\n- b'],
    ['out between two lines of text', 'x\n\ny\n\n- a\n- b', 'a', 'y', 'before', 'x\n\n- a\n\ny\n\n- b']
  ] as const)('%s', (_name, note, point, beside, where, result) => {
    expect(move(note, point, beside, where)).toBe(result);
  });

  it('joins the two halves of a list when the only point between them leaves', () => {
    expect(move('- a\n\n- [ ] t\n\n- b', 't', 'b', 'after')).toBe('- a\n- b\n\n- [ ] t');
  });

  it('changes nothing when dropped where it is', () => {
    expect(move('- a\n- b', 'a', 'a', 'after')).toBe('- a\n- b');
    expect(move('- a\n  - b', 'b', 'a', 'under')).toBe('- a\n  - b');
  });

  it('offers no place inside the dragged point, and picks the sub-point place from further right', () => {
    const state = EditorState.create({ schema, doc: schema.nodeFromJSON(markdownToTipTapDoc('- a\n- b\n  - c') as any) });
    let y = 0;
    const rects = new Map<number, number>();
    state.doc.descendants((_node, pos) => void rects.set(pos, (y += 10)));
    const rectOf = (pos: number) => {
      const top = rects.get(pos);
      return top === undefined ? null : { top, bottom: top + 5, left: 0, right: 100, width: 100, height: 5 };
    };
    // "b" and its sub-point are dragged: every place is outside them
    const posOfB = state.doc.child(0).child(0).nodeSize + 1;
    const size = state.doc.nodeAt(posOfB)!.nodeSize;
    const places = listDropPlaces(state.doc, posOfB, rectOf);
    expect(places.every((p) => p.pos <= posOfB || p.pos >= posOfB + size)).toBe(true);

    const underA = places.filter((p) => p.left > 0);
    expect(underA).toHaveLength(1);
    expect(nearestDropPlace(places, 30, underA[0]!.top)).toEqual(underA[0]);
    expect(nearestDropPlace(places, -40, underA[0]!.top)!.left).toBe(0);
  });
});
