import { randomUUID } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Result, ok, err } from '../../shared/result';
import { JobService } from './job-service';
import type { PersistentJob } from '../store/jobs-store';
import { IndexClient } from './index-client';
import { VaultReader } from './vault-reader';
import { SafeWriter } from './safe-writer';
import { OrderService } from './order-service';
import {
  planNoteRenameLinks,
  planFolderRenameLinks,
  planNoteMoveLinks,
  planBatchMoveLinks,
  type BatchMove,
  type NoteRenameJobParams,
  type FolderRenameJobParams,
  type NoteMoveJobParams
} from '../../shared/domain/job-plans';
import { deriveFileNameFromTitle } from '../../shared/domain/titles';
import { normalizeSlashes, getParentDir } from '../../shared/domain/image-paths';
import { getFolderNameValidationError, getPathLengthError, formatClashName } from '../../shared/domain/names';
import { pathExists, planWithExists } from '../platform/path-exists';
import { resolveInsideVault } from './vault-reader';
import type { BatchFailure, MoveNotesResult } from '../../shared/ipc/contracts';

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
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === 'EEXIST') return false;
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

/** A rename that a saved job follows, until it is known to have happened */
interface Unconfirmed {
  readonly from: string;
  readonly to: string;
  readonly kind: 'note' | 'folder';
}

/** Whether there is an entry at this path with exactly these capitals in its name */
async function hasEntry(vaultRoot: string, relPath: string): Promise<boolean> {
  try {
    const names = await fs.promises.readdir(path.join(vaultRoot, path.posix.dirname(relPath)));
    return names.includes(path.posix.basename(relPath));
  } catch {
    return false;
  }
}

/**
 * Renames a folder. Windows refuses while anything holds a file inside it open, which the index or a
 * virus scanner does for a moment, so a refusal is tried again before it is believed.
 */
async function renameFolder(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await fs.promises.rename(from, to);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 8 || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * 60));
    }
  }
}

