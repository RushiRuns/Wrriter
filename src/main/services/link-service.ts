import * as fs from 'fs';
import * as path from 'path';
import { Result, ok, err } from '../../shared/result';
import { JobService } from './job-service';
import { IndexClient } from './index-client';
import { VaultReader } from './vault-reader';
import { SafeWriter } from './safe-writer';
import { OrderService } from './order-service';
import {
  planNoteRenameLinks,
  planFolderRenameLinks,
  planNoteMoveLinks,
  type NoteRenameJobParams,
  type FolderRenameJobParams,
  type NoteMoveJobParams
} from '../../shared/domain/job-plans';
import { deriveFileNameFromTitle } from '../../shared/domain/titles';
import { normalizeSlashes, getParentDir } from '../../shared/domain/image-paths';
import { getFolderNameValidationError, getPathLengthError, formatClashName } from '../../shared/domain/names';
import { pathExists, planWithExists } from '../platform/path-exists';

/**
 * The path a note can be given without taking another note's place: the one asked for, or the same
 * name with a number (SCHEMA.md, File names). The note's own file is not a clash, so a change of
 * capitals goes through.
 */
async function freeNotePath(vaultRoot: string, oldRelPath: string, wantedRelPath: string): Promise<string> {
  const folder = path.posix.dirname(wantedRelPath);
  const ext = path.posix.extname(wantedRelPath);
  const name = path.posix.basename(wantedRelPath, ext);

  for (let index = 1; ; index++) {
    const fileName = formatClashName(name, index, ext);
    const candidate = folder === '.' ? fileName : `${folder}/${fileName}`;
    if (candidate.toLowerCase() === oldRelPath.toLowerCase()) return candidate;
    if (!await pathExists(path.join(vaultRoot, candidate))) return candidate;
  }
}

/**
 * Renames a file without replacing one that has appeared under the new name. Windows would replace
 * it, so the name is first taken with an empty file, which fails if there is one, and the rename
 * goes over that. False when the name was taken by something else.
 */
async function renameToFreeName(from: string, to: string): Promise<boolean> {
  try {
    await (await fs.promises.open(to, 'wx')).close();
  } catch (error: any) {
    if (error?.code === 'EEXIST') return false;
    throw error;
  }
  try {
    await fs.promises.rename(from, to);
  } catch (error) {
    await fs.promises.rm(to, { force: true });
    throw error;
  }
  return true;
}

/** What a name change saves with its job; the search adds the rest */
type RenameSearchParams = NoteRenameJobParams & {
  /** A moved note, which its own job rewrites */
  readonly skipPath?: string;
};

export interface LinkServiceOptions {
  jobService: JobService;
  indexClient?: IndexClient | undefined;
  vaultReader?: VaultReader | undefined;
  safeWriter?: SafeWriter | undefined;
  orderService?: OrderService | undefined;
  /** Called with the notes a job has rewritten, so open windows can refresh them at once */
  onNotesRewritten?: ((files: string[]) => void) | undefined;
}

export class LinkService {
  private readonly onNotesRewritten?: ((files: string[]) => void) | undefined;

  private readonly jobService: JobService;
  private readonly indexClient?: IndexClient | undefined;
  private readonly vaultReader: VaultReader;
  private readonly safeWriter: SafeWriter;
  private readonly orderService: OrderService;

