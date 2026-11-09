import { describe, it, expect } from 'vitest';
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { BacklinksList } from '../../src/renderer/components/BacklinksList';
import {
  BACKLINKS_WINDOW_THRESHOLD,
  BACKLINK_ROW_HEIGHT,
  visibleBacklinkRange
} from '../../src/renderer/editor/backlinks';
import type { BacklinkRecord } from '../../src/shared/ipc/contracts';

/**
 * Regression tests for the parts of "Backlinks list: stale, title-based, and unindexed markdown
 * links" about the list on screen: it was not virtualised, and it was only fetched again when the
 * active tab changed.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src', p), 'utf-8');

const records = (n: number): BacklinkRecord[] =>
  Array.from({ length: n }, (_v, i) => ({
    sourcePath: `Src/n${i}.md`,
    sourceTitle: `Source ${i}`,
    targetName: 'Target',
    lineText: `Line ${i} with [[Target]]`,
    modified: i
  }));

const countCards = (html: string): number => (html.match(/class="note-backlink-card/g) ?? []).length;

describe('A short backlinks list looks as it did', () => {
  it('draws every card, with the source title and the line', () => {
    const html = renderToStaticMarkup(<BacklinksList items={records(3)} onOpen={() => {}} />);

    expect(countCards(html)).toBe(3);
    expect(html).toContain('Source 0');
    expect(html).toContain('Line 2 with [[Target]]');
    expect(html).not.toContain('overflow');
  });

  it('still draws every card at the limit', () => {
    const html = renderToStaticMarkup(<BacklinksList items={records(BACKLINKS_WINDOW_THRESHOLD)} onOpen={() => {}} />);

    expect(countCards(html)).toBe(BACKLINKS_WINDOW_THRESHOLD);
  });
});

describe('A long backlinks list draws only the cards on screen', () => {
  it('draws a small window of cards for 5,000 backlinks, not 5,000', () => {
    const html = renderToStaticMarkup(<BacklinksList items={records(5000)} onOpen={() => {}} />);

    expect(countCards(html)).toBeLessThan(20);
    expect(countCards(html)).toBeGreaterThan(0);
    expect(html).toContain('Source 0');
    expect(html).not.toContain('Source 4999');
  });

  it('keeps the full height so the scroll bar is the right size', () => {
    const html = renderToStaticMarkup(<BacklinksList items={records(5000)} onOpen={() => {}} />);

    expect(html).toContain(`height:${5000 * BACKLINK_ROW_HEIGHT}px`);
  });
});

describe('Which cards are on screen', () => {
  it('starts at the top', () => {
    const range = visibleBacklinkRange(0, 320, BACKLINK_ROW_HEIGHT, 5000);

    expect(range.start).toBe(0);
    expect(range.end).toBeGreaterThanOrEqual(Math.ceil(320 / BACKLINK_ROW_HEIGHT));
    expect(range.end).toBeLessThan(20);
  });

  it('follows the scroll position, with a few spare cards each side', () => {
    const range = visibleBacklinkRange(BACKLINK_ROW_HEIGHT * 1000, 320, BACKLINK_ROW_HEIGHT, 5000, 3);

    expect(range.start).toBe(997);
    expect(range.end).toBeGreaterThanOrEqual(1005);
    expect(range.end).toBeLessThan(1012);
  });

  it('never goes past the ends of the list', () => {
    expect(visibleBacklinkRange(-50, 320, BACKLINK_ROW_HEIGHT, 100).start).toBe(0);
    expect(visibleBacklinkRange(1e9, 320, BACKLINK_ROW_HEIGHT, 100).end).toBe(100);
    expect(visibleBacklinkRange(0, 320, BACKLINK_ROW_HEIGHT, 0)).toEqual({ start: 0, end: 0 });
  });
});

describe('The editor looks backlinks up by file name and refreshes them (wiring)', () => {
  // EditorHost cannot be mounted in these tests, so this reads the source
  const source = read('renderer/editor/EditorHost.tsx');

  it('asks for backlinks by file name and path', () => {
    expect(source).toContain('backlinkLookup(');
    expect(source).not.toMatch(/getBacklinks\(\{\s*target:\s*title/);
  });

  it('fetches them again when the index changes, not only when the tab changes', () => {
    expect(source).toMatch(/\bindex\??\.onChanged\?\.\(/);
  });

  it('draws them with the windowed list', () => {
    expect(source).toContain('<BacklinksList');
  });

  it('the bridge carries index:changed to the window', () => {
    expect(read('preload/index.ts')).toContain("'index:changed'");
  });
});
