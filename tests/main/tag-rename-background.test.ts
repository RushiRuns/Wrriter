import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { JobService, type JobServiceNotice } from '../../src/main/services/job-service';
import { JobsStore } from '../../src/main/store/jobs-store';
import { TagService } from '../../src/main/services/tag-service';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { VaultReader } from '../../src/main/services/vault-reader';
import { WindowService } from '../../src/main/services/window-service';
import { JobRunner } from '../../src/workers/jobs/job-runner';
import { ok } from '../../src/shared/result';
import { IPC_VALIDATORS } from '../../src/shared/ipc/contracts';

const electronMock = vi.hoisted(() => ({ windows: [] as any[] }));

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '.'), on: vi.fn() },
  BrowserWindow: { getAllWindows: () => electronMock.windows },
  nativeTheme: { shouldUseDarkColors: false }
}));

/**
 * Regression tests for "Tag rename and merge: blocks the app, wrong confirmation count, no progress".
 *
 * renameTag waited for the whole job, so the request that asked for a rename did not return until
 * every note was rewritten. The confirmation added per-tag counts, so a note with both a parent and
 * a child tag was counted twice, and the window had no way to ask for the exact number.
 */

const noteWithTags = (tags: string[]) => `---\ntags: [${tags.join(', ')}]\n---\n# Note\n\nBody.\n`;

describe('Renaming a tag does not make the caller wait for the job', () => {
  let root: string;
  let vault: string;
  let openGate: () => void;
  let gate: Promise<void>;
  let notesBatchChanged: ReturnType<typeof vi.fn>;
  let jobService: JobService;
  let tagService: TagService;
  const files = ['a.md', 'b.md', 'c.md'];

  beforeEach(async () => {
    root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-tagrename-'));
    vault = path.join(root, 'vault');
    await fs.promises.mkdir(vault, { recursive: true });
    for (const f of files) await fs.promises.writeFile(path.join(vault, f), noteWithTags(['work', 'work/x']));

    gate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    // The real runner, held back until the test lets it go, so the test decides when the job ends
    const real = new JobRunner(new SafeWriter(), new VaultReader(), 4);
    const heldRunner = {
      runJob: async (job: any, callbacks: any) => {
        await gate;
        return real.runJob(job, callbacks);
      }
    };
    jobService = new JobService(new JobsStore(path.join(root, 'appdata')), heldRunner as any);
    notesBatchChanged = vi.fn(async () => ok(undefined));
    tagService = new TagService({
      jobService,
      vaultReader: new VaultReader(),
      indexClient: {
        getNotePathsWithTag: async () => ok(files),
        getTagNotesCount: async () => ok({ count: files.length }),
        notesBatchChanged
      } as any
    });
  });

  afterEach(async () => {
    openGate();
    await fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
  });

  const blocked = Symbol('blocked');
  const within = <T,>(p: Promise<T>, ms: number): Promise<T | typeof blocked> =>
    Promise.race([p, new Promise<typeof blocked>((r) => setTimeout(() => r(blocked), ms))]);

  it('returns as soon as the job is saved, while the notes are still being rewritten', async () => {
    const res = await within(tagService.renameTag('v1', vault, 'work', 'job'), 400);

    expect(res).not.toBe(blocked);
    expect(res).toMatchObject({ ok: true, value: { affectedCount: 3 } });
    // Nothing has been rewritten yet
    expect(await fs.promises.readFile(path.join(vault, 'a.md'), 'utf8')).toContain('work');

    // Let the job finish before the folder is removed
    openGate();
    await vi.waitFor(() => expect(notesBatchChanged).toHaveBeenCalled());
  });

  it('tells the index about the notes only after the job has rewritten them', async () => {
    const res = await within(tagService.renameTag('v1', vault, 'work', 'job'), 400);
    expect(res).not.toBe(blocked);
    expect(notesBatchChanged).not.toHaveBeenCalled();

    openGate();

    await vi.waitFor(() => expect(notesBatchChanged).toHaveBeenCalledTimes(1));
    expect(notesBatchChanged).toHaveBeenCalledWith(files);
    for (const f of files) {
      const text = await fs.promises.readFile(path.join(vault, f), 'utf8');
      expect(text).toContain('job');
      expect(text).toContain('job/x');
      expect(text).not.toMatch(/\bwork\b/);
    }
  });

  it('sends progress and a finished message while it runs in the background', async () => {
    const notices: JobServiceNotice[] = [];
    jobService.onNotice((n) => notices.push(n));

    await within(tagService.renameTag('v1', vault, 'work', 'job'), 400);
    openGate();
    await vi.waitFor(() => expect(notices.some((n) => n.kind === 'finished')).toBe(true));

    expect(notices.some((n) => n.kind === 'progress' && n.message.startsWith('Updating tags'))).toBe(true);
  });

  it('a tag that no note has returns at once with nothing to do', async () => {
    const empty = new TagService({
      jobService,
      vaultReader: new VaultReader(),
      indexClient: { getNotePathsWithTag: async () => ok([]), notesBatchChanged } as any
    });

    const res = await empty.renameTag('v1', vault, 'ghost', 'other');

    expect(res).toEqual(ok({ jobId: '', affectedCount: 0 }));
  });
});

describe('The window can ask for the exact number of notes a tag is on', () => {
  it('the request is checked: it needs a tag name', () => {
    const validate = IPC_VALIDATORS['tag.countNotes'];

    expect(validate({ tag: 'work' }).ok).toBe(true);
    expect(validate({ tag: '' }).ok).toBe(false);
    expect(validate({}).ok).toBe(false);
    expect(validate('work').ok).toBe(false);
  });

  it('counts a note once even when it has the tag and a child of it', async () => {
    const root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-tagcount-'));
    try {
      await fs.promises.writeFile(path.join(root, 'both.md'), noteWithTags(['work', 'work/x']));
      await fs.promises.writeFile(path.join(root, 'child.md'), noteWithTags(['work/y']));
      await fs.promises.writeFile(path.join(root, 'other.md'), noteWithTags(['home']));
      const service = new TagService({
        jobService: new JobService(new JobsStore(path.join(root, 'appdata'))),
        vaultReader: new VaultReader()
      });

      expect(await service.getNotesCountForTag(root, 'work')).toBe(2);
    } finally {
      await fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('main answers tag.countNotes with the count from the tag service', async () => {
    const handlers = new Map<string, (args: any) => Promise<any>>();
    const getNotesCountForTag = vi.fn(async () => 7);
    const service = new WindowService({
      appDataStore: new AppDataStore(os.tmpdir(), new SafeWriter()),
      ipcRouter: { register: (channel: string, h: any) => handlers.set(channel, h) } as any,
      tagService: { getNotesCountForTag } as any
    } as any);
    (service as any).activeVault = { id: 'v1', name: 'V', path: '/vault', createdAt: 0, lastOpenedAt: 0 };

    const res = await handlers.get('tag.countNotes')!({ tag: 'work' });

    expect(res).toEqual(ok({ count: 7 }));
    expect(getNotesCountForTag).toHaveBeenCalledWith('/vault', 'work');
  });

  it('main says the vault is unavailable when none is open', async () => {
    const handlers = new Map<string, (args: any) => Promise<any>>();
    new WindowService({
      appDataStore: new AppDataStore(os.tmpdir(), new SafeWriter()),
      ipcRouter: { register: (channel: string, h: any) => handlers.set(channel, h) } as any,
      tagService: { getNotesCountForTag: vi.fn() } as any
    } as any);

    const res = await handlers.get('tag.countNotes')!({ tag: 'work' });

    expect(res.ok).toBe(false);
  });
});
