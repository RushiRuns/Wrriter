import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { IndexDb, type NoteRecord } from '../../src/workers/index/db';

/**
 * Regression test for "Selecting a parent tag lists every note in the vault" (index query).
 *
 * The tag counts and the search include child tags (project also counts project/x), but the
 * query behind the note list matched the exact tag only. A tag that exists only through its
 * children showed a count, and then listed nothing.
 */

describe('IndexDb.listNotes with a parent tag', () => {
  const testDir = path.join(process.cwd(), 'tests', 'temp-tag-list-children');
  const dbFile = path.join(testDir, 'vault.sqlite');
  let db: IndexDb;

  const note = (p: string, mtime: number, title = p.replace('.md', ''), created: string | null = null): NoteRecord => ({
    path: p,
    title,
    folder: '',
    mtime_ms: mtime,
    size: 10,
    created,
    status: null,
    preview: '',
    cover_path: null,
    has_frontmatter: 1
  });

  beforeEach(() => {
    fs.rmSync(testDir, { recursive: true, force: true });
    fs.mkdirSync(testDir, { recursive: true });
    db = new IndexDb(dbFile);
    db.upsertNote(note('child-only.md', 300, 'Child only', '2024-03-01'), ['project/x'], [], '');
    db.upsertNote(note('two-children.md', 200, 'Two children', '2024-02-01'), ['project/x', 'project/y'], [], '');
    db.upsertNote(note('exact.md', 100, 'Exact', '2024-01-01'), ['project'], [], '');
    db.upsertNote(note('other.md', 400, 'Other', '2024-04-01'), ['personal'], [], '');
    db.upsertNote(note('lookalike.md', 500, 'Lookalike', '2024-05-01'), ['projectile'], [], '');
  });

  afterEach(() => {
    db.close();
    fs.rmSync(testDir, { recursive: true, force: true });
  });

  const paths = (rows: NoteRecord[]) => rows.map((r) => r.path);

  it('lists notes tagged with a child of the tag, for every sort order', () => {
    expect(paths(db.listNotes({ tag: 'project', sortBy: 'modified' }))).toEqual([
      'child-only.md',
      'two-children.md',
      'exact.md'
    ]);
    expect(paths(db.listNotes({ tag: 'project', sortBy: 'created' }))).toEqual([
      'child-only.md',
      'two-children.md',
      'exact.md'
    ]);
    expect(paths(db.listNotes({ tag: 'project', sortBy: 'title' }))).toEqual([
      'child-only.md',
      'exact.md',
      'two-children.md'
    ]);
  });

  it('lists a note once even when it has several child tags', () => {
    const rows = paths(db.listNotes({ tag: 'project' }));
    expect(rows.filter((p) => p === 'two-children.md')).toHaveLength(1);
  });

  it('does not match a tag that only starts with the same letters', () => {
    expect(paths(db.listNotes({ tag: 'project' }))).not.toContain('lookalike.md');
  });

  it('is not case sensitive, and a child tag still matches exactly', () => {
    expect(paths(db.listNotes({ tag: 'PROJECT' }))).toHaveLength(3);
    expect(paths(db.listNotes({ tag: 'project/x' }))).toEqual(['child-only.md', 'two-children.md']);
  });

  it('continues after a row (paging) without losing or repeating notes', () => {
    const first = db.listNotes({ tag: 'project', sortBy: 'modified', limit: 2 });
    expect(paths(first)).toEqual(['child-only.md', 'two-children.md']);

    const last = first[first.length - 1]!;
    const second = db.listNotes({
      tag: 'project',
      sortBy: 'modified',
      limit: 2,
      after: { path: last.path, sortVal: last.mtime_ms }
    });
    expect(paths(second)).toEqual(['exact.md']);
  });
});
