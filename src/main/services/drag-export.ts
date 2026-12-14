import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Result, ok, err } from '../../shared/result';

/**
 * Dragging a note out to File Explorer or the desktop (DragOut). Explorer is handed a temporary
 * copy of the note, never the vault's own file: dropped on the same drive, Explorer moves a file by
 * default, and that would take the note out of the vault.
 */

/** The folder inside the system temp folder that holds the copies */
export const DRAG_EXPORT_FOLDER = 'wrriter-dragout';

/** Copies older than this are removed (ms) */
export const DRAG_EXPORT_MAX_AGE_MS = 60 * 60 * 1000;

/**
 * Copies a note byte for byte into its own folder under `tempRoot`, with the same file name and
 * modified time, and returns the path of the copy. Each drag gets its own folder, so a name never
 * clashes with an earlier drag. The original is only read.
 */
export async function createDragExportCopy(
  sourceFullPath: string,
  tempRoot: string,
  now: number = Date.now()
): Promise<Result<string>> {
  const dir = path.join(tempRoot, `${now}-${crypto.randomBytes(4).toString('hex')}`);
  const dest = path.join(dir, path.basename(sourceFullPath));
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.copyFile(sourceFullPath, dest);
    const stat = await fs.promises.stat(sourceFullPath);
    await fs.promises.utimes(dest, stat.atime, stat.mtime);
    return ok(dest);
  } catch (error) {
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
    if ((error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') return err({ kind: 'notFound' });
    return err({ kind: 'unexpected', message: (error as Error | undefined)?.message || 'Could not copy the note for the drag' });
  }
}

/** Removes the copies from drags that are older than `maxAgeMs`. Never throws. */
export async function pruneDragExports(
  tempRoot: string,
  maxAgeMs: number = DRAG_EXPORT_MAX_AGE_MS,
  now: number = Date.now()
): Promise<void> {
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(tempRoot, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const full = path.join(tempRoot, entry.name);
    try {
      const stat = await fs.promises.stat(full);
      if (now - stat.mtimeMs > maxAgeMs) {
        await fs.promises.rm(full, { recursive: true, force: true });
      }
    } catch {
      // A copy that is in use or already gone is left for the next time
    }
  }
}
