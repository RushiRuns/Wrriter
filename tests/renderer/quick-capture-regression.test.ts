import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Schema } from '@tiptap/pm/model';
import { EditorState, type Transaction } from '@tiptap/pm/state';
import { DropHandlerExtension } from '../../src/renderer/editor/extensions/drop-handler';
import { computeAttachmentRelativePath } from '../../src/shared/domain/attachments';
import {
  QUICK_CAPTURE_FOLDER,
  attachmentNotePath,
  openCaptureInMainWindow
} from '../../src/renderer/editor/quick-capture';
import { ok } from '../../src/shared/result';

/**
 * Regression tests for "Quick capture: three edge-case bugs" (Open in main window on an empty note,
 * text typed in the last second, and an image added before the first save), plus the missing test
 * for drops in the capture and pop-out windows.
 *
 * A quick note has no path until its first save, and the window treated it like a note at the vault
 * root. The path of an image added meanwhile was worked out from that, so it pointed to
 * attachments/x.png, which is wrong once the note is in Inbox/.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src', p), 'utf-8');

describe('A note that is not saved yet is placed where it will be saved', () => {
  it('a quick capture without a path is in the Inbox, where its first save puts it', () => {
    const notePath = attachmentNotePath('', true);

    expect(notePath.startsWith(`${QUICK_CAPTURE_FOLDER}/`)).toBe(true);
    expect(notePath.endsWith('.md')).toBe(true);
  });

  it('an image added before the first save gets the link that works from Inbox/', () => {
    const relative = computeAttachmentRelativePath(attachmentNotePath('', true), 'x.png');

    expect(relative).toBe('../attachments/x.png');
    // The same link as for the note once it is saved in Inbox/
    expect(relative).toBe(computeAttachmentRelativePath('Inbox/My idea.md', 'x.png'));
  });

  it('a note that has a path keeps it, in quick capture or not', () => {
    expect(attachmentNotePath('Inbox/Saved.md', true)).toBe('Inbox/Saved.md');
    expect(attachmentNotePath('Work/Plan.md', false)).toBe('Work/Plan.md');
  });

  it('a pop-out or main window note with no path is left as it was', () => {
    expect(attachmentNotePath('', false)).toBe('');
    expect(attachmentNotePath(null, false)).toBe('');
  });
});

describe('Open in main window saves first, then moves', () => {
  it('waits for the save, so the note that is moved is the saved one', async () => {
    let path = '';
    const open = vi.fn().mockResolvedValue(undefined);
    const onNotice = vi.fn();

    const moved = await openCaptureInMainWindow({
      // Text typed in the last second: the note is only created when it is flushed
      flush: async () => {
        await new Promise((r) => setTimeout(r, 10));
        path = 'Inbox/Typed just now.md';
        return true;
      },
      getPath: () => path,
      open,
      onNotice
    });

    expect(moved).toBe(true);
    expect(open).toHaveBeenCalledWith('Inbox/Typed just now.md');
    expect(onNotice).not.toHaveBeenCalled();
  });

  it('says there is nothing to open for an empty note, and sends no empty path', async () => {
    const open = vi.fn();
    const onNotice = vi.fn();

    const moved = await openCaptureInMainWindow({ flush: async () => true, getPath: () => '', open, onNotice });

    expect(moved).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(onNotice).toHaveBeenCalledTimes(1);
  });

  it('does not move the note when it could not be saved, so no text is lost', async () => {
    const open = vi.fn();
    const onNotice = vi.fn();

    const moved = await openCaptureInMainWindow({
      flush: async () => false,
      getPath: () => 'Inbox/Old.md',
      open,
      onNotice
    });

    expect(moved).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(onNotice).toHaveBeenCalledTimes(1);
  });
});

describe('The capture and pop-out windows use it (wiring)', () => {
  const editorHost = read('renderer/editor/EditorHost.tsx');
  const captureWindow = read('renderer/windows/capture/CaptureWindow.tsx');

  it('the editor never hands out the bare path for attachments', () => {
    expect(editorHost).not.toMatch(/getActiveNotePath:\s*\(\)\s*=>\s*activePathRef\.current\s*[,}\n]/);
    expect(editorHost).not.toMatch(/notePath:\s*activePathRef\.current\s*\|\|\s*''/);
    // Paste, drop, opening a chip by double click, and the one function the chip menu and the palette share
    expect((editorHost.match(/attachmentNotePath\(/g) ?? []).length).toBeGreaterThanOrEqual(4);
  });

  it('the editor can be asked to flush and report when it is done', () => {
    const start = editorHost.indexOf("const handleFlushNote = (e: Event)");
    const block = editorHost.slice(start, start + 1400);

    expect(block).toContain('pending');
    expect(block).toContain('flushOpenTabsRef.current()');
  });

  it('the flush cancels the waiting autosave, which would save a quick note a second time', () => {
    const start = editorHost.indexOf("const handleFlushNote = (e: Event)");
    const block = editorHost.slice(start, start + 1400);

    expect(block).toContain('clearTimeout(autosaveTimeoutRef.current)');
  });

  it('Open in main window flushes through the editor before it moves', () => {
    const start = captureWindow.indexOf('const handleOpenInMainWindow');
    const block = captureWindow.slice(start, start + 1400);

    expect(block).toContain('openCaptureInMainWindow(');
    expect(block).toContain('wrriter:flush-note');
  });
});

// --- Drops in the capture and pop-out windows ---

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    image: { group: 'block', attrs: { src: { default: '' }, alt: { default: '' }, alignment: { default: 'center' } } },
    fileChip: {
      group: 'block',
      attrs: { name: { default: '' }, path: { default: '' }, size: { default: '' }, fileType: { default: 'FILE' }, missing: { default: false } }
    },
    text: { group: 'inline' }
  },
  marks: { link: { attrs: { href: { default: '' } } }, wikilink: { attrs: { target: { default: '' }, alias: { default: '' } } }, bold: {} }
});

/** Drops one file on an editor that is set up as the capture window sets it up */
async function dropInWindow(activePath: string, isQuickCapture: boolean) {
  const saveDroppedFile = vi.fn().mockImplementation(async (args: { notePath: string }) =>
    ok({
      fileName: 'x.png',
      relativePath: computeAttachmentRelativePath(args.notePath, 'x.png'),
      encodedPath: computeAttachmentRelativePath(args.notePath, 'x.png'),
      size: 10,
      isImage: true,
      markdown: ''
    })
  );
  (globalThis as any).window = {
    wrriter: {
      getPathForFile: (f: any) => f.path || '',
      attachment: {
        inspectPath: vi.fn().mockResolvedValue(ok({ isDirectory: false, size: 10, name: 'x.png' })),
        saveDroppedFile,
        cancelSave: vi.fn().mockResolvedValue(ok(undefined)),
        onSaveProgress: vi.fn(() => () => {})
      }
    }
  };

  const extension = DropHandlerExtension.configure({
    getActiveNotePath: () => attachmentNotePath(activePath, isQuickCapture)
  });
  const plugins = extension.config.addProseMirrorPlugins?.call(extension as any) ?? [];
  const doc = schema.node('doc', null, [schema.node('paragraph', null, [schema.text('Hello')])]);
  let state = EditorState.create({ doc, schema, plugins });
  const view: any = {
    get state() {
      return state;
    },
    dispatch: (tr: Transaction) => {
      state = state.apply(tr);
    },
    posAtCoords: () => ({ pos: 1, inside: 0 }),
    coordsAtPos: () => ({ top: 0, bottom: 10, left: 0, right: 10 }),
    dom: { parentElement: null, appendChild: vi.fn() }
  };
  const event = {
    preventDefault: vi.fn(),
    clientX: 5,
    clientY: 5,
    dataTransfer: {
      types: ['Files'],
      files: [{ name: 'x.png', size: 10, path: 'C:/Users/Downloads/x.png' }],
      getData: () => ''
    }
  } as any;
  expect(plugins[0]!.props.handleDrop?.call(plugins[0], view, event, null as any, false)).toBe(true);
  await new Promise((r) => setTimeout(r, 40));

  const srcs: string[] = [];
  state.doc.forEach((c) => c.type.name === 'image' && srcs.push(c.attrs['src']));
  return { saveDroppedFile, srcs };
}

describe('Dropping a file in the capture and pop-out windows', () => {
  it('in a quick capture that is not saved yet, the link works from Inbox/', async () => {
    const { saveDroppedFile, srcs } = await dropInWindow('', true);

    expect(saveDroppedFile.mock.calls[0]![0].notePath.startsWith('Inbox/')).toBe(true);
    expect(srcs).toEqual(['../attachments/x.png']);
  });

  it('in a quick capture that is already saved, it uses the note it has', async () => {
    const { saveDroppedFile, srcs } = await dropInWindow('Inbox/Saved.md', true);

    expect(saveDroppedFile.mock.calls[0]![0].notePath).toBe('Inbox/Saved.md');
    expect(srcs).toEqual(['../attachments/x.png']);
  });

  it('in a pop-out window, it uses the note of the window, in any folder', async () => {
    const { saveDroppedFile, srcs } = await dropInWindow('Work/Projects/Plan.md', false);

    expect(saveDroppedFile.mock.calls[0]![0].notePath).toBe('Work/Projects/Plan.md');
    expect(srcs).toEqual(['../../attachments/x.png']);
  });
});
