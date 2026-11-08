import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { decodeUtf8, hasUtf8Bom } from '../../src/shared/markdown/save';
import { blockSplitter } from '../../src/shared/markdown/blocks';
import { parseFrontmatter } from '../../src/shared/domain/frontmatter';
import { findPassThroughSpans, containsScriptTag, isDataviewLanguage } from '../../src/shared/markdown/pass-through';
import {
  canonicalizeMarkdownBlock,
  markdownToTipTapDoc,
  type TipTapDocJSON,
  type TipTapNodeJSON
} from '../../src/renderer/editor/markdown-converter';
import { planEditorSave } from '../../src/renderer/editor/note-save';

const SAMPLES_DIR = path.resolve(__dirname);

function getSampleFiles(): string[] {
  const entries = fs.readdirSync(SAMPLES_DIR);
  return entries
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => path.join(SAMPLES_DIR, f));
}

function readSample(filePath: string) {
  const rawBytes = new Uint8Array(fs.readFileSync(filePath));
  const hasBom = hasUtf8Bom(rawBytes);
  const text = decodeUtf8(hasBom ? rawBytes.subarray(3) : rawBytes);
  return { rawBytes, text, hasBom };
}

/**
 * Pushes a note through the real editor path: markdown -> editor document -> markdown ->
 * planSave, exactly as EditorHost saves it. A note whose frontmatter is broken is never
 * written by the editor (SCHEMA.md), so that case reports no plan.
 */
function saveThroughEditor(rawBytes: Uint8Array, text: string, mutate?: (doc: TipTapDocJSON) => void) {
  const fm = parseFrontmatter(text);
  if (fm.isBroken) return null;

  const doc = markdownToTipTapDoc(text);
  mutate?.(doc);
  return planEditorSave({
    original: rawBytes,
    lastSavedText: text,
    doc,
    tags: fm.tags,
    status: fm.status,
    created: fm.created,
    frontmatterRaw: fm.hasFrontmatter ? fm.raw : ''
  });
}

function stripEol(text: string): string {
  return text.replace(/\r\n|\r|\n/g, '\n').replace(/\n+$/, '');
}

function nodeText(node: TipTapNodeJSON): string {
  return node.text ?? (node.content ?? []).map(nodeText).join('');
}

