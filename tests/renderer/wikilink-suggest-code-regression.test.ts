import { describe, it, expect } from 'vitest';
import { getSchema } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { DocNode, ParagraphNode, TextNode, CodeBlockNode } from '../../src/renderer/editor/extensions/nodes';
import { CodeMark } from '../../src/renderer/editor/extensions/marks';
import {
  WikilinkSuggestExtension,
  wikilinkSuggestPluginKey,
  closeWikilinkSuggest
} from '../../src/renderer/editor/extensions/wikilink-suggest';

/**
 * Bug 21: the note suggestions opened after "[[" in code too, and took Enter and Tab, so a title
 * replaced the code. In prose they opened by clicking after a "[[" already there, with the same
 * result; they now open only as the link is typed.
 */

const schema = getSchema([DocNode, ParagraphNode, TextNode, CodeBlockNode, CodeMark]);

const doc = (...c: PMNode[]): PMNode => schema.node('doc', null, c);
const p = (...c: PMNode[]): PMNode => schema.node('paragraph', null, c);
const codeBlock = (text: string): PMNode => schema.node('codeBlock', null, [schema.text(text)]);
const text = (value: string) => schema.text(value);
const inlineCode = (value: string) => schema.text(value, [schema.marks['code']!.create()]);

/** An editor with the suggestions, and the caret at the end of the first line */
function editorWith(content: PMNode) {
  const plugin = (WikilinkSuggestExtension as any).config.addProseMirrorPlugins.call({ options: {} })[0];
  let state = EditorState.create({ schema, doc: content, plugins: [plugin] });
  const dispatch = (tr: any) => {
    state = state.apply(tr);
  };
  const click = (pos: number) => dispatch(state.tr.setSelection(TextSelection.create(state.doc, pos)));
  click(content.child(0).nodeSize - 1);
  return {
    get state() {
      return state;
    },
    get suggest() {
      return wikilinkSuggestPluginKey.getState(state)!;
    },
    dispatch,
    click,
    type: (value: string) => {
      for (const char of value) dispatch(state.tr.insertText(char));
    }
  };
}

/** The suggestions after typing `typed` at the end of the first line */
function suggestAfterTyping(content: PMNode, typed: string) {
  const editor = editorWith(content);
  editor.type(typed);
  return editor.suggest;
}

describe('Note suggestions stay out of code', () => {
  it.each([
    ['a code block', doc(codeBlock('const m = ')), '[['],
    ['a code block, with a name begun', doc(codeBlock('x = ')), '[[Pro'],
    ['inline code', doc(p(inlineCode('arr'))), '[['],
    ['inline code after words', doc(p(text('run '), inlineCode('x'))), '[[x'],
    ['a backtick that is not closed yet', doc(p(text('run `if '))), '[['],
    ['a shell test in prose', doc(p(text('if '))), '[[ -f x']
  ])('not in %s', (_name, content, typed) => {
    const editor = editorWith(content);
    editor.type(typed);
    expect(editor.suggest.isOpen).toBe(false);
  });

  it.each([
    ['at the start of a line', doc(p()), '[[', ''],
    ['after words', doc(p(text('see '))), '[[Pro', 'Pro'],
    ['after inline code', doc(p(inlineCode('a'), text(' and '))), '[[Pro', 'Pro'],
    ['after backticks that are closed', doc(p(text('the `a` key, see '))), '[[Pro', 'Pro']
  ])('still opens %s', (_name, content, typed, query) => {
    const state = suggestAfterTyping(content, typed);
    expect(state.isOpen).toBe(true);
    expect(state.query).toBe(query);
  });

  it('covers exactly what was typed, so only that is replaced', () => {
    const state = suggestAfterTyping(doc(p(text('see '))), '[[Pro');
    expect([state.isOpen, state.query, state.toPos - state.fromPos]).toEqual([true, 'Pro', 5]);
  });
});

describe('Note suggestions open only as a link is typed', () => {
  const written = () => doc(p(text('see [[some words')), p(text('next')));

  it('not by clicking after a "[[" already there', () => {
    expect(editorWith(written()).suggest.isOpen).toBe(false);
  });

  it('but typing on there opens them', () => {
    expect(suggestAfterTyping(written(), 's').query).toBe('some wordss');
  });

  it('not by pasting, or by deleting a letter', () => {
    const editor = editorWith(written());
    editor.dispatch(editor.state.tr.insertText(' pasted').setMeta('paste', true));
    expect(editor.suggest.isOpen).toBe(false);
    const { from } = editor.state.selection;
    editor.dispatch(editor.state.tr.delete(from - 1, from));
    expect(editor.suggest.isOpen).toBe(false);
  });

  it('stays open while deleting letters of the name', () => {
    const editor = editorWith(doc(p()));
    editor.type('[[Prx');
    const { from } = editor.state.selection;
    editor.dispatch(editor.state.tr.delete(from - 1, from));
    expect([editor.suggest.isOpen, editor.suggest.query]).toEqual([true, 'Pr']);
  });

  it('closes when the caret moves, and clicking back does not reopen them', () => {
    const editor = editorWith(doc(p(), p(text('next'))));
    editor.type('[[Pro');
    const end = editor.state.selection.from;
    editor.click(end - 1);
    expect(editor.suggest.isOpen).toBe(false);
    editor.click(end);
    expect(editor.suggest.isOpen).toBe(false);
  });

  it('once closed from outside, leaves Enter alone', () => {
    const editor = editorWith(doc(p()));
    editor.type('[[Pro');
    closeWikilinkSuggest(editor as unknown as EditorView);
    expect(editor.suggest.isOpen).toBe(false);
  });
});
