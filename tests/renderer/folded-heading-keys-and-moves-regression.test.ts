import { describe, it, expect } from 'vitest';
import { Editor, getSchema } from '@tiptap/core';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import { history, undo, redo } from '@tiptap/pm/history';
import { keymap } from '@tiptap/pm/keymap';
import { baseKeymap } from '@tiptap/pm/commands';
import type { Node as PMNode } from '@tiptap/pm/model';
import { DocNode, ParagraphNode, TextNode, HeadingNode } from '../../src/renderer/editor/extensions/nodes';
import { CalloutNode } from '../../src/renderer/editor/extensions/callout';
import {
  HeadingFoldingExtension,
  createHeadingFoldingPlugin,
  headingFoldingPluginKey
} from '../../src/renderer/editor/extensions/heading-folding';
import { moveBlockUnderCaret } from '../../src/renderer/editor/extensions/keyboard-move';
import { applyBlockMove } from '../../src/renderer/editor/extensions/block-drag';

/**
 * Bug 47: Backspace, Delete and Enter beside a folded heading edited the hidden text.
 * Bug 68: moving a folded heading moved the fold to another section, or lost it.
 */

const extensions = [DocNode, ParagraphNode, TextNode, HeadingNode, CalloutNode];
const schema = getSchema(extensions);

const p = (text = ''): PMNode => schema.node('paragraph', null, text ? [schema.text(text)] : []);
const h = (text: string, level = 2): PMNode =>
  schema.node('heading', { level }, text ? [schema.text(text)] : []);
const callout = (children: PMNode[], folded: boolean): PMNode =>
  schema.node('callout', { type: 'info', title: '', folded, marker: null }, children);
const doc = (...c: PMNode[]): PMNode => schema.node('doc', null, c);

const note = () => doc(h('A'), p('body a'), h('B'), p('body b'));

/** The state and keys of an editor, without a screen. Keys go through the plugins in order */
function editorOf(content: PMNode) {
  let state = EditorState.create({
    schema,
    doc: content,
    plugins: [createHeadingFoldingPlugin(), history(), keymap(baseKeymap)]
  });
  const view = {
    composing: false,
    get state() {
      return state;
    },
    dispatch(tr: any) {
      state = state.apply(tr);
    },
    endOfTextblock(dir: string) {
      const { $from } = state.selection;
      return $from.parentOffset === (dir === 'forward' || dir === 'right' ? $from.parent.content.size : 0);
    }
  };

  const find = (text: string) => {
    let found = -1;
    state.doc.descendants((n, pos) => {
      if (found === -1 && n.isTextblock && n.textContent === text) found = pos;
      return found === -1;
    });
    if (found === -1) throw new Error(`no block ${text}`);
    return found;
  };

  return {
    view,
    caret(text: string, where: 'start' | 'end') {
      const pos = find(text);
      const at = where === 'start' ? pos + 1 : pos + 1 + text.length;
      view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, at)));
    },
    fold(...texts: string[]) {
      for (const text of texts) {
        view.dispatch(state.tr.setMeta(headingFoldingPluginKey, { type: 'toggle', pos: find(text) }));
      }
    },
    press(key: string, mods: { ctrlKey?: boolean } = {}) {
      const event = { key, keyCode: 0, altKey: false, ctrlKey: false, shiftKey: false, metaKey: false, ...mods };
      for (const plugin of state.plugins) {
        const handler = plugin.props.handleKeyDown as any;
        if (handler?.call(plugin, view, event)) return;
      }
    },
    type(text: string) {
      view.dispatch(state.tr.insertText(text));
    },
    blocks: () => {
      const out: string[] = [];
      state.doc.forEach((n) => out.push(n.type.name === 'heading' ? `# ${n.textContent}` : n.textContent));
      return out;
    },
    folded: () => {
      const positions = headingFoldingPluginKey.getState(state)!.foldedPositions;
      return [...positions].sort((a, b) => a - b).map((pos) => state.doc.nodeAt(pos)!.textContent);
    },
    caretBlock: () => state.selection.$from.parent.textContent
  };
}

