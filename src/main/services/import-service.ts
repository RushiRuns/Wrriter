import * as fs from 'fs';
import * as path from 'path';
import { SafeWriter } from './safe-writer';
import { AttachmentService } from './attachment-service';
import { Result, ok, err } from '../../shared/result';
import { IdGenerator, SystemIdGenerator } from '../../shared/id-generator';
import { parseFrontmatter, updateFrontmatter, formatCreatedDate } from '../../shared/domain/frontmatter';
import { formatClashName } from '../../shared/domain/names';
import type {
  ImportProgressEvent,
  ImportResultSummary
} from '../../shared/ipc/contracts';

export interface ImportServiceOptions {
  readonly safeWriter?: SafeWriter | undefined;
  /** Makes the note that holds a dropped file; by default one built on the same safe writer */
  readonly attachmentService?: AttachmentService | undefined;
  readonly idGenerator?: IdGenerator | undefined;
  /**
   * Called with the vault-relative path of each note this service makes (a note that holds a dropped
   * file). The note is written through the safe writer, whose writes the file watcher ignores as
   * Wrriter's own, so without this the index never hears of it and it does not show in the list.
   */
  readonly onNotesCreated?: ((relPaths: string[]) => void) | undefined;
  readonly concurrency?: number | undefined;
  readonly dialogShowOpenDialog?:
    | ((options: any) => Promise<{ canceled: boolean; filePaths: string[] }>)
    | undefined;
}

export interface CollectedImportItem {
  readonly sourcePath: string;
  readonly targetRelDir: string;
  readonly originalName: string;
  readonly isMarkdown: boolean;
  /**
   * A file that is dropped by itself and is not a note: it becomes a new note that holds it, titled
   * with the file name. Files found inside a dropped folder are not this; they are copied alongside.
   */
  readonly asNote?: boolean;
}

export interface PlannedImportItem extends CollectedImportItem {
  readonly destRelPath: string;
  readonly wasRenamed: boolean;
}

interface ActiveJob {
  readonly jobId: string;
  isCancelled: boolean;
  completed: number;
  total: number;
  notesCount: number;
  otherFilesCount: number;
  renamedCount: number;
  currentFile: string;
}

/**
 * Formats canonical summary string per Features 5 / M4 spec:
 * e.g. "Imported 1,204 notes, 3 renamed because the name already existed"
 */
export function formatImportSummary(
  notesCount: number,
  otherFilesCount: number,
  renamedCount: number,
  cancelled = false
): string {
  const parts: string[] = [];

  if (notesCount > 0) {
    parts.push(`${notesCount.toLocaleString()} note${notesCount === 1 ? '' : 's'}`);
  }
  if (otherFilesCount > 0) {
    parts.push(`${otherFilesCount.toLocaleString()} other file${otherFilesCount === 1 ? '' : 's'}`);
  }
  if (parts.length === 0) {
    parts.push('0 files');
  }

  const itemsText = parts.join(' and ');
  const renameText =
    renamedCount > 0
      ? `, ${renamedCount.toLocaleString()} renamed because the name already existed`
      : '';

  if (cancelled) {
    return `Import cancelled. Imported ${itemsText}${renameText}`;
  }
  return `Imported ${itemsText}${renameText}`;
}

export class ImportService {
  private readonly safeWriter: SafeWriter;
  private readonly idGen: IdGenerator;
  private readonly concurrency: number;
  private readonly onNotesCreated: ((relPaths: string[]) => void) | undefined;
  private readonly dialogShowOpenDialog?:
    | ((options: any) => Promise<{ canceled: boolean; filePaths: string[] }>)
    | undefined;

  private readonly attachmentService: AttachmentService;
  /** Notes that hold a dropped file are made one at a time, so two files cannot pick the same note name */
  private noteQueue: Promise<unknown> = Promise.resolve();

  private readonly activeJobs = new Map<string, ActiveJob>();
  private readonly progressListeners: ((progress: ImportProgressEvent) => void)[] = [];
  private readonly completedListeners: ((result: ImportResultSummary) => void)[] = [];

  constructor(options: ImportServiceOptions = {}) {
    this.safeWriter = options.safeWriter ?? new SafeWriter();
    this.onNotesCreated = options.onNotesCreated;
    this.attachmentService = options.attachmentService ?? new AttachmentService({ safeWriter: this.safeWriter });
    this.idGen = options.idGenerator ?? new SystemIdGenerator();
    this.concurrency = options.concurrency ?? 10;
    this.dialogShowOpenDialog = options.dialogShowOpenDialog;
  }

  onProgress(listener: (progress: ImportProgressEvent) => void): () => void {
    this.progressListeners.push(listener);
    return () => {
      const idx = this.progressListeners.indexOf(listener);
      if (idx >= 0) this.progressListeners.splice(idx, 1);
    };
  }

