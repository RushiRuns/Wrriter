import { describe, it, expect } from 'vitest';
import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import {
  DocNode,
  ParagraphNode,
  TextNode,
  HeadingNode,
  CodeBlockNode,
  BulletListNode,
  ListItemNode
} from '../../src/renderer/editor/extensions/nodes';
import { BoldMark, CodeMark } from '../../src/renderer/editor/extensions/marks';
import { WikilinkMark, WebLinkMark } from '../../src/renderer/editor/extensions/links';
import { markdownToTipTapDoc, tipTapDocToMarkdown, type TipTapDocJSON } from '../../src/renderer/editor/markdown-converter';
import { currentLinkAddress, linkAddress, linkChange, linkRefusal } from '../../src/renderer/editor/link-edit';

function editorOf(markdown: string) {
  const editor = new Editor({
    element: null,
    extensions: [
      DocNode,
      ParagraphNode,
      TextNode,
      HeadingNode,
      CodeBlockNode,
      BulletListNode,
      ListItemNode,
      BoldMark,
      CodeMark,
      WikilinkMark,
      WebLinkMark
    ],
    content: markdownToTipTapDoc(markdown)
  });
  const at = (text: string, offset = 0, length = 0) => {
    let pos = -1;
    editor.state.doc.descendants((node, start) => {
      if (pos < 0 && node.isText && node.text!.includes(text)) pos = start + node.text!.indexOf(text);
    });
    editor.commands.command(({ tr }) => {
      tr.setSelection(TextSelection.create(tr.doc, pos + offset, pos + offset + length));
      return true;
    });
  };
  const type = (text: string) =>
    editor.commands.command(({ tr }) => {
      tr.insertText(text);
      return true;
    });
  const saved = () => tipTapDocToMarkdown(editor.getJSON() as TipTapDocJSON).trim();
  // Without a page there is no view to dispatch to, so the editor applies the change's steps
  const box = (input: string) => {
    const change = linkChange(editor.state, input);
    if (change) {
      editor.commands.command(({ tr }) => {
        change.steps.forEach((step) => tr.step(step));
        tr.setSelection(TextSelection.create(tr.doc, change.selection.from, change.selection.to));
        return true;
      });
    }
    return change !== null;
  };
  return { editor, at, type, saved, box };
}

describe('Text typed after a link is not part of it', () => {
  it.each([
    ['a [[link]]', 'end [[Home]]', 'Home', 'end [[Home]] and more'],
    ['a web link', 'last [mine](https://m.example.com)', 'mine', 'last [mine](https://m.example.com) and more']
  ])('typing right after %s', (_name, markdown, text, expected) => {
    const e = editorOf(markdown);
    e.at(text, text.length);
    e.type(' and more');
    expect(e.saved()).toBe(expected);
  });

  it.each(['end [[Home]]', 'end [Home](https://m.example.com)'])('Enter after %s and typing on the new line', (markdown) => {
    const e = editorOf(markdown);
    e.at('Home', 4);
    e.editor.commands.splitBlock();
    e.type('next');
    expect(e.saved()).toBe(`${markdown}\n\nnext`);
  });

  it('Enter in the middle of a link does not link what is typed before the rest of it', () => {
    const e = editorOf('[abcd](https://m.example.com)');
    e.at('abcd', 2);
    e.editor.commands.splitBlock();
    e.type('x');
    expect(e.saved()).toBe('[ab](https://m.example.com)\n\nx[cd](https://m.example.com)');
  });

  it('typing inside a link still changes its text', () => {
    const e = editorOf('[abcd](https://m.example.com)');
    e.at('abcd', 2);
    e.type('x');
    expect(e.saved()).toBe('[abxcd](https://m.example.com)');
  });
});

