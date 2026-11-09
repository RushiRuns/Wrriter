import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  DocNode,
  ParagraphNode,
  TextNode,
  HeadingNode,
  BlockquoteNode,
  BulletListNode,
  OrderedListNode,
  ListItemNode,
  TaskListNode,
  TaskItemNode
} from '../../src/renderer/editor/extensions/nodes';
import { CalloutNode } from '../../src/renderer/editor/extensions/callout';
import {
  createHeadingFoldingPlugin,
  headingFoldingPluginKey
} from '../../src/renderer/editor/extensions/heading-folding';
import {
  createBlockHandlesPlugin,
  blockHandlesPluginKey,
  getHandleTargets
} from '../../src/renderer/editor/extensions/block-handles';
import {
  getBlockContext,
  applyBlockMove,
  foldForDrag,
  glideGhostBack,
  settleBlock,
  hintTargetFor,
  scheduleDragHint,
  cancelDragHint
} from '../../src/renderer/editor/extensions/block-drag';
import { applyMotionSetting } from '../../src/renderer/motion';

/**
 * Regression tests for "Heading folding and block dragging: missing pieces".
 *
 * - The cursor could land in folded text (hidden blocks were only display:none).
 * - Handles existed only for top-level blocks: no grip per list item, none inside callouts or quotes.
 * - Dragging an open heading or callout added classes with no CSS (or "shut", which was never
 *   removed); Escape and a drop in place had no glide back and no settle.
 * - The "Drag to move" tooltip showed on mousedown on any handle instead of when the pointer rests
 *   on a fold arrow or a callout grab area.
 */

const schema = getSchema([
  DocNode,
  ParagraphNode,
  TextNode,
  HeadingNode,
  BlockquoteNode,
  CalloutNode,
  BulletListNode,
  OrderedListNode,
  ListItemNode,
  TaskListNode,
  TaskItemNode
]);

const css = readFileSync(join(__dirname, '../../src/renderer/styles/components.css'), 'utf-8');
const source = (p: string) => readFileSync(join(__dirname, '../../src', p), 'utf-8');

const p = (text = ''): PMNode => schema.node('paragraph', null, text ? [schema.text(text)] : []);
const h = (text: string, level = 1): PMNode => schema.node('heading', { level }, [schema.text(text)]);
const li = (text: string, ...nested: PMNode[]): PMNode => schema.node('listItem', null, [p(text), ...nested]);
const ul = (...items: PMNode[]): PMNode => schema.node('bulletList', null, items);
const callout = (children: PMNode[], folded = false): PMNode =>
  schema.node('callout', { type: 'info', title: '', folded, marker: null }, children);
const quote = (children: PMNode[]): PMNode => schema.node('blockquote', null, children);
const doc = (...c: PMNode[]): PMNode => schema.node('doc', null, c);

/** Position at the start of the text node holding `text` */
function startOf(d: PMNode, text: string): number {
  let found = -1;
  d.descendants((n, pos) => {
    if (found === -1 && n.isText && n.text === text) found = pos;
    return found === -1;
  });
  if (found === -1) throw new Error(`no text ${text}`);
  return found;
}
const endOf = (d: PMNode, text: string): number => startOf(d, text) + text.length;

// ---------------------------------------------------------------------------------------------
// The cursor skips folded text
// ---------------------------------------------------------------------------------------------

