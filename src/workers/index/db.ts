import Database, { type Database as DatabaseType, type Statement } from 'better-sqlite3';
import * as fs from 'fs';
import * as path from 'path';
import { parseSearchQuery } from '../../shared/domain/search-filters';
import { ftsEscape } from './fts';
import { cleanTag, isValidTag, splitTagSegments, type RolledUpTagCount } from '../../shared/domain/tags';

// Version 4: markdown links to notes, [text](Note.md), are stored with the links.
// Version 5: the full-text row of a note has the same row number as the note, so a note is replaced
// in the full-text table by that number. Before, it was found by its path in a column that has no
// index, which read the whole table for every note written: indexing a vault took time that grew with
// the square of the number of notes (minutes for 50,000).
// An index saved by an older version is deleted and rebuilt, so notes already in a vault get the new layout.
export const INDEX_SCHEMA_VERSION = '8';

export interface NoteRecord {
  readonly path: string;
  readonly title: string;
  readonly folder: string;
  readonly mtime_ms: number;
  readonly size: number;
  readonly created: string | null;
  readonly status: string | null;
  readonly preview: string;
  readonly cover_path: string | null;
  readonly has_frontmatter: number;
}

export interface BacklinkRecord {
  readonly sourcePath: string;
  readonly sourceTitle: string;
  readonly targetName: string;
  readonly lineText: string;
  readonly modified: number;
}

export interface SearchResultItem {
  readonly path: string;
  readonly title: string;
  readonly folder: string;
  readonly mtime_ms: number;
  readonly preview: string;
  readonly snippet: string;
  readonly rank: number;
}

export interface FolderCountItem {
  readonly folder: string;
  readonly count: number;
}

export interface FileStatItem {
  readonly path: string;
  readonly mtime_ms: number;
  readonly size: number;
}

export interface KeysetCursor {
  readonly path: string;
  readonly sortVal: string | number;
}

export interface SnippetItem {
  readonly path: string;
  readonly snippet: string;
}

export interface IndexSearchOptions {
  /**
   * Build the highlighted snippet of every returned row (default). The window turns this off and asks
   * for the snippets of the rows on screen with getSnippets, because building them for up to 100
   * rows is work nobody sees.
   */
  readonly withSnippets?: boolean;
  readonly query?: string;
  readonly textQuery?: string;
  readonly tags?: readonly string[];
  readonly statuses?: readonly string[];
  readonly folders?: readonly string[];
  readonly limit?: number;
}