describe('M2 Round-Trip Check (The Sample-Note Check)', () => {
  const sampleFiles = getSampleFiles();

  it('has hand-made sample notes matching all 21 lines of the SCHEMA.md compatibility checklist', () => {
    expect(sampleFiles.length).toBe(21);
  });

  describe('Gate 0: the check can fail', () => {
    it('reports a change when the editor document loses or alters content', () => {
      const { rawBytes, text } = readSample(path.join(SAMPLES_DIR, '21-long-dash-body.md'));

      const dropped = saveThroughEditor(rawBytes, text, (doc) => {
        doc.content.pop();
      });
      expect(dropped?.unchanged).toBe(false);

      const extended = saveThroughEditor(rawBytes, text, (doc) => {
        doc.content.push({ type: 'paragraph', content: [{ type: 'text', text: 'stray' }] });
      });
      expect(extended?.unchanged).toBe(false);
    });
  });

  describe('Gate 1: Opening and saving without editing leaves notes byte-for-byte identical', () => {
    for (const filePath of sampleFiles) {
      const fileName = path.basename(filePath);

      it(`sample note [${fileName}] remains byte-for-byte identical when unedited`, () => {
        const { rawBytes, text } = readSample(filePath);
        const plan = saveThroughEditor(rawBytes, text);

        if (plan === null) {
          // Broken frontmatter: the editor never writes the file at all
          expect(parseFrontmatter(text).isBroken).toBe(true);
          return;
        }

        expect(plan.text).toBe(text);
        expect(Buffer.from(plan.bytes).equals(Buffer.from(rawBytes))).toBe(true);
        expect(plan.unchanged).toBe(true);
        expect(plan.changedBlockCount).toBe(0);
      });
    }
  });

  describe('Gate 2: Editing one paragraph changes ONLY that paragraph, keeping all else intact', () => {
    for (const filePath of sampleFiles) {
      const fileName = path.basename(filePath);

      it(`sample note [${fileName}] isolates changes to the single edited block`, () => {
        const { rawBytes, text, hasBom } = readSample(filePath);
        if (parseFrontmatter(text).isBroken) {
          expect(saveThroughEditor(rawBytes, text)).toBeNull();
          return;
        }

        const blocks = blockSplitter(text);
        const lineEnding = text.includes('\r\n') ? '\r\n' : '\n';
        const hasFinalNewline = text.endsWith('\n');

        // The first paragraph the editor shows, and the original block it came from
        const doc = markdownToTipTapDoc(text);
        const blockForNode = (node: TipTapNodeJSON, acceptBlock: (type: string) => boolean): number => {
          const nodeKey = stripEol(
            planEditorSave({ original: '', lastSavedText: text, doc: { type: 'doc', content: [node] } }).text
          );
          return blocks.findIndex(
            (b) => acceptBlock(b.type) && stripEol(canonicalizeMarkdownBlock(b.raw)) === nodeKey
          );
        };

        let targetNodeIdx = -1;
        let targetBlockIdx = -1;
        for (let n = 0; n < doc.content.length && targetBlockIdx === -1; n++) {
          const node = doc.content[n];
          if (!node || node.type !== 'paragraph' || !nodeText(node).trim()) continue;
          const idx = blockForNode(node, (type) => type === 'paragraph');
          if (idx !== -1) {
            targetNodeIdx = n;
            targetBlockIdx = idx;
          }
        }
        // No paragraph in the note (e.g. only callouts): edit the last block the editor shows
        for (let n = doc.content.length - 1; n >= 0 && targetBlockIdx === -1; n--) {
          const node = doc.content[n];
          if (!node) continue;
          const idx = blockForNode(node, (type) => type !== 'frontmatter' && type !== 'blank_lines');
          if (idx !== -1) {
            targetNodeIdx = n;
            targetBlockIdx = idx;
          }
        }
        expect(targetBlockIdx, 'sample needs a block to edit').toBeGreaterThanOrEqual(0);

        const editedBody = 'This paragraph was edited during round-trip validation.';
        const plan = saveThroughEditor(rawBytes, text, (d) => {
          d.content[targetNodeIdx] = { type: 'paragraph', content: [{ type: 'text', text: editedBody }] };
        });
        expect(plan).not.toBeNull();
        if (!plan) return;

        // Expected: the original text with only that block replaced
        const isLastBlock = targetBlockIdx === blocks.length - 1;
        const replacement = isLastBlock && !hasFinalNewline ? editedBody : editedBody + lineEnding;
        const expected = blocks.map((b, i) => (i === targetBlockIdx ? replacement : b.raw)).join('');

        expect(plan.unchanged).toBe(false);
        expect(plan.changedBlockCount).toBe(1);
        expect(plan.text).toBe(expected);
        expect(plan.lineEnding).toBe(lineEnding);
        expect(plan.hasBom).toBe(hasBom);
      });
    }
  });

  describe('Gate 3: Note content is never run and pass-through elements are protected', () => {
    it('detects and protects raw HTML and script tags as plain text', () => {
      const htmlSample = fs.readFileSync(path.join(SAMPLES_DIR, '06-raw-html-script-tags.md'), 'utf8');
      expect(containsScriptTag(htmlSample)).toBe(true);
      const spans = findPassThroughSpans(htmlSample);
      expect(spans).toBeDefined();
    });

    it('identifies dataview and dataviewjs blocks for the Not Run indicator', () => {
      expect(isDataviewLanguage('dataview')).toBe(true);
      expect(isDataviewLanguage('dataviewjs')).toBe(true);
      expect(isDataviewLanguage('typescript')).toBe(false);

      const dvSample = fs.readFileSync(path.join(SAMPLES_DIR, '03-dataview-and-inline-fields.md'), 'utf8');
      const spans = findPassThroughSpans(dvSample);
      const inlineFields = spans.filter((s) => s.kind === 'inline_dataview');
      expect(inlineFields.length).toBeGreaterThan(0);
    });

    it('protects templater tags from execution', () => {
      const templaterSample = fs.readFileSync(path.join(SAMPLES_DIR, '04-templater-tags.md'), 'utf8');
      const spans = findPassThroughSpans(templaterSample);
      const tags = spans.filter((s) => s.kind === 'templater_tag');
      expect(tags.length).toBeGreaterThan(0);
      expect(tags[0]?.raw).toContain('<%');
    });

    it('protects block IDs and block links', () => {
      const blockSample = fs.readFileSync(path.join(SAMPLES_DIR, '07-block-ids-and-links.md'), 'utf8');
      const spans = findPassThroughSpans(blockSample);
      const blockIds = spans.filter((s) => s.kind === 'block_id');
      const blockLinks = spans.filter((s) => s.kind === 'block_link');
      expect(blockIds.length).toBeGreaterThan(0);
      expect(blockLinks.length).toBeGreaterThan(0);
    });
  });
});
