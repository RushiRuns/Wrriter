import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import { execFile } from 'child_process';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';
import { Result, ok, err } from '../../shared/result';
import { SafeWriter } from './safe-writer';
import { resolveInsideVault, isVaultReachable } from './vault-reader';
import { claimNewFile, decodeImportedText, vaultContentTest } from './import-files';
import {
  computeAttachmentRelativePath,
  decodeAttachmentPath,
  detectImageTypeFromBytes,
  getExtensionForImageType,
  encodeAttachmentPath,
  formatAttachmentClashName,
  formatAttachmentMarkdown,
  formatFileSize,
  getFileTypeBadge,
  isInlineImageExtension,
  resolveAttachmentVaultPath,
  sanitizeAttachmentName
} from '../../shared/domain/attachments';
import { formatPastedImageName, formatClashName } from '../../shared/domain/names';
import { deriveNoteTitleFromFileName } from '../../shared/domain/drag-drop';
import type { AttachmentImportDroppedPathResult } from '../../shared/ipc/contracts';
import { pathExists } from '../platform/path-exists';

let electronShell: typeof import('electron').shell | null = null;
try {
  electronShell = require('electron').shell;
} catch {
  // Headless test environment
}

export interface ImportFileAsNoteOptions {
  /** Says that a note name (full path) is spoken for by a file that is not on disk yet */
  readonly isNameTaken?: ((fullPath: string) => boolean) | undefined;
}

/** The message of the error a copy ends with when it was stopped by a cancel */
export const COPY_CANCELLED_MESSAGE = 'Copy cancelled';

export interface SaveDroppedFileOptions {
  /** Called as the file is copied, with the bytes copied so far and the size of the file */
  readonly onProgress?: ((bytesDone: number, bytesTotal: number) => void) | undefined;
  /** Aborting it stops the copy and removes the unfinished file */
  readonly signal?: AbortSignal | undefined;
}

/** An unfinished copy left by a crash is removed after this long (ms) */
const STALE_COPY_AGE_MS = 24 * 60 * 60 * 1000;

export interface SavedAttachment {
  readonly fileName: string;
  readonly relativePath: string;
  readonly encodedPath: string;
  readonly isImage: boolean;
  readonly size: number;
  readonly markdown: string;
}

export interface AttachmentInfo {
  readonly exists: boolean;
  readonly size: number;
  readonly formattedSize: string;
  readonly fileName: string;
  readonly fileType: string;
  readonly absolutePath: string;
}

/**
 * Marks a folder hidden on disk, so Windows Explorer does not show it (the attachments folder is
 * hidden: SCHEMA.md). Does nothing on other systems.
 */
function hideFolderOnWindows(fullPath: string): Promise<void> {
  if (process.platform !== 'win32') return Promise.resolve();
  return new Promise((resolve, reject) => {
    execFile('attrib', ['+h', fullPath], (error) => (error ? reject(error) : resolve()));
  });
}

/** The SHA-256 of a file, read in pieces, so a big file is never held in memory whole */
function hashFile(fullPath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(fullPath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

/**
 * Puts a file on the Windows clipboard as a file, so it can be pasted into File Explorer, the
 * desktop or an email. Windows accepts a file on the clipboard only through its own mechanism, so
 * Windows PowerShell's Set-Clipboard does it. The path travels in the environment, never inside the
 * command text, so no file name can change what the command does.
 */
function copyFileToWindowsClipboard(fullPath: string): Promise<void> {
  if (process.platform !== 'win32') {
    return Promise.reject(new Error('Copying a file is only supported on Windows'));
  }
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-Command', 'Set-Clipboard -LiteralPath $env:WRRITER_COPY_PATH'],
      { env: { ...process.env, WRRITER_COPY_PATH: fullPath }, windowsHide: true },
      (error) => (error ? reject(error) : resolve())
    );
  });
}