/** A value for LIKE ... ESCAPE '\' in which % and _ stand only for themselves */
function likeLiteral(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

export class IndexDb {
  private db: DatabaseType;
  private readonly dbPath: string;
  private readonly dynamicStmtCache = new Map<string, Statement>();

  // Prepared statements
  private stmtInsertNote!: Statement;
  private stmtDeleteNote!: Statement;
  private stmtGetNote!: Statement;
  private stmtGetAllStats!: Statement;
  private stmtGetFolderCounts!: Statement;

  private stmtInsertTag!: Statement;
  private stmtDeleteTags!: Statement;
  private stmtInsertLink!: Statement;
  private stmtDeleteLinks!: Statement;
  private stmtGetBacklinks!: Statement;

  private stmtInsertAttachment!: Statement;
  private stmtDeleteAttachments!: Statement;
  private stmtGetNoteAttachments!: Statement;

  private stmtGetStatuses!: Statement;
  private stmtGetTags!: Statement;
  private stmtGetTagCounts!: Statement;
  private stmtGetNotePathsWithTag!: Statement;
  private stmtGetTagNotesCount!: Statement;

  private stmtInsertFts!: Statement;
  private stmtDeleteFts!: Statement;
  private stmtNoteRowid!: Statement;
  private stmtSearchFts!: Statement;

  // Keyset queries for note listing
  private stmtListNotesByMtime!: Statement;
  private stmtListNotesByMtimeFolder!: Statement;
  private stmtListNotesByMtimeTag!: Statement;
  private stmtListNotesByCreated!: Statement;
  private stmtListNotesByCreatedFolder!: Statement;
  private stmtListNotesByCreatedTag!: Statement;
  private stmtListNotesByTitle!: Statement;
  private stmtListNotesByTitleFolder!: Statement;
  private stmtListNotesByTitleTag!: Statement;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    this.db = this.openAndInitialize();
  }

  /**
   * Opens the SQLite database, validating integrity and format version.
   * If missing, damaged, or of an older version, deletes and rebuilds cleanly (ADR-W15, SCHEMA.md).
   */
  private openAndInitialize(): DatabaseType {
    if (this.dbPath !== ':memory:') {
      const dir = path.dirname(this.dbPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
    }

    try {
      const db = new Database(this.dbPath);
      if (!this.validateDatabase(db)) {
        db.close();
        this.destroyDatabaseFiles();
        const freshDb = new Database(this.dbPath);
        this.setupPragmas(freshDb);
        this.createSchema(freshDb);
        this.prepareStatements(freshDb);
        return freshDb;
      }

      this.setupPragmas(db);
      this.createSchema(db);
      this.prepareStatements(db);
      return db;
    } catch {
      this.destroyDatabaseFiles();
      const freshDb = new Database(this.dbPath);
      this.setupPragmas(freshDb);
      this.createSchema(freshDb);
      this.prepareStatements(freshDb);
      return freshDb;
    }
  }

  /**
   * Deletes the SQLite file and associated WAL/SHM artifacts.
   */
  private destroyDatabaseFiles(): void {
    if (this.dbPath === ':memory:') return;
    try {
      if (fs.existsSync(this.dbPath)) fs.unlinkSync(this.dbPath);
      if (fs.existsSync(`${this.dbPath}-wal`)) fs.unlinkSync(`${this.dbPath}-wal`);
      if (fs.existsSync(`${this.dbPath}-shm`)) fs.unlinkSync(`${this.dbPath}-shm`);
    } catch {
      // Safe skip
    }
  }

  /**
   * Validates DB integrity and schema version.
   */
  private validateDatabase(db: DatabaseType): boolean {
    try {
      const quickCheck = db.pragma('quick_check') as { quick_check: string }[];
      if (!quickCheck || quickCheck[0]?.quick_check !== 'ok') {
        return false;
      }

      // Check version table
      const metaTable = db
        .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='index_meta'")
        .get();
      if (metaTable) {
        const row = db.prepare("SELECT value FROM index_meta WHERE key = 'version'").get() as
          | { value: string }
          | undefined;
        if (row && row.value !== INDEX_SCHEMA_VERSION) {
          return false; // older version -> rebuild
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Configures SQLite pragmas for maximum performance and relaxed durability:
   * WAL mode, NORMAL synchronous, -32000 cache size (-32MB), in-memory temp store, foreign keys.
   */
  private setupPragmas(db: DatabaseType): void {
    db.pragma('journal_mode = WAL');
    db.pragma('synchronous = NORMAL');
    db.pragma('cache_size = -32000');
    db.pragma('temp_store = MEMORY');
    db.pragma('foreign_keys = ON');
  }

  /**
   * Creates the schema tables, virtual tables, and indexes defined in ADR-W15.
   */
  private createSchema(db: DatabaseType): void {
    db.exec(`
      CREATE TABLE IF NOT EXISTS index_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notes (
        path TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        folder TEXT NOT NULL,
        mtime_ms INTEGER NOT NULL,
        size INTEGER NOT NULL,
        created TEXT,
        status TEXT,
        preview TEXT,
        cover_path TEXT,
        has_frontmatter INTEGER DEFAULT 0
      );

      CREATE INDEX IF NOT EXISTS idx_notes_folder ON notes(folder, mtime_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_notes_mtime ON notes(mtime_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_notes_title ON notes(title COLLATE NOCASE);

      CREATE TABLE IF NOT EXISTS note_tags (
        note_path TEXT NOT NULL,
        tag TEXT NOT NULL,
        PRIMARY KEY (note_path, tag),
        FOREIGN KEY (note_path) REFERENCES notes(path) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_tags_tag ON note_tags(tag, note_path);
      CREATE INDEX IF NOT EXISTS idx_tags_nocase ON note_tags(tag COLLATE NOCASE, note_path);

      CREATE TABLE IF NOT EXISTS note_links (
        source_path TEXT NOT NULL,
        target_name TEXT NOT NULL,
        line_text TEXT NOT NULL DEFAULT '',
        PRIMARY KEY (source_path, target_name, line_text),
        FOREIGN KEY (source_path) REFERENCES notes(path) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_links_target ON note_links(target_name COLLATE NOCASE);

      CREATE TABLE IF NOT EXISTS note_attachments (
        note_path TEXT NOT NULL,
        attachment_path TEXT NOT NULL,
        PRIMARY KEY (note_path, attachment_path),
        FOREIGN KEY (note_path) REFERENCES notes(path) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_attachments_path ON note_attachments(attachment_path COLLATE NOCASE);

      CREATE VIRTUAL TABLE IF NOT EXISTS fts_notes USING fts5(
        path UNINDEXED,
        title,
        body,
        prefix='2 3 4',
        tokenize='unicode61 remove_diacritics 2'
      );
    `);

    // Ensure version record exists
    db.prepare("INSERT OR REPLACE INTO index_meta (key, value) VALUES ('version', ?)").run(
      INDEX_SCHEMA_VERSION
    );
  }

  /**
   * Prepares all parameterized statements.
   */
  private prepareStatements(db: DatabaseType): void {
    this.stmtInsertNote = db.prepare(`
      INSERT OR REPLACE INTO notes (
        path, title, folder, mtime_ms, size, created, status, preview, cover_path, has_frontmatter
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    this.stmtDeleteNote = db.prepare(`DELETE FROM notes WHERE path = ?`);
    this.stmtGetNote = db.prepare(`SELECT * FROM notes WHERE path = ?`);
    this.stmtGetAllStats = db.prepare(`SELECT path, mtime_ms, size FROM notes`);
    this.stmtGetFolderCounts = db.prepare(`SELECT folder, COUNT(*) as count FROM notes GROUP BY folder`);

    this.stmtInsertTag = db.prepare(`INSERT OR REPLACE INTO note_tags (note_path, tag) VALUES (?, ?)`);
    this.stmtDeleteTags = db.prepare(`DELETE FROM note_tags WHERE note_path = ?`);

    this.stmtInsertLink = db.prepare(`INSERT OR REPLACE INTO note_links (source_path, target_name, line_text) VALUES (?, ?, ?)`);
    this.stmtDeleteLinks = db.prepare(`DELETE FROM note_links WHERE source_path = ?`);
    this.stmtInsertAttachment = db.prepare(`INSERT OR REPLACE INTO note_attachments (note_path, attachment_path) VALUES (?, ?)`);
    this.stmtDeleteAttachments = db.prepare(`DELETE FROM note_attachments WHERE note_path = ?`);
    this.stmtGetNoteAttachments = db.prepare(`SELECT attachment_path FROM note_attachments WHERE note_path = ?`);
    this.stmtGetBacklinks = db.prepare(`
      SELECT
        nl.source_path as sourcePath,
        n.title as sourceTitle,
        nl.target_name as targetName,
        nl.line_text as lineText,
        n.mtime_ms as modified
      FROM note_links nl
      JOIN notes n ON nl.source_path = n.path
      WHERE nl.target_name = ? COLLATE NOCASE
         OR nl.target_name = ? COLLATE NOCASE
      ORDER BY n.mtime_ms DESC
    `);

    this.stmtGetStatuses = db.prepare(`
      SELECT DISTINCT status FROM notes
      WHERE status IS NOT NULL AND status != ''
      ORDER BY status COLLATE NOCASE ASC
    `);
    this.stmtGetTags = db.prepare(`
      SELECT DISTINCT tag FROM note_tags
      ORDER BY tag COLLATE NOCASE ASC
    `);
    this.stmtGetTagCounts = db.prepare(`
      SELECT tag, COUNT(DISTINCT note_path) as count
      FROM note_tags
      GROUP BY tag COLLATE NOCASE
      ORDER BY tag COLLATE NOCASE ASC
    `);
    this.stmtGetNotePathsWithTag = db.prepare(`
      SELECT DISTINCT note_path FROM note_tags
      WHERE tag = ? COLLATE NOCASE OR tag LIKE (? || '/%') ESCAPE '\\'
      ORDER BY note_path ASC
    `);
    this.stmtGetTagNotesCount = db.prepare(`
      SELECT COUNT(DISTINCT note_path) as count FROM note_tags
      WHERE tag = ? COLLATE NOCASE OR tag LIKE (? || '/%') ESCAPE '\\'
    `);

    // The full-text row of a note has the row number of the note, so it is found without a scan
    this.stmtInsertFts = db.prepare(`INSERT INTO fts_notes (rowid, path, title, body) VALUES (?, ?, ?, ?)`);
    this.stmtDeleteFts = db.prepare(`DELETE FROM fts_notes WHERE rowid = ?`);
    this.stmtNoteRowid = db.prepare(`SELECT rowid FROM notes WHERE path = ?`);

    this.stmtSearchFts = db.prepare(`
      SELECT
        n.path,
        n.title,
        n.folder,
        n.mtime_ms,
        n.preview,
        snippet(fts_notes, 2, '<b>', '</b>', '...', 10) as snippet,
        rank
      FROM fts_notes
      JOIN notes n ON fts_notes.path = n.path
      WHERE fts_notes MATCH ?
      ORDER BY rank
      LIMIT ?
    `);

    // Keyset pagination statements ("continue after this row", never OFFSET)
    // Modified:
    this.stmtListNotesByMtime = db.prepare(`
      SELECT * FROM notes
      WHERE (? IS NULL OR mtime_ms < ? OR (mtime_ms = ? AND path > ?))
      ORDER BY mtime_ms DESC, path ASC
      LIMIT ?
    `);
    this.stmtListNotesByMtimeFolder = db.prepare(`
      SELECT * FROM notes
      WHERE folder = ?
        AND (? IS NULL OR mtime_ms < ? OR (mtime_ms = ? AND path > ?))
      ORDER BY mtime_ms DESC, path ASC
      LIMIT ?
    `);
    // Tag lists match the tag and its children (project also lists project/x), like the tag
    // counts and the search do. EXISTS keeps a note with several child tags to a single row.
    this.stmtListNotesByMtimeTag = db.prepare(`
      SELECT n.* FROM notes n
      WHERE EXISTS (
          SELECT 1 FROM note_tags nt
          WHERE nt.note_path = n.path
            AND (nt.tag = ? COLLATE NOCASE OR nt.tag LIKE (? || '/%') ESCAPE '\\')
        )
        AND (? IS NULL OR n.mtime_ms < ? OR (n.mtime_ms = ? AND n.path > ?))
      ORDER BY n.mtime_ms DESC, n.path ASC
      LIMIT ?
    `);

    // Created:
    this.stmtListNotesByCreated = db.prepare(`
      SELECT * FROM notes
      WHERE (? IS NULL OR created < ? OR (created = ? AND path > ?))
      ORDER BY created DESC, path ASC
      LIMIT ?
    `);
    this.stmtListNotesByCreatedFolder = db.prepare(`
      SELECT * FROM notes
      WHERE folder = ?
        AND (? IS NULL OR created < ? OR (created = ? AND path > ?))
      ORDER BY created DESC, path ASC
      LIMIT ?
    `);
    this.stmtListNotesByCreatedTag = db.prepare(`
      SELECT n.* FROM notes n
      WHERE EXISTS (
          SELECT 1 FROM note_tags nt
          WHERE nt.note_path = n.path
            AND (nt.tag = ? COLLATE NOCASE OR nt.tag LIKE (? || '/%') ESCAPE '\\')
        )
        AND (? IS NULL OR n.created < ? OR (n.created = ? AND n.path > ?))
      ORDER BY n.created DESC, n.path ASC
      LIMIT ?
    `);

    // Title:
    this.stmtListNotesByTitle = db.prepare(`
      SELECT * FROM notes
      WHERE (? IS NULL OR title COLLATE NOCASE > ? OR (title COLLATE NOCASE = ? AND path > ?))
      ORDER BY title COLLATE NOCASE ASC, path ASC
      LIMIT ?
    `);
    this.stmtListNotesByTitleFolder = db.prepare(`
      SELECT * FROM notes
      WHERE folder = ?
        AND (? IS NULL OR title COLLATE NOCASE > ? OR (title COLLATE NOCASE = ? AND path > ?))
      ORDER BY title COLLATE NOCASE ASC, path ASC
      LIMIT ?
    `);
    this.stmtListNotesByTitleTag = db.prepare(`
      SELECT n.* FROM notes n
      WHERE EXISTS (
          SELECT 1 FROM note_tags nt
          WHERE nt.note_path = n.path
            AND (nt.tag = ? COLLATE NOCASE OR nt.tag LIKE (? || '/%') ESCAPE '\\')
        )
        AND (? IS NULL OR n.title COLLATE NOCASE > ? OR (n.title COLLATE NOCASE = ? AND n.path > ?))
      ORDER BY n.title COLLATE NOCASE ASC, n.path ASC
      LIMIT ?
    `);
  }

  /**
   * Executes a callback within a SQLite transaction.
   */
  runInTransaction<T>(fn: () => T): T {
    const tx = this.db.transaction(fn);
    return tx();
  }

  /**
   * Upserts a note with its tags, links, image attachments, and searchable FTS body.
   */
  upsertNote(
    note: NoteRecord,
    tags: readonly string[],
    links: readonly (string | { target: string; lineText?: string })[],
    bodyForSearch: string,
    attachments?: readonly string[]
  ): void {
    // 0. The full-text row of the note as it was, found by the row number of the note
    const before = this.stmtNoteRowid.get(note.path) as { rowid: number } | undefined;
    if (before) this.stmtDeleteFts.run(before.rowid);

    // 1. Upsert core note
    this.stmtInsertNote.run(
      note.path,
      note.title,
      note.folder,
      note.mtime_ms,
      note.size,
      note.created,
      note.status,
      note.preview,
      note.cover_path,
      note.has_frontmatter
    );

    // 2. Update tags
    this.stmtDeleteTags.run(note.path);
    for (const tag of tags) {
      this.stmtInsertTag.run(note.path, tag);
    }

    // 3. Update links (with line snippet for backlinks)
    this.stmtDeleteLinks.run(note.path);
    for (const item of links) {
      if (typeof item === 'string') {
        this.stmtInsertLink.run(note.path, item, '');
      } else {
        this.stmtInsertLink.run(note.path, item.target, item.lineText ?? '');
      }
    }

    // 4. Update image attachments
    this.stmtDeleteAttachments.run(note.path);
    if (attachments && attachments.length > 0) {
      for (const att of attachments) {
        this.stmtInsertAttachment.run(note.path, att);
      }
    }

    // 5. Update FTS, under the row number the note has now
    const now = this.stmtNoteRowid.get(note.path) as { rowid: number };
    this.stmtInsertFts.run(now.rowid, note.path, note.title, bodyForSearch);
  }

  /**
   * Deletes a note and its corresponding tags, links, attachments, and FTS records.
   */
  deleteNote(path: string): void {
    const row = this.stmtNoteRowid.get(path) as { rowid: number } | undefined;
    if (row) this.stmtDeleteFts.run(row.rowid);
    this.stmtDeleteNote.run(path);
    this.stmtDeleteTags.run(path);
    this.stmtDeleteLinks.run(path);
    this.stmtDeleteAttachments.run(path);
  }

  /**
   * Returns all image attachments referenced by the given deleted note paths that are NOT
   * referenced by any other surviving note in the index.
   */
  getUnreferencedAttachments(deletedNotePaths: readonly string[]): string[] {
    if (deletedNotePaths.length === 0) return [];

    const placeholders = deletedNotePaths.map(() => '?').join(',');
    const stmtAtts = this.db.prepare(
      `SELECT DISTINCT attachment_path FROM note_attachments WHERE note_path IN (${placeholders})`
    );
    const candidateRows = stmtAtts.all(...deletedNotePaths) as { attachment_path: string }[];
    if (candidateRows.length === 0) return [];

    const stmtCheck = this.db.prepare(
      `SELECT 1 FROM note_attachments WHERE attachment_path = ? COLLATE NOCASE AND note_path NOT IN (${placeholders}) LIMIT 1`
    );

    const unreferenced: string[] = [];
    for (const row of candidateRows) {
      const surviving = stmtCheck.get(row.attachment_path, ...deletedNotePaths);
      if (!surviving) {
        unreferenced.push(row.attachment_path);
      }
    }

    return unreferenced;
  }

  /**
   * Returns all note paths belonging to a folder or any of its subfolders.
   */
  getNotePathsInFolder(folderRelPath: string): string[] {
    const norm = folderRelPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const stmt = this.db.prepare(
      `SELECT path FROM notes WHERE folder = ? OR folder LIKE ? ESCAPE '\\'`
    );
    const rows = stmt.all(norm, `${likeLiteral(norm)}/%`) as { path: string }[];
    return rows.map((r) => r.path);
  }

  /**
   * The indexed notes under a folder, matched with its capitals: a range of paths, not LIKE, which
   * ignores them and reads % and _ as wildcards. "0" is the character after "/".
   */
  getFileStatsUnder(folderRelPath: string): FileStatItem[] {
    return this.db
      .prepare(`SELECT path, mtime_ms, size FROM notes WHERE path >= ? AND path < ?`)
      .all(`${folderRelPath}/`, `${folderRelPath}0`) as unknown as FileStatItem[];
  }

  /**
   * Retrieves a single note record by relative path.
   */
  getNote(path: string): NoteRecord | null {
    const row = this.stmtGetNote.get(path);
    return (row as NoteRecord) ?? null;
  }

  /**
   * Returns path, modified time, and size for all indexed notes (used for incremental scan check).
   */
  getAllFileStats(): FileStatItem[] {
    return this.stmtGetAllStats.all() as FileStatItem[];
  }

  /**
   * Retrieves note count per folder via COUNT(*) GROUP BY folder (M3 item 9).
   */
  getFolderCounts(): FolderCountItem[] {
    return this.stmtGetFolderCounts.all() as FolderCountItem[];
  }

  /**
   * Retrieves all unique non-empty status words used in the vault (M3 Properties).
   */
  getStatuses(): string[] {
    const rows = this.stmtGetStatuses.all() as { status: string }[];
    return rows.map((r) => r.status);
  }

  /**
   * Retrieves all backlinks pointing to the given target note (by name, path, or alias).
   */
  getBacklinks(targetName: string, altTargetName?: string): BacklinkRecord[] {
    if (!targetName) return [];
    return this.stmtGetBacklinks.all(targetName, altTargetName ?? targetName) as BacklinkRecord[];
  }

  /**
   * Retrieves all unique tags across notes in the vault.
   */
  getTags(): string[] {
    const rows = this.stmtGetTags.all() as { tag: string }[];
    return rows.map((r) => r.tag);
  }

  /**
   * Retrieves all unique tags with their exact note count from the index.
   * Preserves the first spelling used, grouped case-insensitively.
   */
  getTagCounts(): RolledUpTagCount[] {
    // Every tag and every parent of a tag, with the notes tagged exactly so (count) and the different
    // notes under it, children included (total). The same number shows for a parent whether or not it
    // has notes of its own, and a note with a parent and a child tag is counted once.
    // Only the distinct tags are looked at (a few hundred in a big vault), and a total is asked of the
    // index only for a tag that has children; a tag without children has its own count.
    const own = this.stmtGetTagCounts.all() as { tag: string; count: number }[];
    const entries = new Map<string, { tag: string; count: number; hasChildren: boolean }>();
    for (const row of own) {
      const cleaned = cleanTag(row.tag);
      if (!isValidTag(cleaned)) continue;
      const segments = splitTagSegments(cleaned);
      for (let i = 0; i < segments.length; i++) {
        const display = segments.slice(0, i + 1).join('/');
        const norm = display.toLowerCase();
        const isLeaf = i === segments.length - 1;
        const entry = entries.get(norm) ?? { tag: display, count: 0, hasChildren: false };
        if (isLeaf) entry.count += row.count;
        else entry.hasChildren = true;
        entries.set(norm, entry);
      }
    }
    return Array.from(entries.values())
      .map((e) => ({ tag: e.tag, count: e.count, total: e.hasChildren ? this.getTagNotesCount(e.tag) : e.count }))
      .sort((a, b) => a.tag.localeCompare(b.tag, undefined, { sensitivity: 'base' }));
  }

  /**
   * Retrieves all relative note paths tagged with a given tag (exact or child namespace).
   */
  getNotePathsWithTag(tag: string): string[] {
    const rows = this.stmtGetNotePathsWithTag.all(tag, likeLiteral(tag)) as { note_path: string }[];
    return rows.map((r) => r.note_path);
  }

  /**
   * Retrieves the number of distinct notes tagged with a given tag (exact or child namespace).
   */
  getTagNotesCount(tag: string): number {
    const row = this.stmtGetTagNotesCount.get(tag, likeLiteral(tag)) as { count: number } | undefined;
    return row?.count ?? 0;
  }

  /**
   * Performs an FTS5 search with support for tag:, status:, and folder: filters,
   * title-matches-first ordering, and snippet extraction (M3).
   */
  search(queryOrOptions: string | IndexSearchOptions, limit = 50): SearchResultItem[] {
    let rawQuery = '';
    const tags: string[] = [];
    const statuses: string[] = [];
    const folders: string[] = [];
    let maxLimit = limit;
    let withSnippets = true;

    if (typeof queryOrOptions === 'string') {
      rawQuery = queryOrOptions;
    } else if (queryOrOptions) {
      rawQuery = queryOrOptions.query ?? queryOrOptions.textQuery ?? '';
      if (queryOrOptions.tags) tags.push(...queryOrOptions.tags);
      if (queryOrOptions.statuses) statuses.push(...queryOrOptions.statuses);
      if (queryOrOptions.folders) folders.push(...queryOrOptions.folders);
      if (queryOrOptions.limit !== undefined) maxLimit = queryOrOptions.limit;
      if (queryOrOptions.withSnippets !== undefined) withSnippets = queryOrOptions.withSnippets;
    }

    const parsed = parseSearchQuery(rawQuery);
    if (parsed.tags.length > 0) {
      for (const t of parsed.tags) {
        if (!tags.some((existing) => existing.toLowerCase() === t.toLowerCase())) {
          tags.push(t);
        }
      }
    }
    if (parsed.statuses.length > 0) {
      for (const s of parsed.statuses) {
        if (!statuses.some((existing) => existing.toLowerCase() === s.toLowerCase())) {
          statuses.push(s);
        }
      }
    }
    if (parsed.folders.length > 0) {
      for (const f of parsed.folders) {
        if (!folders.some((existing) => existing.toLowerCase() === f.toLowerCase())) {
          folders.push(f);
        }
      }
    }

    const textQuery = parsed.textQuery.trim();

    // Case 1: Search query has text keywords
    if (textQuery) {
      const escaped = ftsEscape(textQuery);
      if (!escaped) {
        return [];
      }

      const params: (string | number)[] = [escaped];
      const whereClauses: string[] = ['fts_notes MATCH ?'];

      for (const t of tags) {
        whereClauses.push(`EXISTS (
          SELECT 1 FROM note_tags nt
          WHERE nt.note_path = n.path
            AND (nt.tag = ? COLLATE NOCASE OR nt.tag LIKE (? || '/%') ESCAPE '\\')
        )`);
        params.push(t, likeLiteral(t));
      }

      for (const s of statuses) {
        whereClauses.push('n.status = ? COLLATE NOCASE');
        params.push(s);
      }

      for (const f of folders) {
        whereClauses.push("(n.folder = ? COLLATE NOCASE OR n.folder LIKE (? || '/%') ESCAPE '\\')");
        params.push(f, likeLiteral(f));
      }

      // Title matches first, then most recently modified. A title with every word of the query comes
      // before a title with only some of them, and both before a note that matches in its text only.
      const titleWords = (parsed.words.length > 0 ? parsed.words : [textQuery]).map(
        (w) => `%${likeLiteral(w.toLowerCase())}%`
      );
      const titleTest = "LOWER(n.title) LIKE ? ESCAPE '\\'";
      const allWordsInTitle = titleWords.map(() => titleTest).join(' AND ');
      const someWordInTitle = titleWords.map(() => titleTest).join(' OR ');
      params.push(...titleWords, ...titleWords);

      params.push(maxLimit);

      const sql = `
        SELECT
          n.path,
          n.title,
          n.folder,
          n.mtime_ms,
          n.preview,
          ${withSnippets ? "snippet(fts_notes, 2, '<mark>', '</mark>', '...', 10)" : "''"} as snippet,
          rank
        FROM fts_notes
        JOIN notes n ON fts_notes.path = n.path
        WHERE ${whereClauses.join(' AND ')}
        ORDER BY
          CASE WHEN ${allWordsInTitle} THEN 0 WHEN ${someWordInTitle} THEN 1 ELSE 2 END ASC,
          n.mtime_ms DESC
        LIMIT ?
      `;

      let stmt = this.dynamicStmtCache.get(sql);
      if (!stmt) {
        stmt = this.db.prepare(sql);
        this.dynamicStmtCache.set(sql, stmt);
      }

      return stmt.all(...params) as SearchResultItem[];
    }

    // Case 2: No text query, but tag/status/folder filters are present
    if (tags.length > 0 || statuses.length > 0 || folders.length > 0) {
      const params: (string | number)[] = [];
      const whereClauses: string[] = ['1=1'];

      for (const t of tags) {
        whereClauses.push(`EXISTS (
          SELECT 1 FROM note_tags nt
          WHERE nt.note_path = n.path
            AND (nt.tag = ? COLLATE NOCASE OR nt.tag LIKE (? || '/%') ESCAPE '\\')
        )`);
        params.push(t, likeLiteral(t));
      }

      for (const s of statuses) {
        whereClauses.push('n.status = ? COLLATE NOCASE');
        params.push(s);
      }

      for (const f of folders) {
        whereClauses.push("(n.folder = ? COLLATE NOCASE OR n.folder LIKE (? || '/%') ESCAPE '\\')");
        params.push(f, likeLiteral(f));
      }

      params.push(maxLimit);

      const sql = `
        SELECT
          n.path,
          n.title,
          n.folder,
          n.mtime_ms,
          n.preview,
          '' as snippet,
          0 as rank
        FROM notes n
        WHERE ${whereClauses.join(' AND ')}
        ORDER BY n.mtime_ms DESC
        LIMIT ?
      `;

      let stmt = this.dynamicStmtCache.get(sql);
      if (!stmt) {
        stmt = this.db.prepare(sql);
        this.dynamicStmtCache.set(sql, stmt);
      }

      return stmt.all(...params) as SearchResultItem[];
    }

    // Case 3: Empty query and no filters
    return [];
  }

  /**
   * The highlighted snippets of some rows of a search, for the rows the window is showing. Only the
   * words of the query are used (the tag:, status: and folder: filters do not change a snippet).
   */
  getSnippets(query: string, paths: readonly string[]): SnippetItem[] {
    const escaped = ftsEscape(parseSearchQuery(query).textQuery.trim());
    if (!escaped || paths.length === 0) return [];

    const wanted = paths.slice(0, 200);
    const sql = `
      SELECT fts_notes.path as path,
             snippet(fts_notes, 2, '<mark>', '</mark>', '...', 10) as snippet
      FROM fts_notes
      WHERE fts_notes MATCH ? AND fts_notes.path IN (${wanted.map(() => '?').join(',')})
    `;
    let stmt = this.dynamicStmtCache.get(sql);
    if (!stmt) {
      stmt = this.db.prepare(sql);
      this.dynamicStmtCache.set(sql, stmt);
    }
    return stmt.all(escaped, ...wanted) as SnippetItem[];
  }

  /**
   * Lists notes with keyset pagination ("continue after this row").
   */
  listNotes(options: {
    folder?: string | undefined;
    tag?: string | undefined;
    sortBy?: 'modified' | 'created' | 'title' | undefined;
    after?: KeysetCursor | null | undefined;
    limit?: number | undefined;
  } = {}): NoteRecord[] {
    const limit = options.limit ?? 100;
    const folder = options.folder !== undefined && options.folder !== '' ? options.folder : null;
    const tag = options.tag !== undefined && options.tag !== '' ? options.tag : null;
    const sortBy = options.sortBy ?? 'modified';
    const after = options.after ?? null;

    if (sortBy === 'title') {
      const sortVal = after ? String(after.sortVal) : null;
      const pathVal = after ? after.path : null;
      if (tag !== null) {
        return this.stmtListNotesByTitleTag.all(tag, likeLiteral(tag), sortVal, sortVal, sortVal, pathVal, limit) as NoteRecord[];
      }
      if (folder !== null) {
        return this.stmtListNotesByTitleFolder.all(folder, sortVal, sortVal, sortVal, pathVal, limit) as NoteRecord[];
      }
      return this.stmtListNotesByTitle.all(sortVal, sortVal, sortVal, pathVal, limit) as NoteRecord[];
    }

    if (sortBy === 'created') {
      const sortVal = after ? String(after.sortVal) : null;
      const pathVal = after ? after.path : null;
      if (tag !== null) {
        return this.stmtListNotesByCreatedTag.all(tag, likeLiteral(tag), sortVal, sortVal, sortVal, pathVal, limit) as NoteRecord[];
      }
      if (folder !== null) {
        return this.stmtListNotesByCreatedFolder.all(folder, sortVal, sortVal, sortVal, pathVal, limit) as NoteRecord[];
      }
      return this.stmtListNotesByCreated.all(sortVal, sortVal, sortVal, pathVal, limit) as NoteRecord[];
    }

    // Default: modified descending
    const sortVal = after ? Number(after.sortVal) : null;
    const pathVal = after ? after.path : null;
    if (tag !== null) {
      return this.stmtListNotesByMtimeTag.all(tag, likeLiteral(tag), sortVal, sortVal, sortVal, pathVal, limit) as NoteRecord[];
    }
    if (folder !== null) {
      return this.stmtListNotesByMtimeFolder.all(folder, sortVal, sortVal, sortVal, pathVal, limit) as NoteRecord[];
    }
    return this.stmtListNotesByMtime.all(sortVal, sortVal, sortVal, pathVal, limit) as NoteRecord[];
  }

  /**
   * Returns total number of indexed notes.
   */
  totalNotes(): number {
    const row = this.db.prepare('SELECT COUNT(*) as count FROM notes').get() as { count: number };
    return row.count;
  }

  /**
   * Closes the database connection.
   */
  close(): void {
    try {
      this.db.close();
    } catch {
      // Safe skip
    }
  }
}
