import { describe, it, expect } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState, NodeSelection, TextSelection, type Plugin } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  DocNode,
  ParagraphNode,
  TextNode,
  HeadingNode,
  BlockquoteNode,
  HorizontalRuleNode
} from '../../src/renderer/editor/extensions/nodes';
import { ImageNode } from '../../src/renderer/editor/extensions/image';
import { FileChipNode } from '../../src/renderer/editor/extensions/file-chip';
import { moveBlockUnderCaret } from '../../src/renderer/editor/extensions/keyboard-move';
import {
  createHeadingFoldingPlugin,
  headingFoldingPluginKey
} from '../../src/renderer/editor/extensions/heading-folding';

/**
 * Bug 48: Alt+Up on a heading could move it inside the previous section, between a heading and its
 * sub-heading.
 * Bug 49: Alt+Up and Alt+Down did nothing on a selected image, divider or file chip.
 */

const schema = getSchema([
  DocNode,
  ParagraphNode,
  TextNode,
  HeadingNode,
  BlockquoteNode,
  HorizontalRuleNode,
  ImageNode,
  FileChipNode
]);

const p = (text: string): PMNode => schema.node('paragraph', null, [schema.text(text)]);
const h = (level: number, text: string): PMNode => schema.node('heading', { level }, [schema.text(text)]);
const doc = (...c: PMNode[]): PMNode => schema.node('doc', null, c);

function editorOf(content: PMNode, plugins: Plugin[] = []) {
  let state = EditorState.create({ schema, doc: content, plugins });
  const view = {
    get state() {
      return state;
    },
    dispatch(tr: any) {
      state = state.apply(tr);
    }
  };
  const posOf = (match: (n: PMNode) => boolean) => {
    let found = -1;
    state.doc.descendants((n, pos) => {
      if (found === -1 && match(n)) found = pos;
      return found === -1;
    });
    if (found === -1) throw new Error('no such block');
    return found;
  };
  return {
    view,
    caretIn(text: string) {
      const pos = posOf((n) => n.isTextblock && n.textContent === text);
      view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, pos + 1)));
    },
    select(type: string) {
      view.dispatch(state.tr.setSelection(NodeSelection.create(state.doc, posOf((n) => n.type.name === type))));
    },
    move: (direction: 'up' | 'down') => moveBlockUnderCaret(view, direction),
    blocks: () => {
      const out: string[] = [];
      state.doc.forEach((n) => {
        if (n.type.name === 'heading') out.push(`${'#'.repeat(n.attrs['level'])} ${n.textContent}`);
        else out.push(n.isTextblock || n.type.name === 'blockquote' ? n.textContent : n.type.name);
      });
      return out;
    },
    selected: () => (state.selection instanceof NodeSelection ? state.selection.node.type.name : null),
    caretText: () => state.selection.$from.parent.textContent
  };
}

describe('Alt+Up on a heading (bug 48)', () => {
  it('goes above the previous heading of the same level, not above its last sub-heading', () => {
    const e = editorOf(doc(h(1, 'A'), h(2, 'A1'), h(1, 'B')));
    e.caretIn('B');
    expect(e.move('up')).toBe(true);
    expect(e.blocks()).toEqual(['# B', '# A', '## A1']);
    expect(e.caretText()).toBe('B');
  });

  it('keeps the text of the section it passes with its own headings', () => {
    const e = editorOf(doc(h(2, 'S'), p('s'), h(3, 'S1'), p('s1'), h(2, 'T'), p('t')));
    e.caretIn('T');
    e.move('up');
    expect(e.blocks()).toEqual(['## T', 't', '## S', 's', '### S1', 's1']);
    e.move('down');
    expect(e.blocks()).toEqual(['## S', 's', '### S1', 's1', '## T', 't']);
  });

  it('goes above its parent heading when it is the first under it', () => {
    const e = editorOf(doc(h(1, 'A'), p('a'), h(2, 'A1')));
    e.caretIn('A1');
    e.move('up');
    expect(e.blocks()).toEqual(['## A1', '# A', 'a']);
  });

  it('goes above all the lower headings when none of its level is before it', () => {
    const e = editorOf(doc(p('intro'), h(3, 'x'), h(2, 'y'), p('y1'), h(1, 'B')));
    e.caretIn('B');
    e.move('up');
    expect(e.blocks()).toEqual(['intro', '# B', '### x', '## y', 'y1']);
  });

  it('with no heading above, still steps over one block', () => {
    const e = editorOf(doc(p('one'), p('two'), h(1, 'B')));
    e.caretIn('B');
    e.move('up');
    expect(e.blocks()).toEqual(['one', '# B', 'two']);
  });
});