export interface AttachmentServiceOptions {
  /** Puts a file on the clipboard as a file; replaced in tests */
  readonly copyFileToClipboard?: ((fullPath: string) => Promise<void>) | undefined;
  /** Marks the attachments folder hidden on disk; replaced in tests */
  readonly hideFolder?: ((fullPath: string) => Promise<void>) | undefined;
  readonly safeWriter: SafeWriter;
  readonly shellOpenPath?: ((fullPath: string) => Promise<string>) | undefined;
  readonly shellShowItemInFolder?: ((fullPath: string) => void) | undefined;
}

export class AttachmentService {
  private readonly safeWriter: SafeWriter;
  private readonly shellOpenPath: ((fullPath: string) => Promise<string>) | undefined;
  private readonly shellShowItemInFolder: ((fullPath: string) => void) | undefined;
  private readonly hideFolder: (fullPath: string) => Promise<void>;
  private readonly copyFileToClipboard: (fullPath: string) => Promise<void>;
  /** Attachments folders already marked hidden by this service, so it is done once per vault */
  private readonly hiddenFolders = new Set<string>();
  /** The last steps of saving a copied file (reuse, choosing the name, renaming) are done one at a time */
  private finishQueue: Promise<unknown> = Promise.resolve();

  constructor(options: AttachmentServiceOptions) {
    this.hideFolder = options.hideFolder ?? hideFolderOnWindows;
    this.copyFileToClipboard = options.copyFileToClipboard ?? copyFileToWindowsClipboard;
    this.safeWriter = options.safeWriter;
    this.shellOpenPath = options.shellOpenPath;
    this.shellShowItemInFolder = options.shellShowItemInFolder;
  }

  /**
   * Saves an attachment buffer into the vault's root attachments/ folder:
   * 1. Reuses an existing file if identical bytes (SHA-256 hash) exist.
   * 2. Sanitizes characters forbidden on Windows.
   * 3. Resolves clashing file names by appending an index number (e.g. report 2.pdf).
   * 4. Writes atomically using SafeWriter.
   * 5. Returns note-relative, percent-encoded markdown syntax.
   */
  /** Makes sure the vault's attachments folder exists, and hides it on disk once per vault */
  private async ensureAttachmentsDir(vaultRoot: string): Promise<Result<string>> {
    if (!(await isVaultReachable(vaultRoot))) return err({ kind: 'vaultUnavailable' });
    const attachmentsDir = path.join(vaultRoot, 'attachments');
    try {
      await fs.promises.mkdir(attachmentsDir, { recursive: true });
    } catch (error) {
      return err({ kind: 'unexpected', message: (error as Error | undefined)?.message || 'Failed to create attachments folder' });
    }

    // The folder is hidden on disk too, once per vault. If that fails the attachment is still saved.
    if (!this.hiddenFolders.has(attachmentsDir)) {
      this.hiddenFolders.add(attachmentsDir);
      try {
        await this.hideFolder(attachmentsDir);
      } catch (hideError) {
        console.warn('[AttachmentService] Could not hide the attachments folder:', hideError);
      }
    }
    return ok(attachmentsDir);
  }