describe('The cursor never stays in folded text', () => {
  const d = doc(h('A'), p('a1'), p('a2'), h('B'), p('b1'));
  const fresh = () => EditorState.create({ schema, doc: d, plugins: [createHeadingFoldingPlugin()] });
  const fold = (s: EditorState) => s.apply(s.tr.setMeta(headingFoldingPluginKey, { type: 'toggle', pos: 0 }));
  const caretAt = (s: EditorState, pos: number) => s.apply(s.tr.setSelection(TextSelection.create(s.doc, pos)));

  it('folding a section with the caret inside it moves the caret to the end of the heading', () => {
    let s = caretAt(fresh(), startOf(d, 'a1') + 1);
    s = fold(s);
    expect(s.selection.head).toBe(endOf(d, 'A'));
  });

  it('moving down from the heading into the folded text lands after the section', () => {
    let s = fold(caretAt(fresh(), endOf(d, 'A')));
    s = caretAt(s, startOf(d, 'a1')); // what ArrowDown does: a position inside the hidden block
    expect(s.selection.head).toBe(startOf(d, 'B'));
  });

  it('moving up from after the section into the folded text lands at the end of the heading', () => {
    let s = fold(caretAt(fresh(), startOf(d, 'B')));
    s = caretAt(s, endOf(d, 'a2'));
    expect(s.selection.head).toBe(endOf(d, 'A'));
  });

  it('a folded section at the end of the note sends the caret back to its heading', () => {
    const tail = doc(h('A'), p('a1'));
    let s = EditorState.create({ schema, doc: tail, plugins: [createHeadingFoldingPlugin()] });
    s = s.apply(s.tr.setMeta(headingFoldingPluginKey, { type: 'toggle', pos: 0 }));
    s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, startOf(tail, 'a1') + 1)));
    expect(s.selection.head).toBe(endOf(tail, 'A'));
  });

  it('leaves the caret alone when it is in visible text, folded or not', () => {
    const s = caretAt(fold(fresh()), startOf(d, 'B') + 1);
    expect(s.selection.head).toBe(startOf(d, 'B') + 1);
    const open = caretAt(fresh(), startOf(d, 'a1') + 1);
    expect(open.selection.head).toBe(startOf(d, 'a1') + 1);
  });

  it('keeps the caret out of a folded callout too', () => {
    const c = doc(p('before'), callout([p('inside')], true), p('after'));
    let s = EditorState.create({ schema, doc: c, plugins: [createHeadingFoldingPlugin()] });
    s = s.apply(s.tr.setSelection(TextSelection.create(s.doc, startOf(c, 'inside') + 2)));
    expect(s.selection.head).not.toBe(startOf(c, 'inside') + 2);
    const head = s.selection.head;
    const inside = startOf(c, 'inside');
    expect(head < inside || head > inside + 'inside'.length).toBe(true);
  });
});

// ---------------------------------------------------------------------------------------------
// Handles for list items and for blocks inside callouts and quotes
// ---------------------------------------------------------------------------------------------