  onCompleted(listener: (result: ImportResultSummary) => void): () => void {
    this.completedListeners.push(listener);
    return () => {
      const idx = this.completedListeners.indexOf(listener);
      if (idx >= 0) this.completedListeners.splice(idx, 1);
    };
  }

  private dispatchProgress(progress: ImportProgressEvent): void {
    for (const listener of this.progressListeners) {
      try {
        listener(progress);
      } catch {}
    }
  }

  private dispatchCompleted(summary: ImportResultSummary): void {
    for (const listener of this.completedListeners) {
      try {
        listener(summary);
      } catch {}
    }
  }

  /**
   * Cancels a currently running import job.
   * Cancelling stops workers immediately and keeps what was already copied.
   */
  cancel(jobId: string): Result<boolean> {
    const job = this.activeJobs.get(jobId);
    if (!job) {
      return ok(false);
    }
    job.isCancelled = true;
    return ok(true);
  }

  /**
   * Retrieves status of an import job.
   */
  getStatus(jobId: string): Result<ImportProgressEvent | null> {
    const job = this.activeJobs.get(jobId);
    if (!job) return ok(null);
    const percent = job.total > 0 ? Math.round((job.completed / job.total) * 100) : 100;
    return ok({
      jobId,
      completed: job.completed,
      total: job.total,
      currentFile: job.currentFile,
      percent
    });
  }

  /**
   * Opens the native OS file/folder picker and runs the import job.
   */
  async pickAndImport(
    vaultRoot: string,
    targetFolderRelPath = '',
    pickerType: 'files' | 'folder' = 'files'
  ): Promise<Result<ImportResultSummary | null>> {
    let filePaths: string[] = [];

    if (this.dialogShowOpenDialog) {
      const dialogOpts: any = {
        title: pickerType === 'folder' ? 'Select Folder to Import' : 'Select Notes to Import',
        properties: pickerType === 'folder' ? ['openDirectory'] : ['openFile', 'multiSelections'],
        filters:
          pickerType === 'folder'
            ? undefined
            : [
                { name: 'Markdown and Text Files', extensions: ['md', 'markdown', 'txt'] },
                { name: 'All Files', extensions: ['*'] }
              ]
      };
      const res = await this.dialogShowOpenDialog(dialogOpts);
      if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
        return ok(null);
      }
      filePaths = res.filePaths;
    } else {
      let electronDialog: typeof import('electron').dialog | null = null;
      try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        electronDialog = require('electron').dialog;
      } catch {}

