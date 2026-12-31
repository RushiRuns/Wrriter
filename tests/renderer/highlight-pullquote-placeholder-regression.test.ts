import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getSchema } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import {
  DocNode,
  ParagraphNode,
  TextNode,
  HeadingNode,
  CodeBlockNode,
  BlockquoteNode,
  BulletListNode,
  OrderedListNode,
  ListItemNode,
  TaskListNode,
  TaskItemNode
} from '../../src/renderer/editor/extensions/nodes';
import { CalloutNode } from '../../src/renderer/editor/extensions/callout';
import {
  BoldMark,
  ItalicMark,
  StrikeMark,
  CodeMark,
  HighlightMark,
  TextColorMark
} from '../../src/renderer/editor/extensions/marks';
import {
  collectPlaceholders,
  placeholderPlugin
} from '../../src/renderer/editor/extensions/placeholder';
import {
  markdownToTipTapDoc,
  tipTapDocToMarkdown,
  parseInlineMarkdown,
  serializeInlineNodes
} from '../../src/renderer/editor/markdown-converter';

/**
 * Regression tests for "Missing editor elements: highlight, placeholders, pull quote".
 *
 * - Highlight and coloured text had no mark, no markdown form and no CSS. Decision 1 (open item 11):
 *   they are written as <mark class="wr-m2">text</mark> and <span class="wr-c3">text</span>, and
 *   ==text== stays plain text that is saved word for word.
 * - The pull quote had CSS (.quote) but nothing produced it, and a [!quote] callout was grey.
 *   Decision 2 (open item 12): a plain > is the blockquote, a callout of type quote is the pull quote.
 * - "Type / for commands" only showed when the whole note was one empty line, and the empty blocks
 *   the slash menu inserts had no placeholder at all.
 */

const css = readFileSync(join(__dirname, '../../src/renderer/styles/components.css'), 'utf-8');

type Spec = string | Record<string, unknown> | number | Spec[];

const schema = getSchema([
  DocNode,
  ParagraphNode,
  TextNode,
  HeadingNode,
  CodeBlockNode,
  BlockquoteNode,
  CalloutNode,
  BulletListNode,
  OrderedListNode,
  ListItemNode,
  TaskListNode,
  TaskItemNode,
  BoldMark,
  ItalicMark,
  StrikeMark,
  CodeMark,
  HighlightMark,
  TextColorMark
]);

describe('Highlight and coloured text are marks in the editor', () => {
  it('the editor schema knows both marks', () => {
    expect(schema.marks['highlight']).toBeTruthy();
    expect(schema.marks['textColor']).toBeTruthy();
  });

  it('a phrase is either highlighted or coloured, never both', () => {
    const hl = schema.marks['highlight']!.create({ color: 2 });
    const tc = schema.marks['textColor']!.create({ color: 3 });
    expect(hl.type.excludes(tc.type)).toBe(true);
    expect(tc.type.excludes(hl.type)).toBe(true);
  });

  it('renders a highlight as <mark class="mk m2"> and a colour as a span with class fc3', () => {
    const render = (name: 'highlight' | 'textColor', color: number): Spec => {
      const mark = schema.marks[name]!.create({ color });
      return (mark.type.spec as any).toDOM(mark, true);
    };
    const hl = render('highlight', 2) as any[];
    expect(hl[0]).toBe('mark');
    expect(String(hl[1].class).split(' ')).toEqual(expect.arrayContaining(['mk', 'm2']));
    const tc = render('textColor', 3) as any[];
    expect(tc[0]).toBe('span');
    expect(String(tc[1].class).split(' ')).toContain('fc3');
  });
});

