import { describe, it, expect, vi } from 'vitest';
import { Editor, getSchema } from '@tiptap/core';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import {
  DocNode,
  ParagraphNode,
  TextNode,
  HeadingNode,
  CodeBlockNode,
  BlockquoteNode,
  BulletListNode,
  ListItemNode,
  TaskListNode,
  TaskItemNode
} from '../../src/renderer/editor/extensions/nodes';
import { CalloutNode } from '../../src/renderer/editor/extensions/callout';
import { TableNode, TableRowNode, TableHeaderNode, TableCellNode } from '../../src/renderer/editor/extensions/table';
import { BoldMark } from '../../src/renderer/editor/extensions/marks';
import { WikilinkMark, WebLinkMark } from '../../src/renderer/editor/extensions/links';
import {
  FindReplaceExtension,
  findDecorations,
  findReplacePluginKey,
  openCalloutsAt
} from '../../src/renderer/editor/extensions/find-replace-extension';
import { findMatchesInDoc } from '../../src/renderer/editor/find-replace-core';
import { historyStepOutsideNote } from '../../src/renderer/editor/find-keys';
import { markdownToTipTapDoc, tipTapDocToMarkdown, type TipTapDocJSON } from '../../src/renderer/editor/markdown-converter';
import {
  SLASH_MENU_ITEMS,
  filterSlashItems,
  slashItemsAt
} from '../../src/renderer/editor/extensions/slash-menu-items';
import { SlashMenuExtension, slashMenuPluginKey } from '../../src/renderer/editor/extensions/slash-menu';

const extensions = [
  DocNode,
  ParagraphNode,
  TextNode,
  HeadingNode,
  CodeBlockNode,
  BlockquoteNode,
  CalloutNode,
  BulletListNode,
  ListItemNode,
  TaskListNode,
  TaskItemNode,
  TableNode,
  TableRowNode,
  TableHeaderNode,
  TableCellNode,
  BoldMark,
  WikilinkMark,
  WebLinkMark
];
const schema = getSchema(extensions);
const options = { matchCase: false, wholeWord: false };

function findIn(markdown: string, term: string, activeFrom?: number) {
  const plugin = (FindReplaceExtension.config.addProseMirrorPlugins as () => any[]).call({})[0];
  let state = EditorState.create({ schema, doc: schema.nodeFromJSON(markdownToTipTapDoc(markdown)), plugins: [plugin] });
  state = state.apply(
    state.tr.setMeta(findReplacePluginKey, { searchTerm: term, options, ...(activeFrom !== undefined && { activeFrom }) })
  );
  const commands = (FindReplaceExtension.config.addCommands as () => any).call({});
  const run = (command: any) => {
    const tr = state.tr;
    const done = command({ editor: { state, schema }, tr, dispatch: true }) as boolean;
    if (done) state = state.apply(tr);
    return done;
  };
  return {
    get state() {
      return state;
    },
    find: () => findReplacePluginKey.getState(state)!,
    replace: (text: string) => run(commands.replaceCurrent(text)),
    next: () => run(commands.findNext()),
    saved: () => tipTapDocToMarkdown(state.doc.toJSON() as TipTapDocJSON).trim(),
    classes: () => findDecorations(state).map((d: any) => d.type.attrs.class as string)
  };
}

describe('Replace when the current match is inside a [[link]]', () => {
  it('moves to the next match that can be replaced, and replaces it on the next press', () => {
    const f = findIn('[[beta page]] then beta', 'beta');
    expect(f.find().activeIndex).toBe(0);
    expect(f.replace('X')).toBe(true);
    expect(f.saved()).toBe('[[beta page]] then beta');
    expect(f.find().activeIndex).toBe(1);
    expect(f.replace('X')).toBe(true);
    expect(f.saved()).toBe('[[beta page]] then X');
  });

  it('does nothing when every match is in a link', () => {
    const f = findIn('[[beta]]', 'beta');
    expect(f.replace('X')).toBe(false);
    expect(f.saved()).toBe('[[beta]]');
  });

  it('marks the link match that is current, so it can be seen and scrolled to', () => {
    expect(findIn('[[beta]]', 'beta').classes()).toEqual(['wr-find-match-protected wr-find-match-active']);
  });

  it('after a replacement goes past the new text, even when it holds the term', () => {
    const f = findIn('beta and beta', 'beta');
    f.replace('beta2');
    f.replace('beta2');
    expect(f.saved()).toBe('beta2 and beta2');
  });
});

describe('Find in callouts', () => {
  const note = '> [!info] alpha title\n> alpha body\n\n> [!note]- folded\n> alpha hidden';

  it('finds a title, in the order of the note, and does not replace it', () => {
    const f = findIn(note, 'alpha');
    expect(f.find().matches.map((m) => Boolean(m.inCalloutTitle))).toEqual([true, false, false]);
    expect(f.find().skippedMatches).toBe(1);
    expect(f.classes()[0]).toBe('wr-find-title wr-find-title-active');
    f.replace('X'); // on to the body
    f.replace('X');
    expect(f.saved()).toContain('[!info] alpha title\n> X body');
  });

  it('does not search the title a pull quote does not show', () => {
    const doc = schema.nodeFromJSON(markdownToTipTapDoc('> [!quote] alpha\n> text'));
    expect(findMatchesInDoc(doc, 'alpha', options).totalMatches).toBe(0);
  });

  it('opens the folded callout that holds a match, without that being an edit of the note', () => {
    const f = findIn(note, 'hidden');
    const tr = openCalloutsAt(f.state, f.find().matches[0]!.from)!;
    expect(tr.getMeta('addToHistory')).toBe(false);
    expect(tr.getMeta('isMetadataSync')).toBe(true);
    const opened = f.state.apply(tr);
    expect(opened.doc.child(1).attrs['folded']).toBe(false);
    expect(tipTapDocToMarkdown(opened.doc.toJSON() as TipTapDocJSON)).toContain('[!note]- folded');
  });

  it('has nothing to open for a match in the open', () => {
    const f = findIn(note, 'body');
    expect(openCalloutsAt(f.state, f.find().matches[0]!.from)).toBeNull();
  });
});