describe('The address written in the link box', () => {
  it.each([
    ['example.com', 'https://example.com'],
    ['http://example.com', 'http://example.com'],
    ['someone@example.com', 'mailto:someone@example.com'],
    ['mailto:someone@example.com', 'mailto:someone@example.com'],
    ['someone@example.com/page', 'https://someone@example.com/page'],
    ['#part', '#part'],
    ['Folder/Note.md', 'Folder/Note.md'],
    ['  ', '']
  ])('%s becomes %s', (input, address) => {
    expect(linkAddress(input)).toBe(address);
  });
});

describe('Ctrl+K with nothing selected', () => {
  it('writes the address at the cursor as a link, and typing goes on outside it', () => {
    const e = editorOf('see here');
    e.at('see here', 4);
    expect(e.box('example.com')).toBe(true);
    e.type(' now');
    expect(e.saved()).toBe('see [example.com](https://example.com) nowhere');
  });

  it('writes a full address as the address alone', () => {
    const e = editorOf('see now');
    e.at('see now', 4);
    e.box('https://example.com');
    e.type(' ');
    expect(e.saved()).toBe('see https://example.com now');
  });

  it('writes an email address as an email link', () => {
    const e = editorOf('mail');
    e.at('mail', 4);
    e.box('someone@example.com');
    expect(e.saved()).toContain('[someone@example.com](mailto:someone@example.com)');
  });

  it('in a link, changes the address of the whole link', () => {
    const e = editorOf('see [the site](https://old.example.com) here');
    e.at('the site', 3);
    expect(currentLinkAddress(e.editor.state)).toBe('https://old.example.com');
    e.box('new.example.com');
    expect(e.saved()).toBe('see [the site](https://new.example.com) here');
  });

  it('at the end of a link, changes that link', () => {
    const e = editorOf('see [the site](https://old.example.com)');
    e.at('the site', 8);
    expect(currentLinkAddress(e.editor.state)).toBe('https://old.example.com');
    e.box('https://new.example.com');
    expect(e.saved()).toBe('see [the site](https://new.example.com)');
  });

  it('in a link, an emptied box removes the link and keeps the text', () => {
    const e = editorOf('see [the site](https://old.example.com) here');
    e.at('the site', 3);
    e.box('');
    expect(e.saved()).toBe('see the site here');
  });

  it('in an address written as it is, writes the new one in its place', () => {
    const e = editorOf('go https://old.example.com now');
    e.at('https://old', 10);
    e.box('https://new.example.com');
    expect(e.saved()).toBe('go https://new.example.com now');
  });

  it('the same address again changes nothing', () => {
    const e = editorOf('go www.example.com now');
    e.at('www.', 5);
    expect(e.box(currentLinkAddress(e.editor.state))).toBe(false);
    expect(e.saved()).toBe('go www.example.com now');
  });

  it.each([
    ['inside a [[link]]', 'a [[Home]] b', 'Home', 2],
    ['inside inline code', 'a `code` b', 'code', 2],
    ['inside a code block', '```\ncode\n```', 'code', 2]
  ])('does not write a link %s', (_name, markdown, text, offset) => {
    const e = editorOf(markdown);
    e.at(text, offset);
    expect(linkRefusal(e.editor.state)).not.toBeNull();
    expect(e.box('example.com')).toBe(false);
  });

  it('does write one just after a [[link]]', () => {
    const e = editorOf('a [[Home]]');
    e.at('Home', 4);
    expect(linkRefusal(e.editor.state)).toBeNull();
    e.box('https://example.com');
    expect(e.saved()).toBe('a [[Home]]https://example.com');
  });
});

describe('The link box with text selected', () => {
  it('links the selected text', () => {
    const e = editorOf('word one');
    e.at('word one', 0, 4);
    e.box('example.com');
    expect(e.saved()).toBe('[word](https://example.com) one');
  });

  it('gives a selected bare address a new target that stays', () => {
    const e = editorOf('go https://old.example.com now');
    e.at('https://old', 0, 'https://old.example.com'.length);
    e.box('https://new.example.com');
    expect(e.saved()).toBe('go [https://old.example.com](https://new.example.com) now');
  });
});
