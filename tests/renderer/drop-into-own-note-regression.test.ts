import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Schema, type Node as PMNode } from '@tiptap/pm/model';
import { EditorState, type Transaction } from '@tiptap/pm/state';
import { DropHandlerExtension, dropPlaceholderKey } from '../../src/renderer/editor/extensions/drop-handler';
import { createNoteDropTarget, type DropNote, type DropTargetHost } from '../../src/renderer/editor/drop-target';
import { err, ok } from '../../src/shared/result';

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    codeBlock: { group: 'block', content: 'text*', marks: '', code: true },
    image: { group: 'block', attrs: { src: { default: '' }, alt: { default: '' }, alignment: { default: 'center' } } },
    fileChip: {
      group: 'block',
      attrs: { name: { default: '' }, path: { default: '' }, size: { default: '' }, fileType: { default: 'FILE' }, missing: { default: false } }
    },
    text: { group: 'inline' }
  },
  marks: { webLink: { attrs: { href: { default: '' }, title: { default: null } } } }
});

const MB = 1024 * 1024;

interface Note extends DropNote {
  name: string;
}

/** Two notes behind one view, as in the app: switching swaps the view's state */
function app() {
  const extensionNotices: string[] = [];
  const disk = new Map<string, string>();
  const text = (state: EditorState) => {
    const parts: string[] = [];
    state.doc.forEach((n) => parts.push(n.type.name === 'paragraph' ? n.textContent : `<${n.type.name} ${n.attrs['alt'] || n.attrs['name']}>`));
    return parts.join('|');
  };

  let plugins: any[] = [];
  let viewState: EditorState;
  const notes = new Map<string, Note>();
  let shown: Note;

  const view: any = {
    get state() {
      return viewState;
    },
    dispatch(tr: Transaction) {
      viewState = viewState.apply(tr);
      if (tr.docChanged) shown.editorState = viewState;
    },
    posAtCoords: () => ({ pos: 1, inside: 0 }),
    coordsAtPos: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
    dom: { parentElement: null, appendChild: vi.fn() }
  };

  const host: DropTargetHost<Note> = {
    openNotes: () => notes.values(),
    shownNote: () => shown,
    view: () => view,
    stateFromText: (t) => EditorState.create({ schema, plugins, doc: schema.node('doc', null, [schema.node('paragraph', null, t ? [schema.text(t)] : [])]) }),
    readNote: async (path) => disk.get(path) ?? null,
    save: async (note) => {
      note.lastSavedText = text(note.editorState!);
      disk.set(note.path, note.lastSavedText);
      note.isDirty = false;
      return true;
    }
  };

  const extension = DropHandlerExtension.configure({
    getActiveNotePath: () => shown.path,
    getDropTarget: () => createNoteDropTarget(host, shown),
    onNotice: (m) => extensionNotices.push(m),
    onRequestLargeFileConfirm: (name, _mb, yes, no) => questions.push({ name, yes, no })
  });
  plugins = extension.config.addProseMirrorPlugins?.call(extension as any) ?? [];
  const questions: Array<{ name: string; yes: () => void; no: () => void }> = [];

  const open = (path: string, body: string): Note => {
    const note: Note = { name: path, path, editorState: host.stateFromText(body), isDirty: false, lastSavedText: body };
    disk.set(path, body);
    notes.set(path, note);
    return note;
  };
  const show = (note: Note) => {
    if (shown) shown.editorState = viewState;
    shown = note;
    viewState = note.editorState!;
  };

  const drop = (data: { files?: Array<{ name: string; size?: number }>; html?: string }) => {
    const event = {
      preventDefault: vi.fn(),
      clientX: 0,
      clientY: 0,
      dataTransfer: {
        types: [],
        files: (data.files ?? []).map((f) => ({ name: f.name, size: f.size ?? 10, path: `C:/d/${f.name}` })),
        getData: (type: string) => (type === 'text/html' ? (data.html ?? '') : '')
      }
    } as any;
    plugins[0].props.handleDrop.call(plugins[0], view, event, null, false);
  };

  return { notes, disk, open, show, drop, text, view, questions, notices: extensionNotices, shownText: () => text(viewState) };
}