describe('Handles reach list items and blocks inside callouts and quotes', () => {
  /** The handle widgets the plugin draws with the caret at caretPos, and the block under the pointer if given */
  const handles = (d: PMNode, caretPos: number, hoverPos?: number, folded?: number[]) => {
    const plugins = [createBlockHandlesPlugin(), createHeadingFoldingPlugin()];
    let state = EditorState.create({ schema, doc: d, plugins });
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, caretPos)));
    for (const pos of folded ?? []) state = state.apply(state.tr.setMeta(headingFoldingPluginKey, { type: 'toggle', pos }));
    if (hoverPos !== undefined) state = state.apply(state.tr.setMeta(blockHandlesPluginKey, { hover: hoverPos }));
    const plugin = state.plugins[0]!;
    const set = plugin.props.decorations!.call(plugin, state) as any;
    return { keys: (set.find() as any[]).map((x) => x.spec?.key as string).filter(Boolean), state, plugin, set };
  };
  const itemPos = (d: PMNode, text: string): number => {
    let found = -1;
    d.descendants((n, pos) => {
      if (n.type.name === 'listItem' && n.firstChild?.textContent === text && found === -1) found = pos;
      return true;
    });
    return found;
  };

  it('gives every list item its own grip, nested items included, and the list none of its own', () => {
    const d = doc(ul(li('one'), li('two', ul(li('two-a'), li('two-b'))), li('three')));
    const targets = getHandleTargets(d).filter((t) => t.kind === 'grip');
    expect(targets).toHaveLength(5);
    expect(targets.every((t) => d.nodeAt(t.pos)?.type.name === 'listItem')).toBe(true);
  });

  it('gives task items a grip too', () => {
    const d = doc(schema.node('taskList', null, [schema.node('taskItem', { checked: false }, [p('a')])]));
    expect(getHandleTargets(d).filter((t) => t.kind === 'grip')).toHaveLength(1);
  });

  it('draws a grip only for the list item holding the caret, none for the list or the other items', () => {
    const d = doc(ul(li('one'), li('two', ul(li('two-a'))), li('three')));
    const { keys } = handles(d, startOf(d, 'two') + 1);
    expect(keys).toEqual([`grip-${itemPos(d, 'two')}`]);
  });

  it('draws the grip of the item under the pointer as well', () => {
    const d = doc(ul(li('one'), li('two'), li('three')));
    const { keys } = handles(d, startOf(d, 'two') + 1, itemPos(d, 'one'));
    expect(keys.sort()).toEqual([`grip-${itemPos(d, 'one')}`, `grip-${itemPos(d, 'two')}`].sort());
  });

  it('inside a callout: its margin strip and the grip of the block holding the caret', () => {
    const d = doc(callout([p('first'), p('second')]));
    const { keys } = handles(d, startOf(d, 'first') + 1);
    expect(keys).toContain('comargin-0');
    expect(keys.filter((k) => k.startsWith('grip-'))).toEqual([`grip-${startOf(d, 'first') - 1}`]);
  });

  it('inside a quote: the quote\'s own grip and the grip of the block holding the caret', () => {
    const d = doc(quote([p('q1'), p('q2')]));
    const { keys } = handles(d, startOf(d, 'q2') + 1);
    expect(keys.filter((k) => k.startsWith('grip-')).sort()).toEqual(['grip-0', `grip-${startOf(d, 'q2') - 1}`].sort());
  });

  it('a heading gets only its fold arrow, never a grip', () => {
    const d = doc(h('Title'), p('text'));
    const { keys } = handles(d, startOf(d, 'Title') + 1);
    expect(keys).toEqual(['hfold-0-o']);
  });

  it('a folded heading keeps its arrow when the caret is somewhere else', () => {
    const d = doc(h('A'), p('a1'), h('B'), p('b1'));
    const { keys } = handles(d, startOf(d, 'b1') + 1, undefined, [0]);
    expect(keys).toContain('hfold-0-f');
  });

  it('a note of ten thousand blocks has a handful of decorations, not twenty thousand', () => {
    const blocks = Array.from({ length: 10000 }, (_, i) => p(`Block ${i}`));
    const d = doc(...blocks);
    const middle = d.child(0).nodeSize * 5000 + 2;
    const started = performance.now();
    const { set } = handles(d, middle, d.child(0).nodeSize * 7000);
    expect((set.find() as any[]).length).toBeLessThanOrEqual(3);
    expect(performance.now() - started).toBeLessThan(500);
  });

  it('the same decorations come back while nothing they depend on has changed', () => {
    const d = doc(ul(li('one'), li('two')));
    const first = handles(d, startOf(d, 'one') + 1);
    const again = first.plugin.props.decorations!.call(first.plugin, first.state);
    expect(again).toBe(first.set);
  });

  it('follows the pointer: hovering another block moves the handle there', () => {
    const d = doc(p('one'), p('two'), p('three'));
    const hover = d.child(0).nodeSize + d.child(1).nodeSize;
    const { keys } = handles(d, 1, hover);
    expect(keys).toContain(`grip-${hover}`);
  });

  it('styles the nested grips so they sit inside their container', () => {
    expect(css).toMatch(/\.grip-handle\.grip-nested\s*\{/);
    expect(css).toMatch(/\.grip-handle\.grip-item\s*\{/);
  });

  it('shows handles at once with a fade-in; they exist only where they are needed', () => {
    expect(css).toMatch(/@keyframes wr-handle-in/);
    expect(css).toMatch(/\.grip-handle\s*\{[^}]*animation:\s*wr-handle-in/);
    expect(css).not.toMatch(/\.has-handle/);
  });
});

// ---------------------------------------------------------------------------------------------
// Moving blocks inside their own container
// ---------------------------------------------------------------------------------------------

