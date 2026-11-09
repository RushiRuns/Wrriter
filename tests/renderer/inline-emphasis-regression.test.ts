import { describe, it, expect } from 'vitest';
import {
  parseInlineMarkdown,
  serializeInlineNodes,
  markdownToTipTapDoc,
  tipTapDocToMarkdown,
  canonicalizeMarkdownBlock,
  type TipTapNodeJSON
} from '../../src/renderer/editor/markdown-converter';
import { planSave } from '../../src/shared/markdown/save';

/**
 * Regression tests for "Bold and italic nesting is parsed wrongly".
 *
 * The inline parser was one regular expression with no nesting: **b *i* b** marked the wrong spans,
 * ***both*** left asterisks around bold text, **x** inside a link stayed raw, and _it_ and __bd__
 * were never read. The writer also wrote each piece of text alone, so a nested run could not be
 * written back as one run.
 */

/** [text, sorted mark names] for each node, so a test reads like the markdown it checks */
function shape(nodes: TipTapNodeJSON[]): Array<[string, string]> {
  return nodes.map((n) => [n.text ?? '', (n.marks ?? []).map((m) => m.type).sort().join('+')]);
}

const parse = (md: string) => shape(parseInlineMarkdown(md));

describe('Nested bold and italic are read as nested', () => {
  it('**b *i* b** is bold with italic inside it', () => {
    expect(parse('**b *i* b**')).toEqual([
      ['b ', 'bold'],
      ['i', 'bold+italic'],
      [' b', 'bold']
    ]);
  });

  it('*a **b** c* is italic with bold inside it', () => {
    expect(parse('*a **b** c*')).toEqual([
      ['a ', 'italic'],
      ['b', 'bold+italic'],
      [' c', 'italic']
    ]);
  });

  it('***both*** is bold and italic, with no asterisks left over', () => {
    expect(parse('***both***')).toEqual([['both', 'bold+italic']]);
  });

  it('keeps plain text around nested marks', () => {
    expect(parse('before **b *i* b** after')).toEqual([
      ['before ', ''],
      ['b ', 'bold'],
      ['i', 'bold+italic'],
      [' b', 'bold'],
      [' after', '']
    ]);
  });

  it('still reads simple *italic*, **bold** and ~~strike~~', () => {
    expect(parse('*i*')).toEqual([['i', 'italic']]);
    expect(parse('**b**')).toEqual([['b', 'bold']]);
    expect(parse('~~s~~')).toEqual([['s', 'strike']]);
    expect(parse('a **b** and *c* and ~~d~~')).toEqual([
      ['a ', ''],
      ['b', 'bold'],
      [' and ', ''],
      ['c', 'italic'],
      [' and ', ''],
      ['d', 'strike']
    ]);
  });

  it('reads bold around strike and strike around bold', () => {
    expect(parse('**a ~~b~~ c**')).toEqual([
      ['a ', 'bold'],
      ['b', 'bold+strike'],
      [' c', 'bold']
    ]);
    expect(parse('~~**b**~~')).toEqual([['b', 'bold+strike']]);
  });
});

describe('Marks inside a link are read', () => {
  it('[**x** y](url) is a link with bold inside it', () => {
    const nodes = parseInlineMarkdown('[**x** y](https://wrriter.app)');

    expect(shape(nodes)).toEqual([
      ['x', 'bold+webLink'],
      [' y', 'webLink']
    ]);
    for (const n of nodes) {
      expect(n.marks?.find((m) => m.type === 'webLink')?.attrs?.['href']).toBe('https://wrriter.app');
    }
  });

  it('bold around a link marks the link text', () => {
    expect(parse('**see [a](u.md)**')).toEqual([
      ['see ', 'bold'],
      ['a', 'bold+webLink']
    ]);
  });

  it('bold around a wikilink marks the link text', () => {
    expect(parse('**see [[Note]]**')).toEqual([
      ['see ', 'bold'],
      ['Note', 'bold+wikilink']
    ]);
  });
});

describe('Underscores work like asterisks', () => {
  it('_it_ is italic and __bd__ is bold', () => {
    expect(parse('_it_')).toEqual([['it', 'italic']]);
    expect(parse('__bd__')).toEqual([['bd', 'bold']]);
  });

  it('reads them inside a sentence and nested', () => {
    expect(parse('a _b_ and __c__ d')).toEqual([
      ['a ', ''],
      ['b', 'italic'],
      [' and ', ''],
      ['c', 'bold'],
      [' d', '']
    ]);
    expect(parse('___both___')).toEqual([['both', 'bold+italic']]);
    expect(parse('__b _i_ b__')).toEqual([
      ['b ', 'bold'],
      ['i', 'bold+italic'],
      [' b', 'bold']
    ]);
  });

  it('leaves underscores inside a word alone', () => {
    expect(parse('snake_case_name')).toEqual([['snake_case_name', '']]);
    expect(parse('file_name_v2.md and a__b__c')).toEqual([['file_name_v2.md and a__b__c', '']]);
  });
});

