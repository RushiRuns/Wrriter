import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LinkService } from '../../src/main/services/link-service';
import { JobService } from '../../src/main/services/job-service';
import { JobsStore } from '../../src/main/store/jobs-store';
import { VaultReader } from '../../src/main/services/vault-reader';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { ok } from '../../src/shared/result';
import {
  planNoteRenameLinks,
  planFolderRenameLinks,
  planNoteMoveLinks
} from '../../src/shared/domain/job-plans';

/**
 * Regression tests for "Link-update jobs leave the index stale and rewrite more than they should".
 */

class FakeIndex {
  notesBatchChanged = vi.fn(async (_paths: string[]) => ok(undefined));
  noteChanged = vi.fn(async () => ok(undefined));
  noteDeleted = vi.fn(async () => ok(undefined));
  foldersChanged = vi.fn(async (_folders: string[]) => ok(undefined));
  whileNotReading = <T>(action: () => Promise<T>) => action();
  constructor(
    private readonly backlinkSources: string[],
    private readonly titles: Array<{ path: string; title: string; mtime_ms: number }> = []
  ) {}
  async getBacklinks() {
    return ok(
      this.backlinkSources.map((sourcePath) => ({
        sourcePath,
        sourceTitle: '',
        targetName: '',
        lineText: '',
        modified: 0
      }))
    );
  }
  async getTitleList() {
    return ok(this.titles);
  }
}

