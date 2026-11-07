import { describe, it, expect } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  calculateImageDropPlacement,
  applyImageBlockInsertion
} from '../../src/renderer/editor/extensions/drop-handler';

describe('Image Drop Rich Formatting Preservation Regression Test', () => {
  const schemaWithMarks = new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { group: 'block', content: 'inline*' },
      image: {
        group: 'block',
        attrs: {
          src: { default: '' },
          alt: { default: '' },
          alignment: { default: 'center' }
        }
      },
      text: { group: 'inline' }
    },
    marks: {
      strong: {},
      em: {},
      link: {
        attrs: { href: { default: '' } }
      }
    }
  });

  it('preserves bold, italic, and links when splitting a paragraph to insert an image', () => {
    // Construct paragraph: "Prefix " + bold("bold text") + " middle " + italic+link("styled link") + " suffix."
    const strongMark = schemaWithMarks.mark('strong');
    const emMark = schemaWithMarks.mark('em');
    const linkMark = schemaWithMarks.mark('link', { href: 'https://example.com' });

    const p = schemaWithMarks.node('paragraph', null, [
      schemaWithMarks.text('Prefix '),
      schemaWithMarks.text('bold text', [strongMark]),
      schemaWithMarks.text(' middle '),
      schemaWithMarks.text('styled link', [emMark, linkMark]),
      schemaWithMarks.text(' suffix.')
    ]);

    const doc = schemaWithMarks.node('doc', null, [p]);
    const state = EditorState.create({ doc, schema: schemaWithMarks });

    // Drop in the middle of " middle " (at parentOffset 20)
    // "Prefix " (7) + "bold text" (9) + " mid" (4) = 20 parentOffset
    // Pos in doc = 1 (start of p content) + 20 = 21
    const dropPos = 21;
    const placement = calculateImageDropPlacement(doc, dropPos);

    expect(placement.action).toBe('splitParagraph');
    expect(placement.splitPos).toBe(dropPos);

    const imageNode = schemaWithMarks.node('image', { src: 'attachments/photo.png' });
    const { tr } = applyImageBlockInsertion(state.tr, schemaWithMarks, placement, imageNode, doc);
    const newState = state.apply(tr);

    // Document should now have: Paragraph 1, Image, Paragraph 2
    expect(newState.doc.childCount).toBe(3);
    const p1 = newState.doc.child(0);
    const img = newState.doc.child(1);
    const p2 = newState.doc.child(2);

    expect(p1.type.name).toBe('paragraph');
    expect(img.type.name).toBe('image');
    expect(p2.type.name).toBe('paragraph');

    // Paragraph 1 must preserve bold mark on "bold text"
    let p1HasBold = false;
    p1.forEach((childNode) => {
      if (childNode.text?.includes('bold text') && childNode.marks.some((m) => m.type.name === 'strong')) {
        p1HasBold = true;
      }
    });
    expect(p1HasBold).toBe(true);

    // Paragraph 2 must preserve italic and link marks on "styled link"
    let p2HasItalic = false;
    let p2HasLink = false;
    p2.forEach((childNode) => {
      if (childNode.text?.includes('styled link')) {
        if (childNode.marks.some((m) => m.type.name === 'em')) p2HasItalic = true;
        if (childNode.marks.some((m) => m.type.name === 'link' && m.attrs.href === 'https://example.com')) {
          p2HasLink = true;
        }
      }
    });
    expect(p2HasItalic).toBe(true);
    expect(p2HasLink).toBe(true);
  });

  it('verifies drop-handler.ts source code uses fragment slicing instead of plain textContent', () => {
    const source = readFileSync(
      join(__dirname, '../../src/renderer/editor/extensions/drop-handler.ts'),
      'utf-8'
    );

    // Must NOT extract plain textContent in applyImageBlockInsertion
    expect(source).not.toContain('pNode.textContent');

    // Must cut rich fragment to preserve marks
    expect(source).toContain('pNode.content.cut');
  });
});