describe('Characters that are not emphasis stay text', () => {
  it.each([
    '2 * 3 * 4',
    'a * b',
    '5 ** 2',
    'a _ b _ c',
    '**',
    '* alone',
    'end *',
    '**not closed',
    '*not closed'
  ])('leaves %j as plain text', (md) => {
    expect(parse(md)).toEqual([[md, '']]);
  });

  it('keeps an escaped asterisk as text, backslash and all', () => {
    expect(parse('\\*not italic\\*')).toEqual([['\\*not italic\\*', '']]);
  });

  it('keeps asterisks inside a code span as code', () => {
    expect(parse('`a*b*c`')).toEqual([['a*b*c', 'code']]);
  });

  it('never puts code and another mark on the same text (the editor drops it)', () => {
    for (const md of ['**bold `code` bold**', '[`code`](https://x.y)', '~~`c`~~', '*a `c` b*']) {
      for (const n of parseInlineMarkdown(md)) {
        const names = (n.marks ?? []).map((m) => m.type);
        if (names.includes('code')) expect(names, md).toEqual(['code']);
      }
    }
  });
});

describe('Nested marks are written back as written', () => {
  it.each([
    '**b *i* b**',
    '*a **b** c*',
    '***both***',
    '[**x** y](https://wrriter.app)',
    '**a ~~b~~ c**',
    'plain **bold** and *italic* and ~~strike~~ and `code`',
    '**see [[Note]]** and [link](https://x.y)',
    'a **b *c* d** e *f* g'
  ])('round-trips %j', (md) => {
    expect(serializeInlineNodes(parseInlineMarkdown(md))).toBe(md);
  });

  it('writes underscores as asterisks once the paragraph is edited', () => {
    expect(serializeInlineNodes(parseInlineMarkdown('_it_ and __bd__'))).toBe('*it* and **bd**');
  });

  it('reading what it wrote gives the same result (a second save changes nothing)', () => {
    for (const md of ['**b *i* b**', '***both***', '_a_ __b__', '[**x**](u.md) *y*', '*a **b** c*']) {
      const once = serializeInlineNodes(parseInlineMarkdown(md));
      const twice = serializeInlineNodes(parseInlineMarkdown(once));
      expect(twice, md).toBe(once);
    }
  });

  it('writes the same text whatever order the editor lists the marks in', () => {
    const bold = { type: 'bold' };
    const italic = { type: 'italic' };
    const asParsed: TipTapNodeJSON[] = [
      { type: 'text', text: 'b ', marks: [bold] },
      { type: 'text', text: 'i', marks: [italic, bold] },
      { type: 'text', text: ' b', marks: [bold] }
    ];
    const asEditor: TipTapNodeJSON[] = [
      { type: 'text', text: 'b ', marks: [bold] },
      { type: 'text', text: 'i', marks: [bold, italic] },
      { type: 'text', text: ' b', marks: [bold] }
    ];

    expect(serializeInlineNodes(asParsed)).toBe('**b *i* b**');
    expect(serializeInlineNodes(asEditor)).toBe('**b *i* b**');
  });

  it('joins neighbours that share a mark into one run', () => {
    const link = { type: 'webLink', attrs: { href: 'u.md' } };
    const nodes: TipTapNodeJSON[] = [
      { type: 'text', text: 'x', marks: [{ type: 'bold' }, link] },
      { type: 'text', text: ' y', marks: [link] }
    ];

    expect(serializeInlineNodes(nodes)).toBe('[**x** y](u.md)');
  });

  it('keeps spaces outside the marks so the result is still read as emphasis', () => {
    expect(serializeInlineNodes([{ type: 'text', text: 'word ', marks: [{ type: 'bold' }] }, { type: 'text', text: 'x' }])).toBe(
      '**word** x'
    );
    expect(serializeInlineNodes([{ type: 'text', text: ' word', marks: [{ type: 'italic' }] }])).toBe(' *word*');
    expect(
      serializeInlineNodes([
        { type: 'text', text: 'a' },
        { type: 'text', text: ' two words ', marks: [{ type: 'bold' }] },
        { type: 'text', text: 'b' }
      ])
    ).toBe('a **two words** b');
  });
});

describe('Saving does not rewrite paragraphs that were not edited', () => {
  it('a paragraph written with underscores keeps its bytes when another paragraph is edited', () => {
    const original = 'Edit me\n\nSome _italic_ and __bold__ words and **b *i* b**.\n';
    const doc = markdownToTipTapDoc(original);
    doc.content[0] = { type: 'paragraph', content: [{ type: 'text', text: 'Edited' }] };
    const full = tipTapDocToMarkdown(doc);

    const plan = planSave(original, full, { canonicalize: canonicalizeMarkdownBlock });

    expect(plan.text).toBe('Edited\n\nSome _italic_ and __bold__ words and **b *i* b**.\n');
  });
});
