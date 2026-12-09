import { describe, it, expect } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { findMatchesInDoc, getProtectedSpansInText, isRangeProtected } from '../../src/renderer/editor/find-replace-core';

/**
 * Bug 46: "whole word" found no word with an accented letter at an end of it, and ordinary text was
 * taken for HTML or math ("cost $5 and $10", "a<b and c>d"), so Replace left it alone.
 */

const schema = new Schema({
  nodes: { doc: { content: 'block+' }, paragraph: { group: 'block', content: 'text*' }, text: {} }
});

const find = (text: string, term: string, wholeWord = true, matchCase = false) =>
  findMatchesInDoc(schema.node('doc', null, [schema.node('paragraph', null, [schema.text(text)])]), term, {
    wholeWord,
    matchCase
  });

describe('Whole word, in any language', () => {
  it.each([
    ['résumé', 'my résumé here'],
    ['über', 'über alles'],
    ['café', 'a café, then'],
    ['naïve', 'NAÏVE people'],
    ['мир', 'весь мир тут'],
    ['#tag', 'see #tag now'],
    ['c++', 'in c++ today'],
    ['(a)', 'point (a) first']
  ])('finds %s', (term, text) => {
    expect(find(text, term).totalMatches).toBe(1);
  });

  it.each([
    ['caf', 'a café'],
    ['sum', 'my résumé'],
    ['ber', 'über'],
    ['cat', 'concatenate cats cat_1 cat2'],
    // The same word with its accent written as a mark of its own
    ['cafe', 'café']
  ])('does not find %s inside %s', (term, text) => {
    expect(find(text, term).totalMatches).toBe(0);
  });
});

describe('What Replace leaves alone', () => {
  const protectedWord = (text: string, word: string) => {
    const at = text.indexOf(word);
    return isRangeProtected(getProtectedSpansInText(text), at, at + word.length);
  };

  it.each([
    ['cost $5 and $10 total', 'and'],
    ['$5-$10 each', '5-'],
    ['pay $ now or $ later', 'now'],
    ['if a<b and c>d then', 'and'],
    ['x<y && y>z', '&&'],
    ['1 < 2 > 0', '2'],
    ['<b not a tag> here', 'not']
  ])('not "%s" at "%s"', (text, word) => {
    expect(protectedWord(text, word)).toBe(false);
  });

  it.each([
    ['<span class="red">x</span>', 'class'],
    ["<a href='https://example.com' download>x</a>", 'download'],
    ['one<br/>two', 'br'],
    ['<details open>', 'open'],
    ['<div data-kind>x</div>', 'data'],
    ['<img src=a.png alt="a picture">', 'picture'],
    ['see <https://example.com/page>', 'page'],
    ['to <someone@example.com>', 'someone'],
    ['so $x + y$ holds', 'x'],
    ['$$ a and b $$', 'and'],
    ['where $n$ is odd', 'n$']
  ])('but "%s" at "%s"', (text, word) => {
    expect(protectedWord(text, word)).toBe(true);
  });
});
