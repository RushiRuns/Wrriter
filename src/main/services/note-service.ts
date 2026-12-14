import { isUnderTag, noteTags } from '../../shared/domain/inline-tags';
import * as fs from 'fs';
import * as path from 'path';
import { Result, ok, err } from '../../shared/result';
import { SafeWriter, type WriteOutcome } from './safe-writer';
import { VaultReader, type NoteContent as VaultNoteContent } from './vault-reader';
import { OrderService } from './order-service';
import { sendToRecycleBin } from '../platform/recycle-bin';
import { resolveInsideVault } from './vault-reader';
import { sortNotesWithManualOrder } from '../../shared/domain/ordering';
import type { NoteListItem } from '../../shared/ipc/contracts';
import { planSave } from '../../shared/markdown/save';
import { getPathLengthError } from '../../shared/domain/names';
import type { IndexClient } from './index-client';
import type { NoteRecord } from '../../workers/index/db';
import { updateFrontmatter, formatCreatedDate, parseFrontmatter } from '../../shared/domain/frontmatter';
import { normalizeTag } from '../../shared/domain/tags';
import { lightIndexNote } from '../../shared/markdown/light-index';
import { pathExists } from '../platform/path-exists';

/** Rows asked from the index per request when reading a whole note list. */
const NOTE_LIST_PAGE_SIZE = 1000;

/** A row of the index: the fields of the worker's own record, or those of a list item */
type IndexedNoteRow = NoteListItem &
  Partial<Pick<NoteRecord, 'mtime_ms' | 'created' | 'cover_path'>> & { readonly coverPath?: string | undefined };

export interface NoteServiceOptions {
  safeWriter?: SafeWriter | undefined;
  vaultReader?: VaultReader | undefined;
  orderService?: OrderService | undefined;
  indexClient?: IndexClient | undefined;
}

export class NoteService {
  private readonly safeWriter: SafeWriter;
  private readonly vaultReader: VaultReader;
  private readonly orderService: OrderService;
  private readonly indexClient?: IndexClient | undefined;

  constructor(options: NoteServiceOptions = {}) {
    this.safeWriter = options.safeWriter ?? new SafeWriter();
    this.vaultReader = options.vaultReader ?? new VaultReader();
    this.orderService = options.orderService ?? new OrderService(this.safeWriter);
    this.indexClient = options.indexClient;
  }

  /**
   * Reads a note from disk with encoding and line-ending detection.
   */
  async readNote(vaultRoot: string, noteRelPath: string): Promise<Result<VaultNoteContent>> {
    return this.vaultReader.read(vaultRoot, noteRelPath);
  }

  /**
   * Atomically saves note bytes to disk via planSave and SafeWriter with fsync.
   * Only edited blocks are re-serialized, keeping line endings and BOM intact.
   * If unchanged, skips write without touching disk or modified time.
   * `expected` is what the caller last saw in the file: when another program has changed it since,
   * nothing is written and the file's text comes back as outsideText.
   */
  async saveNote(vaultRoot: string, noteRelPath: string, text: string, expected?: string): Promise<Result<WriteOutcome>> {
    let writeRes: Result<WriteOutcome>;
    let written = text;
    const currentRes = await this.vaultReader.read(vaultRoot, noteRelPath);
    // A file that is there but cannot be read cannot be compared, so it is not written over
    if (expected !== undefined && !currentRes.ok && currentRes.error.kind !== 'notFound') return currentRes;
    if (currentRes.ok) {
      const current = currentRes.value.text;
      const plan = planSave(currentRes.value.bytes, text);
      if (plan.unchanged) {
        return ok({ written: false, bytesWritten: 0, text: current });
      }
      if (expected !== undefined && current !== expected && current !== text) {
        return ok({ written: false, bytesWritten: 0, outsideText: current });
      }
      written = plan.text;
      writeRes = await this.safeWriter.write(vaultRoot, noteRelPath, Buffer.from(plan.bytes));
    } else {
      // A new file: its path must fit in Windows (an existing note is never refused for its length)
      const tooLong = getPathLengthError(path.join(vaultRoot, noteRelPath));
      if (tooLong) return err({ kind: 'validation', field: 'path', reason: tooLong });
      writeRes = await this.safeWriter.write(vaultRoot, noteRelPath, text);
    }

    if (!writeRes.ok) return writeRes;
    if (writeRes.value.written) {
      void this.indexClient?.noteChanged(noteRelPath);
    }
    return ok({ ...writeRes.value, text: written });
  }