describe('Keys beside a folded heading (bug 47)', () => {
  it('Backspace at the start of the next heading opens the fold and changes nothing', () => {
    for (const mods of [{}, { ctrlKey: true }]) {
      const e = editorOf(note());
      e.fold('A');
      e.caret('B', 'start');
      e.press('Backspace', mods);
      expect(e.blocks()).toEqual(['# A', 'body a', '# B', 'body b']);
      expect(e.folded()).toEqual([]);
      expect(e.caretBlock()).toBe('B');
    }
  });

  it('Delete at the end of a folded heading opens the fold and changes nothing', () => {
    const e = editorOf(note());
    e.fold('A');
    e.caret('A', 'end');
    e.press('Delete');
    expect(e.blocks()).toEqual(['# A', 'body a', '# B', 'body b']);
    expect(e.folded()).toEqual([]);
    expect(e.caretBlock()).toBe('A');
  });

  it('the same keys work as usual once the fold is open', () => {
    const e = editorOf(note());
    e.fold('A');
    e.caret('A', 'end');
    e.press('Delete');
    e.press('Delete');
    expect(e.blocks()).toEqual(['# Abody a', '# B', 'body b']);
  });

  it('Enter at the end of a folded heading opens it, and typing goes on the new line', () => {
    const e = editorOf(note());
    e.fold('A');
    e.caret('A', 'end');
    e.press('Enter');
    e.type('typed');
    expect(e.blocks()).toEqual(['# A', 'typed', 'body a', '# B', 'body b']);
    expect(e.folded()).toEqual([]);
  });

  it('Enter at the end of a folded heading with nothing under it does not hide the new line', () => {
    const e = editorOf(doc(h('A'), h('B')));
    e.fold('A');
    e.caret('A', 'end');
    e.press('Enter');
    e.type('typed');
    expect(e.blocks()).toEqual(['# A', 'typed', '# B']);
    expect(e.folded()).toEqual([]);
  });

  it('Enter at the start of the next heading does not add a line out of sight', () => {
    const e = editorOf(note());
    e.fold('A');
    e.caret('B', 'start');
    e.press('Enter');
    expect(e.blocks()).toEqual(['# A', 'body a', '', '# B', 'body b']);
    expect(e.folded()).toEqual([]);
  });

  it('opens a folded callout before Backspace or Delete reach into it', () => {
    const foldedAttr = (e: ReturnType<typeof editorOf>) => e.view.state.doc.child(1).attrs['folded'];
    for (const [key, text, where] of [
      ['Backspace', 'after', 'start'],
      ['Delete', 'before', 'end']
    ] as const) {
      const e = editorOf(doc(p('before'), callout([p('inside')], true), p('after')));
      e.caret(text, where);
      e.press(key);
      expect(foldedAttr(e)).toBe(false);
      expect(e.view.state.doc.child(1).textContent).toBe('inside');
      expect(e.view.state.doc.childCount).toBe(3);
    }
  });

  it('leaves the folds alone away from their edges, and when a callout is folded with the cursor in it', () => {
    const e = editorOf(note());
    e.fold('A');
    e.caret('body b', 'start');
    e.press('Backspace');
    expect(e.folded()).toEqual(['A']);

    const c = editorOf(doc(callout([p('inside')], false), p('after')));
    c.caret('inside', 'end');
    const node = c.view.state.doc.child(0);
    c.view.dispatch(c.view.state.tr.setNodeMarkup(0, undefined, { ...node.attrs, folded: true }));
    expect(c.view.state.doc.child(0).attrs['folded']).toBe(true);
    expect(c.caretBlock()).toBe('after');
  });

  it('runs ahead of the keys the editor binds itself', () => {
    const editor = new Editor({
      element: null,
      extensions: [...extensions, HeadingFoldingExtension],
      content: note().toJSON()
    });
    // Without a screen the editor adds no plugins itself: take them in the order it would
    editor.view.updateState(
      EditorState.create({ doc: editor.state.doc, plugins: editor.extensionManager.plugins })
    );
    editor.view.dispatch(editor.state.tr.setMeta(headingFoldingPluginKey, { type: 'toggle', pos: 0 }));
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 2)));
    const event = { key: 'Delete', keyCode: 0, altKey: false, ctrlKey: false, shiftKey: false, metaKey: false };
    for (const plugin of editor.state.plugins) {
      if ((plugin.props.handleKeyDown as any)?.call(plugin, editor.view, event)) break;
    }
    expect(editor.state.doc.childCount).toBe(4);
    expect(headingFoldingPluginKey.getState(editor.state)!.foldedPositions.size).toBe(0);
    editor.destroy();
  });
});

