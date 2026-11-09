import { describe, it, expect } from 'vitest';
import { lightIndexNote } from '../../src/shared/markdown/light-index';

/**
 * Regression tests for the part of "Backlinks list: stale, title-based, and unindexed markdown
 * links" about markdown links: [text](Note.md) links were never stored in the index, so they could
 * never show as backlinks.
 */

const targets = (text: string, relPath = 'Work/A.md') =>
  lightIndexNote(relPath, text).linkItems.map((l) => l.target);

describe('Markdown links to notes are indexed', () => {
  it('stores [text](Note.md) as the path of the note without .md, with the line it is on', () => {
    const result = lightIndexNote('Work/A.md', '# A\n\nSee [the note](Note.md) for more.\n');

    expect(result.linkItems).toContainEqual({ target: 'Work/Note', lineText: 'See [the note](Note.md) for more.' });
  });

  it('resolves a link relative to the folder of the note it is in', () => {
    expect(targets('[up](../Other/Note.md) and [down](Sub/Deep.md) and [same](./Same.md)')).toEqual([
      'Other/Note',
      'Work/Sub/Deep',
      'Work/Same'
    ]);
  });

  it('reads a link from the top folder', () => {
    expect(targets('[x](Note.md)', 'Root.md')).toEqual(['Note']);
  });

  it('decodes %20 and drops a #heading', () => {
    expect(targets('[x](Note%202.md#Part)')).toEqual(['Work/Note 2']);
  });

  it('skips web links, other file types, anchors and pictures', () => {
    expect(
      targets('[web](https://example.com/a.md) [pic](a.png) [pdf](x.pdf) [here](#top) ![embed](b.md) [mail](mailto:a@b.c)')
    ).toEqual([]);
  });

  it('skips a link that points above the top folder', () => {
    expect(targets('[x](../../Outside.md)', 'Work/A.md')).toEqual([]);
  });

  it('keeps wikilinks, and lists both kinds', () => {
    const result = lightIndexNote('Work/A.md', 'A [[Wiki Note]] and a [md link](Other.md).');

    expect(result.linkItems.map((l) => l.target).sort()).toEqual(['Wiki Note', 'Work/Other']);
    expect(result.wikilinks).toEqual(['Wiki Note']);
  });

  it('does not read links in frontmatter', () => {
    expect(targets('---\ntags: [a]\nrelated: [x](Hidden.md)\n---\n# T\n[y](Shown.md)')).toEqual(['Work/Shown']);
  });
});