describe('Ctrl+F on a selected word', () => {
  it('makes that word the current match, not the first one', () => {
    const doc = schema.nodeFromJSON(markdownToTipTapDoc('beta one\n\nbeta two\n\nbeta three'));
    const second = findMatchesInDoc(doc, 'beta', options).matches[1]!.from;
    expect(findIn('beta one\n\nbeta two\n\nbeta three', 'beta', second).find().activeIndex).toBe(1);
  });
});

describe('Ctrl+Z while the find bar has the focus', () => {
  const press = (key: string, target: unknown, more: Partial<KeyboardEvent> = {}) =>
    historyStepOutsideNote({ key, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false, target, ...more } as KeyboardEvent);
  const button = { tagName: 'BUTTON', closest: () => ({}) };
  const body = { tagName: 'BODY', closest: () => null };

  it('undoes and redoes the note from a button, or with nothing focused', () => {
    expect(press('z', button)).toBe('undo');
    expect(press('z', body)).toBe('undo');
    expect(press('y', button)).toBe('redo');
    expect(press('Z', button, { shiftKey: true })).toBe('redo');
  });

  it('leaves text boxes, the note and other places alone', () => {
    expect(press('z', { tagName: 'INPUT', closest: () => ({}) })).toBeNull();
    expect(press('z', { tagName: 'DIV', closest: () => null })).toBeNull();
    expect(press('z', button, { ctrlKey: false })).toBeNull();
  });
});

describe('The "/" menu offers what can work where the cursor is', () => {
  const posIn = (markdown: string, text: string) => {
    const doc = schema.nodeFromJSON(markdownToTipTapDoc(markdown));
    let pos = 0;
    doc.descendants((node, start) => {
      if (!pos && node.isText && node.text!.includes(text)) pos = start;
    });
    return doc.resolve(pos);
  };

  it.each(['head', 'cell'])('in a table %s cell, only pictures', (text) => {
    const items = slashItemsAt(posIn('| head |\n| --- |\n| cell |', text));
    expect(items.map((i) => i.id)).toEqual(['image']);
    expect(filterSlashItems(items, '').activeGroups).toEqual(['Media']);
    expect(filterSlashItems(items, 'heading').hasMatches).toBe(false);
  });

  it('elsewhere, everything', () => {
    expect(slashItemsAt(posIn('- point', 'point'))).toBe(SLASH_MENU_ITEMS);
    expect(filterSlashItems(SLASH_MENU_ITEMS, '').activeGroups).toEqual(['Text', 'Lists', 'Blocks', 'Media']);
  });

  it.each([
    ['a list point', '- one\n- two\n- three', '- one\n\n> two\n\n- three'],
    ['a task', '- [ ] one\n- [ ] two', '- [ ] one\n\n> two']
  ])('Quote on %s takes the line out of the list and quotes it', (_name, markdown, expected) => {
    const editor = new Editor({ element: null, extensions, content: markdownToTipTapDoc(markdown) });
    let pos = 0;
    editor.state.doc.descendants((node, start) => {
      if (node.isText && node.text === 'two') pos = start;
    });
    editor.commands.command(({ tr }) => {
      tr.setSelection(TextSelection.create(tr.doc, pos));
      return true;
    });
    // Without a page there is nothing to focus
    const chain = editor.chain.bind(editor);
    editor.chain = () => Object.assign(chain(), { focus: function (this: unknown) { return this; } }) as ReturnType<typeof chain>;
    SLASH_MENU_ITEMS.find((i) => i.id === 'quote')!.action(editor);
    expect(tipTapDocToMarkdown(editor.getJSON() as TipTapDocJSON).trim()).toBe(expected);
  });
});

describe('The "/" menu follows the caret when the note scrolls', () => {
  it('is placed again from where the caret is now, and not for its own list', () => {
    const listeners: Record<string, (event: unknown) => void> = {};
    vi.stubGlobal('window', {
      innerHeight: 800,
      addEventListener: (name: string, fn: (event: unknown) => void) => (listeners[name] = fn),
      removeEventListener: (name: string) => delete listeners[name]
    });
    const shown: any[] = [];
    const plugin = (SlashMenuExtension.config.addProseMirrorPlugins as any).call({
      options: { onStateChange: (state: unknown) => shown.push(state) }
    })[0];
    let top = 100;
    const view: any = {
      state: EditorState.create({ schema, doc: schema.nodeFromJSON(markdownToTipTapDoc('')), plugins: [plugin] }),
      coordsAtPos: () => ({ top, bottom: top + 20, left: 40, right: 41 })
    };
    view.state = view.state.apply(view.state.tr.insertText('/'));
    expect(slashMenuPluginKey.getState(view.state)!.isOpen).toBe(true);
    const pluginView = plugin.spec.view(view);

    listeners['scroll']!({ target: {} });
    expect(shown.at(-1).coords).toEqual({ top: 100, bottom: 120, left: 40, flipAbove: false });
    top = 700;
    listeners['scroll']!({ target: {} });
    expect(shown.at(-1).coords).toEqual({ top: 700, bottom: 720, left: 40, flipAbove: true });
    listeners['scroll']!({ target: { closest: () => ({}) } });
    expect(shown).toHaveLength(2);

    pluginView.destroy();
    expect(Object.keys(listeners)).toEqual([]);
    vi.unstubAllGlobals();
  });
});
