import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getSchema } from '@tiptap/core';
import { DOMSerializer } from '@tiptap/pm/model';
import { DocNode, ParagraphNode, TextNode } from '../../src/renderer/editor/extensions/nodes';
import { FileChipNode, fileChipAttrsFor } from '../../src/renderer/editor/extensions/file-chip';

/**
 * Regression tests for "Dropped non-image files can break the editor, and Copy copies text".
 *
 * A chip made by a drop got the file size as a number of bytes. renderHTML put it into the picture
 * it draws for the chip, and ProseMirror only accepts text or tags there, so it threw "Invalid array
 * passed to renderSpec". The chip also had no file type until the tab was reloaded. The old drop
 * test used a made-up chip with no renderHTML, so none of this was ever drawn. These tests draw the
 * real chip with the real schema.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src', p), 'utf-8');

const schema = getSchema([DocNode, ParagraphNode, TextNode, FileChipNode]);

/** The description of the DOM that the chip's renderHTML gives for these attributes */
function renderSpec(attrs: Record<string, unknown>): any[] {
  const node = schema.nodes['fileChip']!.create(attrs);
  return (FileChipNode.config.renderHTML as any).call({}, { node, HTMLAttributes: {} });
}

/** A document stand-in with just enough for ProseMirror's renderSpec, which needs no real browser */
function stubDocument() {
  const el = (tag: string) => {
    const e: any = {
      tag,
      nodeType: 1,
      children: [] as any[],
      attrs: {} as Record<string, string>,
      setAttribute(k: string, v: string) {
        this.attrs[k] = v;
      },
      appendChild(c: any) {
        this.children.push(c);
        return c;
      }
    };
    return e;
  };
  return {
    createElement: el,
    createElementNS: (_ns: string, tag: string) => el(tag),
    createTextNode: (text: string) => ({ nodeType: 3, text })
  };
}

const textOf = (dom: any): string =>
  dom.nodeType === 3 ? dom.text : (dom.children as any[]).map(textOf).join('|');

describe('The file chip is drawn without error', () => {
  it.each([
    ['a number of bytes', 15360],
    ['zero bytes', 0],
    ['a big number', 5 * 1024 * 1024 * 1024],
    ['a text size', '15 KB'],
    ['no size', ''],
    ['an empty value', null],
    ['an object', { bytes: 10 }]
  ])('when the size is %s', (_name, size) => {
    const spec = renderSpec({ name: 'Report.pdf', path: '../attachments/Report.pdf', size, fileType: 'PDF' });

    expect(() => DOMSerializer.renderSpec(stubDocument() as any, spec as any)).not.toThrow();
  });

  it('when the file type is missing or not text', () => {
    for (const fileType of [undefined, null, 7, '']) {
      const spec = renderSpec({ name: 'a.bin', path: '../attachments/a.bin', size: '1 KB', fileType });

      expect(() => DOMSerializer.renderSpec(stubDocument() as any, spec as any)).not.toThrow();
    }
  });

  it('when the file is missing', () => {
    const spec = renderSpec({ name: 'Gone.pdf', path: '../attachments/Gone.pdf', size: 99, missing: true });

    const dom = DOMSerializer.renderSpec(stubDocument() as any, spec as any).dom as any;

    expect(textOf(dom)).toBe('File not found: Gone.pdf');
  });

  it('shows a number of bytes as a size people can read', () => {
    const spec = renderSpec({ name: 'Report.pdf', path: '../attachments/Report.pdf', size: 15360, fileType: 'PDF' });

    const dom = DOMSerializer.renderSpec(stubDocument() as any, spec as any).dom as any;

    expect(textOf(dom)).toBe('PDF|Report.pdf|15 KB');
  });

  it('shows a text size as it is', () => {
    const spec = renderSpec({ name: 'R.pdf', path: 'p', size: '1.2 MB', fileType: 'PDF' });

    expect(textOf(DOMSerializer.renderSpec(stubDocument() as any, spec as any).dom)).toBe('PDF|R.pdf|1.2 MB');
  });
});

describe('A chip made by a drop is complete from the start', () => {
  it('has a text size and the type of the file', () => {
    const attrs = fileChipAttrsFor({ fileName: 'Annual Budget.pdf', relativePath: '../attachments/Annual%20Budget.pdf', size: 15360 });

    expect(attrs).toEqual({
      name: 'Annual Budget.pdf',
      path: '../attachments/Annual%20Budget.pdf',
      size: '15 KB',
      fileType: 'PDF',
      missing: false
    });
    expect(typeof attrs.size).toBe('string');
  });

  it.each([
    ['Plan.docx', 'DOC'],
    ['Sheet.xlsx', 'XLS'],
    ['Deck.pptx', 'PPT'],
    ['archive.zip', 'ZIP'],
    ['noextension', 'FILE']
  ])('gives %s the type %s', (fileName, type) => {
    expect(fileChipAttrsFor({ fileName, relativePath: 'p', size: 1 }).fileType).toBe(type);
  });

  it('a chip made from those attributes is drawn without error', () => {
    const attrs = fileChipAttrsFor({ fileName: 'a.pdf', relativePath: 'p', size: 2048 });

    expect(() => DOMSerializer.renderSpec(stubDocument() as any, renderSpec(attrs) as any)).not.toThrow();
  });

  it('the drop handler makes its chip with them (wiring)', () => {
    const source = read('renderer/editor/extensions/drop-handler.ts');

    expect(source).toContain('fileChipAttrsFor(');
    expect(source).not.toMatch(/size:\s*saved\.size/);
  });
});

describe('Copy on a file chip copies the file (wiring)', () => {
  // EditorHost cannot be mounted in these tests, so this reads the source
  const source = read('renderer/editor/EditorHost.tsx');
  // The menu item, and the function it and the command palette both run
  const start = source.indexOf("id: 'copy'");
  const menuItem = source.slice(start, start + 300);
  const actionStart = source.indexOf('const runFileChipAction =');
  const block = source.slice(actionStart, source.indexOf('const runFileChipActionRef', actionStart));

  it('asks main to put the file on the clipboard', () => {
    expect(block).toMatch(/attachment\s*\?\.copyToClipboard/);
  });

  it('no longer writes the link text to the clipboard', () => {
    expect(block).not.toContain('navigator.clipboard');
    expect(block).not.toContain('writeText');
    expect(block).not.toMatch(/\[\$\{fileChipContextMenu\.name\}\]/);
  });

  it('is not offered for a file that is missing', () => {
    expect(menuItem).toMatch(/isDisabled:\s*fileChipContextMenu\.missing/);
    expect(menuItem).toContain("runFileChipAction('copy'");
  });

  it('tells the user when the file could not be copied', () => {
    expect(block).toContain('onNoticeRef.current?.');
  });
});
