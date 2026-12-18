import { describe, it, expect } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { extendByWords, wordAt } from '../../src/renderer/editor/word-select';
import { wordRangeInDoc } from '../../src/renderer/editor/extensions/word-selection';

const pick = (text: string, offset: number) => {
  const w = wordAt(text, offset);
  return w ? text.slice(w.from, w.to) : null;
};

describe('which word a double-click picks', () => {
  it('picks the word under the pointer, without the space after it', () => {
    expect(pick('hello world', 2)).toBe('hello');
    expect(pick('hello world', 8)).toBe('world');
  });

  it('keeps a word with an apostrophe in one piece', () => {
    expect(pick("we don't know", 6)).toBe("don't");
    expect(pick("we don't know", 8)).toBe("don't");
    expect(pick('it’s fine', 1)).toBe('it’s');
  });

  it('keeps a hyphenated word in one piece', () => {
    expect(pick('a well-known fact', 4)).toBe('well-known');
    expect(pick('a well-known fact', 11)).toBe('well-known');
    expect(pick('state-of-the-art tools', 3)).toBe('state-of-the-art');
  });

  it('does not take an apostrophe, a hyphen or a dash at the edge of a word', () => {
    expect(pick("the dogs' bowls", 5)).toBe('dogs');
    expect(pick('well- known', 2)).toBe('well');
    expect(pick('yes - no', 7)).toBe('no');
    expect(pick('one—two', 1)).toBe('one');
  });

  it('keeps digits, underscores and accented letters in the word', () => {
    expect(pick('call snake_case2 now', 7)).toBe('snake_case2');
    expect(pick('un café noir', 6)).toBe('café');
  });

  it('on the edge between a word and a space picks the word', () => {
    expect(pick('hello world', 5)).toBe('hello');
    expect(pick('hello world', 6)).toBe('world');
  });

  it('picks nothing in blank space or between punctuation', () => {
    expect(wordAt('a   b', 2)).toBeNull();
    expect(wordAt('a , b', 3)).toBeNull();
    expect(wordAt('', 0)).toBeNull();
  });
});

describe('a double-click held while the pointer moves', () => {
  const anchor = { from: 10, to: 15 };
  it('grows to the word under the pointer, to the right', () => {
    expect(extendByWords(anchor, { from: 20, to: 25 })).toEqual({ anchor: 10, head: 25 });
  });
  it('grows to the word under the pointer, to the left', () => {
    expect(extendByWords(anchor, { from: 2, to: 6 })).toEqual({ anchor: 15, head: 2 });
  });
  it('is the double-clicked word again when the pointer comes back to it', () => {
    expect(extendByWords(anchor, { from: 11, to: 14 })).toEqual({ anchor: 10, head: 15 });
  });
});

describe('words in the note', () => {
  const schema = new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { group: 'block', content: 'inline*' },
      image: { group: 'inline', inline: true, atom: true },
      text: { group: 'inline' }
    }
  });
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [schema.text("I don't like ")]),
    schema.node('paragraph', null, [schema.text('well-'), schema.node('image'), schema.text('known words')])
  ]);

  it('finds the word as positions in the note', () => {
    // Position 1 is the start of the first paragraph
    const w = wordRangeInDoc(doc, 1 + 4);
    expect(doc.textBetween(w!.from, w!.to)).toBe("don't");
  });

  it('does not run a word across a picture in the line', () => {
    const second = doc.child(0).nodeSize + 1;
    const w = wordRangeInDoc(doc, second + 2);
    expect(doc.textBetween(w!.from, w!.to)).toBe('well');
  });

  it('is null off the text', () => {
    expect(wordRangeInDoc(doc, 0)).toBeNull();
  });
});
