import { describe, it, expect } from 'vitest';
import {
  extractTitleFromBody, noteTitle,
  extractNotePreviewAndImage,
  stripTaskBox,
  isSeparatorLine
} from '../../src/shared/domain/titles';
import { lightIndexNote } from '../../src/shared/markdown/light-index';

describe('extractTitleFromBody', () => {
  it('takes the first real line and drops heading marks', () => {
    expect(extractTitleFromBody('# Plan\n\nBody')).toBe('Plan');
    expect(extractTitleFromBody('\n\nPlain first line')).toBe('Plain first line');
  });

  it('passes over separator lines (bug 59)', () => {
    expect(extractTitleFromBody('***\nReal title\ntext')).toBe('Real title');
    expect(extractTitleFromBody('___\n---\nReal title')).toBe('Real title');
    expect(extractTitleFromBody('---')).toBe('');
  });

  it('uses the first item of a list, not all items run together (bug 31)', () => {
    expect(extractTitleFromBody('- milk\n- eggs')).toBe('milk');
    expect(extractTitleFromBody('1. first\n2. second')).toBe('first');
    expect(extractTitleFromBody('- [ ] buy tea')).toBe('buy tea');
    expect(extractTitleFromBody('> quoted start')).toBe('quoted start');
  });

  it('removes inline marks the editor does not show', () => {
    expect(extractTitleFromBody('**Bold** title')).toBe('Bold title');
    expect(extractTitleFromBody('See [the docs](https://x.y) now')).toBe('See the docs now');
    expect(extractTitleFromBody('Go to [[Other note|alias]]')).toBe('Go to alias');
    expect(extractTitleFromBody('`code` word')).toBe('code word');
  });

  it('skips a picture on its own line', () => {
    expect(extractTitleFromBody('![pic](a.png)\nCaption here')).toBe('Caption here');
  });

  it('takes the first line of code when the note starts with a code block', () => {
    expect(extractTitleFromBody('```js\nconst a = 1;\n```')).toBe('const a = 1;');
  });
});

describe('index and preview agree on the title line', () => {
  it('does not show the title line again in the preview', () => {
    const md = '***\nReal title\nSecond line';
    expect(extractTitleFromBody(md)).toBe('Real title');
    expect(extractNotePreviewAndImage(md).preview).toBe('Second line');
  });

  it('gives a note with a properties block the title from its body (bug 25)', () => {
    const md = '---\ntags: [a]\n---\n# Real title\n\nBody';
    expect(lightIndexNote('Notes/Real title.md', md).title).toBe('Real title');
  });

  it('gives a note that starts with a separator the title of its next line', () => {
    expect(lightIndexNote('Notes/Real title.md', '---\nReal title\n').title).not.toBe('---');
    expect(lightIndexNote('Notes/Real title.md', '***\nReal title\nmore').title).toBe('Real title');
  });
});

describe('isSeparatorLine', () => {
  it('matches only rules of three or more', () => {
    expect(isSeparatorLine('---')).toBe(true);
    expect(isSeparatorLine('*****')).toBe(true);
    expect(isSeparatorLine('--')).toBe(false);
    expect(isSeparatorLine('--- a')).toBe(false);
  });
});

describe('the name a note is shown under', () => {
  it('is the first line while the file is named after it', () => {
    expect(noteTitle('Plan: today?', 'Work/Plan today.md')).toBe('Plan: today?');
    expect(noteTitle('Groceries', 'Groceries 2.md')).toBe('Groceries');
  });

  it('is the file name of a note that was renamed, or has no first line', () => {
    expect(noteTitle('Openings, sorted by experience', 'Career/Openings.md')).toBe('Openings');
    expect(noteTitle('', 'Untitled 2.md')).toBe('Untitled 2');
  });
});

describe('the preview of a task list', () => {
  it('shows the text of the task without its bullet or box', () => {
    for (const box of ['[ ]', '[x]', '[X]', '[/]', '[-]']) {
      expect(extractNotePreviewAndImage(`Title\n- ${box} buy tea`).preview).toBe('buy tea');
    }
    expect(extractNotePreviewAndImage('Title\n> * [x] quoted task').preview).toBe('quoted task');
  });

  it('keeps a link or a bracket that is not a task box', () => {
    expect(extractNotePreviewAndImage('Title\n- [a](https://example.com) link').preview).toBe('a link');
    expect(stripTaskBox('[1] A reference')).toBe('[1] A reference');
  });

  it('takes the box off a preview that an older version saved', () => {
    expect(stripTaskBox('[x] infracloud systems')).toBe('infracloud systems');
    expect(stripTaskBox('[ ]')).toBe('');
  });
});
