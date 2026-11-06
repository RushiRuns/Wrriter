import { describe, it, expect } from 'vitest';
import {
  markdownToTipTapDoc,
  tipTapDocToMarkdown,
  type TipTapDocJSON
} from '../../src/renderer/editor/markdown-converter';

describe('Blockquote Multi-Paragraph & Complex Text Serialization Regression', () => {
  it('serializes a multi-paragraph blockquote with blank quote lines instead of gluing paragraphs together', () => {
    const doc: TipTapDocJSON = {
      type: 'doc',
      content: [
        {
          type: 'blockquote',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'First paragraph of quote.' }]
            },
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Second paragraph of quote.' }]
            }
          ]
        }
      ]
    };

    const serialized = tipTapDocToMarkdown(doc);

    // Paragraphs must be separated by a quote line break (>), not glued together into one line
    expect(serialized).not.toContain('First paragraph of quote.Second paragraph of quote.');
    expect(serialized).toBe('> First paragraph of quote.\n>\n> Second paragraph of quote.\n');
  });

  it('preserves complex inline formatting, links, and line breaks across multiple quote paragraphs', () => {
    const doc: TipTapDocJSON = {
      type: 'doc',
      content: [
        {
          type: 'blockquote',
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'First paragraph with ' },
                { type: 'text', text: 'bold formatting', marks: [{ type: 'bold' }] },
                { type: 'text', text: ' and ' },
                { type: 'text', text: 'italic note', marks: [{ type: 'italic' }] },
                { type: 'text', text: '.' }
              ]
            },
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'Second paragraph with a wikilink ' },
                {
                  type: 'text',
                  text: 'Architecture Guide',
                  marks: [{ type: 'wikilink', attrs: { target: 'Architecture Guide' } }]
                },
                { type: 'text', text: ' and `code span`.' }
              ]
            },
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'Third paragraph line one.\nThird paragraph line two.' }
              ]
            }
          ]
        }
      ]
    };

    const serialized = tipTapDocToMarkdown(doc);

    expect(serialized).toBe(
      '> First paragraph with **bold formatting** and *italic note*.\n' +
        '>\n' +
        '> Second paragraph with a wikilink [[Architecture Guide]] and `code span`.\n' +
        '>\n' +
        '> Third paragraph line one.\n' +
        '> Third paragraph line two.\n'
    );
  });

  it('correctly handles single paragraph blockquote without regressions', () => {
    const doc: TipTapDocJSON = {
      type: 'doc',
      content: [
        {
          type: 'blockquote',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'A single paragraph blockquote.' }]
            }
          ]
        }
      ]
    };

    const serialized = tipTapDocToMarkdown(doc);
    expect(serialized).toBe('> A single paragraph blockquote.\n');
  });

  it('round-trips multi-paragraph blockquotes from markdown to TipTap and back', () => {
    const inputMd = '> First paragraph in blockquote.\n>\n> Second paragraph in blockquote.\n';
    const doc = markdownToTipTapDoc(inputMd);

    expect(doc.content[0]?.type).toBe('blockquote');
    // The blockquote should have two distinct paragraph nodes
    expect(doc.content[0]?.content?.length).toBe(2);
    expect(doc.content[0]?.content?.[0]?.type).toBe('paragraph');
    expect(doc.content[0]?.content?.[1]?.type).toBe('paragraph');

    const outputMd = tipTapDocToMarkdown(doc);
    expect(outputMd).toBe(inputMd);
  });
});

