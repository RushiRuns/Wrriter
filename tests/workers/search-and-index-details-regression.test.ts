import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { IndexDb, INDEX_SCHEMA_VERSION, type NoteRecord } from '../../src/workers/index/db';
import { Indexer } from '../../src/workers/index/indexer';
import { TitleList } from '../../src/workers/index/titles';
import { matchQuickSwitcher } from '../../src/shared/domain/quick-switcher';
import { buildTagTree, rollUpTagCounts } from '../../src/shared/domain/tags';
import { folderOnScreen } from '../../src/main/services/first-index-folder';

/**
 * Regression tests for "Search view and index details": snippets only for the rows on screen,
 * title-first ordering by every word, folder: not case sensitive, the folder on screen indexed first,
 * the index giving way to waiting requests, a big Syncthing burst, the same tag counts for every
 * parent, the index version in SCHEMA.md, and search and the switcher timed on 50,000 notes.
 */

let tmp: string;
let db: IndexDb;

beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-search-details-'));
  db = new IndexDb(path.join(tmp, 'index.sqlite'));
});
afterEach(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const note = (p: string, title: string, mtime: number, extra: Partial<NoteRecord> = {}): NoteRecord => ({
  path: p,
  title,
  folder: p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '',
  mtime_ms: mtime,
  size: 100,
  created: null,
  status: null,
  preview: 'preview',
  cover_path: null,
  has_frontmatter: 0,
  ...extra
});

// ---------------------------------------------------------------------------------------------
// Search details
// ---------------------------------------------------------------------------------------------

describe('Snippets are built for the rows asked for, not for every row', () => {
  beforeEach(() => {
    for (let i = 0; i < 30; i++) {
      db.upsertNote(note(`N${i}.md`, `Note ${i}`, 1000 + i), [], [], `the harvest moon rose over field ${i}`);
    }
  });

  it('a search without snippets returns the rows and no snippet text', () => {
    const rows = db.search({ query: 'harvest', limit: 100, withSnippets: false });
    expect(rows).toHaveLength(30);
    expect(rows.every((r) => r.snippet === '')).toBe(true);
  });

  it('a search keeps building snippets when nobody says otherwise', () => {
    const rows = db.search('harvest', 5);
    expect(rows[0]!.snippet).toContain('<mark>');
  });

  it('getSnippets builds them only for the rows asked for', () => {
    const snippets = db.getSnippets('harvest', ['N3.md', 'N7.md']);
    expect(snippets.map((s) => s.path).sort()).toEqual(['N3.md', 'N7.md']);
    expect(snippets.every((s) => s.snippet.includes('<mark>harvest</mark>'))).toBe(true);
  });

  it('gives nothing for a query with no words, or no rows', () => {
    expect(db.getSnippets('tag:work', ['N1.md'])).toEqual([]);
    expect(db.getSnippets('harvest', [])).toEqual([]);
  });

  it('uses only the words of the query, not its filters', () => {
    const snippets = db.getSnippets('tag:anything harvest', ['N1.md']);
    expect(snippets).toHaveLength(1);
  });
});

describe('Title matches come first by every word of the query', () => {
  it('a title with all the words comes before a title with some, and both before a text-only match', () => {
    // The newest note has no word in its title, the oldest has both: the old order put the newest first
    db.upsertNote(note('Gamma.md', 'Gamma notes', 3000), [], [], 'alpha beta body text');
    db.upsertNote(note('Beta.md', 'Beta list', 2000), [], [], 'alpha beta body text');
    db.upsertNote(note('Plan.md', 'Alpha Beta plan', 1000), [], [], 'alpha beta body text');

    const order = db.search('alpha beta', 10).map((r) => r.path);

    expect(order).toEqual(['Plan.md', 'Beta.md', 'Gamma.md']);
  });

  it('is not fooled by percent and underscore in the query', () => {
    db.upsertNote(note('A.md', 'Rate 100% done', 1000), [], [], 'rate 100% done and more');
    db.upsertNote(note('B.md', 'Other', 2000), [], [], 'rate 100% done and more');
    const order = db.search('100%', 10).map((r) => r.path);
    expect(order[0]).toBe('A.md');
  });

  it('keeps the newest first within the same kind of match', () => {
    db.upsertNote(note('Old.md', 'Alpha old', 1000), [], [], 'alpha text');
    db.upsertNote(note('New.md', 'Alpha new', 2000), [], [], 'alpha text');
    expect(db.search('alpha', 10).map((r) => r.path)).toEqual(['New.md', 'Old.md']);
  });
});

describe('folder: is not case sensitive, like tag: and status:', () => {
  it('finds a folder whatever the case of the filter', () => {
    db.upsertNote(note('Work/A.md', 'A', 1000), [], [], 'quarterly review');
    db.upsertNote(note('Work/Sub/B.md', 'B', 2000), [], [], 'quarterly review');
    db.upsertNote(note('Home/C.md', 'C', 3000), [], [], 'quarterly review');

    for (const filter of ['folder:work', 'folder:WORK', 'folder:Work']) {
      const withText = db.search(`${filter} quarterly`, 10).map((r) => r.path).sort();
      expect(withText, filter).toEqual(['Work/A.md', 'Work/Sub/B.md']);
      const filterOnly = db.search(filter, 10).map((r) => r.path).sort();
      expect(filterOnly, filter).toEqual(['Work/A.md', 'Work/Sub/B.md']);
    }
  });
});

// ---------------------------------------------------------------------------------------------
// The first index
// ---------------------------------------------------------------------------------------------

describe('The first index', () => {
  it('works out the folder on screen from the note that was open', () => {
    expect(folderOnScreen({ activeTabPath: 'Projects/Alpha/Plan.md' })).toBe('Projects/Alpha');
    expect(folderOnScreen({ activeTabPath: 'Projects\\Plan.md' })).toBe('Projects');
    expect(folderOnScreen({ activeTabPath: 'Root note.md' })).toBe('');
    expect(folderOnScreen({ activeTabPath: null })).toBe('');
    expect(folderOnScreen(null)).toBe('');
  });

  it('indexes the folder on screen first', async () => {
    const root = path.join(tmp, 'vault');
    for (const folder of ['A', 'B', 'C']) {
      fs.mkdirSync(path.join(root, folder), { recursive: true });
      for (let i = 0; i < 12; i++) fs.writeFileSync(path.join(root, folder, `n${i}.md`), `# ${folder}${i}\n\ntext\n`);
    }
    const order: string[] = [];
    const original = db.upsertNote.bind(db);
    vi.spyOn(db, 'upsertNote').mockImplementation((record, ...rest) => {
      order.push(record.path);
      return original(record, ...rest);
    });

    await new Indexer(root, db, new TitleList(), { batchSize: 4, concurrency: 2 }).scanAndIndex('B');

    expect(order).toHaveLength(36);
    expect(order.slice(0, 12).every((p) => p.startsWith('B/'))).toBe(true);
  });

  it('gives way to waiting requests while it works (low priority)', async () => {
    const root = path.join(tmp, 'vault');
    fs.mkdirSync(root, { recursive: true });
    for (let i = 0; i < 200; i++) fs.writeFileSync(path.join(root, `n${i}.md`), `# N${i}\n`);

    // Reading is made instant, so nothing but the indexer's own yielding lets other work run
    const realRead = fs.promises.readFile.bind(fs.promises);
    vi.spyOn(fs.promises, 'readFile').mockImplementation(((file: any, ...args: any[]) =>
      String(file).endsWith('.md') ? Promise.resolve('# T\n') : (realRead as any)(file, ...args)) as any);

    let indexedWhenRequestRan = -1;
    setImmediate(() => {
      indexedWhenRequestRan = db.totalNotes();
    });
    await new Indexer(root, db, new TitleList(), { batchSize: 50, concurrency: 8 }).scanAndIndex('');

    expect(indexedWhenRequestRan).toBeGreaterThanOrEqual(0);
    expect(indexedWhenRequestRan).toBeLessThan(200); // it ran before the whole vault was indexed
    vi.restoreAllMocks();
  });
});

describe('A Syncthing burst of thousands of files', () => {
  it('3,000 changes arriving in pieces are indexed in one go, and requests can run meanwhile', async () => {
    const root = path.join(tmp, 'vault');
    fs.mkdirSync(path.join(root, 'sync'), { recursive: true });
    const paths: string[] = [];
    for (let i = 0; i < 3000; i++) {
      const rel = `sync/n${i}.md`;
      fs.writeFileSync(path.join(root, rel), `# Synced ${i}\n\nbody ${i}\n`);
      paths.push(rel);
    }
    const indexer = new Indexer(root, db, new TitleList(), { batchSize: 500, concurrency: 8 });
    const indexFiles = vi.spyOn(indexer, 'indexFiles');

    // The watcher reports them in pieces of 100, as they arrive
    for (let i = 0; i < paths.length; i += 100) indexer.queueBatchUpdates(paths.slice(i, i + 100));

    let requestRanAt = -1;
    await new Promise((resolve) => setTimeout(resolve, 150)); // the batch window (100 ms) has passed: indexing starts
    setImmediate(() => {
      requestRanAt = db.totalNotes();
    });
    const deadline = Date.now() + 60_000;
    while (db.totalNotes() < 3000 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));

    expect(db.totalNotes()).toBe(3000);
    expect(indexFiles).toHaveBeenCalledTimes(1); // one pass for the whole burst, not one per piece
    expect(requestRanAt).toBeLessThan(3000); // a request got in before the burst was done
  }, 90_000);
});