describe('A nested block moves among the blocks of its own container', () => {
  const list = doc(ul(li('one'), li('two', ul(li('two-a'))), li('three')));
  const itemPos = (text: string): number => {
    let found = -1;
    list.descendants((n, pos) => {
      if (n.type.name === 'listItem' && n.firstChild?.textContent === text && found === -1) found = pos;
      return true;
    });
    return found;
  };

  it('finds the siblings of a list item, not the blocks of the note', () => {
    const ctx = getBlockContext(list, itemPos('two'))!;
    expect(ctx.parent.type.name).toBe('bulletList');
    expect(ctx.siblings.map((s) => s.node.firstChild?.textContent)).toEqual(['one', 'two', 'three']);
    expect(ctx.source.node.firstChild?.textContent).toBe('two');
  });

  it('moving an item up carries its nested items', () => {
    const ctx = getBlockContext(list, itemPos('two'))!;
    const state = EditorState.create({ schema, doc: list });
    const tr = state.tr;
    const moved = applyBlockMove(tr, ctx.source.pos, ctx.source.endPos, ctx.siblings[0]!.pos);

    expect(moved).not.toBeNull();
    const outer = tr.doc.firstChild!;
    expect(outer.childCount).toBe(3);
    expect(outer.child(0).firstChild?.textContent).toBe('two');
    expect(outer.child(0).textContent).toContain('two-a');
    expect(outer.child(1).firstChild?.textContent).toBe('one');
  });

  it('moving an item down puts it after the later item', () => {
    const ctx = getBlockContext(list, itemPos('one'))!;
    const state = EditorState.create({ schema, doc: list });
    const tr = state.tr;
    applyBlockMove(tr, ctx.source.pos, ctx.source.endPos, ctx.siblings[2]!.endPos);
    const names = Array.from({ length: 3 }, (_, i) => tr.doc.firstChild!.child(i).firstChild?.textContent);
    expect(names).toEqual(['two', 'three', 'one']);
  });

  it('reorders the blocks inside a callout and keeps it whole', () => {
    const d = doc(callout([p('x'), p('y'), p('z')]));
    const ctx = getBlockContext(d, startOf(d, 'z') - 1)!;
    expect(ctx.parent.type.name).toBe('callout');
    const state = EditorState.create({ schema, doc: d });
    const tr = state.tr;
    applyBlockMove(tr, ctx.source.pos, ctx.source.endPos, ctx.siblings[0]!.pos);
    expect(tr.doc.firstChild!.type.name).toBe('callout');
    expect(tr.doc.firstChild!.textContent).toBe('zxy');
  });

  it('does nothing when dropped in place or inside the moved range', () => {
    const ctx = getBlockContext(list, itemPos('two'))!;
    const state = EditorState.create({ schema, doc: list });
    expect(applyBlockMove(state.tr, ctx.source.pos, ctx.source.endPos, ctx.source.pos)).toBeNull();
    expect(applyBlockMove(state.tr, ctx.source.pos, ctx.source.endPos, ctx.source.endPos)).toBeNull();
    expect(applyBlockMove(state.tr, ctx.source.pos, ctx.source.endPos, ctx.source.pos + 3)).toBeNull();
  });

  it('a heading at the top still moves with its whole section', () => {
    const d = doc(h('A'), p('a1'), h('B'), p('b1'));
    const ctx = getBlockContext(d, 0)!;
    expect(ctx.section?.to).toBe(d.child(0).nodeSize + d.child(1).nodeSize);
  });
});

// ---------------------------------------------------------------------------------------------
// Folding for the drag, and putting everything back
// ---------------------------------------------------------------------------------------------

function fakeEl() {
  const classes = new Set<string>();
  return {
    classList: {
      add: (...c: string[]) => c.forEach((x) => classes.add(x)),
      remove: (...c: string[]) => c.forEach((x) => classes.delete(x)),
      contains: (c: string) => classes.has(c)
    },
    classes
  } as any;
}