describe('Highlight and coloured text in the markdown file', () => {
  it('reads <mark class="wr-m2">x</mark> as a highlight of colour 2', () => {
    const nodes = parseInlineMarkdown('a <mark class="wr-m2">marked</mark> b');
    expect(nodes).toEqual([
      { type: 'text', text: 'a ' },
      { type: 'text', text: 'marked', marks: [{ type: 'highlight', attrs: { color: 2 } }] },
      { type: 'text', text: ' b' }
    ]);
  });

  it('reads <span class="wr-c3">x</span> as text colour 3', () => {
    const nodes = parseInlineMarkdown('<span class="wr-c3">blue</span>');
    expect(nodes).toEqual([
      { type: 'text', text: 'blue', marks: [{ type: 'textColor', attrs: { color: 3 } }] }
    ]);
  });

  it('writes them back exactly as they were read', () => {
    for (const line of [
      'a <mark class="wr-m2">marked</mark> b',
      '<span class="wr-c3">blue</span> text',
      'a <mark class="wr-m5">**bold** inside</mark> end'
    ]) {
      expect(serializeInlineNodes(parseInlineMarkdown(line))).toBe(line);
    }
  });

  it('keeps a whole note with both forms unchanged through the editor schema', () => {
    const md = 'A <mark class="wr-m1">one</mark> and <span class="wr-c4">four</span> line.\n';
    const json = markdownToTipTapDoc(md);
    schema.nodeFromJSON(json).check(); // the editor accepts what the converter produced
    expect(tipTapDocToMarkdown(json)).toBe(md);
  });

  it('keeps ==text== as plain text, word for word (SCHEMA.md pass-through)', () => {
    const md = 'This has ==highlighted text== in it.\n';
    const json = markdownToTipTapDoc(md);
    const marks = JSON.stringify(json).includes('"highlight"');
    expect(marks).toBe(false);
    expect(tipTapDocToMarkdown(json)).toBe(md);
  });

  it('does not take a <mark> without a Wrriter class as a highlight', () => {
    const nodes = parseInlineMarkdown('<mark>other app</mark>');
    expect(JSON.stringify(nodes)).not.toContain('"highlight"');
    expect(serializeInlineNodes(nodes)).toBe('<mark>other app</mark>');
  });

  it('has the highlight and colour styles in the stylesheet', () => {
    expect(css).toMatch(/\.mk\s*\{[^}]*var\(--mkc,\s*var\(--mk1\)\)/);
    for (const n of [2, 3, 4, 5, 6, 7, 8, 9]) expect(css).toMatch(new RegExp(`\\.mk\\.m${n}\\s*\\{[^}]*var\\(--mk${n}\\)`));
    for (const n of [1, 2, 3, 4, 5, 6, 7, 8, 9]) expect(css).toMatch(new RegExp(`\\.fc${n}\\s*\\{[^}]*var\\(--pen${n}\\)`));
  });
});

describe('A [!quote] callout is the pull quote', () => {
  const render = (type: string): any[] => {
    const fn = (CalloutNode.config.renderHTML as any).bind({});
    return fn({ node: { attrs: { type, title: '', folded: false, marker: null } }, HTMLAttributes: {} });
  };
  const classesOf = (spec: any[]): string[] => String(spec[1].class).split(' ');
  const hasClass = (spec: Spec, cls: string): boolean =>
    Array.isArray(spec) &&
    (((spec[1] as any)?.class ?? '').split?.(' ').includes(cls) || spec.slice(1).some((c) => hasClass(c as Spec, cls)));

  it.each(['quote', 'Quote', 'QUOTE'])('draws type "%s" as the styled quote, not a grey callout', (type) => {
    const spec = render(type);
    expect(classesOf(spec)).toContain('quote');
    expect(classesOf(spec)).not.toContain('co');
    expect(hasClass(spec, 'qm')).toBe(true); // the large quote mark column
    expect(hasClass(spec, 'ch')).toBe(false); // no callout header, the pull quote has none
  });

  it('puts the editable content inside the quote, after the mark', () => {
    const spec = render('quote');
    const last = spec[spec.length - 1] as any[];
    expect(last[last.length - 1]).toBe(0); // the content hole
  });

  it('other callout types are still callouts', () => {
    for (const type of ['info', 'warning', 'note', 'Mystery']) {
      expect(classesOf(render(type))).toContain('co');
      expect(classesOf(render(type))).not.toContain('quote');
    }
  });

  it('is written and read as > [!quote], and a plain > stays a blockquote', () => {
    const md = '> [!quote]\n> Words that matter.\n\n> Quiet words.\n';
    const json = markdownToTipTapDoc(md);
    expect(json.content[0]?.type).toBe('callout');
    expect(json.content[0]?.attrs?.['type']).toBe('quote');
    expect(json.content[1]?.type).toBe('blockquote');
    expect(tipTapDocToMarkdown(json)).toBe(md);
  });

  it('gives the pull quote its rules, the big mark and the text size', () => {
    expect(css).toMatch(/\.quote\s*\{[^}]*border-top:\s*3px solid var\(--tx\)/);
    expect(css).toMatch(/\.quote \.qm\s*\{[^}]*font-size:\s*118px/);
  });
});

