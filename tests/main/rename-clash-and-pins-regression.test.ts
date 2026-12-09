import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LinkService } from '../../src/main/services/link-service';
import { NoteService } from '../../src/main/services/note-service';
import { FolderService } from '../../src/main/services/folder-service';
import { OrderService } from '../../src/main/services/order-service';
import { JobService } from '../../src/main/services/job-service';
import { JobsStore } from '../../src/main/store/jobs-store';
import { VaultReader } from '../../src/main/services/vault-reader';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { shouldRenameFileOnLeave } from '../../src/shared/domain/titles';
import { numberedNameNotice } from '../../src/renderer/editor/path-events';

vi.mock('electron', () => ({
  shell: {
    trashItem: vi.fn(async (targetPath: string) => {
      await fs.promises.rm(targetPath, { recursive: true, force: true });
    })
  }
}));

/**
 * Bug 2: rename or move replaced a note that already had the name.
 * Bug 34: pins and manual order were lost on rename or move.
 */

let root: string;
let vault: string;
let links: LinkService;
let order: OrderService;

beforeEach(async () => {
  root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-clash-'));
  vault = path.join(root, 'vault');
  await fs.promises.mkdir(vault, { recursive: true });
  await fs.promises.mkdir(path.join(root, 'appdata'), { recursive: true });
  links = new LinkService({
    jobService: new JobService(new JobsStore(path.join(root, 'appdata'))),
    vaultReader: new VaultReader(),
    safeWriter: new SafeWriter()
  });
  order = new OrderService(new SafeWriter());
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
const files = async (folder = '.') =>
  (await fs.promises.readdir(path.join(vault, folder))).filter((f) => f.endsWith('.md')).sort();

describe('A rename or move never replaces another note (bug 2)', () => {
  it('numbers a rename onto a taken name, and links follow the new name', async () => {
    await write('Meeting.md', 'the old meeting');
    await write('Untitled.md', 'Meeting');
    await write('ref.md', 'see [[Untitled]] and [[Meeting]]');

    const res = await links.renameNoteWithLinks('v1', vault, 'Untitled.md', 'Meeting.md');

    expect(res.ok && res.value.path).toBe('Meeting 2.md');
    expect(await read('Meeting.md')).toBe('the old meeting');
    expect(await read('Meeting 2.md')).toBe('Meeting');
    await vi.waitFor(async () => expect(await read('ref.md')).toBe('see [[Meeting 2]] and [[Meeting]]'));
  });

  it('counts a name that differs only in capitals as taken', async () => {
    await write('meeting.md', 'lower');
    await write('x.md', 'x');
    const res = await links.renameNoteWithLinks('v1', vault, 'x.md', 'Meeting.md');
    expect(res.ok && res.value.path).toBe('Meeting 2.md');
    expect(await read('meeting.md')).toBe('lower');
  });

  it('still changes only the capitals of a note, and leaves a numbered note as it is', async () => {
    await write('plan.md', 'mine');
    const caps = await links.renameNoteWithLinks('v1', vault, 'plan.md', 'Plan.md');
    expect(caps.ok && caps.value.path).toBe('Plan.md');
    expect(await files()).toEqual(['Plan.md']);

    await write('Plan 2.md', 'other');
    const same = await links.renameNoteWithLinks('v1', vault, 'Plan 2.md', 'Plan.md');
    expect(same.ok && same.value.path).toBe('Plan 2.md');
    expect(await files()).toEqual(['Plan 2.md', 'Plan.md']);
    expect(await read('Plan 2.md')).toBe('other');
  });

  it('numbers a move into a folder that has the name, with its links', async () => {
    await write('Inbox/n.md', 'from inbox');
    await write('Work/n.md', 'from work');
    await write('Inbox/ref.md', '[[n]] [[Inbox/n]] [[Work/n]]');

    const res = await links.moveNoteWithLinks('v1', vault, 'Inbox/n.md', 'Work/n.md');

    expect(res.ok && res.value.path).toBe('Work/n 2.md');
    expect(await read('Work/n.md')).toBe('from work');
    expect(await read('Work/n 2.md')).toBe('from inbox');
    await vi.waitFor(async () =>
      expect(await read('Inbox/ref.md')).toBe('[[n 2]] [[Work/n 2]] [[Work/n]]')
    );
  });

  it('keeps both notes when two renames ask for the same name at once', async () => {
    await write('a.md', 'a');
    await write('b.md', 'b');
    await Promise.all([
      links.renameNoteWithLinks('v1', vault, 'a.md', 'Same.md'),
      links.renameNoteWithLinks('v1', vault, 'b.md', 'Same.md')
    ]);
    expect(await files()).toEqual(['Same 2.md', 'Same.md']);
    expect([await read('Same.md'), await read('Same 2.md')].sort()).toEqual(['a', 'b']);
  });

  it('a note with a clash number still follows its first line', () => {
    const rename = (initialFileName: string, initialTitle: string, currentTitle: string) =>
      shouldRenameFileOnLeave({ initialFileName, initialTitle, currentTitle });
    expect(rename('Meeting 2.md', 'Meeting', 'Budget')).toBe(true);
    expect(rename('Meeting 2.md', 'Meeting', 'Meeting')).toBe(false);
    expect(rename('Meeting 2.md', 'Meeting', 'Meeting 2')).toBe(false);
    expect(rename('Meeting 1.md', 'Meeting', 'Budget')).toBe(false);
    expect(rename('Meeting notes.md', 'Meeting', 'Budget')).toBe(false);
  });

  it('says so when a number was added', () => {
    expect(numberedNameNotice('Work/n.md', 'Work/n 2.md')).toContain('"n 2"');
    expect(numberedNameNotice('Work/n.md', 'Work/n.md')).toBeNull();
  });
});

describe('Pins and manual order stay with their note (bug 34)', () => {
  const pin = async (...paths: string[]) => {
    for (const p of paths) await order.setPin(vault, p, true);
  };
  const keys = async () => (await order.getOrderFile(vault)).folders;

  it('on rename, so a new note of the old name is not pinned', async () => {
    await write('a.md', 'a');
    await pin('a.md');
    await order.setOrderKey(vault, '', 'a.md', 'k1');

    await links.renameNoteWithLinks('v1', vault, 'a.md', 'b.md');

    expect(await order.getPins(vault)).toEqual(['b.md']);
    expect(await keys()).toEqual({ '': { 'b.md': 'k1' } });
  });

  it('on a move, dropping the place in the folder it left', async () => {
    await write('Inbox/n.md', 'n');
    await pin('Inbox/n.md');
    await order.setOrderKey(vault, '', 'Inbox/n.md', 'k1');
    await order.setOrderKey(vault, 'Inbox', 'Inbox/n.md', 'k2');

    await links.moveNoteWithLinks('v1', vault, 'Inbox/n.md', 'Work/n.md');

    expect(await order.getPins(vault)).toEqual(['Work/n.md']);
    expect(await keys()).toEqual({ '': { 'Work/n.md': 'k1' } });
  });

  it('on a folder rename, for every note under it', async () => {
    await write('A/sub/n.md', 'n');
    await write('AB/other.md', 'o');
    await pin('A/sub/n.md', 'AB/other.md');
    await order.setOrderKey(vault, 'A/sub', 'A/sub/n.md', 'k1');

    await links.renameFolderWithLinks('v1', vault, 'A', 'Z');

    expect(await order.getPins(vault)).toEqual(['Z/sub/n.md', 'AB/other.md']);
    expect(await keys()).toEqual({ 'Z/sub': { 'Z/sub/n.md': 'k1' } });
  });

  it('does not pass on a pin left over at the destination', async () => {
    await write('a.md', 'a');
    await pin('b.md');
    await links.renameNoteWithLinks('v1', vault, 'a.md', 'b.md');
    expect(await order.getPins(vault)).toEqual([]);
  });

  it('is cleared when the note or its folder is deleted', async () => {
    await write('a.md', 'a');
    await write('F/b.md', 'b');
    await pin('a.md', 'F/b.md');
    await order.setOrderKey(vault, '', 'a.md', 'k1');
    await order.setOrderKey(vault, 'F', 'F/b.md', 'k2');

    expect((await new NoteService().deleteNote(vault, 'a.md')).ok).toBe(true);
    expect((await new FolderService().deleteFolder(vault, 'F')).ok).toBe(true);

    expect(await order.getPins(vault)).toEqual([]);
    expect(await keys()).toEqual({});
  });

  it('keeps every pin when several are set at once', async () => {
    await Promise.all(['a.md', 'b.md', 'c.md'].map((p) => order.setPin(vault, p, true)));
    expect((await order.getPins(vault)).sort()).toEqual(['a.md', 'b.md', 'c.md']);
  });
});