describe('Moving a folded heading keeps it folded (bug 68)', () => {
  it('Alt+Down and Alt+Up carry the fold with the section', () => {
    const e = editorOf(note());
    e.fold('A');
    e.caret('A', 'end');
    moveBlockUnderCaret(e.view, 'down');
    expect(e.blocks()).toEqual(['# B', 'body b', '# A', 'body a']);
    expect(e.folded()).toEqual(['A']);
    moveBlockUnderCaret(e.view, 'up');
    expect(e.blocks()).toEqual(['# A', 'body a', '# B', 'body b']);
    expect(e.folded()).toEqual(['A']);
  });

  it('undo and redo of a move keep the fold on the same heading', () => {
    const e = editorOf(note());
    e.fold('A');
    e.caret('A', 'end');
    moveBlockUnderCaret(e.view, 'down');
    undo(e.view.state, e.view.dispatch);
    expect(e.blocks()).toEqual(['# A', 'body a', '# B', 'body b']);
    expect(e.folded()).toEqual(['A']);
    redo(e.view.state, e.view.dispatch);
    expect(e.folded()).toEqual(['A']);
  });

  it('moving the section beside a folded one leaves the fold where it is', () => {
    const e = editorOf(note());
    e.fold('A');
    e.caret('B', 'end');
    moveBlockUnderCaret(e.view, 'up');
    expect(e.blocks()).toEqual(['# B', 'body b', '# A', 'body a']);
    expect(e.folded()).toEqual(['A']);
  });

  it('keeps both folds, and a folded sub-heading inside the moved section', () => {
    const e = editorOf(doc(h('A'), h('A1', 3), p('a1'), h('B'), p('body b')));
    e.fold('A1', 'A', 'B');
    e.caret('A', 'end');
    moveBlockUnderCaret(e.view, 'down');
    expect(e.folded()).toEqual(['B', 'A', 'A1']);
  });

  it('a dragged heading stays folded', () => {
    const e = editorOf(doc(h('A'), p('body a'), h('B'), p('body b'), h('C'), p('body c')));
    e.fold('A');
    const d = e.view.state.doc;
    const sectionEnd = d.child(0).nodeSize + d.child(1).nodeSize;
    const beforeC = sectionEnd + d.child(2).nodeSize + d.child(3).nodeSize;
    const tr = e.view.state.tr;
    applyBlockMove(tr, 0, sectionEnd, beforeC);
    e.view.dispatch(tr);
    expect(e.blocks()).toEqual(['# B', 'body b', '# A', 'body a', '# C', 'body c']);
    expect(e.folded()).toEqual(['A']);
  });

  it('opens a heading dropped where staying folded would swallow other text', () => {
    const e = editorOf(doc(h('A'), p('body a'), h('B'), p('one'), p('two')));
    e.fold('A');
    const d = e.view.state.doc;
    const sectionEnd = d.child(0).nodeSize + d.child(1).nodeSize;
    const beforeTwo = sectionEnd + d.child(2).nodeSize + d.child(3).nodeSize;
    const tr = e.view.state.tr;
    applyBlockMove(tr, 0, sectionEnd, beforeTwo);
    e.view.dispatch(tr);
    expect(e.blocks()).toEqual(['# B', 'one', '# A', 'body a', 'two']);
    expect(e.folded()).toEqual([]);
  });

  it('editing a folded heading keeps it folded, and deleting it folds no other', () => {
    const e = editorOf(note());
    e.fold('A');
    e.caret('A', 'end');
    e.type('!');
    expect(e.folded()).toEqual(['A!']);
    const d = e.view.state.doc;
    e.view.dispatch(e.view.state.tr.delete(0, d.child(0).nodeSize + d.child(1).nodeSize));
    expect(e.folded()).toEqual([]);
  });
});
