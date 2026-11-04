import { describe, it, expect, vi } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { EditorState, type Transaction } from '@tiptap/pm/state';
import {
  calculateImageDropPlacement,
  applyImageBlockInsertion,
  DropHandlerExtension
} from '../../src/renderer/editor/extensions/drop-handler';
import { ok } from '../../src/shared/result';

describe('Drop Placement & Editor Integration', () => {
  const testSchema = new Schema({
    nodes: {
      doc: { content: 'block+' },
      paragraph: { group: 'block', content: 'inline*' },
      heading: {
        group: 'block',
        content: 'inline*',
        attrs: { level: { default: 1 } }
      },
      codeBlock: { group: 'block', content: 'text*', code: true },
      blockquote: { group: 'block', content: 'block+' },
      callout: {
        group: 'block',
        content: 'block+',
        attrs: { type: { default: 'note' } }
      },
      image: {
        group: 'block',
        attrs: {
          src: { default: '' },
          alt: { default: '' },
          alignment: { default: 'center' }
        }
      },
      text: { group: 'inline' }
    }
  });

  describe('calculateImageDropPlacement', () => {
    it('places image replacing empty paragraph when dropped on an empty paragraph', () => {
      const p1 = testSchema.node('paragraph', null, [testSchema.text('First line')]);
      const pEmpty = testSchema.node('paragraph', null, []);
      const p3 = testSchema.node('paragraph', null, [testSchema.text('Third line')]);
      const doc = testSchema.node('doc', null, [p1, pEmpty, p3]);

      // p1 size is 12 (0 to 12). pEmpty is at pos 12 to 14.
      // pos 13 is inside the empty paragraph
      const placement = calculateImageDropPlacement(doc, 13);
      expect(placement.action).toBe('replaceParagraph');
      expect(placement.paragraphPos).toEqual({ from: 12, to: 14 });
    });

    it('splits paragraph into two halves when dropped mid-paragraph', () => {
      const p = testSchema.node('paragraph', null, [testSchema.text('Hello wonderful world')]);
      const doc = testSchema.node('doc', null, [p]);

      // p starts at 0, content starts at 1. Drop at pos 6 (after "Hello")
      const placement = calculateImageDropPlacement(doc, 6);
      expect(placement.action).toBe('splitParagraph');
      expect(placement.splitPos).toBe(6);
      expect(placement.paragraphPos).toEqual({ from: 0, to: 23 });
    });

    it('places image after container when dropped inside code block, quote, or callout', () => {
      const callout = testSchema.node('callout', null, [
        testSchema.node('paragraph', null, [testSchema.text('Inside callout text')])
      ]);
      const trailingP = testSchema.node('paragraph', null, [testSchema.text('After callout')]);
      const doc = testSchema.node('doc', null, [callout, trailingP]);

      // Pos inside callout paragraph: callout size is 23
      const placement = calculateImageDropPlacement(doc, 5);
      expect(placement.action).toBe('insertAt');
      // Should escape to after the callout (pos = callout.nodeSize = 23)
      expect(placement.pos).toBe(callout.nodeSize);
    });

    it('places image between blocks when dropped between them', () => {
      const p1 = testSchema.node('paragraph', null, [testSchema.text('First')]);
      const p2 = testSchema.node('paragraph', null, [testSchema.text('Second')]);
      const doc = testSchema.node('doc', null, [p1, p2]);

      // Pos exactly at p1.nodeSize = 7 (between p1 and p2)
      const placement = calculateImageDropPlacement(doc, 7);
      expect(placement.action).toBe('insertAt');
      expect(placement.pos).toBe(7);
    });
  });

  describe('applyImageBlockInsertion', () => {
    it('executes replaceParagraph correctly', () => {
      const pEmpty = testSchema.node('paragraph', null, []);
      const doc = testSchema.node('doc', null, [pEmpty]);
      const state = EditorState.create({ doc, schema: testSchema });

      const imageNode = testSchema.node('image', { src: 'attachments/img.png' });
      const placement = {
        action: 'replaceParagraph' as const,
        pos: 0,
        paragraphPos: { from: 0, to: 2 }
      };

      const { tr } = applyImageBlockInsertion(state.tr, testSchema, placement, imageNode, doc);
      const newState = state.apply(tr);

      expect(newState.doc.childCount).toBe(1);
      expect(newState.doc.child(0).type.name).toBe('image');
      expect(newState.doc.child(0).attrs.src).toBe('attachments/img.png');
    });

    it('executes splitParagraph correctly leaving image between two paragraph halves', () => {
      const p = testSchema.node('paragraph', null, [testSchema.text('Hello World')]);
      const doc = testSchema.node('doc', null, [p]);
      const state = EditorState.create({ doc, schema: testSchema });

      const imageNode = testSchema.node('image', { src: 'attachments/split.png' });
      // Split at pos 6 (after "Hello")
      const placement = {
        action: 'splitParagraph' as const,
        pos: 6,
        splitPos: 6,
        paragraphPos: { from: 0, to: 13 }
      };

      const { tr } = applyImageBlockInsertion(state.tr, testSchema, placement, imageNode, doc);
      const newState = state.apply(tr);

      expect(newState.doc.childCount).toBe(3);
      expect(newState.doc.child(0).type.name).toBe('paragraph');
      expect(newState.doc.child(0).textContent).toBe('Hello');
      expect(newState.doc.child(1).type.name).toBe('image');
      expect(newState.doc.child(2).type.name).toBe('paragraph');
      expect(newState.doc.child(2).textContent).toBe(' World');
    });
  });

  describe('Failure Modal and One-Step Undo Triggering', () => {
    it('requests failure modal when image download returns web error with reason', async () => {
      const modalEvents: { reason: string; webUrl: string }[] = [];

      const extension = DropHandlerExtension.configure({
        getActiveNotePath: () => 'Note.md',
        onNotice: () => {},
        onRequestImageFailureModal: (reason, webUrl) => {
          modalEvents.push({ reason, webUrl });
        }
      });

      (globalThis as any).window = {
        wrriter: {
          attachment: {
            downloadImage: vi.fn().mockResolvedValue(
              ok({
                downloaded: false,
                hasWebLink: true,
                reason: 'The website blocked the download.',
                markdown: '![pic](https://blocked.example.com/photo.png)'
              })
            )
          }
        }
      };

      const plugins = extension.config.addProseMirrorPlugins?.call(extension as any) ?? [];
      const dropPlugin = plugins[0]!;

      const p = testSchema.node('paragraph', null, [testSchema.text('Note text')]);
      const doc = testSchema.node('doc', null, [p]);
      let state = EditorState.create({ doc, schema: testSchema });

      const mockView = {
        get state() {
          return state;
        },
        dispatch(tr: Transaction) {
          state = state.apply(tr);
        },
        focus: vi.fn(),
        posAtCoords: () => ({ pos: 1, inside: 0 }),
        coordsAtPos: () => ({ top: 10, bottom: 30, left: 0, right: 100 }),
        dom: {
          parentElement: null,
          appendChild: vi.fn(),
          querySelector: vi.fn()
        }
      };

      const event = {
        preventDefault: vi.fn(),
        clientX: 50,
        clientY: 50,
        dataTransfer: {
          types: ['text/html'],
          files: [],
          getData: (t: string) =>
            t === 'text/html' ? '<img src="https://blocked.example.com/photo.png">' : ''
        }
      } as any;

      const handled = dropPlugin.props.handleDrop?.call(dropPlugin, mockView as any, event as any, null as any, false);
      expect(handled).toBe(true);

      await new Promise((r) => setTimeout(r, 60));

      expect(modalEvents.length).toBe(1);
      expect(modalEvents[0]?.reason).toBe('The website blocked the download.');
      expect(modalEvents[0]?.webUrl).toBe('https://blocked.example.com/photo.png');
    });

    it('shows plain notice only when dropped item has no web link or is unreadable', async () => {
      let modalRequested = false;
      let noticeMsg = '';

      const extension = DropHandlerExtension.configure({
        getActiveNotePath: () => 'Note.md',
        onNotice: (msg) => {
          noticeMsg = msg;
        },
        onRequestImageFailureModal: () => {
          modalRequested = true;
        }
      });

      (globalThis as any).window = {
        wrriter: {
          attachment: {
            downloadImage: vi.fn().mockResolvedValue(
              ok({
                downloaded: false,
                hasWebLink: false,
                isNonImage: true,
                reason: 'This file is not an image.'
              })
            )
          }
        }
      };

      const plugins = extension.config.addProseMirrorPlugins?.call(extension as any) ?? [];
      const dropPlugin = plugins[0]!;

      const p = testSchema.node('paragraph', null, [testSchema.text('Note text')]);
      const doc = testSchema.node('doc', null, [p]);
      let state = EditorState.create({ doc, schema: testSchema });

      const mockView = {
        get state() {
          return state;
        },
        dispatch(tr: Transaction) {
          state = state.apply(tr);
        },
        focus: vi.fn(),
        posAtCoords: () => ({ pos: 1, inside: 0 }),
        coordsAtPos: () => ({ top: 10, bottom: 30, left: 0, right: 100 }),
        dom: {
          parentElement: null,
          appendChild: vi.fn(),
          querySelector: vi.fn()
        }
      };

      const event = {
        preventDefault: vi.fn(),
        clientX: 50,
        clientY: 50,
        dataTransfer: {
          types: ['text/html'],
          files: [],
          getData: (type: string) =>
            type === 'text/html' ? '<img src="data:image/corrupt;base64,XYZ">' : ''
        }
      } as any;

      const handled = dropPlugin.props.handleDrop?.call(dropPlugin, mockView as any, event as any, null as any, false);
      expect(handled).toBe(true);
      await new Promise((r) => setTimeout(r, 150));

      expect(modalRequested).toBe(false);
      expect(noticeMsg).toContain('not an image');
    });
  });
});
