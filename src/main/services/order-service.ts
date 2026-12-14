import * as fs from 'fs';
import * as path from 'path';
import { SafeWriter } from './safe-writer';
import { Result, ok, err } from '../../shared/result';
import { planManualOrder } from '../../shared/domain/ordering';
import { pathExists } from '../platform/path-exists';

export interface VaultOrderFile {
  version: number;
  folders: Record<string, Record<string, string>>; // folderRelPath -> (noteRelPath -> fractionalKey)
}

export interface VaultPinsFile {
  version: number;
  pins: string[]; // array of relative note paths
}

/** A note or folder that was renamed or moved (to), or deleted (to: null) */
export interface PathChange {
  readonly kind: 'note' | 'folder';
  readonly from: string;
  readonly to: string | null;
}

/** Paths are compared as Windows does, without regard to capitals */
function isAt(candidate: string, root: string, kind: PathChange['kind']): boolean {
  const a = candidate.toLowerCase();
  const b = root.toLowerCase();
  return a === b || (kind === 'folder' && a.startsWith(`${b}/`));
}

/** Where an entry for a note belongs after the change, or null when it is to be dropped */
function entryAfter(notePath: string, change: PathChange): string | null {
  if (isAt(notePath, change.from, change.kind)) {
    return change.to === null ? null : change.to + notePath.slice(change.from.length);
  }
  // An entry left behind by an earlier note at the destination must not pass to the one arriving
  if (change.to !== null && isAt(notePath, change.to, change.kind)) return null;
  return notePath;
}

/** The pins and order files are read, changed and written back: one change at a time */
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.then(work, work);
  queue = run.catch(() => undefined);
  return run;
}

export class OrderService {
  private readonly safeWriter: SafeWriter;

  constructor(safeWriter: SafeWriter = new SafeWriter()) {
    this.safeWriter = safeWriter;
  }

  private getWrriterDir(vaultRoot: string): string {
    return path.join(vaultRoot, '.wrriter');
  }

  // --- Pins ---
  async getPins(vaultRoot: string): Promise<string[]> {
    const file = path.join(this.getWrriterDir(vaultRoot), 'pins.json');
    try {
      if (!await pathExists(file)) return [];
      const content = await fs.promises.readFile(file, 'utf8');
      const data: VaultPinsFile = JSON.parse(content);
      return data.pins ?? [];
    } catch {
      return [];
    }
  }

  setPin(vaultRoot: string, notePath: string, pinned: boolean): Promise<Result<string[]>> {
    return inTurn(() => this.writePin(vaultRoot, notePath, pinned));
  }

  private async writePin(vaultRoot: string, notePath: string, pinned: boolean): Promise<Result<string[]>> {
    const pins = await this.getPins(vaultRoot);
    const normalized = notePath.replace(/\\/g, '/');
    const existingIndex = pins.indexOf(normalized);

    if (pinned && existingIndex === -1) {
      pins.push(normalized);
    } else if (!pinned && existingIndex !== -1) {
      pins.splice(existingIndex, 1);
    }

    const payload: VaultPinsFile = {
      version: 1,
      pins
    };

    const res = await this.safeWriter.write(vaultRoot, '.wrriter/pins.json', JSON.stringify(payload, null, 2));
    if (!res.ok) return res;
    return ok(pins);
  }

  // --- Order ---
  async getOrderFile(vaultRoot: string): Promise<VaultOrderFile> {
    const file = path.join(this.getWrriterDir(vaultRoot), 'order.json');
    try {
      if (!await pathExists(file)) return { version: 1, folders: {} };
      const content = await fs.promises.readFile(file, 'utf8');
      return JSON.parse(content);
    } catch {
      return { version: 1, folders: {} };
    }
  }

  async getFolderOrder(vaultRoot: string, folderRelPath: string): Promise<Record<string, string>> {
    const data = await this.getOrderFile(vaultRoot);
    const normalizedFolder = folderRelPath.replace(/\\/g, '/');
    return data.folders[normalizedFolder] ?? {};
  }