  constructor(options: LinkServiceOptions) {
    this.jobService = options.jobService;
    this.indexClient = options.indexClient;
    this.vaultReader = options.vaultReader ?? new VaultReader();
    this.safeWriter = options.safeWriter ?? new SafeWriter();
    this.onNotesRewritten = options.onNotesRewritten;
    this.orderService = options.orderService ?? new OrderService(this.safeWriter);

    // The plans ask what exists, so that they leave a link that would find nothing: a job that runs
    // again is then harmless
    // 1. Register note.rename handler so interrupted jobs resume automatically on launch
    this.jobService.registerHandler('note.rename', async (vaultRoot, relPath, params) => {
      const fullPath = path.join(vaultRoot, relPath);
      if (!await pathExists(fullPath)) return null;

      const content = await fs.promises.readFile(fullPath, 'utf8');
      // The source note path lets the plan rewrite only links that point at the renamed note
      const plan = await planWithExists(vaultRoot, (exists) =>
        planNoteRenameLinks(content, params as NoteRenameJobParams, relPath, exists)
      );
      if (!plan.changed) return null;
      return plan.newText;
    });

    // 2. Register folder.rename handler
    this.jobService.registerHandler('folder.rename', async (vaultRoot, relPath, params) => {
      const fullPath = path.join(vaultRoot, relPath);
      if (!await pathExists(fullPath)) return null;

      const content = await fs.promises.readFile(fullPath, 'utf8');
      const plan = await planWithExists(vaultRoot, (exists) =>
        planFolderRenameLinks(content, params as FolderRenameJobParams, relPath, exists)
      );
      if (!plan.changed) return null;
      return plan.newText;
    });

    // 3. Register note.move handler
    this.jobService.registerHandler('note.move', async (vaultRoot, relPath, params) => {
      const fullPath = path.join(vaultRoot, relPath);
      if (!await pathExists(fullPath)) return null;

      const content = await fs.promises.readFile(fullPath, 'utf8');
      const isMoved = relPath === (params as NoteMoveJobParams).newNoteRelPath;
      const plan = await planWithExists(vaultRoot, (exists) =>
        planNoteMoveLinks(content, params as NoteMoveJobParams, isMoved, relPath, exists)
      );
      if (!plan.changed) return null;
      return plan.newText;
    });

    // 4. How each job finds the notes to rewrite, when its turn comes
    this.jobService.registerFinder('note.rename', (vaultRoot, params) =>
      this.findRenameLinks(vaultRoot, params as RenameSearchParams)
    );
    this.jobService.registerFinder('folder.rename', async (vaultRoot, params) => ({
      files: await this.findNotesToRewrite(
        vaultRoot,
        (text, relPath) =>
          planWithExists(vaultRoot, (exists) =>
            planFolderRenameLinks(text, params as FolderRenameJobParams, relPath, exists).changed
          )
      )
    }));
    this.jobService.registerFinder('note.move', async (vaultRoot, params) => ({
      files: await this.findNotesToRewrite(
        vaultRoot,
        (text, relPath) =>
          planWithExists(vaultRoot, (exists) =>
            planNoteMoveLinks(text, params as NoteMoveJobParams, false, relPath, exists).changed
          ),
        (params as NoteMoveJobParams).newNoteRelPath
      )
    }));
  }

  /**
   * Renames a note file on disk, updates all links pointing to it via a persistent job,
   * keeping display text (|alias) and heading (#heading) parts byte for byte.
   */
  async renameNoteWithLinks(
    vaultId: string,
    vaultRoot: string,
    oldRelPath: string,
    newRelPath: string
  ): Promise<Result<{ path: string; jobId?: string; affectedCount: number }>> {
    const normOld = normalizeSlashes(oldRelPath);

    // 1. Rename file on disk first
    const moved = await this.moveNoteFile(vaultRoot, normOld, normalizeSlashes(newRelPath), 'Failed to rename note');
    if (!moved.ok) return moved;
    const normNew = moved.value;
    if (normNew === normOld) return ok({ path: normOld, affectedCount: 0 });

    // 2. The job is saved, then finds and rewrites the links after control has gone back: leaving
    // a note renames it, and that must not wait for the vault to be read
    const jobRes = await this.submitNameChange(vaultId, vaultRoot, normOld, normNew);
    if (!jobRes.ok) return jobRes;
    // The number of notes is not known yet
    return ok({ path: normNew, jobId: jobRes.value.id, affectedCount: 0 });
  }

  /**
   * Moves the file of a note without ever replacing another one, and takes its pin, its place in the
   * manual order and its index entry with it. Resolves with the path the note has afterwards.
   */
  private async moveNoteFile(
    vaultRoot: string,
    normOld: string,
    wanted: string,
    failure: string
  ): Promise<Result<string>> {
    const oldFullPath = path.join(vaultRoot, normOld);
    if (!await pathExists(oldFullPath)) {
      return err({ kind: 'notFound' });
    }

    const newDir = path.dirname(path.join(vaultRoot, wanted));
    let normNew: string;
    try {
      await fs.promises.mkdir(newDir, { recursive: true });

      for (;;) {
        normNew = await freeNotePath(vaultRoot, normOld, wanted);
        if (normNew === normOld) return ok(normOld);
        const newFullPath = path.join(vaultRoot, normNew);
        const tooLong = getPathLengthError(newFullPath);
        if (tooLong) return err({ kind: 'validation', field: 'newPath', reason: tooLong });
        // Only the case of the name changes: the file there is this one
        if (normNew.toLowerCase() === normOld.toLowerCase()) {
          await fs.promises.rename(oldFullPath, newFullPath);
          break;
        }
        if (await renameToFreeName(oldFullPath, newFullPath)) break;
      }
    } catch (error: any) {
      return err({ kind: 'unexpected', message: error?.message || failure });
    }

    await this.orderService.relocate(vaultRoot, { kind: 'note', from: normOld, to: normNew });
    if (this.indexClient) {
      void this.indexClient.noteDeleted(normOld);
      void this.indexClient.noteChanged(normNew);
    }
    return ok(normNew);
  }