  /**
   * Deletes a note by sending it to the native Windows Recycle Bin. Its attachments stay where they are.
   */
  async deleteNote(vaultRoot: string, noteRelPath: string): Promise<Result<void>> {
    const resolved = resolveInsideVault(vaultRoot, noteRelPath);
    if (!resolved.ok) return resolved;

    if (!await pathExists(resolved.value)) {
      return err({ kind: 'notFound' });
    }

    // Attachments are never deleted with a note, even when no other note uses them (SYSTEM.md).
    // Only the note goes to the Recycle Bin.
    const res = await sendToRecycleBin(resolved.value);
    if (res.ok) {
      await this.orderService.relocate(vaultRoot, { kind: 'note', from: noteRelPath, to: null });
      void this.indexClient?.noteDeleted(noteRelPath);
    }
    return res;
  }

  /**
   * Duplicates a note:
   * - In the same folder with a number added (e.g. Note 2.md, Note 3.md).
   * - First line of the body remains strictly unchanged.
   * - Fresh created: timestamp in frontmatter (ISO-8601).
   * - Tags, status, unowned keys, and comments preserved.
   * - Not pinned (pins untouched).
   * - Attachments shared (relative paths preserved, attachment files not duplicated).
   * - Notifies index client of noteChanged.
   */
  async duplicateNote(
    vaultRoot: string,
    noteRelPath: string
  ): Promise<Result<{ path: string; title: string }>> {
    const resolved = resolveInsideVault(vaultRoot, noteRelPath);
    if (!resolved.ok) return resolved;

    if (!await pathExists(resolved.value)) {
      return err({ kind: 'notFound' });
    }

    const readRes = await this.vaultReader.read(vaultRoot, noteRelPath);
    if (!readRes.ok) return readRes;
    const sourceText = readRes.value.text;

    // Determine target file name in the same folder with an incremented number
    const normPath = noteRelPath.replace(/\\/g, '/');
    const folder = path.posix.dirname(normPath);
    const baseFileName = path.posix.basename(normPath);
    const ext = path.posix.extname(baseFileName);
    const nameWithoutExt = path.posix.basename(baseFileName, ext);

    const numMatch = nameWithoutExt.match(/^(.*?)(?: (\d+))$/);
    const hasValidStem = Boolean(numMatch && numMatch[1] && numMatch[1].trim().length > 0);
    const baseStem = hasValidStem && numMatch ? numMatch[1] : nameWithoutExt;
    let counter = hasValidStem && numMatch && numMatch[2] ? parseInt(numMatch[2], 10) + 1 : 2;

    let newRelPath: string;
    let newFullPath: string;
    do {
      const candidateFileName = `${baseStem} ${counter}${ext || '.md'}`;
      newRelPath = folder === '.' ? candidateFileName : `${folder}/${candidateFileName}`;
      const resCandidate = resolveInsideVault(vaultRoot, newRelPath);
      if (!resCandidate.ok) return resCandidate;
      newFullPath = resCandidate.value;
      counter++;
    } while (await pathExists(newFullPath));

    // Update frontmatter with fresh created timestamp while keeping tags, status, comments, unowned keys
    const freshCreated = formatCreatedDate(new Date());
    const newContent = updateFrontmatter(sourceText, { created: freshCreated });

    const writeRes = await this.safeWriter.write(vaultRoot, newRelPath, newContent);
    if (!writeRes.ok) return writeRes;

    // Duplicate is NOT pinned: pins remain untouched
    // Notify index client
    void this.indexClient?.noteChanged(newRelPath);

    // Extract title from new content
    const light = lightIndexNote(newRelPath, newContent);

    return ok({
      path: newRelPath,
      title: light.title
    });
  }