// ---------------------------------------------------------------------------------------------
// Tag counts
// ---------------------------------------------------------------------------------------------

describe('Tag counts are the same kind of number for every tag', () => {
  const rows = [
    { note: 'n1.md', tag: 'work' },
    { note: 'n1.md', tag: 'work/a' },
    { note: 'n2.md', tag: 'work/a' },
    { note: 'n3.md', tag: 'work/b' },
    { note: 'n4.md', tag: 'other' },
    { note: 'n5.md', tag: 'proj/x' },
    { note: 'n6.md', tag: 'proj/y' }
  ];

  it('rolls up the different notes under a tag, a note counted once', () => {
    const byTag = new Map(rollUpTagCounts(rows).map((r) => [r.tag, r]));
    expect(byTag.get('work')).toMatchObject({ count: 1, total: 3 }); // n1 has work and work/a: once
    expect(byTag.get('work/a')).toMatchObject({ count: 2, total: 2 });
    expect(byTag.get('work/b')).toMatchObject({ count: 1, total: 1 });
    expect(byTag.get('other')).toMatchObject({ count: 1, total: 1 });
  });

  it('a parent with no notes of its own has a total too', () => {
    const byTag = new Map(rollUpTagCounts(rows).map((r) => [r.tag, r]));
    expect(byTag.get('proj')).toMatchObject({ count: 0, total: 2 });
  });

  it('the index gives the same numbers', () => {
    db.upsertNote(note('n1.md', 'n1', 1), ['work', 'work/a'], [], 'x');
    db.upsertNote(note('n2.md', 'n2', 2), ['work/a'], [], 'x');
    db.upsertNote(note('n3.md', 'n3', 3), ['work/b'], [], 'x');
    const byTag = new Map(db.getTagCounts().map((r) => [r.tag, r]));
    expect(byTag.get('work')).toMatchObject({ count: 1, total: 3 });
    expect(byTag.get('work/a')).toMatchObject({ count: 2, total: 2 });
  });

  it('the tag tree shows the total for a parent with notes of its own and one without', () => {
    const tree = buildTagTree(rollUpTagCounts(rows));
    const work = tree.find((n) => n.name === 'work')!;
    const proj = tree.find((n) => n.name === 'proj')!;
    expect(work.totalCount).toBe(3); // the old sum was 1 + 2 + 1 = 4
    expect(proj.totalCount).toBe(2);
  });

  it('the Tags list shows that total', async () => {
    const source = fs.readFileSync(path.join(__dirname, '../../src/renderer/components/TagTree.tsx'), 'utf-8');
    expect(source).toMatch(/const displayCount = node\.totalCount;/);
    expect(source).not.toMatch(/node\.count > 0 \? node\.count : node\.totalCount/);
  });
});

