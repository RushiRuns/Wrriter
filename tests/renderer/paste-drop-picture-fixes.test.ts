import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getSchema } from '@tiptap/core';
import { Slice, type Node as PMNode } from '@tiptap/pm/model';
import { EditorState, NodeSelection, TextSelection, type Transaction } from '@tiptap/pm/state';
import {
  DocNode,
  ParagraphNode,
  TextNode,
  HeadingNode,
  CodeBlockNode,
  BlockquoteNode,
  BulletListNode,
  OrderedListNode,
  ListItemNode
} from '../../src/renderer/editor/extensions/nodes';
import { ImageNode } from '../../src/renderer/editor/extensions/image';
import { FileChipNode } from '../../src/renderer/editor/extensions/file-chip';
import { BoldMark, ItalicMark, CodeMark } from '../../src/renderer/editor/extensions/marks';
import { WikilinkMark, WebLinkMark } from '../../src/renderer/editor/extensions/links';
import { PasteHandlerExtension } from '../../src/renderer/editor/extensions/paste-handler';
import { DropHandlerExtension, calculateImageDropPlacement } from '../../src/renderer/editor/extensions/drop-handler';
import { linkWebPictures, looksLikeIndentedCode, shouldReadAsHtml } from '../../src/renderer/editor/extensions/clipboard-html';
import { markdownToTipTapDoc, tipTapDocToMarkdown } from '../../src/renderer/editor/markdown-converter';
import { ok } from '../../src/shared/result';

/**
 * Paste, drag and drop and picture faults found by testing on 20 December 2026 (items 4, 10-15, 20).
 */

const schema = getSchema([
  DocNode,
  ParagraphNode,
  TextNode,
  HeadingNode,
  CodeBlockNode,
  BlockquoteNode,
  BulletListNode,
  OrderedListNode,
  ListItemNode,
  ImageNode,
  FileChipNode,
  BoldMark,
  ItalicMark,
  CodeMark,
  WikilinkMark,
  WebLinkMark
]);

const docOf = (markdown: string): PMNode => schema.nodeFromJSON(markdownToTipTapDoc(markdown));
const written = (doc: PMNode): string => tipTapDocToMarkdown(doc.toJSON()).trim();
const blocks = (doc: PMNode): string[] => {
  const names: string[] = [];
  doc.forEach((node) => names.push(node.type.name));
  return names;
};
/** The position `offset` characters into the first text that holds `text` */
const at = (doc: PMNode, text: string, offset = 0): number => {
  let found = -1;
  doc.descendants((node, pos) => {
    if (found < 0 && node.isText && node.text!.includes(text)) found = pos + node.text!.indexOf(text) + offset;
  });
  if (found < 0) throw new Error(`No "${text}" in the note`);
  return found;
};

function viewOf(doc: PMNode, plugins: any[] = []) {
  let state = EditorState.create({ doc, schema });
  const view: any = {
    get state() {
      return state;
    },
    dispatch(tr: Transaction) {
      state = state.apply(tr);
    },
    focus: vi.fn(),
    dragging: null,
    dom: { parentElement: null, appendChild: vi.fn() },
    posAtCoords: () => ({ pos: 1 }),
    coordsAtPos: () => ({ top: 0, bottom: 20, left: 0, right: 100 }),
    someProp(name: string, run: (handler: (...args: unknown[]) => unknown) => unknown) {
      return plugins.map((p) => p.props[name]).filter(Boolean).some((handler) => run(handler));
    }
  };
  return view;
}

const select = (view: any, from: number, to = from) =>
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));

// ---------------------------------------------------------------- paste

const pastePlugin = () => (PasteHandlerExtension as any).config.addProseMirrorPlugins.call({ options: {} })[0];

function paste(view: any, plain: string, plugin = pastePlugin()): boolean {
  const event = {
    clipboardData: { getData: (type: string) => (type === 'text/plain' ? plain : ''), types: ['text/plain'], items: [] },
    preventDefault: () => {}
  };
  return plugin.props.handlePaste(view, event, Slice.empty);
}