  /**
   * Toggles a note's pinned status in .wrriter/pins.json without altering the note file.
   */
  async setPinned(vaultRoot: string, noteRelPath: string, pinned: boolean): Promise<Result<void>> {
    const res = await this.orderService.setPin(vaultRoot, noteRelPath, pinned);
    if (!res.ok) return res;
    return ok(undefined);
  }

  /**
   * Updates the manual sort order of a view in .wrriter/order.json.
   */
  async setOrder(
    vaultRoot: string,
    folderRelPath: string,
    notePath: string,
    ordered: readonly { readonly path: string; readonly modified: number }[]
  ): Promise<Result<void>> {
    return this.orderService.reorder(vaultRoot, folderRelPath, notePath, ordered);
  }

  /**
   * Reads every matching note from the index, one page at a time.
   *
   * The index returns at most 100 rows for a single request, so asking once silently dropped
   * every note after the 100th. This continues after the last row of each page until a short
   * page comes back. Pages are always read newest first by modified time: that column is never
   * empty, so no row can fall between pages. The final order is set by listNotes.
   */
  private async getAllIndexedNotes(
    folder: string | null,
    tag: string | null
  ): Promise<Result<IndexedNoteRow[]>> {
    const client = this.indexClient;
    if (!client) return ok([]);

    const all: IndexedNoteRow[] = [];
    let after: { path: string; sortVal: number } | null = null;

    for (;;) {
      const pageRes: Result<readonly IndexedNoteRow[]> = await client.getNotes({
        folder: folder ?? undefined,
        tag: tag ?? undefined,
        sortBy: 'modified',
        after,
        limit: NOTE_LIST_PAGE_SIZE
      });
      if (!pageRes.ok) return pageRes;

      const page = pageRes.value;
      all.push(...page);
      if (page.length < NOTE_LIST_PAGE_SIZE) break;

      const last = page[page.length - 1]!;
      after = { path: last.path, sortVal: last.mtime_ms ?? last.modified };
    }

    return ok(all);
  }

  /**
   * Keeps the notes that have the tag or a child of it (project also matches
   * project/x), ignoring capital letters. Used when the index cannot answer.
   */
  private async filterNotesByTag<T extends { path: string }>(
    vaultRoot: string,
    notes: readonly T[],
    tag: string
  ): Promise<T[]> {
    const kept: T[] = [];
    for (const note of notes) {
      const readRes = await this.vaultReader.read(vaultRoot, note.path);
      if (!readRes.ok) continue;
      if (noteTags(readRes.value.text).some((t) => isUnderTag(t, tag))) kept.push(note);
    }
    return kept;
  }

  /**
   * Lists notes for a specific folder or the entire vault, applying pins and sorting.
   * Reads from IndexWorker when available for instantaneous results, previews, thumbnails,
   * and sort by created/modified/title/manual (M3).
   */
  async listNotes(
    vaultRoot: string,
    options: {
      folder?: string | undefined;
      tag?: string | undefined;
      sortBy?: 'manual' | 'modified' | 'created' | 'title' | undefined;
    } = {}
  ): Promise<Result<NoteListItem[]>> {
    const folderFilter = options.folder ? options.folder.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '') : null;
    const tagFilter = options.tag ? options.tag.trim() : null;
    const sortBy = options.sortBy ?? 'manual';

    const [pins, orderFile] = await Promise.all([
      this.orderService.getPins(vaultRoot),
      this.orderService.getOrderFile(vaultRoot)
    ]);

