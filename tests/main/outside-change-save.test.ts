import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { NoteService } from '../../src/main/services/note-service';
import { CaptureService } from '../../src/main/services/capture-service';
import { TagService } from '../../src/main/services/tag-service';
import { JobService } from '../../src/main/services/job-service';
import { JobsStore } from '../../src/main/store/jobs-store';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { VaultReader } from '../../src/main/services/vault-reader';
import { IpcRouter } from '../../src/main/ipc/router';
import { IPC_VALIDATORS } from '../../src/shared/ipc/contracts';
import { readNoteFields, mergeOutsideProperties } from '../../src/renderer/editor/note-fields';
import { planEditorSave } from '../../src/renderer/editor/note-save';
import { markdownToTipTapDoc } from '../../src/renderer/editor/markdown-converter';
import { encodeUtf8 } from '../../src/shared/markdown/save';

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '.'), on: vi.fn(), getAppMetrics: () => [] },
  BrowserWindow: class {
    static getAllWindows = () => [];
  },
  shell: {},
  session: {},
  nativeTheme: { shouldUseDarkColors: false }
}));

const OPENED = '---\ntags: [oldtag]\n---\n# Plan\n\nFirst line\n';
const OUTSIDE = '---\ntags: [newtag]\nstatus: done\nowner: sam\n---\n# Plan\n\nFirst line\n';

/** What a tab holds right after it read `text` */
const tabFor = (text: string) => ({ ...readNoteFields(text, 'Plan'), lastSavedText: text });

/** What the editor writes for a tab whose body is now `body` */
const saveOf = (tab: ReturnType<typeof tabFor>, body: string) =>
  planEditorSave({
    original: encodeUtf8(tab.lastSavedText),
    lastSavedText: tab.lastSavedText,
    doc: markdownToTipTapDoc(body),
    tags: tab.tags,
    status: tab.status,
    created: tab.created,
    frontmatterRaw: tab.frontmatterRaw,
    hasBrokenFrontmatter: tab.isBrokenFrontmatter
  }).text;

describe('5: the properties of a note that changed on disk are not undone by the next save', () => {
  it('a tab that read the changed note saves the new tags, status and other keys', () => {
    const saved = saveOf(tabFor(OUTSIDE), '# Plan\n\nFirst line and more\n');

    expect(saved).toContain('newtag');
    expect(saved).not.toContain('oldtag');
    expect(saved).toContain('status: done');
    expect(saved).toContain('owner: sam');
    expect(saved).toContain('First line and more');
  });

  it('reads the fields, and treats frontmatter that cannot be read as text', () => {
    expect(readNoteFields(OUTSIDE, 'x')).toMatchObject({ title: 'x', heading: 'Plan', tags: ['newtag'], status: 'done' });
    const broken = readNoteFields('---\ntags: [a\n---\nText\n', 'x');
    expect(broken).toMatchObject({ isBrokenFrontmatter: true, tags: [], frontmatterRaw: '' });
  });

  it('a tab with unsaved text takes properties that changed alone, and keeps its text', () => {
    const tab = tabFor(OPENED);
    const merged = mergeOutsideProperties(tab, OUTSIDE);

    expect(merged).toMatchObject({ tags: ['newtag'], status: 'done' });
    const saved = saveOf({ ...tab, ...merged!, lastSavedText: OUTSIDE }, '# Plan\n\nTyped here\n');
    expect(saved).toContain('owner: sam');
    expect(saved).toContain('Typed here');
  });

  it('does not merge when the text changed too, or the tags were changed here', () => {
    expect(mergeOutsideProperties(tabFor(OPENED), OUTSIDE.replace('First line', 'Their line'))).toBeNull();
    expect(mergeOutsideProperties({ ...tabFor(OPENED), tags: ['mine'] }, OUTSIDE)).toBeNull();
    expect(mergeOutsideProperties({ ...tabFor(OPENED), status: 'draft' }, OUTSIDE)).toBeNull();
    expect(mergeOutsideProperties(tabFor(OPENED), '---\ntags: [a\n---\n# Plan\n\nFirst line\n')).toBeNull();
  });
});

