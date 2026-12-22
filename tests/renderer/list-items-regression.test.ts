import { describe, it, expect } from 'vitest';
import {
  markdownToTipTapDoc,
  tipTapDocToMarkdown,
  type TipTapDocJSON
} from '../../src/renderer/editor/markdown-converter';

describe('List Items with Complex Content Serialization Regression', () => {
  it('serializes bullet lists with nested bullet lists preserving structure and bullets', () => {
    const doc: TipTapDocJSON = {
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Parent bullet' }]
                },
                {
                  type: 'bulletList',
                  content: [
                    {
                      type: 'listItem',
                      content: [
                        {
                          type: 'paragraph',
                          content: [{ type: 'text', text: 'Nested bullet 1' }]
                        }
                      ]
                    },
                    {
                      type: 'listItem',
                      content: [
                        {
                          type: 'paragraph',
                          content: [{ type: 'text', text: 'Nested bullet 2' }]
                        }
                      ]
                    }
                  ]
                }
              ]
            },
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Second parent bullet' }]
                }
              ]
            }
          ]
        }
      ]
    };

    const serialized = tipTapDocToMarkdown(doc);

    expect(serialized).not.toContain('Parent bulletNested bullet 1Nested bullet 2');
    expect(serialized).toBe(
      '- Parent bullet\n' +
        '  - Nested bullet 1\n' +
        '  - Nested bullet 2\n' +
        '- Second parent bullet\n'
    );
  });

  it('serializes checklist items with nested subtasks and preserves custom state markers', () => {
    const doc: TipTapDocJSON = {
      type: 'doc',
      content: [
        {
          type: 'taskList',
          content: [
            {
              type: 'taskItem',
              attrs: { checked: false, stateChar: ' ' },
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Parent task' }]
                },
                {
                  type: 'taskList',
                  content: [
                    {
                      type: 'taskItem',
                      attrs: { checked: true, stateChar: 'x' },
                      content: [
                        {
                          type: 'paragraph',
                          content: [{ type: 'text', text: 'Completed subtask' }]
                        }
                      ]
                    },
                    {
                      type: 'taskItem',
                      attrs: { checked: false, stateChar: '/' },
                      content: [
                        {
                          type: 'paragraph',
                          content: [{ type: 'text', text: 'In-progress subtask' }]
                        }
                      ]
                    }
                  ]
                }
              ]
            }
          ]
        }
      ]
    };

    const serialized = tipTapDocToMarkdown(doc);

    expect(serialized).not.toContain('Parent taskCompleted subtask');
    expect(serialized).toBe(
      '- [ ] Parent task\n' +
        '  - [x] Completed subtask\n' +
        '  - [/] In-progress subtask\n'
    );
  });

  it('serializes numbered lists with continuation lines and nested elements', () => {
    const doc: TipTapDocJSON = {
      type: 'doc',
      content: [
        {
          type: 'orderedList',
          attrs: { start: 1 },
          content: [
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Step 1: First line\nStep 1: Second line' }]
                },
                {
                  type: 'orderedList',
                  attrs: { start: 1 },
                  content: [
                    {
                      type: 'listItem',
                      content: [
                        {
                          type: 'paragraph',
                          content: [{ type: 'text', text: 'Substep A' }]
                        }
                      ]
                    }
                  ]
                }
              ]
            },
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Step 2' }]
                }
              ]
            }
          ]
        }
      ]
    };

    const serialized = tipTapDocToMarkdown(doc);

    expect(serialized).toBe(
      // The backslash marks the line break, or the two lines are read back as one
      '1. Step 1: First line\\\n' +
        // Indented to the content of "1. ", so other markdown readers keep it in the item
        '   Step 1: Second line\n' +
        '   1. Substep A\n' +
        '2. Step 2\n'
    );
  });

  it('serializes list items with multiple paragraphs without gluing text together', () => {
    const doc: TipTapDocJSON = {
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'First paragraph of item' }]
                },
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: 'Second paragraph of item' }]
                }
              ]
            }
          ]
        }
      ]
    };

    const serialized = tipTapDocToMarkdown(doc);

    expect(serialized).not.toContain('First paragraph of itemSecond paragraph of item');
    expect(serialized).toBe(
      '- First paragraph of item\n' +
        // Without the blank line the two would be read back as one paragraph
        '\n' +
        '  Second paragraph of item\n'
    );
  });

  it('parses nested bullet lists from markdown and round-trips without flattening to top-level items', () => {
    const md =
      '- Lorem Ipsum is simply dummy text\n' +
      '- It has survived not only many decades\n' +
      '  - It was popularised thanks to these sheets\n';

    const doc = markdownToTipTapDoc(md);

    // The top-level list must have 2 items, NOT 3
    expect(doc.content[0]?.type).toBe('bulletList');
    expect(doc.content[0]?.content?.length).toBe(2);

    // The second item must contain the sub-bullet in a nested bulletList
    const secondItem = doc.content[0]?.content?.[1];
    expect(secondItem?.content?.length).toBe(2);
    expect(secondItem?.content?.[1]?.type).toBe('bulletList');

    // Round-trip must preserve the sub-bullet indentation
    const reserialized = tipTapDocToMarkdown(doc);
    expect(reserialized).toBe(md);
  });

  it('parses nested task lists and preserves hierarchy on round-trip', () => {
    const md =
      '- [ ] Parent task\n' +
      '  - [x] Completed subtask\n' +
      '  - [/] In-progress subtask\n';

    const doc = markdownToTipTapDoc(md);

    expect(doc.content[0]?.type).toBe('taskList');
    expect(doc.content[0]?.content?.length).toBe(1);

    const parentItem = doc.content[0]?.content?.[0];
    expect(parentItem?.content?.[1]?.type).toBe('taskList');
    expect(parentItem?.content?.[1]?.content?.length).toBe(2);

    const reserialized = tipTapDocToMarkdown(doc);
    expect(reserialized).toBe(md);
  });
});