    // The keys of the view being listed: what is sorted by, and what each note reports
    const viewOrder = orderFile.folders[folderFilter ?? ''] ?? {};

    // 1. Try reading from index worker if available
    if (this.indexClient) {
      const indexRes = await this.getAllIndexedNotes(folderFilter, tagFilter);

      if (indexRes.ok && indexRes.value.length > 0) {
        const items: NoteListItem[] = indexRes.value.map((n) => {
          const normalizedPath = n.path.replace(/\\/g, '/');
          const orderKey = viewOrder[normalizedPath];
          const isPinned = pins.includes(normalizedPath);
          const coverPath = n.cover_path || n.coverPath;

          return {
            path: normalizedPath,
            title: n.title,
            preview: n.preview || '',
            modified: n.mtime_ms ?? n.modified,
            created: n.created,
            pinned: isPinned,
            hasImage: Boolean(coverPath),
            imageSrc: coverPath || undefined,
            orderKey
          };
        });

        // Separate pinned and unpinned, and apply sort
        const pinnedItems = items.filter((i) => i.pinned);
        const unpinnedItems = items.filter((i) => !i.pinned);

        const sortGroup = (group: NoteListItem[]): NoteListItem[] => {
          if (sortBy === 'title') {
            return group.slice().sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'accent' }));
          }
          if (sortBy === 'modified') {
            return group.slice().sort((a, b) => b.modified - a.modified);
          }
          if (sortBy === 'created') {
            return group.slice().sort((a, b) => {
              const ca = (a as { created?: string | null }).created || '';
              const cb = (b as { created?: string | null }).created || '';
              return cb.localeCompare(ca);
            });
          }
          // Manual sorting
          return sortNotesWithManualOrder(group, viewOrder);
        };

        return ok([...sortGroup(pinnedItems), ...sortGroup(unpinnedItems)]);
      }
    }

    // 2. Fallback to direct vault scan if index not initialized or empty
    const scanRes = await this.vaultReader.listNotes(vaultRoot, {
      // Only the notes of the folder being listed are opened for a preview
      previewFor: (relPath) =>
        folderFilter === null || folderFilter === '' || path.posix.dirname(relPath.replace(/\\/g, '/')) === folderFilter
    });
    if (!scanRes.ok) return scanRes;

    const filtered = scanRes.value.filter((note) => {
      const normalizedPath = note.path.replace(/\\/g, '/');
      if (folderFilter === null || folderFilter === '') {
        return true;
      }
      const noteFolder = path.posix.dirname(normalizedPath);
      return noteFolder === folderFilter;
    });

    // A chosen tag must filter here too. This scan used to ignore it, so a tag the index
    // returned nothing for listed every note in the vault.
    const tagged = tagFilter ? await this.filterNotesByTag(vaultRoot, filtered, tagFilter) : filtered;

    const items: NoteListItem[] = tagged.map((n) => {
      const normalizedPath = n.path.replace(/\\/g, '/');
      const orderKey = viewOrder[normalizedPath];
      const isPinned = pins.includes(normalizedPath);

      return {
        path: normalizedPath,
        title: n.title,
        preview: n.preview,
        modified: n.modified,
        pinned: isPinned,
        hasImage: n.hasImage ?? false,
        imageSrc: n.imageSrc,
        orderKey
      };
    });

    const pinnedItems = items.filter((i) => i.pinned);
    const unpinnedItems = items.filter((i) => !i.pinned);

    const sortGroup = (group: NoteListItem[]): NoteListItem[] => {
      if (sortBy === 'title') {
        return group.slice().sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'accent' }));
      }
      if (sortBy === 'modified') {
        return group.slice().sort((a, b) => b.modified - a.modified);
      }
      // Manual sorting
      return sortNotesWithManualOrder(group, viewOrder);
    };

    return ok([...sortGroup(pinnedItems), ...sortGroup(unpinnedItems)]);
  }
}