  async saveAttachment(
    vaultRoot: string,
    noteRelPath: string,
    fileName: string,
    buffer: Buffer
  ): Promise<Result<SavedAttachment>> {
    const dirRes = await this.ensureAttachmentsDir(vaultRoot);
    if (!dirRes.ok) return dirRes;
    const attachmentsDir = dirRes.value;

    const incomingHash = crypto.createHash('sha256').update(buffer).digest('hex');

    // 1. Check for identical file reuse in attachments/
    try {
      const existingEntries = await fs.promises.readdir(attachmentsDir, { withFileTypes: true });
      for (const entry of existingEntries) {
        if (!entry.isFile() || entry.name.startsWith('.')) continue;

        const entryPath = path.join(attachmentsDir, entry.name);
        try {
          const stat = await fs.promises.stat(entryPath);
          if (stat.size === buffer.length) {
            // Same size: compare by hash, reading the stored file in pieces, not whole into memory
            const existingHash = await hashFile(entryPath);
            if (existingHash === incomingHash) {
              // Identical file reused!
              const reusedFileName = entry.name;
              const relativePath = computeAttachmentRelativePath(noteRelPath, reusedFileName);
              const encodedPath = encodeAttachmentPath(relativePath);
              const isImage = isInlineImageExtension(reusedFileName);
              const markdown = formatAttachmentMarkdown(reusedFileName, relativePath, isImage);

              return ok({
                fileName: reusedFileName,
                relativePath,
                encodedPath,
                isImage,
                size: buffer.length,
                markdown
              });
            }
          }
        } catch {
          // Skip unreadable files
        }
      }
    } catch {
      // Readdir failed, continue with save
    }

    // 2. Sanitize file name for Windows
    const sanitizedBase = sanitizeAttachmentName(fileName);

    // 3. Resolve clashes if name already taken (with different content)
    let finalFileName = sanitizedBase;
    let clashIndex = 2;
    while (await pathExists(path.join(attachmentsDir, finalFileName))) {
      finalFileName = formatAttachmentClashName(sanitizedBase, clashIndex);
      clashIndex++;
    }

    // 4. Atomically write to attachments folder
    const writeRes = await this.safeWriter.write(
      vaultRoot,
      `attachments/${finalFileName}`,
      buffer
    );
    if (!writeRes.ok) {
      return writeRes;
    }

    // 5. Format note-relative and percent-encoded paths
    const relativePath = computeAttachmentRelativePath(noteRelPath, finalFileName);
    const encodedPath = encodeAttachmentPath(relativePath);
    const isImage = isInlineImageExtension(finalFileName);
    const markdown = formatAttachmentMarkdown(finalFileName, relativePath, isImage);

    return ok({
      fileName: finalFileName,
      relativePath,
      encodedPath,
      isImage,
      size: buffer.length,
      markdown
    });
  }

  /**
   * Saves a pasted image buffer into the vault's attachments/ folder:
   * Generates standard name: "Pasted image YYYYMMDD-HHmmss" with the extension the bytes really have
   * (.png for a screenshot, .jpg for a JPEG, and so on).
   */
  async savePastedImage(
    vaultRoot: string,
    noteRelPath: string,
    buffer: Buffer
  ): Promise<Result<SavedAttachment>> {
    const defaultName = formatPastedImageName(new Date(), getExtensionForImageType(detectImageTypeFromBytes(buffer)));
    return this.saveAttachment(vaultRoot, noteRelPath, defaultName, buffer);
  }

  /**
   * Checks whether an attachment exists on disk and returns its file size and metadata.
   */
  async getAttachmentInfo(
    vaultRoot: string,
    noteRelPath: string,
    attachmentRef: string
  ): Promise<Result<AttachmentInfo>> {
    const vaultRelPath = resolveAttachmentVaultPath(noteRelPath, attachmentRef);
    const resolved = resolveInsideVault(vaultRoot, vaultRelPath);
    if (!resolved.ok) {
      return resolved;
    }

    const absPath = resolved.value;
    try {
      const stat = await fs.promises.stat(absPath);
      const fileName = path.basename(absPath);
      return ok({
        exists: true,
        size: stat.size,
        formattedSize: formatFileSize(stat.size),
        fileName,
        fileType: getFileTypeBadge(fileName),
        absolutePath: absPath
      });
    } catch {
      const rawName = path.basename(decodeAttachmentPath(attachmentRef));
      return ok({
        exists: false,
        size: 0,
        formattedSize: '',
        fileName: rawName,
        fileType: getFileTypeBadge(rawName),
        absolutePath: ''
      });
    }
  }

