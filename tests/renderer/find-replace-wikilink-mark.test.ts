import { describe, it, expect } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import type { Node as PMNode } from '@tiptap/pm/model';
import { DocNode, ParagraphNode, TextNode } from '../../src/renderer/editor/extensions/nodes';
import { BoldMark } from '../../src/renderer/editor/extensions/marks';
import { WikilinkMark } from '../../src/renderer/editor/extensions/links';
import { findMatchesInDoc, replaceAllMatches } from '../../src/renderer/editor/find-replace-core';

/**
 * Regression tests for "Replace all rewrites the text inside wikilinks".
 *
 * In the real editor a wikilink is its display text carrying a `wikilink` mark. There are no
 * [[ ]] characters in the text, so the protection (which looked for literal brackets) never saw
 * it, and Replace all changed the link text, which then saved as a new alias. These tests use the
 * real editor schema, not a stand-in with literal brackets.
 */

const schema = getSchema([DocNode, ParagraphNode, TextNode, BoldMark, WikilinkMark]);

const link = (text: string, attrs: Record<string, string> = {}) =>
  schema.text(text, [schema.marks['wikilink']!.create({ target: text, ...attrs })]);

const doc = (...children: PMNode[]): PMNode =>
  schema.node('doc', null, [schema.node('paragraph', null, children)]);

const options = { matchCase: false, wholeWord: false };

describe('Find and Replace protects wikilinks as they are in the real editor', () => {
  it('flags a match inside a wikilink as protected and counts it as skipped', () => {
    const d = doc(schema.text('See '), link('Project Plan'), schema.text(' and the Project notes.'));

    const res = findMatchesInDoc(d, 'Project', options);

    expect(res.totalMatches).toBe(2);
    expect(res.skippedMatches).toBe(1);
    // highlighted (it is in the list) but protected
    expect(res.matches[0]?.isProtected).toBe(true);
    expect(res.matches[1]?.isProtected).toBe(false);
  });

  it('Replace all leaves the link text alone and replaces the rest', () => {
    const d = doc(schema.text('See '), link('Project Plan'), schema.text(' and the Project notes.'));
    const state = EditorState.create({ schema, doc: d });
    const found = findMatchesInDoc(d, 'Project', options);

    const tr = state.tr;
    const result = replaceAllMatches(tr, schema, found.matches, 'Plan B');

    expect(result.replacedCount).toBe(1);
    expect(result.skippedCount).toBe(1);
    const paragraph = tr.doc.child(0);
    expect(paragraph.textContent).toBe('See Project Plan and the Plan B notes.');
    // the link is still one wikilink mark over the original text
    const linked: string[] = [];
    paragraph.forEach((child) => {
      if (child.marks.some((m) => m.type.name === 'wikilink')) linked.push(child.text ?? '');
    });
    expect(linked).toEqual(['Project Plan']);
  });

  it('protects the shown text of a link that has an alias', () => {
    const d = doc(link('my plan', { target: 'Project Plan', alias: 'my plan' }), schema.text(' is a plan.'));

    const res = findMatchesInDoc(d, 'plan', options);

    expect(res.totalMatches).toBe(2);
    expect(res.skippedMatches).toBe(1);
    expect(res.matches[0]?.isProtected).toBe(true);
  });

  it('protects a match that starts outside a link and runs into it', () => {
    const d = doc(schema.text('See '), link('Project Plan'));

    const res = findMatchesInDoc(d, 'See Project', options);

    expect(res.totalMatches).toBe(1);
    expect(res.matches[0]?.isProtected).toBe(true);
  });

  it('protects a link that is the whole paragraph', () => {
    const d = doc(link('Project Plan'));

    const res = findMatchesInDoc(d, 'plan', options);

    expect(res.skippedMatches).toBe(1);
  });

  it('does not protect ordinary formatted text', () => {
    const bold = schema.text('Project', [schema.marks['bold']!.create()]);
    const d = doc(bold, schema.text(' plain Project'));

    const res = findMatchesInDoc(d, 'Project', options);

    expect(res.totalMatches).toBe(2);
    expect(res.skippedMatches).toBe(0);
  });

  it('still protects literal [[ ]] text, as before', () => {
    const d = doc(schema.text('Check [[Project Plan]] and Project'));

    const res = findMatchesInDoc(d, 'Project', options);

    expect(res.skippedMatches).toBe(1);
  });
});