const settle = () => new Promise((r) => setTimeout(r, 30));
const marks = (state: EditorState) => dropPlaceholderKey.getState(state)?.find().length ?? 0;

let pending: Array<{ args: any; resolve: (v: any) => void }>;
const sizes = new Map<string, number>();

beforeEach(() => {
  pending = [];
  sizes.clear();
  const wait = (args: any) => new Promise((resolve) => pending.push({ args, resolve }));
  (globalThis as any).window = {
    wrriter: {
      getPathForFile: (f: any) => f.path || '',
      attachment: {
        inspectPath: vi.fn(async ({ path }: { path: string }) => {
          const name = path.split('/').pop()!;
          return ok({ isDirectory: false, size: sizes.get(name) ?? 10, name });
        }),
        saveDroppedFile: vi.fn(wait),
        downloadImage: vi.fn(wait)
      }
    }
  };
});

const savedAs = (name: string) => ok({ downloaded: true, fileName: name, relativePath: `attachments/${name}`, size: 10 });
const webImage = (name: string) => `<img src="https://example.com/${name}" alt="${name}">`;

describe('a drop that ends after the note was switched (bugs 19 and 20)', () => {
  for (const [kind, data, name] of [
    ['web image', { html: webImage('a.png') }, 'a.png'],
    ['file', { files: [{ name: 'r.pdf' }] }, 'r.pdf']
  ] as const) {
    it(`puts a ${kind} into the note it was dropped on, in a background tab`, async () => {
      const a = app();
      const first = a.open('A.md', 'A text');
      const second = a.open('B.md', 'B text');
      a.show(first);
      a.drop(data);
      await settle();
      a.show(second);
      pending[0]!.resolve(savedAs(name));
      await settle();

      expect(a.shownText()).toBe('B text');
      expect(a.disk.get('A.md')).toContain(name);
      expect(marks(first.editorState!)).toBe(0);
    });

    it(`puts a ${kind} into the note it was dropped on after its tab was closed`, async () => {
      const a = app();
      const first = a.open('A.md', 'A text');
      const second = a.open('B.md', 'B text');
      a.show(first);
      a.drop(data);
      await settle();
      a.show(second);
      a.notes.delete('A.md');
      pending[0]!.resolve(savedAs(name));
      await settle();

      expect(a.shownText()).toBe('B text');
      expect(a.disk.get('A.md')).toContain(name);
    });
  }

  it('does not write over a closed note that changed on disk, and says so', async () => {
    const a = app();
    const first = a.open('A.md', 'A text');
    a.show(first);
    a.drop({ files: [{ name: 'r.pdf' }] });
    await settle();
    a.show(a.open('B.md', 'B text'));
    a.notes.delete('A.md');
    a.disk.set('A.md', 'edited elsewhere');
    pending[0]!.resolve(savedAs('r.pdf'));
    await settle();

    expect(a.disk.get('A.md')).toBe('edited elsewhere');
    expect(a.notices.join()).toContain('attachments folder');
  });

  it('shows no picture in the note while it downloads', async () => {
    const a = app();
    a.show(a.open('A.md', 'A text'));
    a.drop({ html: webImage('a.png') });
    await settle();
    expect(a.shownText()).toBe('A text');
    expect(marks(a.view.state)).toBe(1);
  });

  it('keeps two downloads apart when the second ends first', async () => {
    const a = app();
    const first = a.open('A.md', 'A text');
    a.show(first);
    a.drop({ html: webImage('one.png') });
    await settle();
    const second = a.open('B.md', 'B text');
    a.show(second);
    a.drop({ html: webImage('two.png') });
    await settle();
    pending[1]!.resolve(savedAs('two.png'));
    pending[0]!.resolve(savedAs('one.png'));
    await settle();

    expect(a.shownText()).toContain('two.png');
    expect(a.shownText()).not.toContain('one.png');
    expect(a.disk.get('A.md')).toContain('one.png');
  });
});