describe('Alt+Up and Alt+Down on a selected block (bug 49)', () => {
  const blocks = {
    image: () => schema.node('image', { src: 'a.png' }),
    fileChip: () => schema.node('fileChip', { path: 'a.pdf' }),
    horizontalRule: () => schema.node('horizontalRule')
  };

  for (const [type, make] of Object.entries(blocks)) {
    it(`moves a selected ${type}, which stays selected`, () => {
      const e = editorOf(doc(p('one'), make(), p('two')));
      e.select(type);
      expect(e.move('up')).toBe(true);
      expect(e.blocks()).toEqual([type, 'one', 'two']);
      expect(e.selected()).toBe(type);
      expect(e.move('up')).toBe(false);
      expect(e.move('down')).toBe(true);
      expect(e.move('down')).toBe(true);
      expect(e.blocks()).toEqual(['one', 'two', type]);
      expect(e.selected()).toBe(type);
      expect(e.move('down')).toBe(false);
    });
  }

  it('a selected divider above a heading steps just below it, not past its section', () => {
    const e = editorOf(doc(schema.node('horizontalRule'), h(2, 'B'), p('b1'), p('b2')));
    e.select('horizontalRule');
    e.move('down');
    expect(e.blocks()).toEqual(['## B', 'horizontalRule', 'b1', 'b2']);
    expect(e.selected()).toBe('horizontalRule');
  });

  it('a selected divider inside a quote moves the quote and stays selected', () => {
    const quote = schema.node('blockquote', null, [p('q'), schema.node('horizontalRule')]);
    const e = editorOf(doc(p('one'), quote));
    e.select('horizontalRule');
    expect(e.move('up')).toBe(true);
    expect(e.blocks()).toEqual(['q', 'one']);
    expect(e.selected()).toBe('horizontalRule');
  });
});

describe('Alt+Down past a heading', () => {
  it('moves one block, and Alt+Up brings it straight back', () => {
    const start = ['one', '## B', 'b1', '## C', 'c1'];
    const e = editorOf(doc(p('one'), h(2, 'B'), p('b1'), h(2, 'C'), p('c1')));
    e.caretIn('one');
    e.move('down');
    expect(e.blocks()).toEqual(['## B', 'one', 'b1', '## C', 'c1']);
    expect(e.caretText()).toBe('one');
    e.move('up');
    expect(e.blocks()).toEqual(start);
  });

  it('opens a folded heading the block steps into, so it is not lost from sight', () => {
    const blocks = [
      { make: () => p('one'), pick: (e: ReturnType<typeof editorOf>) => e.caretIn('one') },
      { make: () => schema.node('image', { src: 'a.png' }), pick: (e: ReturnType<typeof editorOf>) => e.select('image') },
      { make: () => schema.node('horizontalRule'), pick: (e: ReturnType<typeof editorOf>) => e.select('horizontalRule') }
    ];
    for (const { make, pick } of blocks) {
      const e = editorOf(doc(make(), h(2, 'B'), p('b1')), [createHeadingFoldingPlugin()]);
      const headingPos = e.view.state.doc.child(0).nodeSize;
      e.view.dispatch(e.view.state.tr.setMeta(headingFoldingPluginKey, { type: 'toggle', pos: headingPos }));
      pick(e);
      e.move('down');
      expect(e.view.state.doc.child(0).textContent).toBe('B');
      expect(headingFoldingPluginKey.getState(e.view.state)!.foldedPositions.size).toBe(0);
    }
  });
});
