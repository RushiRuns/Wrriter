import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Schema } from '@tiptap/pm/model';
import { EditorState, type Transaction } from '@tiptap/pm/state';
import { DropHandlerExtension, dropPlaceholderKey } from '../../src/renderer/editor/extensions/drop-handler';
import { err, ok } from '../../src/shared/result';

/**
 * Regression tests for the editor side of "Drop progress is a fake timer, and Cancel leaves an
 * orphaned file". The progress bar was a timer adding 5% every 150 ms, Cancel only set a flag in the
 * window while the copy went on, a dropped file had no placeholder in the note, and it was inserted
 * at the position of the drop, worked out once, even if the note was edited meanwhile.
 */

const MB = 1024 * 1024;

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

const savedFile = (name: string, size = 1000) =>
  ok({
    fileName: name,
    relativePath: `../attachments/${name}`,
    encodedPath: `../attachments/${name}`,
    size,
    isImage: false,
    markdown: `[${name}](../attachments/${name})`
  });

const cancelled = () => err({ kind: 'unexpected', message: 'Copy cancelled' });

interface Harness {
  dropPlugin: any;
  view: any;
  getState: () => EditorState;
  progress: Array<{ fileName: string; percent: number; onCancel: () => void } | null>;
  saves: Array<{ args: any; resolve: (v: any) => void }>;
  emitProgress: (jobId: string, bytesDone: number, bytesTotal: number) => void;
  cancelSave: ReturnType<typeof vi.fn>;
  unsubscribe: ReturnType<typeof vi.fn>;
  drop: (files: Array<{ name: string; size: number }>) => void;
  settle: () => Promise<void>;
}

function setup(paragraphs: string[] = ['Initial content.'], dropPos = 1): Harness {
  const progress: Harness['progress'] = [];
  const saves: Harness['saves'] = [];
  let listener: ((p: any) => void) | null = null;
  const cancelSave = vi.fn().mockResolvedValue(ok(undefined));
  const unsubscribe = vi.fn(() => {
    listener = null;
  });

  (globalThis as any).window = {
    wrriter: {
      getPathForFile: (f: any) => f.path || '',
      attachment: {
        inspectPath: vi.fn().mockImplementation(async ({ path }: { path: string }) => {
          const name = path.split('/').pop()!;
          return ok({ isDirectory: false, size: sizes.get(name) ?? 1000, name });
        }),
        saveDroppedFile: vi.fn().mockImplementation((args: any) => new Promise((resolve) => saves.push({ args, resolve }))),
        cancelSave,
        onSaveProgress: vi.fn((cb: (p: any) => void) => {
          listener = cb;
          return unsubscribe;
        })
      }
    }
  };
  const sizes = new Map<string, number>();

  const extension = DropHandlerExtension.configure({
    getActiveNotePath: () => 'MyNote.md',
    onProgressChange: (p: any) => progress.push(p)
  });
  const plugins = extension.config.addProseMirrorPlugins?.call(extension as any) ?? [];
  const doc = schema.node('doc', null, paragraphs.map((t) => schema.node('paragraph', null, [schema.text(t)])));
  let state = EditorState.create({ doc, schema, plugins });

  const view: any = {
    get state() {
      return state;
    },
    dispatch(tr: Transaction) {
      state = state.apply(tr);
    },
    focus: vi.fn(),
    posAtCoords: () => ({ pos: dropPos, inside: 0 }),
    coordsAtPos: () => ({ top: 10, bottom: 30, left: 0, right: 100 }),
    dom: { parentElement: null, appendChild: vi.fn(), querySelector: vi.fn() }
  };

  return {
    dropPlugin: plugins[0],
    view,
    getState: () => state,
    progress,
    saves,
    emitProgress: (jobId, bytesDone, bytesTotal) => listener?.({ jobId, bytesDone, bytesTotal }),
    cancelSave,
    unsubscribe,
    drop(files) {
      files.forEach((f) => sizes.set(f.name, f.size));
      const event = {
        preventDefault: vi.fn(),
        clientX: 50,
        clientY: 50,
        dataTransfer: {
          types: ['Files'],
          files: files.map((f) => ({ name: f.name, size: f.size, path: `C:/Users/Downloads/${f.name}` })),
          getData: () => ''
        }
      } as any;
      expect(plugins[0]!.props.handleDrop?.call(plugins[0], view, event, null as any, false)).toBe(true);
    },
    settle: () => new Promise((r) => setTimeout(r, 40))
  };
}

