import path from 'node:path';
import { pathExists } from '../platform/path-exists';

/**
 * "Open with Wrriter" in File Explorer (the installer registers it for .md files): Windows starts
 * Wrriter with the file's path on the command line, at startup or while it is already running.
 */

/** The markdown file named on a command line, or null. A relative path is from the folder it was started in. */
export function markdownFileIn(argv: readonly string[], workingDirectory: string): string | null {
  const named = argv.slice(1).filter((arg) => !arg.startsWith('-') && /\.md$/i.test(arg));
  const last = named[named.length - 1];
  return last ? path.resolve(workingDirectory, last) : null;
}

/** The known vault a file is in, with the file's path from the vault's folder, or null */
export function vaultContaining<V extends { readonly path: string }>(
  file: string,
  vaults: readonly V[]
): { vault: V; relPath: string } | null {
  for (const vault of vaults) {
    const relative = path.relative(vault.path, file);
    if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`)) continue;
    return { vault, relPath: relative.split(path.sep).join('/') };
  }
  return null;
}

export interface OpenFileDeps<V> {
  readonly getVaults: () => Promise<readonly V[]>;
  /** Shows the main window, making it if needed */
  readonly openMainWindow: () => Promise<unknown>;
  readonly showNote: (vault: V, relPath: string) => Promise<{ readonly ok: boolean }>;
  /** Shows a file that is in no vault as a temporary tab; it is saved back to where it is */
  readonly showOutside: (file: string) => Promise<{ readonly ok: boolean }>;
  readonly notice: (message: string) => Promise<void>;
}

/**
 * Opens a markdown file named by File Explorer. A note of a vault is shown as that note. A file in
 * no vault is shown as a temporary tab: it stays where it is, is not added to a vault, and what is
 * typed in it is saved back to the file.
 */
export async function openFileFromWindows<V extends { readonly path: string }>(
  file: string,
  deps: OpenFileDeps<V>
): Promise<void> {
  const name = path.basename(file);
  if (!(await pathExists(file))) {
    await deps.openMainWindow();
    await deps.notice(`"${name}" was not found, so Wrriter did not open it.`);
    return;
  }
  const found = vaultContaining(file, await deps.getVaults());
  const shown = found ? await deps.showNote(found.vault, found.relPath) : await deps.showOutside(file);
  if (shown.ok) return;
  await deps.openMainWindow();
  await deps.notice(`"${name}" could not be opened.`);
}