describe('a dropped browser link (bug 41)', () => {
  const link = '<a href="https://example.com/guide">User Guide</a>';
  const marksOf = (doc: PMNode) => {
    const found: string[] = [];
    doc.descendants((n) => {
      n.marks.forEach((m) => found.push(`${m.type.name} ${m.attrs['href']} ${n.text}`));
    });
    return found;
  };

  it('is a link, not markdown text', () => {
    const a = app();
    a.show(a.open('A.md', 'A text'));
    a.drop({ html: link });
    expect(marksOf(a.view.state.doc)).toEqual(['webLink https://example.com/guide User Guide']);
    expect(a.view.state.doc.textContent).not.toContain('](');
  });

  it('stays markdown text inside a code block, where there are no links', () => {
    const a = app();
    const note = a.open('A.md', '');
    note.editorState = EditorState.create({ schema, doc: schema.node('doc', null, [schema.node('codeBlock', null, [schema.text('code')])]) });
    a.show(note);
    a.drop({ html: link });
    expect(a.view.state.doc.textContent).toContain('[User Guide](https://example.com/guide)');
    expect(a.view.state.doc.childCount).toBe(1);
  });

  it('is a link when it stands in for a picture that could not be downloaded', async () => {
    const a = app();
    a.show(a.open('A.md', 'A text'));
    a.drop({ html: webImage('a.png') });
    await settle();
    pending[0]!.resolve(ok({ downloaded: false, hasWebLink: true, reason: 'The website blocked the download.' }));
    await settle();
    expect(marksOf(a.view.state.doc)).toEqual(['webLink https://example.com/a.png a.png']);
  });
});

describe('a dropped file that cannot be saved (bug 42)', () => {
  it('names every file that failed and adds the others', async () => {
    const a = app();
    a.show(a.open('A.md', 'A text'));
    a.drop({ files: [{ name: 'locked.pdf' }, { name: 'fine.pdf' }, { name: 'broken.pdf' }] });
    await settle();
    pending[0]!.resolve(err({ kind: 'locked', path: 'locked.pdf' }));
    await settle();
    pending[1]!.resolve(savedAs('fine.pdf'));
    await settle();
    pending[2]!.resolve(err({ kind: 'unexpected', message: 'Read failed' }));
    await settle();

    expect(a.shownText()).toContain('fine.pdf');
    expect(a.notices).toHaveLength(1);
    expect(a.notices[0]).toContain('2 files ("locked.pdf", "broken.pdf")');
    expect(a.notices[0]).toContain('locked by another program');
  });

  it('says why a single file was not added', async () => {
    const a = app();
    a.show(a.open('A.md', 'A text'));
    a.drop({ files: [{ name: 'broken.pdf' }] });
    await settle();
    pending[0]!.resolve(err({ kind: 'diskFull' }));
    await settle();
    expect(a.notices).toEqual(['Could not add "broken.pdf". Disk is full. Free up space and try again.']);
    expect(a.shownText()).toBe('A text');
    expect(marks(a.view.state)).toBe(0);
  });
});

describe('several files over 500 MB (bug 43)', () => {
  const big = (name: string) => {
    sizes.set(name, 600 * MB);
    return { name, size: 600 * MB };
  };

  it('asks about each one and copies only those agreed to', async () => {
    const a = app();
    a.show(a.open('A.md', 'A text'));
    a.drop({ files: [big('one.zip'), big('two.zip'), big('three.zip'), { name: 'small.txt' }] });
    await settle();
    expect(a.questions.map((q) => q.name)).toEqual(['one.zip']);
    a.questions[0]!.no();
    await settle();
    a.questions[1]!.yes();
    await settle();
    a.questions[2]!.no();
    await settle();
    for (let i = 0; i < 2; i++) {
      const { args, resolve } = pending[i]!;
      resolve(savedAs(args.sourcePath.split('/').pop()));
      await settle();
    }

    expect(pending.map((p) => p.args.sourcePath)).toEqual(['C:/d/two.zip', 'C:/d/small.txt']);
  });

  it('copies nothing when every one is declined', async () => {
    const a = app();
    a.show(a.open('A.md', 'A text'));
    a.drop({ files: [big('one.zip'), big('two.zip')] });
    await settle();
    a.questions[0]!.no();
    await settle();
    a.questions[1]!.no();
    await settle();
    expect(pending).toHaveLength(0);
    expect(marks(a.view.state)).toBe(0);
  });
});
