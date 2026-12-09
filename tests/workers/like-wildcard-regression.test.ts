import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { IndexDb, type NoteRecord } from '../../src/workers/index/db';

/**
 * Bug 65: "_" and "%" in a tag or folder name were read as wildcards, so the filter for "a_b" also
 * listed what was under "aXb".
 */

let tmp: string;
let db: IndexDb;

const note = (p: string, tags: string[]): void => {
  const record: NoteRecord = {
    path: p,
    title: p,
    folder: p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '',
    mtime_ms: 1,
    size: 1,
    created: null,
    status: null,
    preview: '',
    cover_path: null,
    has_frontmatter: 0
  } as NoteRecord;
  db.upsertNote(record, tags, [], 'word');
};

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-like-'));
  db = new IndexDb(path.join(tmp, 'index.sqlite'));
  note('a_b/in.md', ['a_b']);
  note('a_b/deep/under.md', ['a_b/child']);
  note('aXb/deep/other.md', ['aXb/child']);
  note('100%/p/one.md', ['100%']);
  note('100x/p/two.md', ['100x/child']);
});
afterEach(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const found = (rows: readonly { path: string }[]) => rows.map((r) => r.path).sort();

describe('A "_" or "%" in a name stands only for itself', () => {
  const wanted = ['a_b/deep/under.md', 'a_b/in.md'];

  it('in the tag filter, its paths and its count', () => {
    expect(db.getNotePathsWithTag('a_b').sort()).toEqual(wanted);
    expect(db.getTagNotesCount('a_b')).toBe(2);
    expect(db.getNotePathsWithTag('100%')).toEqual(['100%/p/one.md']);
  });

  it.each(['modified', 'created', 'title'] as const)('in the list of a tag, sorted by %s', (sortBy) => {
    expect(found(db.listNotes({ tag: 'a_b', sortBy, limit: 50 }))).toEqual(wanted);
  });

  it('in search by tag and by folder, with and without a word', () => {
    for (const query of ['tag:a_b', 'word tag:a_b', 'folder:a_b', 'word folder:a_b']) {
      expect(found(db.search(query, 50)), query).toEqual(wanted);
    }
  });

  it('in the notes of a folder', () => {
    expect(db.getNotePathsInFolder('a_b').sort()).toEqual(wanted);
    expect(db.getNotePathsInFolder('100%')).toEqual(['100%/p/one.md']);
  });
});