describe('Placeholders', () => {
  const p = (text?: string) => schema.node('paragraph', null, text ? [schema.text(text)] : []);
  const doc = (...c: any[]) => schema.node('doc', null, c);
  const texts = (d: any) => collectPlaceholders(d).map((x) => x.text);

  it('an empty last line says "Type / for commands", also below other text', () => {
    expect(texts(doc(p()))).toEqual(['Type / for commands']);
    expect(texts(doc(p('Hello'), p()))).toEqual(['Type / for commands']);
  });

  it('an empty line in the middle of a note has none', () => {
    expect(texts(doc(p(), p('Hello')))).toEqual([]);
  });

  it('a line with text has none', () => {
    expect(texts(doc(p('Hello')))).toEqual([]);
  });

  it('the empty blocks the slash menu inserts have their own', () => {
    const heading = schema.node('heading', { level: 2 }, []);
    const bullet = schema.node('bulletList', null, [schema.node('listItem', null, [p()])]);
    const numbered = schema.node('orderedList', null, [schema.node('listItem', null, [p()])]);
    const todo = schema.node('taskList', null, [schema.node('taskItem', { checked: false }, [p()])]);
    const code = schema.node('codeBlock', { language: null }, []);
    const callout = schema.node('callout', { type: 'info', title: '', folded: false, marker: null }, [p()]);

    expect(texts(doc(heading, p('x')))).toEqual(['Heading']);
    expect(texts(doc(bullet, p('x')))).toEqual(['List item']);
    expect(texts(doc(numbered, p('x')))).toEqual(['List item']);
    expect(texts(doc(todo, p('x')))).toEqual(['To-do']);
    expect(texts(doc(code, p('x')))).toEqual(['Write code']);
    expect(texts(doc(callout, p('x')))).toEqual(['Write a note']);
  });

  it('filled blocks have none', () => {
    const heading = schema.node('heading', { level: 1 }, [schema.text('Title')]);
    const code = schema.node('codeBlock', { language: null }, [schema.text('x = 1')]);
    expect(texts(doc(heading, code, p('x')))).toEqual([]);
  });

  it('the editor plugin draws one decoration per placeholder', () => {
    const plugin = placeholderPlugin();
    const state = EditorState.create({
      schema,
      doc: doc(schema.node('heading', { level: 1 }, []), p()),
      plugins: [plugin]
    });
    const set = plugin.props.decorations!.call(plugin, state) as any;
    const found = set.find();
    expect(found).toHaveLength(2);
    const attrs = found.map((d: any) => d.type.attrs['data-placeholder']);
    expect(attrs).toEqual(['Heading', 'Type / for commands']);
  });

  it('the stylesheet draws the placeholder text from data-placeholder in the third text colour', () => {
    expect(css).toMatch(/is-empty[^{]*::before\s*\{[^}]*content:\s*attr\(data-placeholder\)/);
    expect(css).toMatch(/is-empty[^{]*::before\s*\{[^}]*color:\s*var\(--tx3\)/);
  });
});
