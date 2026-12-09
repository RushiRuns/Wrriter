import { describe, it, expect } from 'vitest';
import { getSchema } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import { EditorState, TextSelection, type Plugin } from '@tiptap/pm/state';
import {
  DocNode,
  ParagraphNode,
  TextNode,
  HeadingNode,
  BlockquoteNode,
  CodeBlockNode
} from '../../src/renderer/editor/extensions/nodes';
import { FloatingToolbarExtension, floatingToolbarPluginKey } from '../../src/renderer/editor/extensions/floating-toolbar';
import { pictureSources } from '../../src/renderer/editor/asset-vault';
import { canonicalizeAttachmentPath } from '../../src/shared/domain/attachments';

/**
 * Bug 62: a card's picture was looked for from the vault's folder, not from the note's. The open
 * note did the same, and neither showed one under a folder whose name a host name cannot hold.
 * Bug 69: the toolbar said "Text" inside a quote.
 */

describe("A note's picture, on its card and in the note", () => {
  const address = (p: string) => `wrriter-vault://vault-files/${p}`;

  it.each([
    ['Inbox/n.md', '../attachments/x.png', address('attachments/x.png')],
    ['n.md', 'attachments/a%20b.png', address('attachments/a%20b.png')],
    ['Work/n.md', 'pic.png', address('Work/pic.png')],
    ['Work/Sub/n.md', '../images/pic.png', address('Work/images/pic.png')],
    ['My Folder/n.md', 'my pic.png', address('My%20Folder/my%20pic.png')],
    ['Dépenses/n.md', 'pic.png', address('D%C3%A9penses/pic.png')],
    ['2024/n.md', 'pic.png', address('2024/pic.png')]
  ])('of %s written as %s', (notePath, src, expected) => {
    expect(pictureSources(src, notePath)[0]).toBe(expected);
  });

  it('is also looked for from the vault folder, for notes that wrote it so', () => {
    expect(pictureSources('attachments/x.png', 'Inbox/n.md')).toEqual([
      address('Inbox/attachments/x.png'),
      address('attachments/x.png')
    ]);
    // One address when both come to the same
    expect(pictureSources('../attachments/x.png', 'Inbox/n.md')).toHaveLength(1);
  });

  it('is the same file when the address is read back', () => {
    expect(canonicalizeAttachmentPath('n.md', address('attachments/a%20b.png'))).toBe('attachments/a b.png');
  });

  it('keeps an address of its own', () => {
    expect(pictureSources('https://example.com/a.png', 'Work/n.md')).toEqual(['https://example.com/a.png']);
  });
});

describe('The block the toolbar names', () => {
  const schema = getSchema([DocNode, ParagraphNode, TextNode, HeadingNode, BlockquoteNode, CodeBlockNode]);
  const text = (value: string) => schema.text(value);
  const p = () => schema.node('paragraph', null, [text('words here')]);
  const quote = (...c: PMNode[]) => schema.node('blockquote', null, c);
  const heading = (level: number) => schema.node('heading', { level }, [text('words here')]);

  function blockTypeOf(block: PMNode): string {
    const plugin = (FloatingToolbarExtension.config.addProseMirrorPlugins as any).call({
      options: { onStateChange: () => {} }
    })[0] as Plugin;
    const state = EditorState.create({ schema, doc: schema.node('doc', null, [block]), plugins: [plugin] });
    let at = -1;
    state.doc.descendants((node, pos) => {
      if (at === -1 && node.isText) at = pos;
    });
    const selected = state.apply(state.tr.setSelection(TextSelection.create(state.doc, at, at + 5)));
    return floatingToolbarPluginKey.getState(selected)!.currentBlockType;
  }

  it.each([
    ['a paragraph', p(), 'paragraph'],
    ['a quote', quote(p()), 'blockquote'],
    ['a quote in a quote', quote(quote(p())), 'blockquote'],
    ['a heading in a quote', quote(heading(2)), 'h2'],
    ['a fourth level heading', heading(4), 'h4'],
    ['a sixth level heading', heading(6), 'h6']
  ])('in %s', (_name, block, expected) => {
    expect(blockTypeOf(block)).toBe(expected);
  });
});