  /**
   * Opens the attachment using the default registered Windows application.
   */
  async openAttachment(
    vaultRoot: string,
    noteRelPath: string,
    attachmentRef: string
  ): Promise<Result<void>> {
    const vaultRelPath = resolveAttachmentVaultPath(noteRelPath, attachmentRef);
    const resolved = resolveInsideVault(vaultRoot, vaultRelPath);
    if (!resolved.ok) return resolved;

    const absPath = resolved.value;
    if (!await pathExists(absPath)) {
      return err({ kind: 'notFound' });
    }

    try {
      if (this.shellOpenPath) {
        await this.shellOpenPath(absPath);
      } else if (electronShell?.openPath) {
        await electronShell.openPath(absPath);
      }
      return ok(undefined);
    } catch (error) {
      return err({ kind: 'unexpected', message: (error as Error | undefined)?.message || 'Failed to open attachment' });
    }
  }

  /**
   * Puts the attachment file on the clipboard, so it can be pasted into File Explorer, the desktop
   * or an email. Only a file inside the vault is copied.
   */
  async copyAttachmentFile(
    vaultRoot: string,
    noteRelPath: string,
    attachmentRef: string
  ): Promise<Result<void>> {
    const vaultRelPath = resolveAttachmentVaultPath(noteRelPath, attachmentRef);
    const resolved = resolveInsideVault(vaultRoot, vaultRelPath);
    if (!resolved.ok) return resolved;

    const absPath = resolved.value;
    try {
      const stat = await fs.promises.stat(absPath);
      if (!stat.isFile()) return err({ kind: 'notFound' });
    } catch {
      return err({ kind: 'notFound' });
    }

    try {
      await this.copyFileToClipboard(absPath);
      return ok(undefined);
    } catch (error) {
      return err({ kind: 'unexpected', message: (error as Error | undefined)?.message || 'Failed to copy the file' });
    }
  }

  /**
   * Reveals the attachment in Windows File Explorer.
   */
  async showInExplorer(
    vaultRoot: string,
    noteRelPath: string,
    attachmentRef: string
  ): Promise<Result<void>> {
    const vaultRelPath = resolveAttachmentVaultPath(noteRelPath, attachmentRef);
    const resolved = resolveInsideVault(vaultRoot, vaultRelPath);
    if (!resolved.ok) return resolved;

    const absPath = resolved.value;
    if (!await pathExists(absPath)) {
      return err({ kind: 'notFound' });
    }

    try {
      if (this.shellShowItemInFolder) {
        this.shellShowItemInFolder(absPath);
      } else if (electronShell?.showItemInFolder) {
        electronShell.showItemInFolder(absPath);
      }
      return ok(undefined);
    } catch (error) {
      return err({ kind: 'unexpected', message: (error as Error | undefined)?.message || 'Failed to reveal in explorer' });
    }
  }

  /**
   * Inspects a local filesystem path dropped from File Explorer.
   * Reports whether it is a directory, its file size, and its name.
   */
  async inspectPath(
    sourcePath: string
  ): Promise<Result<{ isDirectory: boolean; size: number; name: string }>> {
    try {
      const stat = await fs.promises.stat(sourcePath);
      return ok({
        isDirectory: stat.isDirectory(),
        size: stat.size,
        name: path.basename(sourcePath)
      });
    } catch (error) {
      return err({ kind: 'unexpected', message: (error as Error | undefined)?.message || 'File not found on disk' });
    }
  }