// ---------------------------------------------------------------------------------------------
// The index version
// ---------------------------------------------------------------------------------------------

describe('The index version', () => {
  it('SCHEMA.md names the version the code is at', () => {
    const schema = fs.readFileSync(path.join(__dirname, '../../SCHEMA.md'), 'utf-8');
    const row = schema.split(/\r?\n/).find((l) => l.startsWith('| Search index |'))!;
    expect(row.split('|')[2]!.trim()).toBe(INDEX_SCHEMA_VERSION);
  });
});

// ---------------------------------------------------------------------------------------------
// Search and the switcher on 50,000 notes
// ---------------------------------------------------------------------------------------------

describe('Search and the quick switcher on 50,000 notes', () => {
  const COUNT = 50_000;
  const words = ['harvest', 'moon', 'ledger', 'garden', 'planning', 'budget', 'travel', 'recipe', 'sprint', 'review'];

  // Built once for both tests (about half a minute)
  let big: IndexDb;
  let bigDir: string;
  beforeAll(() => {
    bigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-50k-'));
    big = new IndexDb(path.join(bigDir, 'index.sqlite'));
    big.runInTransaction(() => {
      for (let i = 0; i < COUNT; i++) {
        const folder = `F${i % 40}`;
        const w1 = words[i % words.length]!;
        const w2 = words[(i * 7 + 3) % words.length]!;
        big.upsertNote(
          note(`${folder}/note-${i}.md`, `${w1} ${w2} note ${i}`, 1_000_000 + i, { status: i % 5 === 0 ? 'active' : null }),
          i % 3 === 0 ? ['work', `work/${w1}`] : ['misc'],
          [],
          `${w1} ${w2} body text number ${i} with some more words to make the row realistic`
        );
      }
    });
  }, 240_000);
  afterAll(() => {
    big.close();
    fs.rmSync(bigDir, { recursive: true, force: true });
  });

  const time = (fn: () => unknown, runs = 5): number => {
    fn(); // first run warms the statement cache
    const samples: number[] = [];
    for (let i = 0; i < runs; i++) {
      const start = performance.now();
      fn();
      samples.push(performance.now() - start);
    }
    return Math.max(...samples);
  };

  it('first search results come back in under 200 ms, without snippets, then snippets for 20 rows', () => {
    expect(big.totalNotes()).toBe(COUNT);
    const worst = Math.max(
      time(() => big.search({ query: 'harvest', limit: 100, withSnippets: false })), // a word in 1 note out of 10
      time(() => big.search({ query: 'harvest moon', limit: 100, withSnippets: false })),
      time(() => big.search({ query: 'folder:f7 tag:work ledger', limit: 100, withSnippets: false })),
      time(() => big.search({ query: 'note-4999', limit: 100, withSnippets: false }))
    );
    console.log(`search on ${COUNT} notes, slowest of the queries: ${Math.round(worst)} ms`);
    expect(worst).toBeLessThan(200);

    const rows = big.search({ query: 'harvest', limit: 100, withSnippets: false });
    const snippetsMs = time(() => big.getSnippets('harvest', rows.slice(0, 20).map((r) => r.path)));
    console.log(`snippets for 20 rows: ${Math.round(snippetsMs)} ms`);
    expect(snippetsMs).toBeLessThan(100);
  });

  it('quick switcher results come back in under 30 ms from the title list the index keeps', () => {
    const titles = new TitleList();
    for (const row of big.listNotes({ limit: COUNT })) {
      titles.set({ path: row.path, title: row.title, mtime_ms: row.mtime_ms });
    }
    expect(titles.size()).toBe(COUNT);

    const worst = Math.max(
      time(() => matchQuickSwitcher(titles.getAll(), 'harvest note 4', 30)),
      time(() => matchQuickSwitcher(titles.getAll(), 'ledger', 30)),
      time(() => matchQuickSwitcher(titles.getAll(), '', 30))
    );
    console.log(`quick switcher on ${COUNT} titles from the index: ${Math.round(worst)} ms`);
    expect(worst).toBeLessThan(30);
  });
});
