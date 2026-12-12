import { describe, it, expect } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState, TextSelection, type Transaction } from '@tiptap/pm/state';
import {
  DocNode,
  ParagraphNode,
  TextNode,
  HeadingNode,
  CodeBlockNode,
  BulletListNode,
  ListItemNode,
  TaskListNode,
  TaskItemNode
} from '../../src/renderer/editor/extensions/nodes';
import { TableNode, TableRowNode, TableHeaderNode, TableCellNode } from '../../src/renderer/editor/extensions/table';
import { BoldMark, StrikeMark, CodeMark } from '../../src/renderer/editor/extensions/marks';
import { WikilinkMark, WebLinkMark } from '../../src/renderer/editor/extensions/links';
import { AutolinkExtension } from '../../src/renderer/editor/extensions/autolink';
import { markdownToTipTapDoc, tipTapDocToMarkdown } from '../../src/renderer/editor/markdown-converter';
import { findBareUrls } from '../../src/shared/markdown/bare-urls';

/** A web address written as it is shows as a link, and the file still holds only the address */

const schema = getSchema([
  DocNode,
  ParagraphNode,
  TextNode,
  HeadingNode,
  CodeBlockNode,
  BulletListNode,
  ListItemNode,
  TaskListNode,
  TaskItemNode,
  TableNode,
  TableRowNode,
  TableHeaderNode,
  TableCellNode,
  BoldMark,
  StrikeMark,
  CodeMark,
  WikilinkMark,
  WebLinkMark
]);

const autolink = () =>
  (AutolinkExtension.config.addProseMirrorPlugins as () => any[]).call({ options: {}, storage: {} });

function editorOf(text = '') {
  let state = EditorState.create({
    schema,
    doc: schema.nodeFromJSON(markdownToTipTapDoc(text)),
    plugins: autolink()
  });
  const apply = (tr: Transaction) => {
    state = state.apply(tr);
  };
  return {
    get state() {
      return state;
    },
    apply,
    cursor(pos: number) {
      apply(state.tr.setSelection(TextSelection.create(state.doc, pos)));
    },
    type(chars: string) {
      for (const char of chars) apply(state.tr.insertText(char));
    }
  };
}

/** The stretches of a document that are links: [text, address, whether it is as written] */
const linksOf = (doc: EditorState['doc']) => {
  const links: [string, string, boolean][] = [];
  doc.descendants((node) => {
    const mark = node.marks.find((m) => m.type.name === 'webLink');
    if (mark) links.push([node.text ?? '', mark.attrs['href'], mark.attrs['bare']]);
  });
  return links;
};

const roundTrip = (text: string) => tipTapDocToMarkdown(schema.nodeFromJSON(markdownToTipTapDoc(text)).toJSON());

describe('finding addresses', () => {
  const found = (text: string) => findBareUrls(text).map((u) => text.slice(u.from, u.to));

  it('leaves the signs around an address out of it', () => {
    expect(found('See https://example.com/a. Then (www.example.org/b), "http://x.io/?q=1"!')).toEqual([
      'https://example.com/a',
      'www.example.org/b',
      'http://x.io/?q=1'
    ]);
    expect(found('https://en.wikipedia.org/wiki/Ink_(pen)')).toEqual(['https://en.wikipedia.org/wiki/Ink_(pen)']);
    expect(found('**https://example.com**')).toEqual(['https://example.com']);
  });

  it('does not see one in an email address, a path or a bare scheme', () => {
    expect(found('a@www.example.com files/www.example.com xhttps://example.com https:// www.')).toEqual([]);
  });
});

describe('addresses in a note', () => {
  it.each([
    'https://example.com/a?b=1&c=2\n',
    'Read https://example.com/a_b_c, then reply.\n',
    'www.example.com\n',
    'https://a.com/**x**\n',
    '**bold https://example.com** and ~~https://example.org~~\n',
    '- https://example.com\n- www.example.org\n',
    '- [x] www.example.org\n',
    '| a | b |\n| --- | --- |\n| https://example.com | 1 |\n',
    '`https://example.com` and [site](https://example.com) and [https://a.com](https://b.com)\n',
    '```\nhttps://example.com\n```\n'
  ])('is saved as it was written: %j', (text) => {
    expect(roundTrip(text)).toBe(text);
  });

  it('shows as a link to the address', () => {
    const doc = schema.nodeFromJSON(markdownToTipTapDoc('Go to www.example.com. `https://no.example`'));
    expect(linksOf(doc)).toEqual([['www.example.com', 'https://www.example.com', true]]);
  });

  it('keeps an ordinary link as it is', () => {
    const doc = schema.nodeFromJSON(markdownToTipTapDoc('[https://a.com](https://b.com)'));
    expect(linksOf(doc)).toEqual([['https://a.com', 'https://b.com', false]]);
  });
});

describe('addresses typed and pasted', () => {
  it('links a typed address once a space finishes it', () => {
    const editor = editorOf();
    editor.type('https://example.com');
    expect(linksOf(editor.state.doc)).toEqual([]);
    editor.type(' ok');
    expect(linksOf(editor.state.doc)).toEqual([['https://example.com', 'https://example.com', true]]);
    expect(tipTapDocToMarkdown(editor.state.doc.toJSON())).toBe('https://example.com ok\n');
  });

  it('links a typed address when the cursor leaves it', () => {
    const editor = editorOf();
    editor.type('www.example.com');
    editor.cursor(1);
    expect(linksOf(editor.state.doc)).toEqual([['www.example.com', 'https://www.example.com', true]]);
  });

  it('keeps an address typed further into a link part of it', () => {
    const editor = editorOf('https://example.com');
    editor.cursor(editor.state.doc.content.size - 1);
    editor.type('/page');
    editor.type(' ');
    expect(linksOf(editor.state.doc)).toEqual([
      ['https://example.com/page', 'https://example.com/page', true]
    ]);
  });

  it('links a pasted address at once', () => {
    const editor = editorOf();
    editor.apply(editor.state.tr.insertText('https://example.com/pasted').setMeta('paste', true));
    expect(linksOf(editor.state.doc)).toEqual([
      ['https://example.com/pasted', 'https://example.com/pasted', true]
    ]);
  });

  it('takes the link away when the text stops being an address', () => {
    const editor = editorOf('https://example.com done');
    // Delete the "s:/" of the scheme
    editor.apply(editor.state.tr.delete(5, 8));
    expect(linksOf(editor.state.doc)).toEqual([]);
  });

  it('leaves code alone', () => {
    const editor = editorOf('```\nx\n```');
    editor.cursor(1);
    editor.type('https://example.com ');
    expect(linksOf(editor.state.doc)).toEqual([]);
  });
});