describe('A pasted line that starts like a block', () => {
  it.each([
    ['# 5 ', 'see # 5 here'],
    ['1984. ', 'see 1984. here'],
    ['- ', 'see - here'],
    ['# 5\n', 'see # 5here']
  ])('stays words inside a sentence: %j', (text, expected) => {
    const view = viewOf(docOf('see here'));
    select(view, at(view.state.doc, 'see here', 4));
    paste(view, text);
    expect(blocks(view.state.doc)).toEqual(['paragraph']);
    expect(view.state.doc.textContent).toBe(expected);
  });

  it('is still a heading on an empty line', () => {
    const view = viewOf(docOf(''));
    select(view, 1);
    paste(view, '# Title');
    expect(blocks(view.state.doc)).toEqual(['heading']);
  });
});

describe('A pasted line with a space at either end', () => {
  it.each([
    [' world', 'hello world'],
    [' **world**', 'hello **world**'],
    [' wide world ', 'hello wide world']
  ])('keeps the space that holds the words apart: %j', (text, expected) => {
    const view = viewOf(docOf('hello'));
    select(view, at(view.state.doc, 'hello', 5));
    paste(view, text);
    expect(written(view.state.doc)).toBe(expected);
  });
});

describe('Pasted indented code', () => {
  const python = 'def f():\n    a = 1\n\n    return a';

  it('keeps its shape in a code block', () => {
    const view = viewOf(docOf(''));
    select(view, 1);
    paste(view, python);
    expect(blocks(view.state.doc)).toEqual(['codeBlock']);
    expect(view.state.doc.firstChild!.textContent).toBe(python);
    expect(written(view.state.doc)).toBe('```\n' + python + '\n```');
  });

  it('loses only the indent that every line of it has', () => {
    const view = viewOf(docOf(''));
    select(view, 1);
    paste(view, '    if (x) {\n      go();\n    }');
    expect(view.state.doc.firstChild!.textContent).toBe('if (x) {\n  go();\n}');
  });

  it('is not seen in ordinary text or markdown', () => {
    expect(looksLikeIndentedCode('One line.\nAnother line.')).toBe(false);
    expect(looksLikeIndentedCode('- Plan:\n  - first\n  - second')).toBe(false);
    expect(looksLikeIndentedCode('Run this:\n\n    npm test')).toBe(false);
    expect(looksLikeIndentedCode('# Notes\nSteps:\n  one')).toBe(false);
  });

  it('is read as text, not as the HTML of a plain wrapper', () => {
    expect(shouldReadAsHtml('<div>def f():</div>', python, [])).toBe(false);
  });
});

describe('Paste from the right-click menu after typing a capital letter', () => {
  it('keeps the formatting, and Ctrl+Shift+V still pastes plain', () => {
    const plugin = pastePlugin();
    const view = viewOf(docOf('x'));
    select(view, 2);
    plugin.props.handleKeyDown(view, { shiftKey: true });
    plugin.props.handleDOMEvents.keyup(view, { shiftKey: false });
    paste(view, '**bold**', plugin);
    expect(written(view.state.doc)).toBe('x**bold**');

    plugin.props.handleKeyDown(view, { shiftKey: true });
    paste(view, ' **plain**', plugin);
    expect(view.state.doc.textContent).toBe('xbold **plain**');
  });
});

describe('A web picture pasted with page text', () => {
  it('becomes a link, and a picture of the vault is left as it is', () => {
    const image = (src: string, alt: string) => schema.node('image', { src, alt });
    const slice = new Slice(
      schema.node('doc', null, [image('https://img.example.com/a.png', 'remote'), image('attachments/b.png', 'own')]).content,
      0,
      0
    );
    const out = linkWebPictures(slice).content;
    expect(out.child(0).type.name).toBe('paragraph');
    expect(out.child(0).textContent).toBe('remote');
    expect(out.child(0).firstChild!.marks[0]!.attrs['href']).toBe('https://img.example.com/a.png');
    expect(out.child(1).type.name).toBe('image');
  });
});

