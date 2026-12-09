import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { planManualOrder, sortNotesWithManualOrder, generateKeyBetween } from '../../src/shared/domain/ordering';
import { NoteService } from '../../src/main/services/note-service';

/**
 * Manual ordering: positions saved for All notes were not read back, moving a note sent it and its
 * neighbour to the bottom, and keys were sorted in another alphabetical order than they were made in.
 */

type Note = { path: string; modified: number };

/** Moves notes about at random, and checks after every move that the list sorts as it was shown */
function shuffle(count: number, moves: number, seed: number, keys: Record<string, string> = {}) {
  let random = seed;
  const next = (limit: number) => (random = (random * 48271) % 2147483647) % limit;
  const notes: Note[] = Array.from({ length: count }, (_, i) => ({ path: `n${i}.md`, modified: next(count) }));

  for (let move = 0; move < moves; move++) {
    const shown = sortNotesWithManualOrder(notes, keys);
    const from = next(count);
    const [moved] = shown.splice(from, 1);
    shown.splice(next(count), 0, moved!);
    Object.assign(keys, planManualOrder(shown, moved!.path, keys));
    expect(sortNotesWithManualOrder(notes, keys).map((n) => n.path)).toEqual(shown.map((n) => n.path));
  }
  return keys;
}

describe('Manual order of a list', () => {
  it('shows every move where it was made', () => {
    for (const seed of [1, 7, 99]) shuffle(8, 300, seed);
  });

  it('copes with keys written before, the repeated and the upper case ones included', () => {
    shuffle(6, 100, 5, { 'n0.md': 'a0', 'n1.md': 'a0', 'n2.md': 'V', 'n3.md': 'a' });
  });

  it('keeps keys short in a long list', () => {
    const keys = shuffle(1500, 40, 3);
    expect(Math.max(...Object.values(keys).map((k) => k.length))).toBeLessThan(30);
  });

  it('keeps the shown order when the list was sorted another way', () => {
    const shown: Note[] = [
      { path: 'a.md', modified: 1 },
      { path: 'c.md', modified: 3 },
      { path: 'b.md', modified: 2 }
    ];
    const keys = planManualOrder(shown, 'b.md', {});
    expect(sortNotesWithManualOrder([...shown].reverse(), keys).map((n) => n.path)).toEqual(['a.md', 'c.md', 'b.md']);
  });

  it('writes no key for the notes above the one moved, so new ones still show on top', () => {
    const shown: Note[] = [
      { path: 'new.md', modified: 9 },
      { path: 'moved.md', modified: 1 },
      { path: 'old.md', modified: 5 }
    ];
    expect(Object.keys(planManualOrder(shown, 'moved.md', {})).sort()).toEqual(['moved.md', 'old.md']);
  });

  it('can always make a key before or after another', () => {
    let low: string | null = null;
    let high: string | null = generateKeyBetween(null, null);
    for (let i = 0; i < 100; i++) {
      const mid: string = generateKeyBetween(low, high);
      expect(low === null || mid > low).toBe(true);
      expect(high === null || mid < high).toBe(true);
      if (i % 2) low = mid;
      else high = mid;
    }
  });
});

describe('Manual order saved in a vault', () => {
  let vault: string;
  const service = new NoteService();

  beforeEach(async () => {
    vault = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-order-'));
    await fs.promises.mkdir(path.join(vault, 'Work'));
    for (const [i, file] of ['a.md', 'b.md', 'Work/c.md', 'Work/d.md'].entries()) {
      await fs.promises.writeFile(path.join(vault, file), file);
      const time = new Date(2026, 0, 10 - i);
      await fs.promises.utimes(path.join(vault, file), time, time);
    }
  });

  afterEach(async () => {
    await fs.promises.rm(vault, { recursive: true, force: true }).catch(() => {});
  });

  const list = async (folder?: string) => {
    const res = await service.listNotes(vault, { folder, sortBy: 'manual' });
    if (!res.ok) throw new Error('list failed');
    return res.value;
  };

  it('moves a note in All notes, and reports the keys it sorts by', async () => {
    const shown = [...(await list())];
    expect(shown.map((n) => n.path)).toEqual(['a.md', 'b.md', 'Work/c.md', 'Work/d.md']);

    // Work/c.md one place up
    [shown[1], shown[2]] = [shown[2]!, shown[1]!];
    await service.setOrder(vault, '', 'Work/c.md', shown);

    const after = await list();
    expect(after.map((n) => n.path)).toEqual(['a.md', 'Work/c.md', 'b.md', 'Work/d.md']);
    expect(after.slice(1).every((n) => n.orderKey)).toBe(true);
  });

  it('keeps the order of a folder apart from the order of All notes', async () => {
    const shown = [...(await list('Work'))].reverse();
    await service.setOrder(vault, 'Work', 'Work/d.md', shown);

    expect((await list('Work')).map((n) => n.path)).toEqual(['Work/d.md', 'Work/c.md']);
    expect((await list()).map((n) => n.path)).toEqual(['a.md', 'b.md', 'Work/c.md', 'Work/d.md']);
    expect((await list()).every((n) => n.orderKey === undefined)).toBe(true);
  });
});
