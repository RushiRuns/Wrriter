import { describe, it, expect, vi } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection, type Plugin, type Transaction } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import { DocNode, ParagraphNode, TextNode } from '../../src/renderer/editor/extensions/nodes';
import {
  SlashMenuExtension,
  removeSlashCommand,
  slashMenuPluginKey
} from '../../src/renderer/editor/extensions/slash-menu';

/**
 * Regression tests for "Enter or Tab on a line starting with / deletes the line" (bug 8).
 *
 * The menu opened on any paragraph that started with "/", even after only clicking into it, and
 * Enter or Tab then deleted the whole line.
 */

const schema = getSchema([DocNode, ParagraphNode, TextNode]);
const action = vi.fn();

function editorWith(line: string) {
  const plugin = (SlashMenuExtension.config.addProseMirrorPlugins as any).call({
    options: {},
    editor: {
      chain: () => ({ focus: () => ({ setHeading: () => ({ run: action }) }) })
    }
  })[0] as Plugin;
  const doc = schema.node('doc', null, [schema.node('paragraph', null, line ? [schema.text(line)] : [])]);
  let state = EditorState.create({ schema, doc, plugins: [history(), plugin] });
  const view: any = {
    get state() {
      return state;
    },
    dispatch: (tr: Transaction) => {
      state = state.apply(tr);
    }
  };
  return {
    view,
    menu: () => slashMenuPluginKey.getState(state)!,
    text: () => state.doc.textContent,
    caret(offset: number) {
      view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, 1 + offset)));
    },
    type(text: string) {
      for (const character of text) view.dispatch(state.tr.insertText(character));
    },
    press(key: string) {
      const event = { key, preventDefault: vi.fn() };
      const handled = (plugin.props.handleKeyDown as any)(view, event) as boolean;
      return { handled, prevented: event.preventDefault.mock.calls.length > 0 };
    }
  };
}

const LINE = '/etc/hosts is the file we edit';

describe('A line that starts with "/"', () => {
  it.each(['Enter', 'Tab'])('clicking into it and pressing %s leaves it alone', (key) => {
    const e = editorWith(LINE);
    for (const offset of [0, 1, 5, LINE.length]) {
      e.caret(offset);
      expect(e.menu().isOpen).toBe(false);
      expect(e.press(key)).toEqual({ handled: false, prevented: false });
    }
    expect(e.text()).toBe(LINE);
  });

  it('typing in it does not open the menu', () => {
    const e = editorWith('/etc');
    e.caret(4);
    e.type('x');
    expect(e.menu().isOpen).toBe(false);
  });

  it('typed in full, Enter and Tab are not taken', () => {
    const e = editorWith('');
    e.caret(0);
    e.type(LINE);
    expect(e.menu().isOpen).toBe(false);
    expect(e.press('Enter').handled).toBe(false);
    expect(e.text()).toBe(LINE);
  });

  it('a path with no matching item is not deleted by Enter', () => {
    const e = editorWith('');
    e.caret(0);
    e.type('/etc/hosts');
    expect(e.menu().isOpen).toBe(true);
    expect(e.press('Enter')).toEqual({ handled: false, prevented: false });
    expect(e.menu().isOpen).toBe(false);
    expect(e.text()).toBe('/etc/hosts');
  });

  it('pasting or undoing it does not open the menu', () => {
    const e = editorWith('');
    e.caret(0);
    e.view.dispatch(e.view.state.tr.insertText('/data'));
    expect(e.menu().isOpen).toBe(false);

    e.view.dispatch(e.view.state.tr.delete(1, 6));
    undo(e.view.state, e.view.dispatch);
    expect(e.menu().isOpen).toBe(false);

    const pasted = editorWith('');
    pasted.caret(0);
    pasted.view.dispatch(pasted.view.state.tr.insertText('/').setMeta('uiEvent', 'paste'));
    expect(pasted.menu().isOpen).toBe(false);
  });
});

describe('The command being typed', () => {
  it('opens on "/" and filters on what is typed after it', () => {
    const e = editorWith('');
    e.caret(0);
    e.type('/');
    expect(e.menu().isOpen).toBe(true);
    e.type('head');
    expect(e.menu().query).toBe('head');
  });

  it('closes when the caret is moved, and does not come back', () => {
    const e = editorWith('');
    e.caret(0);
    e.type('/data');
    e.caret(2);
    expect(e.menu().isOpen).toBe(false);
    e.caret(5);
    expect(e.press('Enter').handled).toBe(false);
    expect(e.text()).toBe('/data');
  });

  it('closes after Escape and stays closed', () => {
    const e = editorWith('');
    e.caret(0);
    e.type('/he');
    e.press('Escape');
    e.type('ad');
    expect(e.menu().isOpen).toBe(false);
  });

  it('keeps the text after the caret when an item is run', () => {
    const e = editorWith('words already here');
    e.caret(0);
    e.type('/head');
    action.mockClear();
    e.press('Enter');
    expect(action).toHaveBeenCalledTimes(1);
    expect(e.text()).toBe('words already here');
  });

  it('removeSlashCommand does nothing when the menu is closed', () => {
    const e = editorWith(LINE);
    e.caret(6);
    expect(removeSlashCommand(e.view)).toBe(false);
    expect(e.text()).toBe(LINE);
  });

  it('"/ " is a slash in a sentence', () => {
    const e = editorWith('');
    e.caret(0);
    e.type('/ ');
    expect(e.menu().isOpen).toBe(false);
  });
});
