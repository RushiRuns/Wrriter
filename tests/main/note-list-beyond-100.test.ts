import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { NoteService } from '../../src/main/services/note-service';
import { ok } from '../../src/shared/result';

/**
 * Regression test for "The note list stops at 100 notes".
 *
 * The index answers `getNotes` with at most 100 rows unless the caller passes a larger `limit`
 * or continues with an `after` cursor ("continue after this row"). NoteService asked once, so a
 * folder or vault with more than 100 notes lost the rest, and pinning, sorting and the "all
 * notes" count only saw those 100.
 *
 * The fake index below behaves like IndexDb.listNotes: keyset paging, default limit of 100.
 */

interface FakeRow {
  path: string;
  title: string;
  folder: string;
  mtime_ms: number;
  created: string | null;
  preview: string;
}

function makeRows(count: number, folder = ''): FakeRow[] {
  return Array.from({ length: count }, (_, i) => {
    const name = `${folder ? folder + '/' : ''}note-${String(i).padStart(5, '0')}.md`;
    return {
      path: name,
      title: `Note ${String(count - i).padStart(5, '0')}`,
      folder,
      mtime_ms: 1_700_000_000_000 + i * 1000,
      created: `2024-01-01T00:00:${String(i % 60).padStart(2, '0')}`,
      preview: ''
    };
  });
}

class FakeIndexClient {
  calls: Array<{ sortBy?: string; after?: unknown; limit?: number }> = [];

  constructor(private readonly rows: FakeRow[]) {}

  async getNotes(args: {
    folder?: string | undefined;
    tag?: string | undefined;
    sortBy?: 'manual' | 'modified' | 'created' | 'title' | undefined;
    after?: { path: string; sortVal: string | number } | null | undefined;
    limit?: number | undefined;
  } = {}) {
    this.calls.push({ sortBy: args.sortBy, after: args.after, limit: args.limit });
    const limit = args.limit ?? 100; // the real database default
    const sortBy = args.sortBy === 'title' || args.sortBy === 'created' ? args.sortBy : 'modified';

    let rows = this.rows.filter((r) => args.folder === undefined || args.folder === '' || r.folder === args.folder);

    const sortVal = (r: FakeRow): string | number =>
      sortBy === 'title' ? r.title.toLowerCase() : sortBy === 'created' ? (r.created ?? '') : r.mtime_ms;
    // modified and created sort newest first, title sorts A to Z; path is always the tie break
    const dir = sortBy === 'title' ? 1 : -1;
    const cmp = (a: FakeRow, b: FakeRow): number => {
      const av = sortVal(a);
      const bv = sortVal(b);
      if (av < bv) return -dir;
      if (av > bv) return dir;
      return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
    };
    rows = rows.slice().sort(cmp);

    if (args.after) {
      const cursor = { path: args.after.path, sortVal: args.after.sortVal };
      rows = rows.filter((r) => {
        const v = sortVal(r);
        if (v === cursor.sortVal) return r.path > cursor.path;
        return dir === 1 ? v > cursor.sortVal : v < cursor.sortVal;
      });
    }
    return ok(rows.slice(0, limit));
  }
}

describe('Note list is not capped at 100 notes', () => {
  let vaultRoot: string;

  beforeEach(async () => {
    vaultRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-list-'));
  });

  afterEach(async () => {
    await fs.promises.rm(vaultRoot, { recursive: true, force: true }).catch(() => {});
  });

  const makeService = (rows: FakeRow[]) => {
    const index = new FakeIndexClient(rows);
    const service = new NoteService({ indexClient: index as any });
    return { index, service };
  };

  it('returns all 250 notes of a vault, not the first 100', async () => {
    const { service } = makeService(makeRows(250));

    const res = await service.listNotes(vaultRoot, { sortBy: 'modified' });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value).toHaveLength(250);
    expect(new Set(res.value.map((n) => n.path)).size).toBe(250);
  });

  it('returns every note of a folder that has more than 100 notes', async () => {
    const { service } = makeService([...makeRows(150, 'Big'), ...makeRows(40, 'Small')]);

    const res = await service.listNotes(vaultRoot, { folder: 'Big', sortBy: 'modified' });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value).toHaveLength(150);
  });

  it('keeps going across several pages and loses nothing at a page boundary', async () => {
    for (const count of [1000, 1001, 2500]) {
      const { index, service } = makeService(makeRows(count));
      const res = await service.listNotes(vaultRoot, { sortBy: 'modified' });
      expect(res.ok).toBe(true);
      if (!res.ok) return;
      expect(res.value).toHaveLength(count);
      expect(new Set(res.value.map((n) => n.path)).size).toBe(count);
      expect(index.calls.length).toBeGreaterThan(1);
    }
  });

  it('applies pinning to the whole list: an old pinned note beyond row 100 comes first', async () => {
    const rows = makeRows(250);
    const { service } = makeService(rows);
    // The oldest note is far beyond the first 100 rows when sorted newest first
    const oldest = rows[0]!.path;
    const pinRes = await service.setPinned(vaultRoot, oldest, true);
    expect(pinRes.ok).toBe(true);

    const res = await service.listNotes(vaultRoot, { sortBy: 'modified' });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value).toHaveLength(250);
    expect(res.value[0]?.path).toBe(oldest);
    expect(res.value[0]?.pinned).toBe(true);
  });

  it('sorts the whole list by title, not just each page of 100', async () => {
    const { service } = makeService(makeRows(300));

    const res = await service.listNotes(vaultRoot, { sortBy: 'title' });

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const titles = res.value.map((n) => n.title);
    expect(titles).toHaveLength(300);
    expect(titles).toEqual(titles.slice().sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'accent' })));
  });

  it('gives a correct total for "all notes" (the renderer counts the returned list)', async () => {
    const { service } = makeService(makeRows(320));

    const res = await service.listNotes(vaultRoot, {});

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.length).toBe(320);
  });
});
