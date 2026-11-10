import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { ImportService } from '../../src/main/services/import-service';
import { fileChipFromElement } from '../../src/renderer/editor/extensions/file-chip';
import { parseBrowserLinkDrop } from '../../src/shared/domain/drag-drop';

/**
 * Regression tests for "Drop and text-handling tests only use string fixtures" (issue 57). The real
 * window (tests/e2e/drops.e2e.ts) showed three things the string and mock tests could not:
 * - selected text that holds a link was read as a dragged link (tests/shared/browser-drag-fixtures.test.ts)
 * - a file chip never opened on double-click and had no right-click menu, because the chip, a leaf node,
 *   was looked for as an ancestor of a position
 * - the note made to hold a dropped file was never indexed, so it was missing from the list
 */

const root = path.join(__dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('A note that holds a dropped file is told to the index', () => {
  let tmp: string;
  let vault: string;
  let source: string;

  beforeEach(async () => {
    tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-drop-reg-'));
    vault = path.join(tmp, 'vault');
    source = path.join(tmp, 'source');
    await fs.promises.mkdir(vault, { recursive: true });
    await fs.promises.mkdir(source, { recursive: true });
  });
  afterEach(async () => {
    await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
  });

  it('calls onNotesCreated with the path of the note made for a dropped file', async () => {
    const file = path.join(source, 'budget.xlsx');
    await fs.promises.writeFile(file, Buffer.alloc(2048, 7));
    const told: string[][] = [];
    const service = new ImportService({ onNotesCreated: (paths) => told.push(paths) });

    const res = await service.importPaths(vault, '', [file]);

    expect(res.ok).toBe(true);
    expect(fs.existsSync(path.join(vault, 'budget.md'))).toBe(true);
    expect(told).toEqual([['budget.md']]);
  });

  it('is wired to the index in the main process', () => {
    const main = read('src/main/index.ts');
    expect(main).toMatch(/onNotesCreated:\s*\(relPaths\)\s*=>\s*\{\s*void indexClient\.notesBatchChanged\(relPaths\)/);
  });
});

describe('A file chip is found from its element', () => {
  // A chip is a leaf block: nothing inside it, so it is never the ancestor of a position
  const schema = new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { group: 'block', content: 'text*' },
      fileChip: {
        group: 'block',
        attrs: { name: { default: 'Attachment' }, path: { default: '' }, size: { default: '' }, fileType: { default: 'FILE' }, missing: { default: false } }
      },
      text: {}
    }
  });
  const doc = schema.node('doc', null, [
    schema.node('paragraph', null, [schema.text('before')]),
    schema.node('fileChip', { name: 'report.pdf', path: 'attachments/report.pdf', missing: false }),
    schema.node('fileChip', { name: 'gone.pdf', path: 'attachments/gone.pdf', missing: true })
  ]);
  const state = EditorState.create({ doc, schema });
  const firstChipPos = 'before'.length + 2; // after the paragraph
  const secondChipPos = firstChipPos + 1;
  const element = (hit: boolean) => ({ closest: () => (hit ? {} : null) }) as unknown as HTMLElement;

  it('finds the chip at the position of its element', () => {
    const view = { state, posAtDOM: () => firstChipPos } as any;
    expect(fileChipFromElement(view, element(true))).toMatchObject({
      name: 'report.pdf',
      path: 'attachments/report.pdf',
      nodePos: firstChipPos,
      nodeSize: 1,
      missing: false
    });
  });

  it('gives the right chip when there are several, and says when it is missing', () => {
    const view = { state, posAtDOM: () => secondChipPos } as any;
    expect(fileChipFromElement(view, element(true))).toMatchObject({ name: 'gone.pdf', missing: true, nodePos: secondChipPos });
  });

  it('gives nothing for an element that is not a chip, or a position that is not a chip', () => {
    expect(fileChipFromElement({ state, posAtDOM: () => firstChipPos } as any, element(false))).toBeNull();
    expect(fileChipFromElement({ state, posAtDOM: () => 1 } as any, element(true))).toBeNull();
    expect(fileChipFromElement({ state, posAtDOM: () => { throw new Error('gone'); } } as any, element(true))).toBeNull();
  });

  it('is what double-click and right-click both use', () => {
    const host = read('src/renderer/editor/EditorHost.tsx');
    expect((host.match(/fileChipFromElement\(view,/g) ?? []).length).toBe(2);
    // The old search, for a chip among the ancestors of a position, is gone
    expect(host).not.toMatch(/node\.type\.name === 'fileChip'\) \{\s*const (pathAttr|nodePos)/);
  });
});

describe('Selected text that holds a link keeps its words (shapes Windows browsers add around a fragment)', () => {
  it('still reads a lone link with the markers a browser puts around it', () => {
    const html = '<html><body><!--StartFragment--><a href="https://example.com/a">Example &amp; more</a><!--EndFragment--></body></html>';
    expect(parseBrowserLinkDrop(html)).toEqual({ url: 'https://example.com/a', title: 'Example & more' });
  });

  it('does not read a sentence with a link in it as that link', () => {
    const html = '<p>Read the <a href="https://example.com/a">docs</a> before you start.</p>';
    expect(parseBrowserLinkDrop(html, 'Read the docs before you start.')).toBeNull();
  });
});