describe('An open heading or callout folds to one row for the drag, and opens again', () => {
  it('a heading hides its section and shows itself as folded; undo puts every class back', () => {
    const heading = fakeEl();
    const a = fakeEl();
    const b = fakeEl();
    const restore = foldForDrag({ sourceDom: heading, type: 'heading', wasFolded: false, sectionDoms: [a, b] });

    expect(heading.classes.has('wr-block-lifted')).toBe(true);
    expect(heading.classes.has('wr-drag-folded')).toBe(true);
    expect(a.classes.has('wr-drag-hidden')).toBe(true);
    expect(b.classes.has('wr-drag-hidden')).toBe(true);

    restore();
    expect([...heading.classes, ...a.classes, ...b.classes]).toEqual([]);
  });

  it('a callout folds with a class that is removed again, and never gets "shut"', () => {
    const co = fakeEl();
    const restore = foldForDrag({ sourceDom: co, type: 'callout', wasFolded: false, sectionDoms: [] });
    expect(co.classes.has('wr-drag-folded')).toBe(true);
    expect(co.classes.has('shut')).toBe(false);
    restore();
    expect(co.classes.size).toBe(0);
  });

  it('an already folded callout is only lifted', () => {
    const co = fakeEl();
    foldForDrag({ sourceDom: co, type: 'callout', wasFolded: true, sectionDoms: [] });
    expect([...co.classes]).toEqual(['wr-block-lifted']);
  });

  it('the stylesheet defines the folded-for-drag look', () => {
    expect(css).toMatch(/\.wr-drag-hidden\s*\{[^}]*display:\s*none/);
    expect(css).toMatch(/\.co\.wr-drag-folded\s+\.cb\s*\{[^}]*display:\s*none/);
    expect(css).toMatch(/\.wr-drag-folded[^{]*heading-fold-arrow[^{]*\{/);
  });

  it('the drag code no longer adds "shut" to a callout', () => {
    expect(source('renderer/editor/extensions/block-drag.ts')).not.toMatch(/classList\.add\('shut'\)/);
  });
});

describe('Escape glides the block back and a drop settles, both at Base', () => {
  afterEach(() => applyMotionSetting('follow-windows', null));

  const animation = () => {
    const a: any = { onfinish: null };
    return a;
  };

  it('Escape: the copy glides back to where the block was over 180 ms, then goes', () => {
    const anim = animation();
    const ghost: any = { style: { left: '300px', top: '200px' }, animate: vi.fn(() => anim), remove: vi.fn() };

    glideGhostBack(ghost, { left: 100, top: 50 });

    expect(ghost.animate).toHaveBeenCalledTimes(1);
    const options = ghost.animate.mock.calls[0][1];
    expect(options.duration).toBe(180);
    expect(ghost.remove).not.toHaveBeenCalled();
    anim.onfinish();
    expect(ghost.remove).toHaveBeenCalledTimes(1);
  });

  it('Escape with reduced motion: the copy is gone at once', () => {
    applyMotionSetting('reduced', null);
    const ghost: any = { style: { left: '300px', top: '200px' }, animate: vi.fn(), remove: vi.fn() };
    glideGhostBack(ghost, { left: 100, top: 50 });
    expect(ghost.animate).not.toHaveBeenCalled();
    expect(ghost.remove).toHaveBeenCalledTimes(1);
  });

  it('a drop settles the block at Base', () => {
    const el: any = { animate: vi.fn(() => ({})) };
    settleBlock(el);
    expect(el.animate).toHaveBeenCalledTimes(1);
    expect(el.animate.mock.calls[0][1].duration).toBe(180);
  });

  it('a drop with reduced motion does not animate', () => {
    applyMotionSetting('reduced', null);
    const el: any = { animate: vi.fn() };
    settleBlock(el);
    expect(el.animate).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------------------------
// The "Drag to move" tooltip
// ---------------------------------------------------------------------------------------------

describe('The Drag to move tooltip shows when the pointer rests on a fold arrow or callout grab area', () => {
  const made: any[] = [];
  const stubDocument = () => {
    (globalThis as any).document = {
      createElement: () => {
        const el: any = { className: '', style: {}, textContent: '', remove: vi.fn() };
        made.push(el);
        return el;
      },
      body: { appendChild: vi.fn() }
    };
  };
  afterEach(() => {
    vi.useRealTimers();
    delete (globalThis as any).document;
    made.length = 0;
    cancelDragHint();
  });

  const anchor = () => ({ getBoundingClientRect: () => ({ left: 10, top: 100, width: 20, height: 20 }) }) as any;

  it('recognises a fold arrow, a callout margin strip and a callout icon, but not a plain grip', () => {
    const hit = (cls: string) => ({ closest: (sel: string) => (sel.includes(cls) ? { cls } : null) }) as any;
    expect(hintTargetFor(hit('heading-fold-arrow'))).toBeTruthy();
    expect(hintTargetFor(hit('co-margin-grab'))).toBeTruthy();
    expect(hintTargetFor(hit('ch-icon'))).toBeTruthy();
    expect(hintTargetFor(hit('grip-handle'))).toBeNull();
  });

  it('shows after the pointer rests, and tells the app it has been shown', () => {
    vi.useFakeTimers();
    stubDocument();
    const onShown = vi.fn();

    scheduleDragHint(anchor(), { getDragHintShown: () => false, onSetDragHintShown: onShown });
    expect(made).toHaveLength(0);
    vi.advanceTimersByTime(600);

    expect(made.some((e) => e.className === 'wr-drag-tooltip' && e.textContent === 'Drag to move')).toBe(true);
    expect(onShown).toHaveBeenCalledTimes(1);
  });

  it('does not show when the pointer leaves before it rests', () => {
    vi.useFakeTimers();
    stubDocument();
    const onShown = vi.fn();

    scheduleDragHint(anchor(), { getDragHintShown: () => false, onSetDragHintShown: onShown });
    cancelDragHint();
    vi.advanceTimersByTime(1000);

    expect(made).toHaveLength(0);
    expect(onShown).not.toHaveBeenCalled();
  });

  it('never shows once it has been shown', () => {
    vi.useFakeTimers();
    stubDocument();
    const onShown = vi.fn();

    scheduleDragHint(anchor(), { getDragHintShown: () => true, onSetDragHintShown: onShown });
    vi.advanceTimersByTime(1000);

    expect(made).toHaveLength(0);
    expect(onShown).not.toHaveBeenCalled();
  });

  it('is no longer started by pressing on a handle', () => {
    const code = source('renderer/editor/extensions/block-drag.ts');
    const mousedown = code.slice(code.indexOf('mousedown(view, event)'), code.indexOf('mouseover'));
    expect(mousedown).not.toMatch(/showDragTooltip\(/);
  });
});