  /**
   * Saves a local file dropped onto a note into the vault attachments folder.
   *
   * The file is copied in pieces into an unfinished file beside its final place, so it is never
   * held in memory whole (a file over 2 GB works), progress is real, and a cancel removes the
   * unfinished file. When the copy is complete, a file already stored with exactly the same bytes is
   * reused; otherwise the unfinished file is renamed to its final name (numbered if the name is taken).
   */
  async saveDroppedFile(
    vaultRoot: string,
    noteRelPath: string,
    sourcePath: string,
    options: SaveDroppedFileOptions = {}
  ): Promise<Result<SavedAttachment>> {
    const cancelled = () => err({ kind: 'unexpected' as const, message: COPY_CANCELLED_MESSAGE });

    let size: number;
    try {
      const stat = await fs.promises.stat(sourcePath);
      if (stat.isDirectory()) {
        return err({
          kind: 'validation',
          field: 'sourcePath',
          reason: 'Directories cannot be added as attachments to a note'
        });
      }
      size = stat.size;
    } catch (error) {
      return err({ kind: 'unexpected', message: (error as Error | undefined)?.message || 'Failed to read dropped file' });
    }
    if (options.signal?.aborted) return cancelled();

    const dirRes = await this.ensureAttachmentsDir(vaultRoot);
    if (!dirRes.ok) return dirRes;
    const attachmentsDir = dirRes.value;
    await this.removeStaleCopies(attachmentsDir);

    const tempPath = path.join(attachmentsDir, `.wr-copy-${crypto.randomBytes(6).toString('hex')}.tmp`);
    const hash = crypto.createHash('sha256');
    let bytesDone = 0;
    const meter = new Transform({
      transform(chunk, _encoding, callback) {
        hash.update(chunk);
        bytesDone += chunk.length;
        options.onProgress?.(bytesDone, size);
        callback(null, chunk);
      }
    });

    try {
      await pipeline(
        fs.createReadStream(sourcePath),
        meter,
        fs.createWriteStream(tempPath),
        options.signal ? { signal: options.signal } : {}
      );
    } catch (error) {
      await fs.promises.rm(tempPath, { force: true }).catch(() => {});
      if (options.signal?.aborted || (error as Error | undefined)?.name === 'AbortError') return cancelled();
      return err({ kind: 'unexpected', message: (error as Error | undefined)?.message || 'Failed to copy dropped file' });
    }

    // The file is complete. If a cancel came in at the very end, nothing is left behind.
    if (options.signal?.aborted) {
      await fs.promises.rm(tempPath, { force: true }).catch(() => {});
      return cancelled();
    }

    const fileName = path.basename(sourcePath);
    const finish = this.finishQueue.then(() =>
      this.finishCopiedFile(vaultRoot, noteRelPath, attachmentsDir, tempPath, fileName, hash.digest('hex'), size)
    );
    this.finishQueue = finish.catch(() => undefined);
    return finish;
  }