// ---------------------------------------------------------------- drop

describe('Dropping onto a note', () => {
  let notices: string[];
  const paths = ['Same.md', 'sub/Same.md', 'Plan [v2].md', 'Other.md', 'work/Here.md'];

  beforeEach(() => {
    notices = [];
    (globalThis as any).window = { wrriter: {} };
  });

  function setUp(markdown: string, sourcePath = 'Here.md') {
    const plugin = (DropHandlerExtension as any).config.addProseMirrorPlugins.call({
      options: {
        getActiveNotePath: () => sourcePath,
        getNotePaths: () => paths,
        onNotice: (message: string) => notices.push(message)
      }
    })[0];
    const view = viewOf(docOf(markdown), [plugin]);
    const drop = (data: Record<string, string>, pos: number, files: unknown[] = []) => {
      view.posAtCoords = () => ({ pos });
      const event = {
        preventDefault: () => {},
        clientX: 0,
        clientY: 0,
        dataTransfer: { types: Object.keys(data), files, getData: (type: string) => data[type] ?? '' }
      };
      return plugin.props.handleDrop(view, event, Slice.empty, false);
    };
    return { plugin, view, drop };
  }
  const note = (path: string, title: string) => ({ 'application/x-wrriter-note': JSON.stringify({ path, title }) });

  it('runs dragged text into the sentence it is dropped in', () => {
    const { view, drop } = setUp('hello world');
    drop({ 'text/plain': 'INSERTED ' }, at(view.state.doc, 'hello world', 6));
    expect(blocks(view.state.doc)).toEqual(['paragraph']);
    drop({ 'text/plain': 'one\n\ntwo' }, at(view.state.doc, 'world', 0));
    expect(written(view.state.doc)).toContain('one');
    expect(view.state.doc.firstChild!.textContent.startsWith('hello ')).toBe(true);
    expect(view.state.doc.lastChild!.textContent).toBe('twoworld');
  });

  it('keeps "# 5" as words inside a sentence, and text as it is inside code', () => {
    const { view, drop } = setUp('see here\n\n```\ncode\n```');
    drop({ 'text/plain': '# 5 ' }, at(view.state.doc, 'see here', 4));
    drop({ 'text/plain': '**a**' }, at(view.state.doc, 'code', 4));
    expect(written(view.state.doc)).toBe('see # 5 here\n\n```\ncode**a**\n```');
  });

  it('links a note by its folder when another has the same name', () => {
    const { view, drop } = setUp('link ');
    drop(note('sub/Same.md', 'Same'), at(view.state.doc, 'link', 4));
    expect(written(view.state.doc)).toContain('[[sub/Same]]');
  });

  it('writes [[name]] as characters in a code block', () => {
    const { view, drop } = setUp('```\ncode\n```');
    drop(note('sub/Same.md', 'Same'), at(view.state.doc, 'code', 4));
    expect(view.state.doc.firstChild!.textContent).toBe('code[[sub/Same]]');
  });

  it('writes no link that would be broken or open another note, and says why', () => {
    const named = setUp('see');
    named.drop(note('Plan [v2].md', 'Plan [v2]'), 4);
    const fromFolder = setUp('see', 'work/Here.md');
    fromFolder.drop(note('Same.md', 'Same'), 4);
    expect(written(named.view.state.doc)).toBe('see');
    expect(written(fromFolder.view.state.doc)).toBe('see');
    expect(notices).toHaveLength(2);
    expect(notices[0]).toContain('[ ]');
    expect(notices[1]).toContain('same name');
  });

  it('never splits a heading with a picture', () => {
    const doc = docOf('## Head line\n\nafter');
    const middle = calculateImageDropPlacement(doc, at(doc, 'Head line', 4));
    expect(middle).toEqual({ action: 'insertAt', pos: doc.firstChild!.nodeSize });
    expect(calculateImageDropPlacement(doc, 1)).toEqual({ action: 'insertAt', pos: 0 });
  });

  it('adds text dropped below the last line as a line of its own', () => {
    const { view, drop } = setUp('only line');
    drop({ 'text/plain': 'more' }, view.state.doc.content.size);
    expect(written(view.state.doc)).toBe('only line\n\nmore');
  });

  it('takes what is dropped on the empty space below the note', async () => {
    const saved = { fileName: 'a.pdf', relativePath: 'attachments/a.pdf', size: 3 };
    (globalThis as any).window.wrriter = {
      getPathForFile: () => 'C:/in/a.pdf',
      attachment: { saveDroppedFile: async () => ok(saved) }
    };
    const { plugin, view } = setUp('only line');
    const listeners: Record<string, (event: unknown) => void> = {};
    const area = {
      addEventListener: (type: string, listener: (event: unknown) => void) => (listeners[type] = listener),
      removeEventListener: (type: string) => delete listeners[type]
    };
    view.dom = {
      parentElement: null,
      appendChild: vi.fn(),
      closest: () => area,
      contains: () => false,
      getBoundingClientRect: () => ({ top: 100, bottom: 140, left: 50, right: 450 })
    };
    const pluginView = plugin.spec.view(view);
    const preventDefault = vi.fn();
    listeners['drop']!({
      target: area,
      clientX: 10,
      clientY: 600,
      preventDefault,
      dataTransfer: { types: ['Files'], files: [{ name: 'a.pdf', size: 3 }], getData: () => '' }
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(preventDefault).toHaveBeenCalled();
    expect(blocks(view.state.doc)).toEqual(['paragraph', 'fileChip']);
    pluginView.destroy();
    expect(listeners).toEqual({});
  });
});

// ---------------------------------------------------------------- pictures

describe('A selected picture', () => {
  const plugin = () => (ImageNode as any).config.addProseMirrorPlugins.call({})[0];
  const picture = schema.node('image', { src: 'attachments/a.png', alt: 'a' });
  const after = schema.node('paragraph', null, [schema.text('tail')]);

  function selected() {
    const view = viewOf(schema.node('doc', null, [picture, after]));
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 0)));
    return view;
  }

  it('is not written over: the key goes to a new line under it', () => {
    const view = selected();
    expect(plugin().props.handleKeyPress(view, { charCode: 'z'.charCodeAt(0) })).toBe(false);
    view.dispatch(view.state.tr.insertText('z'));
    expect(blocks(view.state.doc)).toEqual(['image', 'paragraph', 'paragraph']);
    expect(view.state.doc.child(1).textContent).toBe('z');
  });

  it('works the same for an attached file', () => {
    const chip = schema.node('fileChip', { name: 'a.pdf', path: 'attachments/a.pdf' });
    const view = viewOf(schema.node('doc', null, [chip, after]));
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, 0)));
    plugin().props.handleKeyPress(view, { charCode: 'z'.charCodeAt(0) });
    view.dispatch(view.state.tr.insertText('z'));
    expect(blocks(view.state.doc)).toEqual(['fileChip', 'paragraph', 'paragraph']);
  });

  it('stays selected when it is clicked again', () => {
    const view = selected();
    expect(plugin().props.handleClickOn(view, 0, picture, 0, {}, true)).toBe(true);
    expect(view.focus).toHaveBeenCalled();
  });

  it.each(['ArrowUp', 'ArrowLeft'])('at the top of a note gets a line above it on %s', (key) => {
    const view = selected();
    expect(plugin().props.handleKeyDown(view, { key })).toBe(true);
    expect(blocks(view.state.doc)).toEqual(['paragraph', 'image', 'paragraph']);
    expect(view.state.selection.from).toBe(1);
  });
});