/** What a move of several notes saves with its job, before any file is touched */
type BatchMoveParams = {
  readonly batchId: string;
  readonly moves: readonly BatchMove[];
};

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
  /** Told when the files of a move of several notes are renamed, before the links are done */
  private readonly batchRenamed = new Map<string, (outcome: MoveNotesResult) => void>();

  constructor(options: LinkServiceOptions) {
    this.jobService = options.jobService;
    this.indexClient = options.indexClient;
    this.vaultReader = options.vaultReader ?? new VaultReader();
    this.safeWriter = options.safeWriter ?? new SafeWriter();
    this.onNotesRewritten = options.onNotesRewritten;
    this.orderService = options.orderService ?? new OrderService(this.safeWriter);

    // A rename or move saves its jobs before it touches the file. After a quit, they run only if the
    // rename happened
    const renamed = (vaultRoot: string, params: Record<string, unknown>) =>
      this.finishCutOffRename(vaultRoot, params['unconfirmed'] as Unconfirmed | undefined);
    for (const type of ['note.rename', 'note.move', 'folder.rename']) this.jobService.registerResumeCheck(type, renamed);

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
    // 4. Several notes moved at once: the finder renames them, then looks for the links
    this.jobService.registerHandler('notes.move', async (vaultRoot, relPath, params) => {
      const fullPath = path.join(vaultRoot, relPath);
      if (!await pathExists(fullPath)) return null;

      const content = await fs.promises.readFile(fullPath, 'utf8');
      const { moves } = params as BatchMoveParams;
      const plan = await planWithExists(vaultRoot, (exists) => planBatchMoveLinks(content, moves, relPath, exists));
      return plan.changed ? plan.newText : null;
    });
    this.jobService.registerFinder('notes.move', async (vaultRoot, params) => {
      const { batchId, moves } = params as BatchMoveParams;
      const { done, failed } = await this.renameBatch(vaultRoot, moves);
      this.batchRenamed.get(batchId)?.({ moved: done.map(({ from, to }) => ({ from, to })), failed });
      this.batchRenamed.delete(batchId);

      const files = done.length === 0 ? [] : await this.findNotesToRewrite(
        vaultRoot,
        (text, relPath) =>
          planWithExists(vaultRoot, (exists) => planBatchMoveLinks(text, done, relPath, exists).changed)
      );
      return { files, params: { batchId, moves: done } };
    });
  }

  /**
   * Looks after a rename whose jobs were saved but not yet told it had happened. False when it had
   * not: then nothing is to be rewritten.
   */
  private async finishCutOffRename(vaultRoot: string, change: Unconfirmed | undefined): Promise<boolean> {
    if (!change) return true;
    if (!await hasEntry(vaultRoot, change.from)) {
      await this.orderService.relocate(vaultRoot, change);
      return true;
    }
    // The empty file that held the new name while the rename was about to run
    if (change.kind === 'note' && change.from.toLowerCase() !== change.to.toLowerCase()) {
      const placeholder = path.join(vaultRoot, change.to);
      const stat = await fs.promises.stat(placeholder).catch(() => null);
      if (stat?.isFile() && stat.size === 0) await fs.promises.rm(placeholder, { force: true });
    }
    return false;
  }

  /** Saves one job ahead of the rename it follows */
  private prepareLinkJob(
    vaultId: string,
    vaultRoot: string,
    type: string,
    files: string[] | null,
    params: object,
    change: Unconfirmed
  ): Promise<Result<PersistentJob>> {
    return this.jobService.prepareJob(vaultId, vaultRoot, type, files, { ...params, unconfirmed: change });
  }

  /**
   * Runs a saved link job. Without a list of files it returns at once. With one it returns when the
   * notes are written, unless another job is ahead.
   */
  private startLinkJob(job: PersistentJob): Promise<void> {
    return this.jobService.startJob(job, job.search ? true : 'whenBusy', (_job, covered) =>
      this.reindexRewritten(covered)
    );
  }

  /**
   * Moves several notes into a folder as one job. Where each note goes is decided and saved before
   * the first file is touched, so a quit halfway finishes at the next start. Resolves when the files
   * are renamed; the links are rewritten after that.
   */
  async moveNotesWithLinks(
    vaultId: string,
    vaultRoot: string,
    paths: readonly string[],
    folderRelPath: string
  ): Promise<Result<MoveNotesResult>> {
    const planned = await this.planBatchMoves(vaultRoot, paths, normalizeSlashes(folderRelPath));
    if (!planned.ok) return planned;
    const { moves, failed } = planned.value;
    if (moves.length === 0) return ok({ moved: [], failed });

    const batchId = `batch-${randomUUID()}`;
    let report: (outcome: MoveNotesResult) => void = () => {};
    const renamed = new Promise<MoveNotesResult>((resolve) => (report = resolve));
    this.batchRenamed.set(batchId, report);

    const params: BatchMoveParams = { batchId, moves };
    const jobRes = await this.jobService.submitJob(
      vaultId,
      vaultRoot,
      'notes.move',
      null,
      params as unknown as Record<string, unknown>,
      undefined,
      true,
      (_job, covered) => {
        this.reindexRewritten(covered);
        // Only still waiting when the job ended without renaming anything
        this.batchRenamed.get(batchId)?.({
          moved: [],
          failed: moves.map((m) => ({ path: m.from, reason: 'the move did not work' }))
        });
        this.batchRenamed.delete(batchId);
      }
    );
    if (!jobRes.ok) {
      this.batchRenamed.delete(batchId);
      return jobRes;
    }

    const outcome = await renamed;
    return ok({ moved: outcome.moved, failed: [...failed, ...outcome.failed] });
  }

  /** Picks a free name in the folder for each note, without touching anything */
  private async planBatchMoves(
    vaultRoot: string,
    paths: readonly string[],
    folder: string
  ): Promise<Result<{ moves: BatchMove[]; failed: BatchFailure[] }>> {
    if (folder && !resolveInsideVault(vaultRoot, folder).ok) {
      return err({ kind: 'validation', field: 'folder', reason: 'the folder is not in the vault' });
    }

    const moves: BatchMove[] = [];
    const failed: BatchFailure[] = [];
    const claimed = new Set<string>();
    const others = new Map<string, Promise<Array<{ path: string; modified: number }>>>();

    for (const from of new Set(paths.map((p) => normalizeSlashes(p)))) {
      if (!resolveInsideVault(vaultRoot, from).ok || !await pathExists(path.join(vaultRoot, from))) {
        failed.push({ path: from, reason: 'the note is not there' });
        continue;
      }
      if (getParentDir(from).toLowerCase() === folder.toLowerCase()) continue;

      const ext = path.posix.extname(from);
      const name = path.posix.basename(from, ext);
      let to: string;
      for (let index = 1; ; index++) {
        const fileName = formatClashName(name, index, ext);
        to = folder ? `${folder}/${fileName}` : fileName;
        if (!claimed.has(to.toLowerCase()) && !await pathExists(path.join(vaultRoot, to))) break;
      }
      const tooLong = getPathLengthError(path.join(vaultRoot, to));
      if (tooLong) {
        failed.push({ path: from, reason: tooLong });
        continue;
      }
      claimed.add(to.toLowerCase());

      if (path.posix.basename(to).toLowerCase() === path.posix.basename(from).toLowerCase()) {
        moves.push({ from, to });
        continue;
      }
      // The note gets a number: what a plain link meant has to be worked out before anything moves
      const key = name.toLowerCase();
      if (!others.has(key)) others.set(key, this.findSameNameNotes(vaultRoot, name, []));
      const modified = (await fs.promises.stat(path.join(vaultRoot, from))).mtimeMs;
      const sameNameNotes = (await others.get(key)!).filter((n) => n.path !== from);
      moves.push({ from, to, sameNameNotes, modified });
    }
    return ok({ moves, failed });
  }

  /** Renames the files of a batch move. Safe to run again after a quit: what has moved is left. */
  private async renameBatch(vaultRoot: string, moves: readonly BatchMove[]) {
    const done: BatchMove[] = [];
    const failed: BatchFailure[] = [];

    for (const move of moves) {
      const from = path.join(vaultRoot, move.from);
      const to = path.join(vaultRoot, move.to);
      try {
        if (await pathExists(from)) {
          await fs.promises.mkdir(path.dirname(to), { recursive: true });
          if (!await renameToFreeName(from, to)) {
            // An empty file here is the placeholder of a rename that a quit cut off
            if ((await fs.promises.stat(to)).size !== 0) {
              failed.push({ path: move.from, reason: 'a note with that name is already there' });
              continue;
            }
            await fs.promises.rename(from, to);
          }
        } else if (!await pathExists(to)) {
          continue;
        }
      } catch (error) {
        failed.push({ path: move.from, reason: error instanceof Error ? error.message : 'could not move it' });
        continue;
      }
      await this.orderService.relocate(vaultRoot, { kind: 'note', from: move.from, to: move.to });
      void this.indexClient?.noteDeleted(move.from);
      done.push(move);
    }

    if (done.length > 0) void this.indexClient?.notesBatchChanged(done.map((m) => m.to));
    return { done, failed };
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

    // The job that finds and rewrites the links is saved before the file is renamed, and runs after
    // control has gone back: leaving a note renames it, and that must not wait for the vault
    const moved = await this.moveNoteFile(vaultRoot, normOld, normalizeSlashes(newRelPath), 'Failed to rename note', async (to) => {
      const job = await this.prepareLinkJob(
        vaultId,
        vaultRoot,
        'note.rename',
        null,
        this.nameChangeParams(normOld, to),
        { from: normOld, to, kind: 'note' }
      );
      return job.ok ? ok([job.value]) : job;
    });
    if (!moved.ok) return moved;
    const { path: normNew, jobs } = moved.value;
    if (normNew === normOld) return ok({ path: normOld, affectedCount: 0 });

    for (const job of jobs) await this.startLinkJob(job);
    // The number of notes is not known yet
    return ok({ path: normNew, jobId: jobs[0]!.id, affectedCount: 0 });
  }

  /**
   * Moves the file of a note without ever replacing another one, and takes its pin, its place in the
   * manual order and its index entry with it. Resolves with the path the note has afterwards.
   */
  private async moveNoteFile(
    vaultRoot: string,
    normOld: string,
    wanted: string,
    failure: string,
    /** Saves the jobs that follow a rename to this path. Nothing is renamed if they cannot be saved */
    saveJobs: (to: string) => Promise<Result<PersistentJob[]>>
  ): Promise<Result<{ path: string; jobs: PersistentJob[] }>> {
    const oldFullPath = path.join(vaultRoot, normOld);
    if (!await pathExists(oldFullPath)) {
      return err({ kind: 'notFound' });
    }

    const newDir = path.dirname(path.join(vaultRoot, wanted));
    let normNew: string;
    let jobs: PersistentJob[] = [];
    const takeBack = async () => {
      for (const job of jobs) await this.jobService.dropJob(job);
      jobs = [];
    };
    try {
      await fs.promises.mkdir(newDir, { recursive: true });

      for (;;) {
        normNew = await freeNotePath(vaultRoot, normOld, wanted);
        if (normNew === normOld) return ok({ path: normOld, jobs });
        const newFullPath = path.join(vaultRoot, normNew);
        const tooLong = getPathLengthError(newFullPath);
        if (tooLong) return err({ kind: 'validation', field: 'newPath', reason: tooLong });

        const saved = await saveJobs(normNew);
        if (!saved.ok) return saved;
        jobs = saved.value;
        // Only the case of the name changes: the file there is this one
        if (normNew.toLowerCase() === normOld.toLowerCase()) {
          await fs.promises.rename(oldFullPath, newFullPath);
          break;
        }
        if (await renameToFreeName(oldFullPath, newFullPath)) break;
        // Taken in the meantime: another name, and other jobs
        await takeBack();
      }
    } catch (error) {
      await takeBack();
      return err({ kind: 'unexpected', message: (error as Error | undefined)?.message || failure });
    }

    await this.orderService.relocate(vaultRoot, { kind: 'note', from: normOld, to: normNew });
    if (this.indexClient) {
      void this.indexClient.noteDeleted(normOld);
      void this.indexClient.noteChanged(normNew);
    }
    return ok({ path: normNew, jobs });
  }

  /** What a job needs to rewrite the links to a note whose file name changed */
  private nameChangeParams(normOld: string, normNew: string, skipPath?: string): RenameSearchParams {
    return {
      oldTitle: path.basename(normOld).replace(/\.md$/i, ''),
      newTitle: path.basename(normNew).replace(/\.md$/i, ''),
      oldPath: normOld.replace(/\.md$/i, ''),
      newPath: normNew.replace(/\.md$/i, ''),
      ...(skipPath ? { skipPath } : {})
    };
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

    // 1. The job that rewrites the links is saved first: a quit after the rename must not lose it
    const params: FolderRenameJobParams = {
      oldFolderRelPath: normOld,
      newFolderRelPath: normNew
    };
    const job = await this.prepareLinkJob(vaultId, vaultRoot, 'folder.rename', null, params, {
      from: normOld,
      to: normNew,
      kind: 'folder'
    });
    if (!job.ok) return job;

    // 2. One rename on disk, control back at once (M3)
    try {
      const rename = () => renameFolder(oldFullPath, newFullPath);
      await (this.indexClient ? this.indexClient.whileNotReading(rename) : rename());
    } catch (error) {
      await this.jobService.dropJob(job.value);
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      const inUse = code === 'EPERM' || code === 'EACCES' || code === 'EBUSY';
      return err({
        kind: 'unexpected',
        message: inUse
          ? `The folder "${path.basename(normOld)}" is in use, so it was not moved or renamed. Close the programs that have its files open, then try again.`
          : (error as Error | undefined)?.message || 'Failed to rename folder'
      });
    }
    await this.orderService.relocate(vaultRoot, { kind: 'folder', from: normOld, to: normNew });
    // The notes keep their files but not their paths, so the index drops the old and adds the new
    void this.indexClient?.foldersChanged([normOld, normNew]);

    // 3. Control goes back at once. Finding the notes that link into the folder means reading
    // the vault, which on a large vault takes long, so the job does that after this call has
    // returned. The number of notes is not known yet, so affectedCount is 0.
    await this.startLinkJob(job.value);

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

    // Both jobs are saved before the file is moved
    const moved = await this.moveNoteFile(vaultRoot, normOld, normalizeSlashes(newRelPath), 'Failed to move note', async (to) => {
      const params: NoteMoveJobParams = { oldNoteRelPath: normOld, newNoteRelPath: to };
      const change: Unconfirmed = { from: normOld, to, kind: 'note' };
      // 1. The moved note itself needs its relative links and images rebased
      const self = await this.prepareLinkJob(vaultId, vaultRoot, 'note.move', [to], params, change);
      if (!self.ok) return self;
      // 2. Links in other notes. When the note got a number on the way, links that name it without a
      // folder need the new name too
      const numbered = path.posix.basename(normOld).toLowerCase() !== path.posix.basename(to).toLowerCase();
      const others = numbered
        ? await this.prepareLinkJob(vaultId, vaultRoot, 'note.rename', null, this.nameChangeParams(normOld, to, to), change)
        : await this.prepareLinkJob(vaultId, vaultRoot, 'note.move', null, params, change);
      if (!others.ok) {
        await this.jobService.dropJob(self.value);
        return others;
      }
      return ok([self.value, others.value]);
    });
    if (!moved.ok) return moved;
    const { path: normNew, jobs } = moved.value;
    if (normNew === normOld) return ok({ path: normOld, affectedCount: 0 });

    // The moved note is one file and the note the user has just moved, so it is written before
    // control goes back, unless a job is ahead. The others are found and rewritten after.
    for (const job of jobs) await this.startLinkJob(job);

    return ok({
      path: normNew,
      jobId: jobs[0]!.id,
      affectedCount: 1
    });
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