  /** Removes unfinished copies that a crash left behind long ago */
  private async removeStaleCopies(attachmentsDir: string): Promise<void> {
    try {
      const entries = await fs.promises.readdir(attachmentsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || !/^\.wr-copy-.*\.tmp$/.test(entry.name)) continue;
        const full = path.join(attachmentsDir, entry.name);
        const stat = await fs.promises.stat(full);
        if (Date.now() - stat.mtimeMs > STALE_COPY_AGE_MS) {
          await fs.promises.rm(full, { force: true });
        }
      }
    } catch {
      // Left for the next time
    }
  }

  /**
   * The last steps of saving a file that was copied to an unfinished file: reuse an identical stored
   * file (and drop the unfinished one), or give it its final name and rename it into place.
   */
  private async finishCopiedFile(
    vaultRoot: string,
    noteRelPath: string,
    attachmentsDir: string,
    tempPath: string,
    fileName: string,
    contentHash: string,
    size: number
  ): Promise<Result<SavedAttachment>> {
    const describe = (finalName: string): SavedAttachment => {
      const relativePath = computeAttachmentRelativePath(noteRelPath, finalName);
      const isImage = isInlineImageExtension(finalName);
      return {
        fileName: finalName,
        relativePath,
        encodedPath: encodeAttachmentPath(relativePath),
        isImage,
        size,
        markdown: formatAttachmentMarkdown(finalName, relativePath, isImage)
      };
    };

    try {
      // 1. A stored file with exactly the same bytes is reused
      const entries = await fs.promises.readdir(attachmentsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isFile() || entry.name.startsWith('.')) continue;
        const entryPath = path.join(attachmentsDir, entry.name);
        try {
          const stat = await fs.promises.stat(entryPath);
          if (stat.size === size && (await hashFile(entryPath)) === contentHash) {
            await fs.promises.rm(tempPath, { force: true });
            return ok(describe(entry.name));
          }
        } catch {
          // Skip unreadable files
        }
      }

      // 2. Otherwise it takes its own name, numbered if that name is taken, and the unfinished file is renamed into place
      const sanitizedBase = sanitizeAttachmentName(fileName);
      let finalFileName = sanitizedBase;
      let clashIndex = 2;
      while (await pathExists(path.join(attachmentsDir, finalFileName))) {
        finalFileName = formatAttachmentClashName(sanitizedBase, clashIndex);
        clashIndex++;
      }
      const finalPath = path.join(attachmentsDir, finalFileName);
      await fs.promises.rename(tempPath, finalPath);
      // The file watcher ignores Wrriter's own writes
      this.safeWriter.rememberWrite(finalPath, 5000);
      return ok(describe(finalFileName));
    } catch (error) {
      await fs.promises.rm(tempPath, { force: true }).catch(() => {});
      return err({ kind: 'unexpected', message: (error as Error | undefined)?.message || 'Failed to save dropped file' });
    }
  }

  /**
   * Imports a dropped file into a vault folder:
   * - If .md note: imports text as a new note in targetFolder (with clash numbering).
   * - If other file: saves into attachments/ and creates a new note titled with the file name holding it.
   */
  async importFileAsNote(
    vaultRoot: string,
    targetFolderRelPath: string,
    sourcePath: string,
    options: ImportFileAsNoteOptions = {}
  ): Promise<Result<{ notePath: string; title: string }>> {
    // The note name this call has taken but not yet written, to give back if something fails
    let claimedPath: string | null = null;
    try {
      if (!(await isVaultReachable(vaultRoot))) return err({ kind: 'vaultUnavailable' });
      const stat = await fs.promises.stat(sourcePath);
      if (stat.isDirectory()) {
        return err({ kind: 'validation', field: 'sourcePath', reason: 'Directories handled via importFolder' });
      }

      const baseName = path.basename(sourcePath);
      const isMd = /\.md$/i.test(baseName);
      const folderDir = targetFolderRelPath.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');

      const title = deriveNoteTitleFromFileName(baseName);
      const buffer = await fs.promises.readFile(sourcePath);

      // Take a free note name by creating it, so no other file can end up under the same one
      let noteName = `${title}.md`;
      let noteRelPath = '';
      for (let clash = 2; ; clash++) {
        noteRelPath = folderDir ? `${folderDir}/${noteName}` : noteName;
        const resolved = resolveInsideVault(vaultRoot, noteRelPath);
        if (!resolved.ok) return resolved;
        if (!options.isNameTaken?.(resolved.value)) {
          this.safeWriter.rememberWrite(resolved.value, 5000);
          if (await claimNewFile(resolved.value)) {
            claimedPath = resolved.value;
            break;
          }
        }
        noteName = formatClashName(title, clash);
      }

      let noteContent: string | Buffer;
      if (isMd) {
        const decoded = decodeImportedText(buffer);
        noteContent = decoded.kind === 'unreadable' ? buffer : decoded.text;
      } else {
        // Any other file becomes a new note that holds it: save the file into attachments/
        const saveRes = await this.saveAttachment(vaultRoot, noteRelPath, baseName, buffer);
        if (!saveRes.ok) return saveRes;
        // The note starts with the title, so it is titled with the file name and not with the link
        noteContent = `# ${title}\n\n${saveRes.value.markdown}\n`;
      }

      const writeRes = await this.safeWriter.write(vaultRoot, noteRelPath, noteContent);
      if (!writeRes.ok) return writeRes;
      claimedPath = null;

      return ok({ notePath: noteRelPath, title });
    } catch (error) {
      return err({ kind: 'unexpected', message: (error as Error | undefined)?.message || 'Failed to import dropped file' });
    } finally {
      if (claimedPath) {
        await fs.promises.rm(claimedPath, { force: true }).catch(() => {});
      }
    }
  }

  /**
   * Imports a dropped filesystem path (file or directory) into a vault folder.
   * If a file: imports .md as note, or wraps other file in a note.
   * If a folder: recursively imports into targetFolder keeping structure.
   */
  async importDroppedPath(
    vaultRoot: string,
    targetFolderRelPath: string,
    sourcePath: string
  ): Promise<Result<AttachmentImportDroppedPathResult>> {
    try {
      if (!(await isVaultReachable(vaultRoot))) return err({ kind: 'vaultUnavailable' });
      const stat = await fs.promises.stat(sourcePath);
      const rootBaseName = path.basename(sourcePath);

      if (!stat.isDirectory()) {
        const fileRes = await this.importFileAsNote(vaultRoot, targetFolderRelPath, sourcePath);
        if (!fileRes.ok) return fileRes;
        return ok({
          importedCount: 1,
          rootName: rootBaseName,
          notePath: fileRes.value.notePath,
          title: fileRes.value.title
        });
      }

      // Directory import
      const folderDir = targetFolderRelPath.trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      let destFolder = folderDir ? `${folderDir}/${rootBaseName}` : rootBaseName;
      let clash = 2;
      while (await pathExists(path.join(vaultRoot, destFolder))) {
        destFolder = folderDir ? `${folderDir}/${rootBaseName} ${clash}` : `${rootBaseName} ${clash}`;
        clash++;
      }

      let importedCount = 0;
      const isVaultContent = await vaultContentTest(vaultRoot);

      const importRecursive = async (srcDir: string, relDestDir: string) => {
        // A folder that holds the vault must not copy the vault into itself
        if (await isVaultContent(srcDir)) return;

        const fullDestDir = path.join(vaultRoot, relDestDir);
        await fs.promises.mkdir(fullDestDir, { recursive: true });

        const entries = await fs.promises.readdir(srcDir, { withFileTypes: true });
        for (const entry of entries) {
          const entrySrcPath = path.join(srcDir, entry.name);
          if (entry.isDirectory()) {
            await importRecursive(entrySrcPath, `${relDestDir}/${entry.name}`);
          } else if (entry.isFile()) {
            const isMd = /\.md$/i.test(entry.name);
            const title = deriveNoteTitleFromFileName(entry.name);

            if (isMd) {
              const bytes = await fs.promises.readFile(entrySrcPath);
              const decoded = decodeImportedText(bytes);
              let noteName = `${title}.md`;
              let fileClash = 2;
              while (await pathExists(path.join(vaultRoot, `${relDestDir}/${noteName}`))) {
                noteName = formatClashName(title, fileClash);
                fileClash++;
              }
              const writeRes = await this.safeWriter.write(
                vaultRoot,
                `${relDestDir}/${noteName}`,
                decoded.kind === 'unreadable' ? bytes : decoded.text
              );
              if (writeRes.ok) {
                importedCount++;
              }
            } else {
              // Other file becomes a note holding the attachment
              const buffer = await fs.promises.readFile(entrySrcPath);
              let noteName = `${title}.md`;
              let fileClash = 2;
              while (await pathExists(path.join(vaultRoot, `${relDestDir}/${noteName}`))) {
                noteName = formatClashName(title, fileClash);
                fileClash++;
              }
              const noteRelPath = `${relDestDir}/${noteName}`;
              const saveRes = await this.saveAttachment(vaultRoot, noteRelPath, entry.name, buffer);
              if (saveRes.ok) {
                const noteBody = `${saveRes.value.markdown}\n`;
                const writeRes = await this.safeWriter.write(vaultRoot, noteRelPath, noteBody);
                if (writeRes.ok) {
                  importedCount++;
                }
              }
            }
          }
        }
      };

      await importRecursive(sourcePath, destFolder);

      return ok({
        importedCount,
        rootName: rootBaseName
      });
    } catch (error) {
      return err({ kind: 'unexpected', message: (error as Error | undefined)?.message || 'Failed to import dropped directory' });
    }
  }
}