  /** Saves the job that rewrites the links to a note whose file name changed */
  private submitNameChange(
    vaultId: string,
    vaultRoot: string,
    normOld: string,
    normNew: string,
    skipPath?: string
  ) {
    const params: RenameSearchParams = {
      oldTitle: path.basename(normOld).replace(/\.md$/i, ''),
      newTitle: path.basename(normNew).replace(/\.md$/i, ''),
      oldPath: normOld.replace(/\.md$/i, ''),
      newPath: normNew.replace(/\.md$/i, ''),
      ...(skipPath ? { skipPath } : {})
    };
    return this.submitLinkJob(vaultId, vaultRoot, 'note.rename', null, params);
  }

  /** The notes with links to a renamed note, the renamed note included, and what telling them apart needs */
  private async findRenameLinks(vaultRoot: string, params: RenameSearchParams) {
    const oldRelPath = `${params.oldPath}.md`;
    const newRelPath = `${params.newPath}.md`;

    // Notes that share the renamed note's name are passed along so that a link to one of those
    // other notes is not rewritten.
    let renamedNoteModified = 0;
    try {
      renamedNoteModified = (await fs.promises.stat(path.join(vaultRoot, newRelPath))).mtimeMs;
    } catch {
      // Without a modified time the plan falls back to the folder rule only
    }
    const full: RenameSearchParams = {
      ...params,
      sameNameNotes: await this.findSameNameNotes(vaultRoot, params.oldTitle, [oldRelPath, newRelPath]),
      renamedNoteModified
    };

    const files = await this.findNotesToRewrite(
      vaultRoot,
      (text, relPath) => planWithExists(vaultRoot, (exists) => planNoteRenameLinks(text, full, relPath, exists).changed),
      params.skipPath
    );
    return { files, params: full };
  }

  /**
   * Renames a folder on disk and returns control at once, while path-style wikilinks
   * and relative image paths are rewritten in the background via a persistent job.
   */
  async renameFolderWithLinks(
    vaultId: string,
    vaultRoot: string,
    oldFolderRelPath: string,
    newFolderRelPath: string
  ): Promise<Result<{ jobId?: string; affectedCount: number }>> {
    const normOld = normalizeSlashes(oldFolderRelPath).replace(/^\/+|\/+$/g, '');
    const normNew = normalizeSlashes(newFolderRelPath).replace(/^\/+|\/+$/g, '');

    const segments = normNew.split('/');
    for (const seg of segments) {
      const segErr = getFolderNameValidationError(seg);
      if (segErr) {
        return err({
          kind: 'validation',
          field: 'newPath',
          reason: segErr
        });
      }
    }

    const oldFullPath = path.join(vaultRoot, normOld);
    const newFullPath = path.join(vaultRoot, normNew);

    if (!await pathExists(oldFullPath)) {
      return err({ kind: 'notFound' });
    }

    if (await pathExists(newFullPath) && normOld.toLowerCase() !== normNew.toLowerCase()) {
      return err({
        kind: 'ruleViolation',
        rule: `Folder "${path.basename(normNew)}" already exists`
      });
    }

    // 1. One rename on disk, control back at once (M3)
    try {
      await fs.promises.rename(oldFullPath, newFullPath);
    } catch (error: any) {
      return err({ kind: 'unexpected', message: error?.message || 'Failed to rename folder' });
    }
    await this.orderService.relocate(vaultRoot, { kind: 'folder', from: normOld, to: normNew });
    // The notes keep their files but not their paths, so the index drops the old and adds the new
    void this.indexClient?.foldersChanged([normOld, normNew]);

    // 2. Control goes back at once. Finding the notes that link into the folder means reading
    // the vault, which on a large vault takes long, so the job does that after this call has
    // returned. The number of notes is not known yet, so affectedCount is 0.
    const params: FolderRenameJobParams = {
      oldFolderRelPath: normOld,
      newFolderRelPath: normNew
    };
    const jobRes = await this.submitLinkJob(vaultId, vaultRoot, 'folder.rename', null, params);
    if (!jobRes.ok) console.error('Folder rename link update failed:', jobRes.error);

    return ok({ affectedCount: 0 });
  }

