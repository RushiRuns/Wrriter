import * as fs from 'fs';
import * as path from 'path';
import { Result, ok, err, AppError } from '../../shared/result';
import { extractNotePreviewAndImage } from '../../shared/domain/titles';

export interface NoteContent {
  bytes: Buffer;
  text: string;
  lineEnding: '\r\n' | '\n';
  hasBom: boolean;
  hasFinalNewline: boolean;
  mtimeMs: number;
}

/**
 * Ensures a relative path resolves strictly within the vault root.
 */
export function resolveInsideVault(vaultRoot: string, relativePath: string): Result<string> {
  const normalizedRoot = path.resolve(vaultRoot);
  const resolved = path.resolve(normalizedRoot, relativePath);

  if (!resolved.startsWith(normalizedRoot + path.sep) && resolved !== normalizedRoot) {
    return err({ kind: 'outsideVault' });
  }

  return ok(resolved);
}

/**
 * Whether the vault folder itself is there. Ask before making any folder in a vault: a recursive
 * mkdir would make a moved, deleted or unplugged vault again at its old path and write into that.
 */
export async function isVaultReachable(vaultRoot: string): Promise<boolean> {
  return fs.promises.stat(vaultRoot).then(
    (stat) => stat.isDirectory(),
    () => false
  );
}

export class VaultReader {
  /**
   * Reads a note from the vault with encoding and line-ending detection.
   */
  async read(vaultRoot: string, relativePath: string): Promise<Result<NoteContent>> {
    const resolvedPath = resolveInsideVault(vaultRoot, relativePath);
    if (!resolvedPath.ok) return resolvedPath;

    try {
      const [bytes, stat] = await Promise.all([
        fs.promises.readFile(resolvedPath.value),
        fs.promises.stat(resolvedPath.value)
      ]);

      // 1. Detect UTF-8 BOM (0xEF, 0xBB, 0xBF)
      const hasBom = bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF;
      const text = hasBom ? bytes.subarray(3).toString('utf8') : bytes.toString('utf8');

      // 2. Detect Line Endings
      const lineEnding = text.includes('\r\n') ? '\r\n' : '\n';

      // 3. Detect Final Newline
      const hasFinalNewline = text.endsWith('\n') || text.endsWith('\r\n');

      return ok({
        bytes,
        text,
        lineEnding,
        hasBom,
        hasFinalNewline,
        mtimeMs: stat.mtimeMs
      });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (code === 'ENOENT') {
        return err({ kind: 'notFound' });
      }
      if (code === 'EBUSY' || code === 'EPERM') {
        return err({ kind: 'locked', path: relativePath });
      }
      return err({ kind: 'unexpected', message: (error as Error | undefined)?.message ?? 'Failed to read file' });
    }
  }

  /**
   * Reads raw bytes without text parsing.
   */
  async readRawBytes(vaultRoot: string, relativePath: string): Promise<Result<Buffer>> {
    const resolvedPath = resolveInsideVault(vaultRoot, relativePath);
    if (!resolvedPath.ok) return resolvedPath;

    try {
      const bytes = await fs.promises.readFile(resolvedPath.value);
      return ok(bytes);
    } catch (error) {
      if ((error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return err({ kind: 'notFound' });
      return err({ kind: 'unexpected', message: (error as Error | undefined)?.message ?? 'Failed to read bytes' });
    }
  }

  /**
   * Scans the vault for markdown notes (excluding dot folders and attachments), newest first.
   *
   * This is the scan used when the index cannot answer. It reads only the start of a note
   * (PREVIEW_BYTES) for its preview, and only for the notes that need one:
   * - previews: false gives paths, titles and times without opening any note (for callers that read
   *   the notes themselves)
   * - previewFor: a test for the notes that get a preview, for a list that shows one folder
   * - limit: at most this many notes, the newest
   * - folder: only the notes directly in this folder. Nothing else in the vault is read
   * A vault that cannot be read is an error, not an empty list. A folder or note that cannot be read
   * inside it is skipped.
   */
  async listNotes(vaultRoot: string, options: ListNotesOptions = {}): Promise<Result<ScannedNote[]>> {
    const wantPreview = options.previews !== false;
    const results: ScannedNote[] = [];

    const scan = async (currentDir: string, relPrefix: string, isRoot: boolean): Promise<Result<void>> => {
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
      } catch (error) {
        if (!isRoot) return ok(undefined); // a folder that cannot be read is skipped
        return (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'
          ? err({ kind: 'notFound' })
          : err({ kind: 'unexpected', message: (error as Error | undefined)?.message ?? 'Failed to read the vault' });
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name.toLowerCase() === 'attachments') {
          continue;
        }
        const fullPath = path.join(currentDir, entry.name);
        const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;

        if (entry.isDirectory()) {
          if (!options.folder) await scan(fullPath, relPath, false);
        } else if (entry.isFile() && entry.name.endsWith('.md')) {
          let stat: fs.Stats;
          try {
            stat = await fs.promises.stat(fullPath);
          } catch {
            continue; // removed meanwhile
          }
          let preview = '';
          let imageSrc: string | undefined = undefined;
          let hasImage = false;
          if (wantPreview && (!options.previewFor || options.previewFor(relPath))) {
            const head = await readStart(fullPath, PREVIEW_BYTES);
            if (head !== null) {
              const summary = extractNotePreviewAndImage(head);
              preview = summary.preview;
              imageSrc = summary.imageSrc;
              hasImage = summary.hasImage;
            }
          }
          results.push({
            path: relPath,
            title: entry.name.slice(0, -3),
            preview,
            hasImage,
            imageSrc,
            modified: stat.mtimeMs
          });
        }
      }
      return ok(undefined);
    };

    let scanned: Result<void>;
    if (options.folder) {
      // The vault itself must still be there, or an unplugged drive would read as an empty folder
      try {
        await fs.promises.stat(vaultRoot);
      } catch {
        return err({ kind: 'notFound' });
      }
      // A folder the whole scan would never enter has no notes, and a path cannot leave the vault
      const parts = options.folder.split('/');
      const hidden = parts.some((p) => p === '' || p.startsWith('.') || p.includes(':') || p.toLowerCase() === 'attachments');
      if (hidden) return ok([]);
      scanned = await scan(path.join(vaultRoot, ...parts), options.folder, false);
    } else {
      scanned = await scan(vaultRoot, '', true);
    }
    if (!scanned.ok) return scanned;

    results.sort((a, b) => b.modified - a.modified);
    return ok(options.limit !== undefined ? results.slice(0, options.limit) : results);
  }
}

/** How much of the start of a note is read for its preview and first image */
export const PREVIEW_BYTES = 8 * 1024;

export interface ScannedNote {
  path: string;
  title: string;
  preview: string;
  modified: number;
  hasImage?: boolean | undefined;
  imageSrc?: string | undefined;
}

export interface ListNotesOptions {
  /** Only the notes directly in this folder, as a path from the vault root with forward slashes */
  folder?: string | undefined;
  /** Read the start of each note for a preview (default). False reads no note at all. */
  previews?: boolean;
  /** Only the notes this returns true for get a preview */
  previewFor?: (relPath: string) => boolean;
  /** At most this many notes, the newest */
  limit?: number;
}

/** The first bytes of a file as text, or null when it cannot be read */
async function readStart(fullPath: string, bytes: number): Promise<string | null> {
  let handle: fs.promises.FileHandle | undefined;
  try {
    handle = await fs.promises.open(fullPath, 'r');
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead).toString('utf8');
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}
