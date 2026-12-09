import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  EXTERNAL_CHECK_SAFETY_MS,
  EXTERNAL_COPY_LIMIT,
  externalCopyName,
  externalCopyNotice,
  saveExternalCopy,
  type ConflictIo
} from '../../src/renderer/editor/external-conflict';
import { err, ok } from '../../src/shared/result';

/**
 * Regression tests for "Outside changes to an open note: conflict copy result ignored".
 *
 * When a note with unsaved edits also changed on disk, the outside version was saved as
 * "Name (External).md", but the result of that save was ignored, so a notice could say a copy
 * existed when the write had failed, and a second conflict overwrote the first copy.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src', p), 'utf-8');

/** A vault with some notes in it, and a save that can be made to fail */
function fakeVault(files: Record<string, string> = {}, failSaveWith?: unknown) {
  const disk = new Map(Object.entries(files));
  const save = vi.fn(async (path: string, text: string) => {
    if (failSaveWith) return err(failSaveWith as any);
    disk.set(path, text);
    return ok({ written: true });
  });
  const io: ConflictIo = {
    read: async (path) => (disk.has(path) ? ok({ text: disk.get(path)! }) : err({ kind: 'notFound' })),
    save
  };
  return { io, disk, save };
}

describe('The names of the copies', () => {
  it('the first copy is "Name (External).md", the next ones are numbered', () => {
    expect(externalCopyName('Note', 1)).toBe('Note (External).md');
    expect(externalCopyName('Note', 2)).toBe('Note (External 2).md');
    expect(externalCopyName('Note', 10)).toBe('Note (External 10).md');
  });
});

describe('Saving the outside version of a note', () => {
  it('saves it as Name (External).md next to the note and says so', async () => {
    const { io, disk } = fakeVault();

    const copy = await saveExternalCopy('Work/Plan.md', 'outside text', io);

    expect(copy).toEqual({ kind: 'saved', name: 'Plan (External).md' });
    expect(disk.get('Work/Plan (External).md')).toBe('outside text');
  });

  it('puts a copy of a note in the top folder in the top folder', async () => {
    const { io, disk } = fakeVault();

    const copy = await saveExternalCopy('Plan.md', 'outside text', io);

    expect(copy).toEqual({ kind: 'saved', name: 'Plan (External).md' });
    expect(disk.has('Plan (External).md')).toBe(true);
  });

  it('a second conflict does not overwrite the first copy', async () => {
    const { io, disk, save } = fakeVault({ 'Work/Plan (External).md': 'first outside version' });

    const copy = await saveExternalCopy('Work/Plan.md', 'second outside version', io);

    expect(copy).toEqual({ kind: 'saved', name: 'Plan (External 2).md' });
    expect(disk.get('Work/Plan (External).md')).toBe('first outside version');
    expect(disk.get('Work/Plan (External 2).md')).toBe('second outside version');
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith('Work/Plan (External 2).md', 'second outside version');
  });

  it('takes the first free number', async () => {
    const { io } = fakeVault({
      'Plan (External).md': 'a',
      'Plan (External 3).md': 'c'
    });

    const copy = await saveExternalCopy('Plan.md', 'new', io);

    expect(copy).toEqual({ kind: 'saved', name: 'Plan (External 2).md' });
  });

  it('does not write a copy of a version it already has a copy of', async () => {
    const { io, save } = fakeVault({
      'Plan (External).md': 'older',
      'Plan (External 2).md': 'same outside version'
    });

    const copy = await saveExternalCopy('Plan.md', 'same outside version', io);

    expect(copy).toEqual({ kind: 'existing', name: 'Plan (External 2).md' });
    expect(save).not.toHaveBeenCalled();
  });

  it('reports a write that failed, with the reason, and not as a copy that exists', async () => {
    const { io } = fakeVault({}, { kind: 'locked' });

    const copy = await saveExternalCopy('Plan.md', 'outside', io);

    expect(copy).toEqual({ kind: 'failed', reason: 'another program is holding the file' });
  });

  it('reports a full disk in plain words', async () => {
    const { io } = fakeVault({}, { kind: 'diskFull' });

    expect(await saveExternalCopy('Plan.md', 'outside', io)).toEqual({ kind: 'failed', reason: 'the disk is full' });
  });

  it('reports a read that failed for another reason than "no such note", and writes nothing', async () => {
    const save = vi.fn();
    const io: ConflictIo = { read: async () => err({ kind: 'locked' }), save };

    const copy = await saveExternalCopy('Plan.md', 'outside', io);

    expect(copy.kind).toBe('failed');
    expect(save).not.toHaveBeenCalled();
  });

  it('gives up, and says so, when every number up to the limit is taken', async () => {
    const files: Record<string, string> = {};
    for (let n = 1; n <= EXTERNAL_COPY_LIMIT; n++) files[externalCopyName('Plan', n)] = `version ${n}`;
    const { io, save } = fakeVault(files);

    const copy = await saveExternalCopy('Plan.md', 'one more', io);

    expect(copy.kind).toBe('failed');
    expect(save).not.toHaveBeenCalled();
  });
});

describe('What the notice says', () => {
  it('names the copy that was saved', () => {
    expect(externalCopyNotice('My plan', { kind: 'saved', name: 'Plan (External 2).md' })).toBe(
      '"My plan" was edited outside Wrriter. External version saved as Plan (External 2).md.'
    );
  });

  it('names the copy that already had that version', () => {
    expect(externalCopyNotice('My plan', { kind: 'existing', name: 'Plan (External).md' })).toBe(
      '"My plan" was edited outside Wrriter. That version is already saved as Plan (External).md.'
    );
  });

  it('says plainly that no copy was made, and that Wrriter will try again', () => {
    const notice = externalCopyNotice('My plan', { kind: 'failed', reason: 'the disk is full' });

    expect(notice).toBe(
      'Could not save a copy of the version of "My plan" that was changed outside Wrriter: the disk is full. Wrriter will try again.'
    );
    expect(notice).not.toContain('External version saved');
  });
});

describe('The editor uses it (wiring)', () => {
  // EditorHost cannot be mounted in these tests, so this reads the source
  const source = read('renderer/editor/EditorHost.tsx');

  it('saves the copy with saveExternalCopy and shows the notice for its result', () => {
    expect(source).toContain('saveExternalCopy(');
    expect(source).toContain('externalCopyNotice(');
  });

  it('no longer saves a fixed "(External).md" name and ignores the result', () => {
    expect(source).not.toContain('${baseName} (External).md');
  });

  it('only marks the outside version as handled when the copy was kept', () => {
    const start = source.indexOf('settled = await saveExternalCopy(');
    const block = source.slice(start, start + 1500);

    expect(start).toBeGreaterThan(-1);
    expect(block).toMatch(/settled\.kind === 'failed'[\s\S]{0,400}return settled;/);
    expect(block.indexOf("settled.kind === 'failed'")).toBeLessThan(block.indexOf('tab.lastSavedText = outsideText'));
  });

  it('checks again on a slow timer as a backup, not every 2.5 seconds', () => {
    expect(EXTERNAL_CHECK_SAFETY_MS).toBe(30_000);
    expect(source).toContain('EXTERNAL_CHECK_SAFETY_MS');
    expect(source).not.toMatch(/\},\s*2500\)/);
  });
});
