import { describe, it, expect } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import { history, undo } from '@tiptap/pm/history';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  DocNode,
  ParagraphNode,
  TextNode,
  HeadingNode,
  BulletListNode,
  ListItemNode
} from '../../src/renderer/editor/extensions/nodes';
import { BoldMark } from '../../src/renderer/editor/extensions/marks';
import { findMatchesInDoc, replaceAllMatches } from '../../src/renderer/editor/find-replace-core';

/**
 * Regression tests for "Replace all of 5,000 matches in a 1 MB note takes about 11 seconds".
 *
 * Replace all made one step per match. Everything that looks at a transaction afterwards is slow with
 * thousands of steps (the undo history, and TipTap's changed ranges, which map every step through all
 * the others), so it now makes one step that rebuilds only the blocks that hold a match.
 */

const schema = getSchema([DocNode, ParagraphNode, TextNode, HeadingNode, BulletListNode, ListItemNode, BoldMark]);
const p = (...parts: Array<string | [string, boolean]>): PMNode =>
  schema.node(
    'paragraph',
    null,
    parts.map((x) =>
      typeof x === 'string' ? schema.text(x) : schema.text(x[0], x[1] ? [schema.marks['bold']!.create()] : [])
    )
  );
const doc = (...c: PMNode[]) => schema.node('doc', null, c);
const options = { matchCase: false, wholeWord: false } as const;

function run(d: PMNode, term: string, replacement: string) {
  const state = EditorState.create({ schema, doc: d, plugins: [history()] });
  const found = findMatchesInDoc(d, term, options);
  const tr = state.tr;
  const result = replaceAllMatches(tr, schema, found.matches, replacement);
  return { state, tr, result, found };
}

/** The result of replacing the old way: one step per match, last match first */
function naive(d: PMNode, term: string, replacement: string): PMNode {
  const state = EditorState.create({ schema, doc: d });
  const tr = state.tr;
  const found = findMatchesInDoc(d, term, options);
  for (const m of [...found.matches].filter((x) => !x.isProtected).sort((a, b) => b.from - a.from)) {
    tr.replaceWith(m.from, m.to, replacement ? schema.text(replacement, m.marks as any) : []);
  }
  return tr.doc;
}

describe('Replace all is one step', () => {
  it('5,000 matches in a note of 10,000 blocks make a single step', () => {
    const blocks: PMNode[] = [];
    for (let i = 0; i < 5000; i++) blocks.push(p(`Block ${i}: testing TARGET in notes.`));
    for (let i = 0; i < 5000; i++) blocks.push(p(`Padding line ${i}.`));
    const { tr, result } = run(doc(...blocks), 'TARGET', 'DONE');

    expect(result.replacedCount).toBe(5000);
    expect(tr.steps).toHaveLength(1);
    expect(tr.doc.textContent).not.toContain('TARGET');
    expect(tr.doc.textContent).toContain('Block 4999: testing DONE in notes.');
  });

  it('takes well under a second for that note', () => {
    const blocks: PMNode[] = [];
    for (let i = 0; i < 10000; i++) blocks.push(p(`Block ${i}: testing TARGET in notes.`));
    const started = performance.now();
    const { tr } = run(doc(...blocks), 'TARGET', 'DONE');
    void tr.doc;
    expect(performance.now() - started).toBeLessThan(1000);
  });

  it('gives the same note as replacing match by match', () => {
    const d = doc(
      p('foo and Foo and ', ['FOO', true], ' end'),
      schema.node('heading', { level: 2 }, [schema.text('A foo heading')]),
      schema.node('bulletList', null, [
        schema.node('listItem', null, [p('item foo one')]),
        schema.node('listItem', null, [p('item two'), schema.node('bulletList', null, [schema.node('listItem', null, [p('nested foo')])])])
      ]),
      p('no match here'),
      p('last foo')
    );
    for (const replacement of ['bar', 'a much longer replacement', '']) {
      const { tr } = run(d, 'foo', replacement);
      expect(tr.doc.toJSON()).toEqual(naive(d, 'foo', replacement).toJSON());
    }
  });

  it('keeps the blocks without a match as the very same nodes, so they are saved unchanged', () => {
    const d = doc(p('one foo'), p('untouched A'), p('untouched B'), p('two foo'), p('after, untouched'));
    const { tr } = run(d, 'foo', 'bar');
    expect(tr.doc.child(1)).toBe(d.child(1));
    expect(tr.doc.child(2)).toBe(d.child(2));
    expect(tr.doc.child(4)).toBe(d.child(4));
    expect(tr.doc.child(0)).not.toBe(d.child(0));
  });

  it('keeps the formatting of the first character it replaces', () => {
    const d = doc(p('plain foo and ', ['bold foo', true]));
    const { tr } = run(d, 'foo', 'bar');
    const bold: string[] = [];
    tr.doc.descendants((n) => {
      if (n.isText && n.marks.some((m) => m.type.name === 'bold')) bold.push(n.text!);
      return true;
    });
    expect(bold).toEqual(['bold bar']);
  });

  it('is one undo step', () => {
    const d = doc(p('a foo'), p('b foo'), p('c foo'));
    const { state, tr } = run(d, 'foo', 'bar');
    const replaced = state.apply(tr);
    expect(replaced.doc.textContent).toBe('a barb barc bar');

    let restored: EditorState | null = null;
    undo(replaced, (t) => {
      restored = replaced.apply(t);
    });
    expect(restored!.doc.textContent).toBe('a foob fooc foo');
  });

  it('changes nothing when the replacement is the same text', () => {
    const d = doc(p('foo'));
    const { result, tr } = run(d, 'foo', 'foo');
    expect(result.changed).toBe(false);
    expect(tr.steps).toHaveLength(0);
  });
});
