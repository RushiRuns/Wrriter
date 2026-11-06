import { describe, it, expect } from 'vitest';
import {
  markdownToTipTapDoc,
  tipTapDocToMarkdown,
  type TipTapDocJSON
} from '../../src/renderer/editor/markdown-converter';

describe('Callout Multi-Paragraph & Complex Text Serialization Regression', () => {
  it('serializes a multi-paragraph callout with blank quote lines instead of squishing paragraphs together', () => {
    const doc: TipTapDocJSON = {
      type: 'doc',
      content: [
        {
          type: 'callout',
          attrs: {
            type: 'info',
            title: 'Callout Title',
            marker: null,
            folded: false
          },
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'First paragraph of callout.' }]
            },
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Second paragraph of callout.' }]
            }
          ]
        }
      ]
    };

    const serialized = tipTapDocToMarkdown(doc);

    // Paragraphs must be separated by a quote line break (>), not squished into one line
    expect(serialized).not.toContain('First paragraph of callout.Second paragraph of callout.');
    expect(serialized).toBe(
      '> [!info] Callout Title\n' +
        '> First paragraph of callout.\n' +
        '>\n' +
        '> Second paragraph of callout.\n'
    );
  });

  it('preserves complex formatting, links, and fold markers across multiple callout paragraphs', () => {
    const doc: TipTapDocJSON = {
      type: 'doc',
      content: [
        {
          type: 'callout',
          attrs: {
            type: 'warning',
            title: 'Safety Warning',
            marker: '+',
            folded: false
          },
          content: [
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'Step 1: Always verify ' },
                { type: 'text', text: 'power is disconnected', marks: [{ type: 'bold' }] },
                { type: 'text', text: '.' }
              ]
            },
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'Step 2: Refer to ' },
                {
                  type: 'text',
                  text: 'Safety Manual',
                  marks: [{ type: 'wikilink', attrs: { target: 'Safety Manual' } }]
                },
                { type: 'text', text: ' before resuming.' }
              ]
            },
            {
              type: 'paragraph',
              content: [
                { type: 'text', text: 'Note line 1.\nNote line 2.' }
              ]
            }
          ]
        }
      ]
    };

    const serialized = tipTapDocToMarkdown(doc);

    expect(serialized).toBe(
      '> [!warning]+ Safety Warning\n' +
        '> Step 1: Always verify **power is disconnected**.\n' +
        '>\n' +
        '> Step 2: Refer to [[Safety Manual]] before resuming.\n' +
        '>\n' +
        '> Note line 1.\n' +
        '> Note line 2.\n'
    );
  });

  it('correctly handles single paragraph callouts without title regressions', () => {
    const doc: TipTapDocJSON = {
      type: 'doc',
      content: [
        {
          type: 'callout',
          attrs: {
            type: 'tip',
            title: '',
            marker: '-',
            folded: true
          },
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: 'Single paragraph tip.' }]
            }
          ]
        }
      ]
    };

    const serialized = tipTapDocToMarkdown(doc);
    expect(serialized).toBe('> [!tip]-\n> Single paragraph tip.\n');
  });

  it('round-trips multi-paragraph callouts from markdown to TipTap and back', () => {
    const inputMd = '> [!info] Project Scope\n> First paragraph.\n>\n> Second paragraph.\n';
    const doc = markdownToTipTapDoc(inputMd);

    expect(doc.content[0]?.type).toBe('callout');
    // The callout should have two distinct paragraph nodes
    expect(doc.content[0]?.content?.length).toBe(2);
    expect(doc.content[0]?.content?.[0]?.type).toBe('paragraph');
    expect(doc.content[0]?.content?.[1]?.type).toBe('paragraph');

    const outputMd = tipTapDocToMarkdown(doc);
    expect(outputMd).toBe(inputMd);
  });
});