  /**
   * Moves a note between folders, rewriting path-style links in other notes
   * and relative image paths in the moved note itself.
   */
  async moveNoteWithLinks(
    vaultId: string,
    vaultRoot: string,
    oldRelPath: string,
    newRelPath: string
  ): Promise<Result<{ path: string; jobId?: string; affectedCount: number }>> {
    const normOld = normalizeSlashes(oldRelPath);

    const moved = await this.moveNoteFile(vaultRoot, normOld, normalizeSlashes(newRelPath), 'Failed to move note');
    if (!moved.ok) return moved;
    const normNew = moved.value;
    if (normNew === normOld) return ok({ path: normOld, affectedCount: 0 });

    const params: NoteMoveJobParams = {
      oldNoteRelPath: normOld,
      newNoteRelPath: normNew
    };

    // 1. The moved note itself needs its relative links and images rebased. It is one file and the
    // note the user has just moved, so this is done before control goes back, unless a job is ahead.
    const selfRes = await this.submitLinkJob(vaultId, vaultRoot, 'note.move', [normNew], params);
    if (!selfRes.ok) return selfRes;

    // 2. Links in other notes are found and rewritten after control has gone back. When the note
    // got a number on the way, links that name it without a folder need the new name too.
    const numbered = path.posix.basename(normOld).toLowerCase() !== path.posix.basename(normNew).toLowerCase();
    const othersRes = numbered
      ? await this.submitNameChange(vaultId, vaultRoot, normOld, normNew, normNew)
      : await this.submitLinkJob(vaultId, vaultRoot, 'note.move', null, params);
    if (!othersRes.ok) console.error('Note move link update failed:', othersRes.error);

    return ok({
      path: normNew,
      jobId: selfRes.value.id,
      affectedCount: 1
    });
  }

  /**
   * Saves and runs a job that rewrites links. Without a list of files it returns as soon as the job
   * is saved. With one it returns when the notes are written, unless another job is ahead.
   */
  private submitLinkJob(vaultId: string, vaultRoot: string, type: string, files: string[] | null, params: object) {
    return this.jobService.submitJob(
      vaultId,
      vaultRoot,
      type,
      files,
      params as Record<string, any>,
      undefined,
      files === null ? true : 'whenBusy',
      (_job, covered) => this.reindexRewritten(covered)
    );
  }

  /**
   * The notes a job has to rewrite, found by trying the change on each one. The index cannot answer
   * this: it records wikilinks, not markdown links or images.
   */
  private async findNotesToRewrite(
    vaultRoot: string,
    changes: (text: string, relPath: string) => boolean | Promise<boolean>,
    skip?: string
  ): Promise<string[]> {
    const scanRes = await this.vaultReader.listNotes(vaultRoot, { previews: false });
    // Thrown, so that the job counts as failed and looks again at a later start
    if (!scanRes.ok) throw new Error('Could not read the vault to find the links');

    // Several at once: one by one takes seconds on a large vault
    const found: string[] = [];
    const notes = scanRes.value;
    for (let i = 0; i < notes.length; i += 32) {
      const hits = await Promise.all(
        notes.slice(i, i + 32).map(async (note) => {
          const readRes = await this.vaultReader.read(vaultRoot, note.path);
          if (!readRes.ok) return null;
          const text = readRes.value.text;
          return (text.includes('[[') || text.includes('](')) && (await changes(text, note.path)) ? note.path : null;
        })
      );
      for (const hit of hits) if (hit !== null) found.push(hit);
    }
    return found.filter((file) => file !== skip);
  }

  /**
   * Other notes with the same name as a renamed note (from the index, or the vault when the
   * index has nothing). A link to one of them must not be rewritten.
   */
  private async findSameNameNotes(
    vaultRoot: string,
    noteName: string,
    excludePaths: readonly string[]
  ): Promise<Array<{ path: string; modified: number }>> {
    const lowerName = noteName.toLowerCase();
    const excluded = new Set(excludePaths);
    const result: Array<{ path: string; modified: number }> = [];

    const consider = (rawPath: string, title: string | undefined, modified: number): void => {
      const notePath = normalizeSlashes(rawPath);
      if (excluded.has(notePath)) return;
      const baseName = path.posix.basename(notePath).replace(/\.md$/i, '').toLowerCase();
      if (baseName === lowerName || (title ?? '').toLowerCase() === lowerName) {
        result.push({ path: notePath, modified });
      }
    };

    if (this.indexClient) {
      const titlesRes = await this.indexClient.getTitleList();
      if (titlesRes.ok && titlesRes.value.length > 0) {
        for (const n of titlesRes.value) consider(n.path, n.title, n.mtime_ms);
        return result;
      }
    }

    const scanRes = await this.vaultReader.listNotes(vaultRoot, { previews: false });
    if (scanRes.ok) {
      for (const n of scanRes.value) consider(n.path, n.title, n.modified);
    }
    return result;
  }

  /**
   * Tells the index about notes a job has rewritten. The job writes through SafeWriter, whose
   * writes the file watcher ignores, so without this the index keeps the old links and text.
   */
  private reindexRewritten(files: readonly string[]): void {
    if (files.length === 0) return;
    if (this.indexClient) {
      void this.indexClient.notesBatchChanged([...files]);
    }
    // The watcher ignores Wrriter's own writes, so open windows are told directly
    try {
      this.onNotesRewritten?.([...files]);
    } catch (error) {
      console.error('Telling windows about rewritten notes failed:', error);
    }
  }
}