const childTypes = (state: EditorState): string[] => {
  const out: string[] = [];
  state.doc.forEach((c) => out.push(c.type.name));
  return out;
};
const placeholders = (state: EditorState) => (dropPlaceholderKey.getState(state)?.find() ?? []).length;

describe('The progress bar shows real bytes', () => {
  it('does not move by itself while no bytes have been copied', async () => {
    const h = setup();
    h.drop([{ name: 'big.mp4', size: 50 * MB }]);
    await h.settle();

    // The old timer added 5% every 150 ms, whatever the copy was doing
    await new Promise((r) => setTimeout(r, 450));

    const percents = h.progress.filter(Boolean).map((p) => p!.percent);
    expect(percents.length).toBeGreaterThan(0);
    expect(Math.max(...percents)).toBe(0);
  });

  it('asks for progress with a job id of its own', async () => {
    const h = setup();
    h.drop([{ name: 'big.mp4', size: 50 * MB }]);
    await h.settle();

    expect(typeof h.saves[0]!.args.jobId).toBe('string');
    expect(h.saves[0]!.args.jobId.length).toBeGreaterThan(0);
    expect(h.saves[0]!.args.sourcePath).toBe('C:/Users/Downloads/big.mp4');
  });

  it('follows the bytes main reports for that job', async () => {
    const h = setup();
    h.drop([{ name: 'big.mp4', size: 50 * MB }]);
    await h.settle();
    const jobId = h.saves[0]!.args.jobId;

    h.emitProgress(jobId, 25 * MB, 50 * MB);
    expect(h.progress[h.progress.length - 1]?.percent).toBe(50);

    h.emitProgress(jobId, 40 * MB, 50 * MB);
    expect(h.progress[h.progress.length - 1]?.percent).toBe(80);
  });

  it('ignores progress of another job', async () => {
    const h = setup();
    h.drop([{ name: 'big.mp4', size: 50 * MB }]);
    await h.settle();

    h.emitProgress('some-other-job', 50 * MB, 50 * MB);

    expect(Math.max(...h.progress.filter(Boolean).map((p) => p!.percent))).toBe(0);
  });

  it('counts a drop of several files as a share each, plus the bytes of the one being copied', async () => {
    const h = setup();
    h.drop([
      { name: 'one.mp4', size: 30 * MB },
      { name: 'two.mp4', size: 30 * MB }
    ]);
    await h.settle();
    h.emitProgress(h.saves[0]!.args.jobId, 15 * MB, 30 * MB);
    expect(h.progress[h.progress.length - 1]?.percent).toBe(25);

    h.saves[0]!.resolve(savedFile('one.mp4'));
    await h.settle();
    h.emitProgress(h.saves[1]!.args.jobId, 15 * MB, 30 * MB);
    expect(h.progress[h.progress.length - 1]?.percent).toBe(75);
  });

  it('reaches 100% only when the file is done, then goes away, and stops listening', async () => {
    const h = setup();
    h.drop([{ name: 'big.mp4', size: 50 * MB }]);
    await h.settle();
    h.emitProgress(h.saves[0]!.args.jobId, 49 * MB, 50 * MB);
    expect(h.progress[h.progress.length - 1]?.percent).toBeLessThan(100);

    h.saves[0]!.resolve(savedFile('big.mp4', 50 * MB));
    await h.settle();

    expect(h.progress[h.progress.length - 2]?.percent).toBe(100);
    expect(h.progress[h.progress.length - 1]).toBeNull();
    expect(h.unsubscribe).toHaveBeenCalled();
  });
});

