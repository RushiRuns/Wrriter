import { describe, it, expect } from 'vitest';
import { parseFrontmatter, updateFrontmatter, stripBom } from '../../src/shared/domain/frontmatter';
import { lightIndexNote } from '../../src/shared/markdown/light-index';

const BOM = '﻿';

describe('a UTF-8 byte order mark in front of the properties (bug 17)', () => {
  const note = `${BOM}---\ntags: [keep]\nstatus: draft\n---\n# Heading\n\nBody text\n`;

  it('is not part of the first line, so the properties are found', () => {
    const fm = parseFrontmatter(note);
    expect(fm.hasFrontmatter).toBe(true);
    expect(fm.isBroken).toBe(false);
    expect(fm.tags).toEqual(['keep']);
    expect(fm.status).toBe('draft');
    expect(fm.body).toBe('# Heading\n\nBody text\n');
  });

  it('gives the list the real title, tags and preview', () => {
    const res = lightIndexNote('Heading.md', note);
    expect(res.title).toBe('Heading');
    expect(res.tags).toEqual(['keep']);
    expect(res.preview).toBe('Body text');
  });

  it('gives a BOM note without properties a title with no BOM character in it', () => {
    expect(lightIndexNote('Plain title.md', `${BOM}Plain title\nmore`).title).toBe('Plain title');
  });

  it('keeps the BOM and adds no second properties block when updating', () => {
    const out = updateFrontmatter(note, { tags: ['keep', 'more'], created: '2026-01-01T00:00:00' });
    expect(out.startsWith(`${BOM}---\n`)).toBe(true);
    expect(stripBom(out).match(/^---$/gm)).toHaveLength(2);
    expect(parseFrontmatter(out).tags).toEqual(['keep', 'more']);
    expect(parseFrontmatter(out).status).toBe('draft');
  });

  it('leaves a BOM note byte for byte as it is when nothing changes', () => {
    expect(updateFrontmatter(note, {})).toBe(note);
  });

  it('adds properties after the BOM to a BOM note that has none', () => {
    const out = updateFrontmatter(`${BOM}Hello`, { created: '2026-01-01T00:00:00' });
    expect(out).toBe(`${BOM}---\ncreated: 2026-01-01T00:00:00\n---\nHello`);
  });

  it('stripBom removes one leading BOM only', () => {
    expect(stripBom(`${BOM}a`)).toBe('a');
    expect(stripBom('a')).toBe('a');
  });
});

describe('an opening --- that is never closed (bug 60)', () => {
  const note = '---\nHello world\n\nSecond paragraph\n';

  it('is reported as unclosed', () => {
    const fm = parseFrontmatter(note);
    expect(fm.isUnclosed).toBe(true);
    expect(fm.isBroken).toBe(true);
  });

  it('is ordinary body text for the list: title, preview and links', () => {
    const res = lightIndexNote('Hello world.md', `${note}See [[Other]]\n`);
    expect(res.title).toBe('Hello world');
    expect(res.preview).toBe('Second paragraph');
    expect(res.wikilinks).toEqual(['Other']);
  });

  it('gives no tags from the lines below it', () => {
    expect(lightIndexNote('n.md', '---\ntags: [a]\nBody here\n').tags).toEqual([]);
  });

  it('does not change a closed properties block', () => {
    const closed = '---\ntags: [a]\n---\n# Title\n\nBody\n';
    expect(parseFrontmatter(closed).isUnclosed).toBe(false);
    const res = lightIndexNote('Title.md', closed);
    expect(res.title).toBe('Title');
    expect(res.tags).toEqual(['a']);
  });
});
