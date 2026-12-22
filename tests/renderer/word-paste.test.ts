import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { tidyForeignHtml } from '../../src/renderer/editor/extensions/clipboard-html';

/** Found by the user on 20 December 2026: text copied from a Word document pasted badly */
const word = fs.readFileSync(path.join(__dirname, '../fixtures/word-paste/document.html'), 'utf8');
const { html, lostPictures } = tidyForeignHtml(word);

describe('HTML copied from Word', () => {
  it('does not keep the line breaks of its source inside a sentence', () => {
    expect(html).toContain('Word wraps in its own markup at about eighty characters');
  });

  it('gets its lists back, with their levels and without the typed bullets', () => {
    const lists = html.slice(html.indexOf('<ul>'), html.indexOf('<table'));
    const shape = lists.replace(/<(?!\/?(?:ul|ol|li)\b)[^>]*>/g, '').replace(/\s+(?=<)/g, '');
    expect(shape.trim()).toBe(
      '<ul><li>First point<ul><li>Sub point</li></ul></li><li>Second point</li></ul><ol><li>Numbered one</li></ol>'
    );
    expect(lists).not.toContain('\u00b7');
  });

  it('leaves out a picture that is only a file on the computer, and says so', () => {
    expect(html).not.toContain('<img');
    expect(lostPictures).toBe(true);
  });

  it('keeps a numbered list starting where it did', () => {
    const point = "<p style='mso-list:l0 level1 lfo1'><!--[if !supportLists]-->3.&nbsp;&nbsp;<!--[endif]-->Third</p>";
    expect(tidyForeignHtml(point).html).toBe('<ol start="3"><li><p>Third</p></li></ol>');
  });
});

describe('HTML from other apps', () => {
  const tidy = (source: string) => tidyForeignHtml(source).html;

  it('keeps the lines of preformatted text', () => {
    expect(tidy('<pre>a\n  b</pre>')).toBe('<pre>a\n  b</pre>');
    expect(tidy('<div><span style="white-space: pre-wrap">a\n  b</span></div>')).toContain('a\n  b');
  });

  it('keeps the space between two words that a line break separated', () => {
    expect(tidy('<p>\n  <b>one</b>\n  <i>two</i>\n</p>')).toBe('<p><b>one</b> <i>two</i></p>');
  });

  it('keeps a web picture', () => {
    const source = '<p><img alt="file: a" src="https://example.com/a.png"></p>';
    expect(tidyForeignHtml(source)).toEqual({ html: source, lostPictures: false });
  });
});