describe('24: a save does not write over what another program put in the file', () => {
  let tmp: string;
  let vault: string;
  let notes: NoteService;
  const file = () => path.join(vault, 'Plan.md');
  const onDisk = () => fs.readFileSync(file(), 'utf8');

  beforeEach(async () => {
    tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-outside-'));
    vault = path.join(tmp, 'vault');
    fs.mkdirSync(vault);
    notes = new NoteService();
  });

  afterEach(async () => {
    await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
  });

  it('writes nothing and hands back the file when it is not what the window last saw', async () => {
    fs.writeFileSync(file(), 'theirs\n');

    const res = await notes.saveNote(vault, 'Plan.md', 'mine, typed after\n', 'mine\n');

    expect(res.ok && res.value).toMatchObject({ written: false, outsideText: 'theirs\n' });
    expect(onDisk()).toBe('theirs\n');
  });

  it('writes when the file is as expected, and says what it now holds', async () => {
    fs.writeFileSync(file(), '﻿one\r\ntwo\r\n');
    const opened = await new VaultReader().read(vault, 'Plan.md');
    const seen = opened.ok ? opened.value.text : '';

    const first = await notes.saveNote(vault, 'Plan.md', 'one\r\ntwo and a half\r\n', seen);
    expect(first.ok && first.value.written).toBe(true);
    const second = await notes.saveNote(vault, 'Plan.md', 'one\r\nthree\r\n', (first.ok && first.value.text) || '');

    expect(second.ok && second.value.written).toBe(true);
    expect(onDisk()).toBe('﻿one\r\nthree\r\n');
  });

  it('is not a conflict when the other program wrote the same text', async () => {
    fs.writeFileSync(file(), 'same\n');

    const res = await notes.saveNote(vault, 'Plan.md', 'same\n', 'older\n');

    expect(res.ok && res.value).toMatchObject({ written: false, text: 'same\n' });
    expect(res.ok && res.value.outsideText).toBeUndefined();
  });

  it('does not write over a file it cannot read to compare', async () => {
    fs.writeFileSync(file(), 'theirs\n');
    const locked = new NoteService({
      vaultReader: { read: async () => ({ ok: false, error: { kind: 'locked', path: 'Plan.md' } }) } as any
    });

    const res = await locked.saveNote(vault, 'Plan.md', 'mine\n', 'older\n');

    expect(res.ok).toBe(false);
    expect(onDisk()).toBe('theirs\n');
  });

  it('the expected text gets through the check of the request', () => {
    const note = IPC_VALIDATORS['note.save']({ path: 'a.md', text: 'b', expected: '' });
    const quick = IPC_VALIDATORS['capture.saveQuickNote']({ text: 'b', path: 'a.md', expected: 'c' });

    expect(note.ok && note.value).toMatchObject({ expected: '' });
    expect(quick.ok && quick.value).toMatchObject({ expected: 'c' });
  });

  it('holds for the quick capture window too', async () => {
    const safeWriter = new SafeWriter();
    const appDataStore = new AppDataStore(path.join(tmp, 'data'), safeWriter);
    await appDataStore.saveVaults([{ id: 'a', name: 'A', path: vault, lastOpenedAt: 1 }]);
    const capture = new CaptureService({
      appDataStore,
      safeWriter,
      vaultService: { getActiveVaultId: () => 'a' } as any,
      windowService: {} as any,
      ipcRouter: new IpcRouter()
    });

    const made = await capture.saveQuickNote('---\ntags: [idea]\n---\nMy idea\n');
    expect(made.ok && made.value.title).toBe('My idea');
    const rel = made.ok ? made.value.path : '';
    const abs = path.join(vault, rel);
    fs.writeFileSync(abs, 'theirs\n');

    const res = await capture.saveQuickNote('mine\n', rel, undefined, '---\ntags: [idea]\n---\nMy idea\n');

    expect(res.ok && res.value).toMatchObject({ written: false, outsideText: 'theirs\n' });
    expect(fs.readFileSync(abs, 'utf8')).toBe('theirs\n');
  });

  it('5: a tag rename tells the open windows which notes it rewrote', async () => {
    fs.writeFileSync(file(), OPENED);
    const rewritten: string[][] = [];
    const tags = new TagService({
      jobService: new JobService(new JobsStore(path.join(tmp, 'data'))),
      onNotesRewritten: (files) => rewritten.push(files)
    });

    await tags.renameTag('a', vault, 'oldtag', 'renamed');

    await vi.waitFor(() => expect(rewritten).toEqual([['Plan.md']]));
    expect(onDisk()).toContain('renamed');
  });
});