describe('Cancel stops the copy', () => {
  it('tells main to stop the job that is running', async () => {
    const h = setup();
    h.drop([{ name: 'big.mp4', size: 50 * MB }]);
    await h.settle();

    h.progress[0]!.onCancel();

    expect(h.cancelSave).toHaveBeenCalledTimes(1);
    expect(h.cancelSave).toHaveBeenCalledWith({ jobId: h.saves[0]!.args.jobId });
  });

  it('inserts nothing and clears the progress and the placeholder when the copy was stopped', async () => {
    const h = setup();
    h.drop([{ name: 'big.mp4', size: 50 * MB }]);
    await h.settle();

    h.progress[0]!.onCancel();
    h.saves[0]!.resolve(cancelled());
    await h.settle();

    expect(childTypes(h.getState())).toEqual(['paragraph']);
    expect(placeholders(h.getState())).toBe(0);
    expect(h.progress[h.progress.length - 1]).toBeNull();
  });

  it('does not start the files after the one that was cancelled', async () => {
    const h = setup();
    h.drop([
      { name: 'one.mp4', size: 30 * MB },
      { name: 'two.mp4', size: 30 * MB }
    ]);
    await h.settle();

    h.progress[0]!.onCancel();
    h.saves[0]!.resolve(cancelled());
    await h.settle();

    expect(h.saves).toHaveLength(1);
  });

  it('keeps the files that finished before the cancel, and inserts them, so none is orphaned', async () => {
    const h = setup();
    h.drop([
      { name: 'one.mp4', size: 30 * MB },
      { name: 'two.mp4', size: 30 * MB }
    ]);
    await h.settle();
    h.saves[0]!.resolve(savedFile('one.mp4', 30 * MB));
    await h.settle();

    h.progress[h.progress.length - 1]!.onCancel();
    expect(h.cancelSave).toHaveBeenCalledWith({ jobId: h.saves[1]!.args.jobId });
    h.saves[1]!.resolve(cancelled());
    await h.settle();

    const chips: string[] = [];
    h.getState().doc.forEach((c) => c.type.name === 'fileChip' && chips.push(c.attrs['name']));
    expect(chips).toEqual(['one.mp4']);
  });

  it('inserts a file whose copy finished just as Cancel was pressed, since it exists', async () => {
    const h = setup();
    h.drop([{ name: 'big.mp4', size: 50 * MB }]);
    await h.settle();

    h.progress[0]!.onCancel();
    h.saves[0]!.resolve(savedFile('big.mp4', 50 * MB));
    await h.settle();

    expect(childTypes(h.getState())).toContain('fileChip');
  });
});

describe('A dropped file has a placeholder and lands where it was dropped', () => {
  it('shows a placeholder in the note at once, also for a small file that is not an image', async () => {
    const h = setup();
    h.drop([{ name: 'notes.txt', size: 1000 }]);
    await h.settle();

    expect(placeholders(h.getState())).toBe(1);
  });

  it('removes the placeholder when the file is in, and puts the chip in one step', async () => {
    const h = setup();
    h.drop([{ name: 'notes.txt', size: 1000 }]);
    await h.settle();

    h.saves[0]!.resolve(savedFile('notes.txt'));
    await h.settle();

    expect(placeholders(h.getState())).toBe(0);
    expect(childTypes(h.getState())).toEqual(['fileChip', 'paragraph']);
  });

  it('removes the placeholder when the copy failed, and inserts nothing', async () => {
    const h = setup();
    h.drop([{ name: 'notes.txt', size: 1000 }]);
    await h.settle();

    h.saves[0]!.resolve(err({ kind: 'diskFull' }));
    await h.settle();

    expect(placeholders(h.getState())).toBe(0);
    expect(childTypes(h.getState())).toEqual(['paragraph']);
  });

  it('puts the file where the drop was, even if the note was edited while it copied', async () => {
    // Two paragraphs; the drop is at the start of the second
    const h = setup(['First', 'Second'], 8);
    h.drop([{ name: 'notes.txt', size: 1000 }]);
    await h.settle();

    // While the file copies, the user types in the first paragraph, which moves everything after it
    h.view.dispatch(h.getState().tr.insertText('XXXXXXXX', 1));
    h.saves[0]!.resolve(savedFile('notes.txt'));
    await h.settle();

    expect(childTypes(h.getState())).toEqual(['paragraph', 'fileChip', 'paragraph']);
    expect(h.getState().doc.child(0).textContent).toBe('XXXXXXXXFirst');
    expect(h.getState().doc.child(2).textContent).toBe('Second');
  });

  it('puts several files together at the drop place, in the order they were dropped', async () => {
    const h = setup(['First', 'Second'], 8);
    h.drop([
      { name: 'a.txt', size: 1000 },
      { name: 'b.txt', size: 1000 }
    ]);
    await h.settle();
    h.saves[0]!.resolve(savedFile('a.txt'));
    await h.settle();
    h.saves[1]!.resolve(savedFile('b.txt'));
    await h.settle();

    const names: string[] = [];
    h.getState().doc.forEach((c) => names.push(c.type.name === 'fileChip' ? c.attrs['name'] : c.type.name));
    expect(names).toEqual(['paragraph', 'a.txt', 'b.txt', 'paragraph']);
  });
});

describe('The progress timer is gone (wiring)', () => {
  const source = readFileSync(join(__dirname, '../../src/renderer/editor/extensions/drop-handler.ts'), 'utf-8');

  it('has no timer that makes up a percentage', () => {
    expect(source).not.toContain('progressTimer');
    expect(source).not.toContain('maxSimulated');
  });

  it('uses the progress and the cancel from main', () => {
    expect(source).toContain('onSaveProgress');
    expect(source).toContain('cancelSave');
  });
});