  setOrderKey(
    vaultRoot: string,
    folderRelPath: string,
    notePath: string,
    key: string
  ): Promise<Result<void>> {
    return inTurn(async () => {
      const data = await this.getOrderFile(vaultRoot);
      const folder = folderRelPath.replace(/\\/g, '/');
      (data.folders[folder] ??= {})[notePath.replace(/\\/g, '/')] = key;

      const res = await this.safeWriter.write(vaultRoot, '.wrriter/order.json', JSON.stringify(data, null, 2));
      if (!res.ok) return res;
      return ok(undefined);
    });
  }

  /**
   * Saves the manual order of a view (a folder, or '' for all notes) after a note was put at a new
   * place. `ordered` is the pinned or unpinned list of that view as it should now show.
   */
  reorder(
    vaultRoot: string,
    folderRelPath: string,
    movedPath: string,
    ordered: readonly { readonly path: string; readonly modified: number }[]
  ): Promise<Result<void>> {
    return inTurn(async () => {
      const data = await this.getOrderFile(vaultRoot);
      const folder = folderRelPath.replace(/\\/g, '/');
      const keys = data.folders[folder] ?? {};
      data.folders[folder] = { ...keys, ...planManualOrder(ordered, movedPath, keys) };

      const res = await this.safeWriter.write(vaultRoot, '.wrriter/order.json', JSON.stringify(data, null, 2));
      if (!res.ok) return res;
      return ok(undefined);
    });
  }

  /**
   * Keeps pins and manual order with the notes they belong to after a rename, move or delete. The
   * notes have already changed on disk, so a failure here is logged and never thrown.
   */
  relocate(vaultRoot: string, change: PathChange): Promise<void> {
    const clean = (p: string) => p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const normalized: PathChange = {
      kind: change.kind,
      from: clean(change.from),
      to: change.to === null ? null : clean(change.to)
    };
    return inTurn(async () => {
      await this.relocatePins(vaultRoot, normalized);
      await this.relocateOrder(vaultRoot, normalized);
    }).catch((error) => {
      console.error('Updating pins and order failed:', error);
    });
  }

  private async relocatePins(vaultRoot: string, change: PathChange): Promise<void> {
    const pins = await this.getPins(vaultRoot);
    const next = [...new Set(pins.map((p) => entryAfter(p, change)).filter((p): p is string => p !== null))];
    if (JSON.stringify(next) === JSON.stringify(pins)) return;

    const payload: VaultPinsFile = { version: 1, pins: next };
    const res = await this.safeWriter.write(vaultRoot, '.wrriter/pins.json', JSON.stringify(payload, null, 2));
    if (!res.ok) console.error('Updating pins failed:', res.error);
  }

  private async relocateOrder(vaultRoot: string, change: PathChange): Promise<void> {
    const data = await this.getOrderFile(vaultRoot);
    const folders: VaultOrderFile['folders'] = {};
    let changed = false;

    for (const [folder, keys] of Object.entries(data.folders ?? {})) {
      let nextFolder = folder;
      if (change.kind === 'folder' && isAt(folder, change.from, 'folder')) {
        changed = true;
        if (change.to === null) continue;
        nextFolder = change.to + folder.slice(change.from.length);
      }
      const isWholeVault = nextFolder === '' || nextFolder === '.';

      for (const [notePath, key] of Object.entries(keys)) {
        const next = entryAfter(notePath, change);
        if (next !== notePath) changed = true;
        // Gone, or moved out of the folder whose order this is
        if (next === null || (next !== notePath && !isWholeVault && !isAt(next, nextFolder, 'folder'))) continue;
        (folders[nextFolder] ??= {})[next] = key;
      }
    }

    if (!changed) return;
    const payload: VaultOrderFile = { version: data.version ?? 1, folders };
    const res = await this.safeWriter.write(vaultRoot, '.wrriter/order.json', JSON.stringify(payload, null, 2));
    if (!res.ok) console.error('Updating the note order failed:', res.error);
  }
}
