import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import Database from 'better-sqlite3';
import { IndexDb, INDEX_SCHEMA_VERSION } from '../../src/workers/index/db';
import { TitleList } from '../../src/workers/index/titles';
import { Indexer } from '../../src/workers/index/indexer';
import { backlinkLookup } from '../../src/renderer/editor/backlinks';

/**
 * Regression tests for the part of "Backlinks list: stale, title-based, and unindexed markdown
 * links" about the lookup. Backlinks were found by the note's first-line title, but links are
 * written with the file name, so a duplicate ("Note 2", whose first line still says "Note") showed
 * the original's links and missed its own.
 */

describe('Backlinks are found by file name or path, not by title', () => {
  const root = path.join(process.cwd(), 'tests', 'temp-backlinks-vault');
  const dbFile = path.join(root, '.index.sqlite');
  let db: IndexDb;

  beforeEach(async () => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(path.join(root, 'Work'), { recursive: true });
    fs.writeFileSync(path.join(root, 'Work', 'Note.md'), '# Note\n\nThe original.');
    // Duplicate: the file name changed, the first line did not
    fs.writeFileSync(path.join(root, 'Work', 'Note 2.md'), '# Note\n\nThe copy.');
    fs.writeFileSync(
      path.join(root, 'Work', 'Ref.md'),
      '# Ref\n\nSee [[Note 2]] here.\nAlso [[Note]] there.\nAnd [by md link](Note%202.md) and [up](../Top.md).\n'
    );
    fs.writeFileSync(path.join(root, 'Top.md'), '# Top\n\nThe top note.');

    db = new IndexDb(dbFile);
    await new Indexer(root, db, new TitleList(), { batchSize: 10, concurrency: 2 }).scanAndIndex('');
  });

  afterEach(() => {
    db.close();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const linesFor = (notePath: string): string[] => {
    const { target, altTarget } = backlinkLookup(notePath);
    return db
      .getBacklinks(target, altTarget)
      .map((b) => b.lineText)
      .sort();
  };

  it('looks a note up by its file name and its path', () => {
    expect(backlinkLookup('Work/Note 2.md')).toEqual({ target: 'Note 2', altTarget: 'Work/Note 2' });
    expect(backlinkLookup('Top.md')).toEqual({ target: 'Top', altTarget: 'Top' });
    expect(backlinkLookup('A/B/Deep Note.MD')).toEqual({ target: 'Deep Note', altTarget: 'A/B/Deep Note' });
  });

  it('a duplicate shows the links to its own file name', () => {
    const lines = linesFor('Work/Note 2.md');

    expect(lines).toContain('See [[Note 2]] here.');
  });

  it('a duplicate does not show the links that belong to the original', () => {
    const lines = linesFor('Work/Note 2.md');

    expect(lines).not.toContain('Also [[Note]] there.');
  });

  it('the original keeps its own links', () => {
    expect(linesFor('Work/Note.md')).toEqual(['Also [[Note]] there.']);
  });

  it('shows a markdown link as a backlink, for a link in the same folder and one that goes up', () => {
    const lines = linesFor('Work/Note 2.md');
    expect(lines).toContain('And [by md link](Note%202.md) and [up](../Top.md).');

    expect(linesFor('Top.md')).toEqual(['And [by md link](Note%202.md) and [up](../Top.md).']);
  });
});

describe('The index is rebuilt so existing notes get their markdown links', () => {
  const root = path.join(process.cwd(), 'tests', 'temp-backlinks-version');
  const dbFile = path.join(root, '.index.sqlite');

  beforeEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
    fs.mkdirSync(root, { recursive: true });
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('is a newer version than the one that did not store markdown links', () => {
    expect(Number(INDEX_SCHEMA_VERSION)).toBeGreaterThan(3);
  });

  it('deletes and rebuilds an index saved by the previous version', () => {
    const old = new Database(dbFile);
    old.exec(`
      CREATE TABLE index_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO index_meta (key, value) VALUES ('version', '3');
      CREATE TABLE dummy (x INTEGER);
    `);
    old.close();

    const db = new IndexDb(dbFile);
    try {
      expect(db.totalNotes()).toBe(0);
      const check = db.getBacklinks('Anything');
      expect(check).toEqual([]);
    } finally {
      db.close();
    }
    const reopened = new Database(dbFile, { readonly: true });
    const tables = reopened.prepare("SELECT name FROM sqlite_master WHERE name = 'dummy'").all();
    reopened.close();
    expect(tables).toEqual([]);
  });
});
