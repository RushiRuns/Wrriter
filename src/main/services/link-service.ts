import * as fs from 'fs';
import * as path from 'path';
import { Result, ok, err } from '../../shared/result';
import { JobService } from './job-service';
import { IndexClient } from './index-client';
import { VaultReader } from './vault-reader';
import { SafeWriter } from './safe-writer';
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
import { getFolderNameValidationError, getPathLengthError } from '../../shared/domain/names';

export interface LinkServiceOptions {
  jobService: JobService;
  indexClient?: IndexClient | undefined;
  vaultReader?: VaultReader | undefined;
  safeWriter?: SafeWriter | undefined;
  /** Called with the notes a job has rewritten, so open windows can refresh them at once */
  onNotesRewritten?: ((files: string[]) => void) | undefined;
}

export class LinkService {
  private readonly onNotesRewritten?: ((files: string[]) => void) | undefined;

  private readonly jobService: JobService;
  private readonly indexClient?: IndexClient | undefined;
  private readonly vaultReader: VaultReader;
  private readonly safeWriter: SafeWriter;

  constructor(options: LinkServiceOptions) {
    this.jobService = options.jobService;
    this.indexClient = options.indexClient;
    this.vaultReader = options.vaultReader ?? new VaultReader();
    this.safeWriter = options.safeWriter ?? new SafeWriter();
    this.onNotesRewritten = options.onNotesRewritten;

    // 1. Register note.rename handler so interrupted jobs resume automatically on launch
    this.jobService.registerHandler('note.rename', async (vaultRoot, relPath, params) => {
      const fullPath = path.join(vaultRoot, relPath);
      if (!fs.existsSync(fullPath)) return null;

      const content = await fs.promises.readFile(fullPath, 'utf8');
      // The source note path lets the plan rewrite only links that point at the renamed note
      const plan = planNoteRenameLinks(content, params as NoteRenameJobParams, relPath);
      if (!plan.changed) return null;
      return plan.newText;
    });

    // 2. Register folder.rename handler
    this.jobService.registerHandler('folder.rename', async (vaultRoot, relPath, params) => {
      const fullPath = path.join(vaultRoot, relPath);
      if (!fs.existsSync(fullPath)) return null;

      const content = await fs.promises.readFile(fullPath, 'utf8');
      const plan = planFolderRenameLinks(content, params as FolderRenameJobParams, relPath);
      if (!plan.changed) return null;
      return plan.newText;
    });

    // 3. Register note.move handler
    this.jobService.registerHandler('note.move', async (vaultRoot, relPath, params) => {
      const fullPath = path.join(vaultRoot, relPath);
      if (!fs.existsSync(fullPath)) return null;

      const content = await fs.promises.readFile(fullPath, 'utf8');
      const isMoved = relPath === (params as NoteMoveJobParams).newNoteRelPath;
      const plan = planNoteMoveLinks(content, params as NoteMoveJobParams, isMoved);
      if (!plan.changed) return null;
      return plan.newText;
    });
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
  ): Promise<Result<{ jobId?: string; affectedCount: number }>> {
    const normOld = normalizeSlashes(oldRelPath);
    const normNew = normalizeSlashes(newRelPath);

    const oldFullPath = path.join(vaultRoot, normOld);
    const newFullPath = path.join(vaultRoot, normNew);

    if (!fs.existsSync(oldFullPath)) {
      return err({ kind: 'notFound' });
    }

    const renameTooLong = getPathLengthError(newFullPath);
    if (renameTooLong) return err({ kind: 'validation', field: 'newPath', reason: renameTooLong });

    // 1. Rename file on disk first
    const newDir = path.dirname(newFullPath);
    if (!fs.existsSync(newDir)) {
      await fs.promises.mkdir(newDir, { recursive: true });
    }

    try {
      await fs.promises.rename(oldFullPath, newFullPath);
    } catch (error: any) {
      return err({ kind: 'unexpected', message: error?.message || 'Failed to rename note' });
    }

    // Notify index of note rename
    if (this.indexClient) {
      void this.indexClient.noteDeleted(normOld);
      void this.indexClient.noteChanged(normNew);
    }

    // 2. Discover notes containing links to the renamed note
    const oldFileName = path.basename(normOld).replace(/\.md$/i, '');
    const newFileName = path.basename(normNew).replace(/\.md$/i, '');
    const oldPathWithoutMd = normOld.replace(/\.md$/i, '');
    const newPathWithoutMd = normNew.replace(/\.md$/i, '');

    const filesToUpdate = await this.findLinkingNotes(
      vaultRoot,
      normOld,
      normNew,
      [`[[${oldFileName}`, `[[${oldPathWithoutMd}`, `${oldFileName}.md`]
    );
    if (filesToUpdate.length === 0) {
      return ok({ affectedCount: 0 });
    }

    // 3. Submit persistent job. Notes that share the renamed note's name are passed along so
    // that a link to one of those other notes is not rewritten.
    let renamedNoteModified = 0;
    try {
      renamedNoteModified = (await fs.promises.stat(newFullPath)).mtimeMs;
    } catch {
      // Without a modified time the plan falls back to the folder rule only
    }
    const params: NoteRenameJobParams = {
      oldTitle: oldFileName,
      newTitle: newFileName,
      oldPath: oldPathWithoutMd,
      newPath: newPathWithoutMd,
      sameNameNotes: await this.findSameNameNotes(vaultRoot, oldFileName, [normOld, normNew]),
      renamedNoteModified
    };

    const submitRes = await this.jobService.submitJob(
      vaultId,
      vaultRoot,
      'note.rename',
      filesToUpdate,
      params
    );

    if (!submitRes.ok) return submitRes;
    this.reindexRewritten(filesToUpdate);

    return ok({
      jobId: submitRes.value.id,
      affectedCount: filesToUpdate.length
    });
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

    if (!fs.existsSync(oldFullPath)) {
      return err({ kind: 'notFound' });
    }

    if (fs.existsSync(newFullPath) && normOld.toLowerCase() !== normNew.toLowerCase()) {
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

    // 2. Control goes back at once. Finding the notes that link into the folder means reading
    // the vault, which on a large vault takes long, so it runs after this call has returned.
    // The number of notes is not known yet, so affectedCount is 0.
    void this.updateLinksAfterFolderRename(vaultId, vaultRoot, normOld, normNew).catch((error) => {
      console.error('Folder rename link update failed:', error);
    });

    return ok({ affectedCount: 0 });
  }

  /**
   * Finds notes with path-style wikilinks or image links into the renamed folder (and the notes
   * that now live in it), then rewrites them with a persistent job.
   */
  private async updateLinksAfterFolderRename(
    vaultId: string,
    vaultRoot: string,
    normOld: string,
    normNew: string
  ): Promise<void> {
    const affectedFiles = new Set<string>();
    const scanRes = await this.vaultReader.listNotes(vaultRoot, { previews: false });
    if (scanRes.ok) {
      const searchPattern1 = `[[${normOld}/`.toLowerCase();
      const searchPattern2 = `(${normOld}/`.toLowerCase();

      for (const note of scanRes.value) {
        // If note was inside the moved folder, its path now starts with normNew
        const isInsideNew = note.path.startsWith(`${normNew}/`);
        const readRes = await this.vaultReader.read(vaultRoot, note.path);
        if (readRes.ok) {
          const text = readRes.value.text.toLowerCase();
          if (text.includes(searchPattern1) || text.includes(searchPattern2) || isInsideNew) {
            affectedFiles.add(note.path);
          }
        }
      }
    }

    const filesToUpdate = Array.from(affectedFiles);
    if (filesToUpdate.length === 0) return;

    const params: FolderRenameJobParams = {
      oldFolderRelPath: normOld,
      newFolderRelPath: normNew
    };

    const submitRes = await this.jobService.submitJob(vaultId, vaultRoot, 'folder.rename', filesToUpdate, params);
    if (submitRes.ok) {
      this.reindexRewritten(filesToUpdate);
    }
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
  ): Promise<Result<{ jobId?: string; affectedCount: number }>> {
    const normOld = normalizeSlashes(oldRelPath);
    const normNew = normalizeSlashes(newRelPath);

    const oldFullPath = path.join(vaultRoot, normOld);
    const newFullPath = path.join(vaultRoot, normNew);

    if (!fs.existsSync(oldFullPath)) {
      return err({ kind: 'notFound' });
    }

    const moveTooLong = getPathLengthError(newFullPath);
    if (moveTooLong) return err({ kind: 'validation', field: 'newPath', reason: moveTooLong });

    const newDir = path.dirname(newFullPath);
    if (!fs.existsSync(newDir)) {
      await fs.promises.mkdir(newDir, { recursive: true });
    }

    try {
      await fs.promises.rename(oldFullPath, newFullPath);
    } catch (error: any) {
      return err({ kind: 'unexpected', message: error?.message || 'Failed to move note' });
    }

    if (this.indexClient) {
      void this.indexClient.noteDeleted(normOld);
      void this.indexClient.noteChanged(normNew);
    }

    const oldPathWithoutMd = normOld.replace(/\.md$/i, '');

    const params: NoteMoveJobParams = {
      oldNoteRelPath: normOld,
      newNoteRelPath: normNew
    };

    // 1. The moved note itself needs its image paths rebased. It is one file and the note the
    // user has just moved, so this part is finished before control goes back.
    const selfRes = await this.jobService.submitJob(vaultId, vaultRoot, 'note.move', [normNew], params);
    if (!selfRes.ok) return selfRes;
    this.reindexRewritten([normNew]);

    // 2. Links in other notes are found and rewritten after control has gone back
    void this.updateLinksAfterNoteMove(vaultId, vaultRoot, normOld, normNew, oldPathWithoutMd, params).catch(
      (error) => {
        console.error('Note move link update failed:', error);
      }
    );

    return ok({
      jobId: selfRes.value.id,
      affectedCount: 1
    });
  }

  private async updateLinksAfterNoteMove(
    vaultId: string,
    vaultRoot: string,
    normOld: string,
    normNew: string,
    oldPathWithoutMd: string,
    params: NoteMoveJobParams
  ): Promise<void> {
    const filesToUpdate = await this.findLinkingNotes(vaultRoot, normOld, normNew, [`[[${oldPathWithoutMd}`]);
    if (filesToUpdate.length === 0) return;

    const submitRes = await this.jobService.submitJob(vaultId, vaultRoot, 'note.move', filesToUpdate, params);
    if (submitRes.ok) {
      this.reindexRewritten(filesToUpdate);
    }
  }

  /**
   * Finds the notes that link to a note that was renamed or moved: from the index when it knows
   * of any, otherwise by reading the vault. The reading is not case sensitive, because link
   * matching is not (so [[work/note]] finds Work/Note.md).
   */
  private async findLinkingNotes(
    vaultRoot: string,
    normOld: string,
    normNew: string,
    needles: readonly string[]
  ): Promise<string[]> {
    const candidateFiles = new Set<string>();
    const oldFileName = path.basename(normOld).replace(/\.md$/i, '');
    const oldPathWithoutMd = normOld.replace(/\.md$/i, '');

    if (this.indexClient) {
      const backlinksRes = await this.indexClient.getBacklinks(oldFileName, oldPathWithoutMd);
      if (backlinksRes.ok) {
        for (const bl of backlinksRes.value) {
          if (bl.sourcePath !== normOld && bl.sourcePath !== normNew) {
            candidateFiles.add(bl.sourcePath);
          }
        }
      }
    }

    // If the index had no records, scan vault files
    if (candidateFiles.size === 0) {
      const scanRes = await this.vaultReader.listNotes(vaultRoot, { previews: false });
      if (scanRes.ok) {
        const lowerNeedles = needles.map((n) => n.toLowerCase());
        for (const note of scanRes.value) {
          if (note.path === normOld || note.path === normNew) continue;
          const readRes = await this.vaultReader.read(vaultRoot, note.path);
          if (readRes.ok) {
            const lower = readRes.value.text.toLowerCase();
            if (lowerNeedles.some((needle) => lower.includes(needle))) {
              candidateFiles.add(note.path);
            }
          }
        }
      }
    }

    return Array.from(candidateFiles);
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