describe('Link-update jobs', () => {
  let root: string;
  let vault: string;
  let appData: string;
  let store: JobsStore;
  let jobService: JobService;

  beforeEach(async () => {
    root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-links-'));
    vault = path.join(root, 'vault');
    appData = path.join(root, 'appdata');
    await fs.promises.mkdir(vault, { recursive: true });
    await fs.promises.mkdir(appData, { recursive: true });
    store = new JobsStore(appData);
    jobService = new JobService(store);
  });

  afterEach(async () => {
    await fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
  });

  const write = async (rel: string, text: string) => {
    const full = path.join(vault, rel);
    await fs.promises.mkdir(path.dirname(full), { recursive: true });
    await fs.promises.writeFile(full, text, 'utf8');
  };
  const read = (rel: string) => fs.promises.readFile(path.join(vault, rel), 'utf8');
  const makeService = (index?: FakeIndex, vaultReader = new VaultReader()) =>
    new LinkService({
      jobService,
      indexClient: index as any,
      vaultReader,
      safeWriter: new SafeWriter()
    });

  describe('index is told about rewritten notes', () => {
    it('after a note rename', async () => {
      await write('Old.md', '# Old');
      await write('ref.md', 'See [[Old]]');
      const index = new FakeIndex(['ref.md']);

      const res = await makeService(index).renameNoteWithLinks('v1', vault, 'Old.md', 'New.md');
      await jobService.whenIdle();

      expect(res.ok).toBe(true);
      expect(await read('ref.md')).toBe('See [[New]]');
      expect(index.notesBatchChanged).toHaveBeenCalledWith(['ref.md']);
    });

    it('after a note move, including the moved note and notes linking to it', async () => {
      await write('Work/Note.md', '# Note');
      await write('ref.md', 'See [[Work/Note]]');
      const index = new FakeIndex(['ref.md']);

      const res = await makeService(index).moveNoteWithLinks('v1', vault, 'Work/Note.md', 'Archive/Note.md');

      expect(res.ok).toBe(true);
      await vi.waitFor(() => {
        const changed = index.notesBatchChanged.mock.calls.flatMap((c) => c[0]);
        expect(changed).toContain('ref.md');
        expect(changed).toContain('Archive/Note.md');
      });
    });

    it('after a folder rename', async () => {
      await write('Alpha/Doc.md', '# Doc');
      await write('ref.md', 'See [[Alpha/Doc]]');
      const index = new FakeIndex([]);

      const res = await makeService(index).renameFolderWithLinks('v1', vault, 'Alpha', 'Beta');

      expect(res.ok).toBe(true);
      await vi.waitFor(() => {
        const changed = index.notesBatchChanged.mock.calls.flatMap((c) => c[0]);
        expect(changed).toContain('ref.md');
        // Long enough for a machine that is busy with the rest of the tests
      }, { timeout: 10_000 });
      expect(await read('ref.md')).toBe('See [[Beta/Doc]]');
    });
  });

  describe('only links that point at the renamed note are rewritten', () => {
    it('leaves links to a same-name note in another folder alone', async () => {
      await write('A/Topic.md', '# Topic A');
      await write('B/Topic.md', '# Topic B');
      // The note in B was edited more recently than the one in A
      const later = new Date(Date.now() + 3_600_000);
      await fs.promises.utimes(path.join(vault, 'B/Topic.md'), later, later);

      await write('A/src.md', 'Plain [[Topic]] and other [[B/Topic]] and md [x](../B/Topic.md)');
      await write('B/src2.md', 'Plain [[Topic]] and md [x](Topic.md)');
      await write('root.md', 'Plain [[Topic]] from the root');
      const index = new FakeIndex(
        ['A/src.md', 'B/src2.md', 'root.md'],
        [
          { path: 'A/Topic.md', title: 'Topic', mtime_ms: 1 },
          { path: 'B/Topic.md', title: 'Topic', mtime_ms: later.getTime() }
        ]
      );

      const res = await makeService(index).renameNoteWithLinks('v1', vault, 'A/Topic.md', 'A/Renamed.md');
      await jobService.whenIdle();

      expect(res.ok).toBe(true);
      // Same folder as the renamed note: this link means it
      expect(await read('A/src.md')).toBe('Plain [[Renamed]] and other [[B/Topic]] and md [x](../B/Topic.md)');
      // Same folder as the other Topic: this link means that one
      expect(await read('B/src2.md')).toBe('Plain [[Topic]] and md [x](Topic.md)');
      // From the root the most recently edited Topic wins, which is the one in B
      expect(await read('root.md')).toBe('Plain [[Topic]] from the root');
    });

    it('still rewrites a plain link when no other note has that name', async () => {
      await write('A/Only.md', '# Only');
      await write('B/ref.md', 'See [[Only]] and [m](../A/Only.md)');
      const index = new FakeIndex(['B/ref.md'], [{ path: 'A/Only.md', title: 'Only', mtime_ms: 1 }]);

      await makeService(index).renameNoteWithLinks('v1', vault, 'A/Only.md', 'A/Solo.md');
      await jobService.whenIdle();

      expect(await read('B/ref.md')).toBe('See [[Solo]] and [m](../A/Solo.md)');
    });
  });

  describe('code is never rewritten', () => {
    const fenced = (link: string) =>
      ['Before', '```md', link, '```', 'Inline `' + link + '` here', link].join('\n');

    it('a rename leaves links inside fenced and inline code alone', async () => {
      await write('Old.md', '# Old');
      await write('ref.md', fenced('[[Old]]'));
      const index = new FakeIndex(['ref.md']);

      await makeService(index).renameNoteWithLinks('v1', vault, 'Old.md', 'New.md');
      await jobService.whenIdle();

      expect(await read('ref.md')).toBe(
        ['Before', '```md', '[[Old]]', '```', 'Inline `[[Old]]` here', '[[New]]'].join('\n')
      );
    });

    it('the plans leave code alone for rename, folder rename and move', () => {
      const rename = planNoteRenameLinks(
        fenced('[[Old]]'),
        { oldTitle: 'Old', newTitle: 'New', oldPath: 'Old', newPath: 'New' }
      );
      expect(rename.newText).toContain('```md\n[[Old]]\n```');
      expect(rename.newText.endsWith('\n[[New]]')).toBe(true);

      const folder = planFolderRenameLinks(
        fenced('[[Alpha/Doc]]'),
        { oldFolderRelPath: 'Alpha', newFolderRelPath: 'Beta' }
      );
      expect(folder.newText).toContain('```md\n[[Alpha/Doc]]\n```');
      expect(folder.newText.endsWith('\n[[Beta/Doc]]')).toBe(true);

      const move = planNoteMoveLinks(
        fenced('[[Work/Note]]'),
        { oldNoteRelPath: 'Work/Note.md', newNoteRelPath: 'Archive/Note.md' },
        false
      );
      expect(move.newText).toContain('```md\n[[Work/Note]]\n```');
      expect(move.newText.endsWith('\n[[Archive/Note]]')).toBe(true);
    });

    it('a ~~~ fence and a longer fence are handled, and an unclosed fence runs to the end', () => {
      const text = ['~~~', '[[Old]]', '~~~', '[[Old]]', '````', '```', '[[Old]]', '````', '[[Old]]'].join('\n');
      const res = planNoteRenameLinks(text, { oldTitle: 'Old', newTitle: 'New', oldPath: 'Old', newPath: 'New' });
      expect(res.newText).toBe(
        ['~~~', '[[Old]]', '~~~', '[[New]]', '````', '```', '[[Old]]', '````', '[[New]]'].join('\n')
      );

      const unclosed = planNoteRenameLinks('[[Old]]\n```\n[[Old]]\n[[Old]]', {
        oldTitle: 'Old',
        newTitle: 'New',
        oldPath: 'Old',
        newPath: 'New'
      });
      expect(unclosed.newText).toBe('[[New]]\n```\n[[Old]]\n[[Old]]');
    });
  });

  describe('control goes back before the vault is read', () => {
    const settlesWithin = async (promise: Promise<unknown>, ms: number): Promise<boolean> =>
      Promise.race([promise.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))]);

    it('a folder rename returns while the notes are still being listed', async () => {
      await write('Alpha/Doc.md', '# Doc');
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      const slowReader = new VaultReader();
      slowReader.listNotes = (async () => {
        await gate;
        return ok([]);
      }) as any;

      const returned = makeService(undefined, slowReader).renameFolderWithLinks('v1', vault, 'Alpha', 'Beta');

      expect(await settlesWithin(returned, 500)).toBe(true);
      release();
      expect(fs.existsSync(path.join(vault, 'Beta/Doc.md'))).toBe(true);
    });

    it('a note move returns before links in other notes are rewritten', async () => {
      await write('Work/Note.md', '# Note');
      await write('ref.md', 'See [[Work/Note]]');
      const index = new FakeIndex(['ref.md']);
      const service = makeService(index);
      // Make the job slow for every note except the moved one (after the service registered its own)
      jobService.registerHandler('note.move', async (_root, relPath) => {
        if (relPath !== 'Archive/Note.md') await new Promise((r) => setTimeout(r, 1500));
        return null;
      });

      const returned = service.moveNoteWithLinks('v1', vault, 'Work/Note.md', 'Archive/Note.md');

      expect(await settlesWithin(returned, 1000)).toBe(true);
    });
  });

  describe('note move finds links whatever their capitals', () => {
    it('rewrites [[work/note]] when the note was Work/Note.md (no index)', async () => {
      await write('Work/Note.md', '# Note');
      await write('ref.md', 'See [[work/note]] here');

      const res = await makeService().moveNoteWithLinks('v1', vault, 'Work/Note.md', 'Archive/Note.md');

      expect(res.ok).toBe(true);
      await vi.waitFor(async () => {
        expect(await read('ref.md')).toBe('See [[Archive/Note]] here');
      });
    });
  });
});
