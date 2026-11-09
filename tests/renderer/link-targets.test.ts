import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { resolveLink, resolveMarkdownLink, type NoteReference } from '../../src/shared/domain/links';
import {
  mergeLinkTargets,
  createLinkLookup,
  createMissingLinkDecorator
} from '../../src/renderer/editor/link-targets';

/**
 * Regression tests for "Wikilinks resolve against the visible note list only, so clicking a
 * link can create a duplicate note".
 *
 * Links were checked against `notes`, the list on screen: one folder, one tag, or one search.
 * A link to any other note looked "missing" and clicking it created a second note. The checks
 * now use every note in the vault (from the index title list), looked up by name instead of
 * scanning the whole list for each link.
 */

const note = (p: string, modified = 1, title?: string): NoteReference & { title: string } => ({
  path: p,
  title: title ?? p.replace(/^.*\//, '').replace(/\.md$/i, ''),
  modified
});

describe('Links are checked against every note in the vault', () => {
  it('a note in another folder is not missing when the vault list is used', () => {
    const visibleFolder = [note('Work/Plan.md')]; // what is on screen
    const vaultWide = [note('Work/Plan.md'), note('Personal/Recipes.md')];

    // The bug: from the visible list only, the link looks missing
    expect(resolveLink('Recipes', 'Work/Plan.md', visibleFolder).isMissing).toBe(true);

    // The fix: with the vault-wide list it resolves to the real note
    const lookup = createLinkLookup(mergeLinkTargets(vaultWide, visibleFolder));
    const res = lookup.resolveLink('Recipes', 'Work/Plan.md');
    expect(res.isMissing).toBe(false);
    expect(res.path).toBe('Personal/Recipes.md');
    expect(lookup.resolveLink('Personal/Recipes', 'Work/Plan.md').path).toBe('Personal/Recipes.md');
  });

  it('a note beyond row 100 is found', () => {
    const vaultWide = Array.from({ length: 250 }, (_, i) => note(`n${String(i).padStart(3, '0')}.md`));
    const lookup = createLinkLookup(mergeLinkTargets(vaultWide, vaultWide.slice(0, 100)));

    expect(lookup.resolveLink('n220', 'n001.md').path).toBe('n220.md');
  });

  it('a link to a note that really does not exist is still missing', () => {
    const lookup = createLinkLookup([note('A.md')]);
    expect(lookup.resolveLink('Nope', 'A.md').isMissing).toBe(true);
    expect(lookup.resolveLink('Folder/Nope', 'A.md').isMissing).toBe(true);
  });

  it('markdown links to notes in other folders resolve too', () => {
    const lookup = createLinkLookup([note('Work/Plan.md'), note('Personal/Recipes.md')]);
    const res = lookup.resolveMarkdownLink('../Personal/Recipes.md', 'Work/Plan.md');
    expect(res?.isMissing).toBe(false);
    expect(res?.path).toBe('Personal/Recipes.md');
    expect(lookup.resolveMarkdownLink('https://example.com/a.md', 'Work/Plan.md')).toBeNull();
    expect(lookup.resolveMarkdownLink('../Personal/Gone.md', 'Work/Plan.md')?.isMissing).toBe(true);
  });

  it('what is on screen wins over the vault list for the same note, and new notes are added', () => {
    const vaultWide = [note('A.md', 1, 'Old title')];
    const visible = [note('A.md', 2, 'New title'), note('Fresh.md', 3)];

    const merged = mergeLinkTargets(vaultWide, visible);

    expect(merged).toHaveLength(2);
    expect(merged.find((n) => n.path === 'A.md')?.title).toBe('New title');
    expect(merged.some((n) => n.path === 'Fresh.md')).toBe(true);
  });

  it('gives the same answer as the shared resolver, including same-name notes', () => {
    const notes = [
      note('A/Topic.md', 5),
      note('B/Topic.md', 9),
      note('Topic.md', 1),
      note('C/Alias.md', 4, 'Topic'),
      note('C/Other.md', 2)
    ];
    const lookup = createLinkLookup(notes);
    const sources = ['A/x.md', 'B/y.md', 'z.md', 'D/w.md'];
    const targets = ['Topic', 'topic', 'Other', 'A/Topic', 'b/topic.md', 'Missing', 'C/Other', ' Topic '];

    for (const source of sources) {
      for (const target of targets) {
        expect(lookup.resolveLink(target, source)).toEqual(resolveLink(target, source, notes));
      }
      for (const href of ['Topic.md', '../B/Topic.md', 'C/Other.md', 'Nope.md']) {
        expect(lookup.resolveMarkdownLink(href, source)).toEqual(resolveMarkdownLink(href, source, notes));
      }
    }
  });

  it('looks links up by name instead of scanning the whole list (50,000 notes, 2,000 links)', () => {
    const notes = Array.from({ length: 50_000 }, (_, i) => note(`Folder${i % 50}/note-${i}.md`, i));
    const lookup = createLinkLookup(notes);

    const started = performance.now();
    for (let i = 0; i < 2000; i++) {
      expect(lookup.resolveLink(`note-${i * 7}`, 'Folder1/x.md').isMissing).toBe(false);
    }
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe('The app uses the vault-wide list (wiring)', () => {
  // MainWindow and EditorHost cannot be mounted in these tests, so this reads the source. It is
  // a weaker check than the behaviour tests above; it guards against the old wiring coming back.
  const read = (p: string) => readFileSync(join(__dirname, '../../src/renderer', p), 'utf-8');

  it('MainWindow gives the editor the vault-wide list and follows links through it', () => {
    const source = read('windows/main/MainWindow.tsx');
    expect(source).toContain('availableNotes={linkTargets}');
    expect(source).not.toContain('availableNotes={notes}');
    expect(source).toContain('index.getTitleList');
    expect(source).toContain('linkLookup.resolveLink(');
    expect(source).not.toMatch(/resolveLink\(targetOrHref, activePath, notes\)/);
  });

  it('MainWindow does not create a note for a missing link while the index is still building', () => {
    const source = read('windows/main/MainWindow.tsx');
    expect(source).toContain('indexIsStillBuilding');
    expect(source).toContain('index?.getStatus');
  });

  it('EditorHost marks missing links through the cached decorator, not a scan per update', () => {
    const source = read('editor/EditorHost.tsx');
    expect(source).toContain('createMissingLinkDecorator()');
    expect(source).not.toMatch(/resolveLink\(target, activePath, available\)/);
  });
});

describe('Missing-link marking does not rescan on every change', () => {
  const schema = new Schema({
    nodes: {
      doc: { content: 'paragraph+' },
      paragraph: { content: 'text*', toDOM: () => ['p', 0] },
      text: {}
    },
    marks: {
      wikilink: { attrs: { target: { default: '' } } },
      webLink: { attrs: { href: { default: '' } } }
    }
  });

  const makeState = () =>
    EditorState.create({
      schema,
      doc: schema.node('doc', null, [
        schema.node('paragraph', null, [
          schema.text('Recipes', [schema.marks.wikilink!.create({ target: 'Recipes' })]),
          schema.text(' and '),
          schema.text('Ghost', [schema.marks.wikilink!.create({ target: 'Ghost' })])
        ])
      ])
    });

  it('marks only the link that has no note, using the whole vault', () => {
    const state = makeState();
    const decorate = createMissingLinkDecorator();
    const notes = [note('Work/Plan.md'), note('Personal/Recipes.md')];

    const set = decorate(state, 'Work/Plan.md', notes);

    const found = set.find();
    expect(found).toHaveLength(1);
    expect(state.doc.textBetween(found[0]!.from, found[0]!.to)).toBe('Ghost');
  });

  it('reuses the result while the document, notes and path are unchanged', () => {
    const state = makeState();
    const decorate = createMissingLinkDecorator();
    const notes = [note('Personal/Recipes.md')];

    const first = decorate(state, 'Work/Plan.md', notes);
    // A selection-only change creates a new state with the same document
    const selectionOnly = state.apply(state.tr.setMeta('x', true));
    expect(selectionOnly.doc).toBe(state.doc);
    const second = decorate(selectionOnly, 'Work/Plan.md', notes);

    // Same object back: no link was looked at again
    expect(second).toBe(first);
    // A different note path is a different answer (same-folder links resolve differently)
    expect(decorate(state, 'Other/Plan.md', notes)).not.toBe(first);
  });

  it('recomputes when the notes change', () => {
    const state = makeState();
    const decorate = createMissingLinkDecorator();

    const before = decorate(state, 'Work/Plan.md', [note('Personal/Recipes.md')]);
    const after = decorate(state, 'Work/Plan.md', [note('Personal/Recipes.md'), note('Ghost.md')]);

    expect(before.find()).toHaveLength(1);
    expect(after.find()).toHaveLength(0);
  });
});