      if (electronDialog?.showOpenDialog) {
        const dialogOpts: any = {
          title: pickerType === 'folder' ? 'Select Folder to Import' : 'Select Notes to Import',
          properties: pickerType === 'folder' ? ['openDirectory'] : ['openFile', 'multiSelections'],
          filters:
            pickerType === 'folder'
              ? undefined
              : [
                  { name: 'Markdown and Text Files', extensions: ['md', 'markdown', 'txt'] },
                  { name: 'All Files', extensions: ['*'] }
                ]
        };
        const res = await electronDialog.showOpenDialog(dialogOpts);
        if (res.canceled || !res.filePaths || res.filePaths.length === 0) {
          return ok(null);
        }
        filePaths = res.filePaths;
      } else {
        return ok(null);
      }
    }

    return this.importPaths(vaultRoot, targetFolderRelPath, filePaths);
  }

  /**
   * Main import engine:
   * Takes a list of external source file/folder paths and copies them into the vault.
   * Runs as a job with progress reporting, cancellation, clash numbering,
   * creation date assignment, modified time preservation, and atomic file copying.
   */
  async importPaths(
    vaultRoot: string,
    targetFolderRelPath: string,
    sourcePaths: readonly string[]
  ): Promise<Result<ImportResultSummary>> {
    if (!fs.existsSync(vaultRoot)) {
      return err({ kind: 'vaultUnavailable' });
    }

    const cleanTargetFolder = targetFolderRelPath
      .trim()
      .replace(/\\/g, '/')
      .replace(/^\/+|\/+$/g, '');

    const jobId = `import-${this.idGen.nextId()}`;

    // 1. Collect all files to import recursively
    const collectedItems: CollectedImportItem[] = [];
    for (const src of sourcePaths) {
      if (!src || !fs.existsSync(src)) continue;

      // Prevent importing vault into itself
      const resolvedSrc = path.resolve(src).toLowerCase();
      const resolvedVault = path.resolve(vaultRoot).toLowerCase();
      if (resolvedSrc === resolvedVault || resolvedSrc.startsWith(resolvedVault + path.sep)) {
        continue;
      }

      await this.collectSourceItem(src, cleanTargetFolder, collectedItems, true);
    }

    if (collectedItems.length === 0) {
      const summaryResult: ImportResultSummary = {
        jobId,
        summary: 'No files imported',
        cancelled: false,
        notesCount: 0,
        otherFilesCount: 0,
        renamedCount: 0
      };
      this.dispatchCompleted(summaryResult);
      return ok(summaryResult);
    }

    // 2. Plan destination paths and resolve clash numbers
    const plannedItems = this.planDestinations(vaultRoot, collectedItems);

    // 3. Initialize active job
    const activeJob: ActiveJob = {
      jobId,
      isCancelled: false,
      completed: 0,
      total: plannedItems.length,
      notesCount: 0,
      otherFilesCount: 0,
      renamedCount: 0,
      currentFile: plannedItems[0]?.originalName ?? ''
    };
    this.activeJobs.set(jobId, activeJob);

    // Initial 0% progress dispatch
    this.dispatchProgress({
      jobId,
      completed: 0,
      total: plannedItems.length,
      currentFile: activeJob.currentFile,
      percent: 0
    });

    // 4. Parallel worker pool
    let itemIndex = 0;
    let lastProgressTime = Date.now();

    const worker = async (): Promise<void> => {
      while (itemIndex < plannedItems.length) {
        if (activeJob.isCancelled) break;

        const currentIndex = itemIndex++;
        const item = plannedItems[currentIndex]!;
        activeJob.currentFile = item.originalName;

        try {
          await this.processItem(vaultRoot, jobId, item, activeJob);
        } catch (error) {
          console.error(`Import failed for ${item.sourcePath}:`, error);
        }

        activeJob.completed++;

        // Throttle progress dispatches to at most once per 100 ms (or on final item)
        const now = Date.now();
        if (now - lastProgressTime >= 100 || activeJob.completed === activeJob.total) {
          lastProgressTime = now;
          const percent = Math.round((activeJob.completed / activeJob.total) * 100);
          this.dispatchProgress({
            jobId,
            completed: activeJob.completed,
            total: activeJob.total,
            currentFile: item.originalName,
            percent
          });
        }
      }
    };

    const workerCount = Math.min(this.concurrency, plannedItems.length);
    const workers = Array.from({ length: workerCount }, () => worker());
    await Promise.all(workers);

    // 5. Final summary
    const summary = formatImportSummary(
      activeJob.notesCount,
      activeJob.otherFilesCount,
      activeJob.renamedCount,
      activeJob.isCancelled
    );

    const resultSummary: ImportResultSummary = {
      jobId,
      summary,
      cancelled: activeJob.isCancelled,
      notesCount: activeJob.notesCount,
      otherFilesCount: activeJob.otherFilesCount,
      renamedCount: activeJob.renamedCount
    };

    this.activeJobs.delete(jobId);
    this.dispatchCompleted(resultSummary);
    return ok(resultSummary);
  }

  private async collectSourceItem(
    sourcePath: string,
    targetRelDir: string,
    outList: CollectedImportItem[],
    isDropped = false
  ): Promise<void> {
    const stat = await fs.promises.stat(sourcePath);

    if (stat.isFile()) {
      const originalName = path.basename(sourcePath);
      const isMarkdown = /\.md$/i.test(originalName);
      outList.push({
        sourcePath,
        targetRelDir,
        originalName,
        isMarkdown,
        // A file dropped by itself becomes a note that holds it (Features 5)
        ...(isDropped && !isMarkdown ? { asNote: true } : {})
      });
      return;
    }

    if (stat.isDirectory()) {
      const folderName = path.basename(sourcePath);
      const nextTargetDir = targetRelDir ? `${targetRelDir}/${folderName}` : folderName;

      const entries = await fs.promises.readdir(sourcePath, { withFileTypes: true });
      for (const entry of entries) {
        // Skip hidden dot-files/folders (like .git, .DS_Store)
        if (entry.name.startsWith('.')) continue;

        const entryPath = path.join(sourcePath, entry.name);
        if (entry.isDirectory()) {
          await this.collectSourceItem(entryPath, nextTargetDir, outList);
        } else if (entry.isFile()) {
          const isMarkdown = /\.md$/i.test(entry.name);
          outList.push({
            sourcePath: entryPath,
            targetRelDir: nextTargetDir,
            originalName: entry.name,
            isMarkdown
          });
        }
      }
    }
  }

  private planDestinations(
    vaultRoot: string,
    items: readonly CollectedImportItem[]
  ): PlannedImportItem[] {
    const planned: PlannedImportItem[] = [];
    const reservedRelPaths = new Set<string>();

    for (const item of items) {
      // A file that becomes a note gets its note name when it is made (one at a time)
      if (item.asNote) {
        planned.push({ ...item, destRelPath: '', wasRenamed: false });
        continue;
      }

      const ext = path.extname(item.originalName);
      const titleOrBase = path.basename(item.originalName, ext);

      let candidate = item.originalName;
      let destRelPath = item.targetRelDir ? `${item.targetRelDir}/${candidate}` : candidate;
      let clashIndex = 2;
      let wasRenamed = false;

      while (
        fs.existsSync(path.join(vaultRoot, destRelPath)) ||
        reservedRelPaths.has(destRelPath.toLowerCase())
      ) {
        candidate = formatClashName(titleOrBase, clashIndex, ext);
        destRelPath = item.targetRelDir ? `${item.targetRelDir}/${candidate}` : candidate;
        clashIndex++;
        wasRenamed = true;
      }

      reservedRelPaths.add(destRelPath.toLowerCase());
      planned.push({
        ...item,
        destRelPath,
        wasRenamed
      });
    }

    return planned;
  }

  private async processItem(
    vaultRoot: string,
    jobId: string,
    item: PlannedImportItem,
    job: ActiveJob
  ): Promise<void> {
    if (job.isCancelled) return;

    if (item.asNote) {
      await this.importFileAsNote(vaultRoot, item, job);
      return;
    }

    const fullDestPath = path.join(vaultRoot, item.destRelPath);
    const fullDestDir = path.dirname(fullDestPath);
    await fs.promises.mkdir(fullDestDir, { recursive: true });

    const stat = await fs.promises.stat(item.sourcePath);
    const tempFileName = `._imp_tmp_${jobId}_${this.idGen.nextId()}`;
    const tempPath = path.join(fullDestDir, tempFileName);

    try {
      if (item.isMarkdown) {
        // Markdown note: copy with original text, adding created: only if missing
        const sourceText = await fs.promises.readFile(item.sourcePath, 'utf8');
        const parsed = parseFrontmatter(sourceText);
        let finalText = sourceText;

        if (!parsed.created && !parsed.isBroken) {
          const createdDate =
            stat.birthtime && stat.birthtime.getTime() > 0
              ? stat.birthtime
              : stat.ctime && stat.ctime.getTime() > 0
              ? stat.ctime
              : stat.mtime;

          finalText = updateFrontmatter(sourceText, {
            created: formatCreatedDate(createdDate)
          });
        }

        await fs.promises.writeFile(tempPath, finalText, 'utf8');
        if (job.isCancelled) return;

        await this.atomicRenameWithRetry(tempPath, fullDestPath, 3);
        job.notesCount++;
      } else {
        // Non-markdown file: copied alongside in the exact same structure
        await fs.promises.copyFile(item.sourcePath, tempPath);
        if (job.isCancelled) return;

        await this.atomicRenameWithRetry(tempPath, fullDestPath, 3);
        job.otherFilesCount++;
      }

      // Preserve the original modified time
      await fs.promises.utimes(fullDestPath, stat.atime, stat.mtime);

      if (item.wasRenamed) {
        job.renamedCount++;
      }
    } finally {
      // Clean up temporary file if left behind (e.g. if cancelled before rename)
      if (fs.existsSync(tempPath)) {
        try {
          await fs.promises.unlink(tempPath);
        } catch {}
      }
    }
  }

  /**
   * A file dropped by itself that is not a note: the file is saved in attachments/ and a new note,
   * named and titled with the file name, holds it. Wrriter lists only notes, so a loose copy would
   * not be seen. Counts as a note, and as renamed if the note name had to be numbered.
   */
  private async importFileAsNote(vaultRoot: string, item: PlannedImportItem, job: ActiveJob): Promise<void> {
    const run = this.noteQueue.then(async () => {
      if (job.isCancelled) return;
      const res = await this.attachmentService.importFileAsNote(vaultRoot, item.targetRelDir, item.sourcePath);
      if (!res.ok) {
        throw new Error(`Could not make a note for ${item.originalName}: ${JSON.stringify(res.error)}`);
      }
      job.notesCount++;
      this.onNotesCreated?.([res.value.notePath]);
      if (path.posix.basename(res.value.notePath) !== `${res.value.title}.md`) {
        job.renamedCount++;
      }
    });
    this.noteQueue = run.catch(() => undefined);
    await run;
  }

  private async atomicRenameWithRetry(source: string, destination: string, retries: number): Promise<void> {
    let attempt = 0;
    while (attempt <= retries) {
      try {
        await fs.promises.rename(source, destination);
        return;
      } catch (err: any) {
        if ((err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'ENOENT') && attempt < retries) {
          attempt++;
          await new Promise((r) => setTimeout(r, 20 * Math.pow(2, attempt)));
          continue;
        }
        throw err;
      }
    }
  }
}
