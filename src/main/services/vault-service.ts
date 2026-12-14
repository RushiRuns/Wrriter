import { APP_NAME } from '../../shared/app-identity';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import { dialog, shell, type OpenDialogOptions } from 'electron';
import { AppDataStore, type KnownVault } from '../store/app-data-store';
import { SafeWriter } from './safe-writer';
import { Result, ok, err } from '../../shared/result';
import type {
  CreateVaultArgs,
  LocateVaultArgs,
  OpenVaultArgs,
  RenameVaultArgs,
  RemoveVaultArgs,
  SelectFolderDialogArgs,
  ShowInExplorerArgs,
  SwitchVaultArgs,
  VaultInfo,
  VaultListItem
} from '../../shared/ipc/contracts';
import { resolveInsideVault } from './vault-reader';
import { pathExists } from '../platform/path-exists';

export { resolveInsideVault };

export interface VaultServiceOptions {
  appDataStore: AppDataStore;
  safeWriter?: SafeWriter | undefined;
  suggestedDocsDir?: string | undefined;
  dialogShowOpenDialog?: ((options: OpenDialogOptions) => Promise<{ canceled: boolean; filePaths: string[] }>) | undefined;
  shellOpenPath?: ((fullPath: string) => Promise<string>) | undefined;
  shellShowItemInFolder?: ((fullPath: string) => void) | undefined;
  onActiveVaultChanged?: ((vault: KnownVault | null) => Promise<void> | void) | undefined;
}

/**
 * Validates that candidatePath does not nest inside any existing vault,
 * and does not contain any existing vault.
 */
export function checkVaultContainment(
  candidatePath: string,
  existingVaults: readonly KnownVault[],
  ignoreVaultId?: string
): Result<void> {
  const normCandidate = path.resolve(candidatePath);
  const normCandidateWithSep = normCandidate.endsWith(path.sep) ? normCandidate : normCandidate + path.sep;
  const candidateLower = normCandidateWithSep.toLowerCase();

  for (const vault of existingVaults) {
    if (ignoreVaultId && vault.id === ignoreVaultId) continue;
    const normVault = path.resolve(vault.path);
    const normVaultWithSep = normVault.endsWith(path.sep) ? normVault : normVault + path.sep;
    const vaultLower = normVaultWithSep.toLowerCase();

    // Exact match is not a containment conflict
    if (candidateLower === vaultLower) {
      continue;
    }

    // Candidate is inside an existing vault
    if (candidateLower.startsWith(vaultLower)) {
      return err({
        kind: 'ruleViolation',
        rule: `Cannot open folder: "${path.basename(normCandidate)}" is inside an existing vault ("${vault.name}"). Nested vaults are not permitted.`
      });
    }

    // Candidate contains an existing vault
    if (vaultLower.startsWith(candidateLower)) {
      return err({
        kind: 'ruleViolation',
        rule: `Cannot open folder: "${path.basename(normCandidate)}" contains an existing vault ("${vault.name}"). Containing vaults are not permitted.`
      });
    }
  }

  return ok(undefined);
}

/** How many levels of folders below a candidate are looked at for a vault, and how many folders at most */
const VAULT_SCAN_DEPTH = 4;
const VAULT_SCAN_MAX_FOLDERS = 2000;

/** The id in a folder's .wrriter/vault.json, or null when there is none that can be read */
const readVaultId = async (dir: string): Promise<string | null> => {
  try {
    const parsed = JSON.parse(await fs.promises.readFile(path.join(dir, '.wrriter', 'vault.json'), 'utf8'));
    return typeof parsed?.vaultId === 'string' && parsed.vaultId.trim() ? parsed.vaultId.trim() : null;
  } catch {
    return null;
  }
};

/**
 * Whether a folder that carries a known vault's id is a second one: the known folder still holds
 * that vault, and the two are not one folder reached by two paths (a junction, say).
 */
const isCopyOf = async (candidate: string, known: KnownVault): Promise<boolean> => {
  if ((await readVaultId(known.path)) !== known.id) return false;
  try {
    const [a, b] = await Promise.all([
      fs.promises.stat(known.path, { bigint: true }),
      fs.promises.stat(candidate, { bigint: true })
    ]);
    return a.dev !== b.dev || a.ino !== b.ino;
  } catch {
    return false;
  }
};

const hasVaultMarker = async (dir: string): Promise<boolean> => {
  try {
    await fs.promises.access(path.join(dir, '.wrriter', 'vault.json'));
    return true;
  } catch {
    return false;
  }
};

/**
 * A folder is refused when it is inside a vault or holds one, judged by the folders themselves
 * (.wrriter/vault.json), not only by the vaults this copy of Wrriter knows. A vault opened by another
 * copy, or one that was removed from the list, is still a vault.
 * - Inside: any folder above it has the marker.
 * - Holds: a folder below it (to four levels, at most 2,000 folders looked at, not dot folders or
 *   attachments) has the marker.
 * The folder itself having the marker is fine: that is opening a vault again.
 */
export async function checkVaultMarkersOnDisk(candidatePath: string): Promise<Result<void>> {
  const candidate = path.resolve(candidatePath);

  // Above
  let parent = path.dirname(candidate);
  while (parent && parent !== path.dirname(parent)) {
    if (await hasVaultMarker(parent)) {
      return err({
        kind: 'ruleViolation',
        rule: `Cannot open folder: "${path.basename(candidate)}" is inside an existing vault ("${path.basename(parent)}"). Nested vaults are not permitted.`
      });
    }
    parent = path.dirname(parent);
  }
  if (parent && (await hasVaultMarker(parent))) {
    return err({
      kind: 'ruleViolation',
      rule: `Cannot open folder: "${path.basename(candidate)}" is inside an existing vault. Nested vaults are not permitted.`
    });
  }

  // Below
  let looked = 0;
  let level: string[] = [candidate];
  for (let depth = 0; depth < VAULT_SCAN_DEPTH && level.length > 0; depth++) {
    const next: string[] = [];
    for (const dir of level) {
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (entry.name.startsWith('.') || entry.name.toLowerCase() === 'attachments') continue;
        if (++looked > VAULT_SCAN_MAX_FOLDERS) return ok(undefined);
        const sub = path.join(dir, entry.name);
        if (await hasVaultMarker(sub)) {
          return err({
            kind: 'ruleViolation',
            rule: `Cannot open folder: "${path.basename(candidate)}" contains an existing vault ("${entry.name}"). Containing vaults are not permitted.`
          });
        }
        next.push(sub);
      }
    }
    level = next;
  }
  return ok(undefined);
}

export class VaultService {
  private readonly appDataStore: AppDataStore;
  private readonly safeWriter: SafeWriter;
  private readonly suggestedDocsDir: string | undefined;
  private readonly dialogShowOpenDialog:
    | ((options: OpenDialogOptions) => Promise<{ canceled: boolean; filePaths: string[] }>)
    | undefined;
  private readonly shellOpenPath: ((fullPath: string) => Promise<string>) | undefined;
  private readonly shellShowItemInFolder: ((fullPath: string) => void) | undefined;
  private readonly onActiveVaultChanged:
    | ((vault: KnownVault | null) => Promise<void> | void)
    | undefined;

  private activeVaultId: string | null = null;

  constructor(options: VaultServiceOptions) {
    this.appDataStore = options.appDataStore;
    this.safeWriter = options.safeWriter ?? new SafeWriter();
    this.suggestedDocsDir = options.suggestedDocsDir;
    this.dialogShowOpenDialog = options.dialogShowOpenDialog;
    this.shellOpenPath = options.shellOpenPath;
    this.shellShowItemInFolder = options.shellShowItemInFolder;
    this.onActiveVaultChanged = options.onActiveVaultChanged;
  }

  /**
   * Initializes active vault state from AppData store.
   */
  async initialize(): Promise<void> {
    const vaults = await this.appDataStore.getVaults();
    if (vaults.length > 0) {
      const sorted = vaults.slice().sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
      let available: KnownVault | undefined;
      for (const v of sorted) {
        // Asked of the disk without blocking: this runs while the window is being made
        const exists = await fs.promises.access(v.path).then(
          () => true,
          () => false
        );
        if (exists) {
          available = v;
          break;
        }
      }
      this.activeVaultId = available ? available.id : (sorted[0]?.id ?? null);
    } else {
      this.activeVaultId = null;
    }
  }

  getActiveVaultId(): string | null {
    return this.activeVaultId;
  }

  setActiveVaultId(id: string | null): void {
    this.activeVaultId = id;
  }

  /**
   * Returns current active vault details, or null if no vault is currently open.
   */
  async getActiveVault(): Promise<Result<VaultInfo | null>> {
    if (!this.activeVaultId) {
      return ok(null);
    }
    const vaults = await this.appDataStore.getVaults();
    const active = vaults.find((v) => v.id === this.activeVaultId);
    if (!active || !await pathExists(active.path)) {
      return ok(null);
    }
    return ok({
      vaultId: active.id,
      name: active.name,
      path: active.path
    });
  }

  /**
   * Lists all known vaults, reporting their availability on disk and active state.
   */
  async listVaults(): Promise<Result<readonly VaultListItem[]>> {
    const vaults = await this.appDataStore.getVaults();
    const items: VaultListItem[] = await Promise.all(vaults.map(async (v) => {
      const isAvailable = await pathExists(v.path);
      return {
        id: v.id,
        name: v.name,
        path: v.path,
        isAvailable,
        isActive: v.id === this.activeVaultId
      };
    }));
    return ok(items);
  }

  /**
   * Opens an existing folder on disk as a vault:
   * 1. Validates path exists and is a directory.
   * 2. Checks containment against other known vaults.
   * 3. Writes .wrriter/vault.json with UUID v4 if not already present.
   * 4. Updates AppDataStore vaults.json without altering any note files.
   */
  async openVault(args: OpenVaultArgs): Promise<Result<VaultInfo>> {
    const normalizedPath = path.resolve(args.path);

    // 1. Verify existence and directory type
    try {
      const stat = await fs.promises.stat(normalizedPath);
      if (!stat.isDirectory()) {
        return err({ kind: 'validation', field: 'path', reason: 'Selected path is not a directory' });
      }
    } catch {
      return err({ kind: 'validation', field: 'path', reason: 'Folder does not exist on disk' });
    }

    // 2. Check containment against existing vaults
    const vaults = await this.appDataStore.getVaults();
    const existingSamePath = vaults.find(
      (v) => path.resolve(v.path).toLowerCase() === normalizedPath.toLowerCase()
    );

    const containmentCheck = checkVaultContainment(
      normalizedPath,
      vaults,
      existingSamePath ? existingSamePath.id : undefined
    );
    if (!containmentCheck.ok) {
      return containmentCheck;
    }

    // Also by the folders themselves: a vault this copy does not list is still a vault
    const markerCheck = await checkVaultMarkersOnDisk(normalizedPath);
    if (!markerCheck.ok) {
      return markerCheck;
    }

    // 3. Ensure .wrriter/vault.json exists with UUID v4
    let vaultId: string | null = null;

    // Corrupted or unreadable, a new id is made
    vaultId = await readVaultId(normalizedPath);

    if (!vaultId) {
      vaultId = crypto.randomUUID();
      const metaPayload = JSON.stringify({ version: 1, vaultId }, null, 2);
      const writeOutcome = await this.safeWriter.write(normalizedPath, '.wrriter/vault.json', metaPayload);
      if (!writeOutcome.ok) {
        return writeOutcome;
      }
    }

    // 4. Update known vaults in AppDataStore
    const now = Date.now();
    let updatedVaults: KnownVault[];
    let vaultName = path.basename(normalizedPath) || 'Vault';

    if (existingSamePath) {
      vaultName = existingSamePath.name;
      updatedVaults = vaults.map((v) =>
        v.id === existingSamePath.id
          ? { ...v, id: vaultId!, lastOpenedAt: now }
          : v
      );
    } else {
      let existingById = vaults.find((v) => v.id === vaultId);
      // A copy of a vault carries its id. While the original is still where it was, the copy is a
      // vault of its own; when it is gone, this is the same vault, moved.
      if (existingById && (await isCopyOf(normalizedPath, existingById))) {
        vaultId = crypto.randomUUID();
        const writeOutcome = await this.safeWriter.write(
          normalizedPath,
          '.wrriter/vault.json',
          JSON.stringify({ version: 1, vaultId }, null, 2)
        );
        if (!writeOutcome.ok) {
          return writeOutcome;
        }
        existingById = undefined;
      }
      if (existingById) {
        vaultName = existingById.name;
        updatedVaults = vaults.map((v) =>
          v.id === vaultId
            ? { ...v, path: normalizedPath, lastOpenedAt: now }
            : v
        );
      } else {
        const newVault: KnownVault = {
          id: vaultId,
          name: vaultName,
          path: normalizedPath,
          createdAt: now,
          lastOpenedAt: now
        };
        updatedVaults = [...vaults, newVault];
      }
    }

    const saveRes = await this.appDataStore.saveVaults(updatedVaults);
    if (!saveRes.ok) {
      return saveRes;
    }

    this.activeVaultId = vaultId;
    const activeVaultRecord = updatedVaults.find((v) => v.id === vaultId)!;
    if (this.onActiveVaultChanged) {
      await this.onActiveVaultChanged(activeVaultRecord);
    }

    return ok({
      vaultId,
      name: vaultName,
      path: normalizedPath
    });
  }

  /**
   * Creates a new vault folder:
   * Defaults to a folder in Documents named after the app if path not provided.
   */
  async createVault(args: CreateVaultArgs = {}): Promise<Result<VaultInfo>> {
    let targetPath: string;
    if (args.path && args.path.trim().length > 0) {
      targetPath = path.resolve(args.path.trim());
    } else {
      const docsDir = this.suggestedDocsDir ?? path.join(os.homedir(), 'Documents');
      targetPath = path.join(docsDir, APP_NAME);
    }

    // Create target directory if needed
    try {
      await fs.promises.mkdir(targetPath, { recursive: true });
    } catch (error) {
      return err({
        kind: 'unexpected',
        message: `Failed to create folder at ${targetPath}: ${(error as Error | undefined)?.message || String(error)}`
      });
    }

    return this.openVault({ path: targetPath });
  }

  /**
   * Switches the active vault to a different known vault.
   */
  async switchVault(args: SwitchVaultArgs): Promise<Result<VaultInfo>> {
    const vaults = await this.appDataStore.getVaults();
    const vault = vaults.find((v) => v.id === args.vaultId);
    if (!vault) {
      return err({ kind: 'notFound' });
    }

    if (!await pathExists(vault.path)) {
      return err({
        kind: 'ruleViolation',
        rule: `Vault "${vault.name}" is unavailable: folder does not exist or drive is unplugged.`
      });
    }

    const now = Date.now();
    const updated = vaults.map((v) => (v.id === vault.id ? { ...v, lastOpenedAt: now } : v));
    await this.appDataStore.saveVaults(updated);

    this.activeVaultId = vault.id;
    if (this.onActiveVaultChanged) {
      await this.onActiveVaultChanged(vault);
    }

    return ok({
      vaultId: vault.id,
      name: vault.name,
      path: vault.path
    });
  }

  /**
   * Renames the display name of a vault in vaults.json only.
   * Never renames the folder on disk.
   */
  async renameVault(args: RenameVaultArgs): Promise<Result<void>> {
    const newName = args.newName.trim();
    if (newName.length === 0) {
      return err({ kind: 'validation', field: 'newName', reason: 'Vault display name cannot be empty' });
    }

    const vaults = await this.appDataStore.getVaults();
    const vault = vaults.find((v) => v.id === args.vaultId);
    if (!vault) {
      return err({ kind: 'notFound' });
    }

    const updated = vaults.map((v) => (v.id === args.vaultId ? { ...v, name: newName } : v));
    return this.appDataStore.saveVaults(updated);
  }

  /**
   * Removes a vault from Wrriter's known vaults list.
   * NEVER deletes any files or directories on disk.
   */
  async removeVault(args: RemoveVaultArgs): Promise<Result<void>> {
    const vaults = await this.appDataStore.getVaults();
    const filtered = vaults.filter((v) => v.id !== args.vaultId);
    const saveRes = await this.appDataStore.saveVaults(filtered);
    if (!saveRes.ok) return saveRes;

    if (this.activeVaultId === args.vaultId) {
      const there = await Promise.all(filtered.map((v) => pathExists(v.path)));
      const remainingAvailable = filtered.filter((_, i) => there[i]);
      if (remainingAvailable.length > 0) {
        const next = remainingAvailable.sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)[0]!;
        this.activeVaultId = next.id;
        if (this.onActiveVaultChanged) {
          await this.onActiveVaultChanged(next);
        }
      } else {
        this.activeVaultId = null;
        if (this.onActiveVaultChanged) {
          await this.onActiveVaultChanged(null);
        }
      }
    }

    return ok(undefined);
  }

  /**
   * Re-locates an unavailable vault to a new path on disk.
   */
  async locateVault(args: LocateVaultArgs): Promise<Result<void>> {
    const normalizedNewPath = path.resolve(args.newPath);

    // 1. Verify existence
    try {
      const stat = await fs.promises.stat(normalizedNewPath);
      if (!stat.isDirectory()) {
        return err({ kind: 'validation', field: 'newPath', reason: 'Selected path is not a directory' });
      }
    } catch {
      return err({ kind: 'validation', field: 'newPath', reason: 'Folder does not exist on disk' });
    }

    const vaults = await this.appDataStore.getVaults();
    const vault = vaults.find((v) => v.id === args.vaultId);
    if (!vault) {
      return err({ kind: 'notFound' });
    }

    // 2. Containment check
    const containmentCheck = checkVaultContainment(normalizedNewPath, vaults, args.vaultId);
    if (!containmentCheck.ok) {
      return containmentCheck;
    }

    // 3. Ensure .wrriter/vault.json in new location matches or gets created
    const vaultJsonFile = path.join(normalizedNewPath, '.wrriter', 'vault.json');
    if (!await pathExists(vaultJsonFile)) {
      await this.safeWriter.write(
        normalizedNewPath,
        '.wrriter/vault.json',
        JSON.stringify({ version: 1, vaultId: vault.id }, null, 2)
      );
    }

    // 4. Update path in vaults.json
    const located: KnownVault = { ...vault, path: normalizedNewPath, lastOpenedAt: Date.now() };
    const saveRes = await this.appDataStore.saveVaults(
      vaults.map((v) => (v.id === args.vaultId ? located : v))
    );
    if (!saveRes.ok) return saveRes;

    // The open vault is somewhere else now: watching, indexing and saving move there at once
    if (this.activeVaultId === args.vaultId && this.onActiveVaultChanged) {
      await this.onActiveVaultChanged(located);
    }
    return ok(undefined);
  }

  /**
   * Reveals the vault folder in Windows File Explorer.
   */
  async showInExplorer(args: ShowInExplorerArgs): Promise<Result<void>> {
    let targetPath: string | null = null;
    const vaultId = args.vaultId || this.activeVaultId;
    if (vaultId) {
      const vaults = await this.appDataStore.getVaults();
      const vault = vaults.find((v) => v.id === vaultId);
      if (vault) {
        targetPath = args.path
          ? (path.isAbsolute(args.path) ? args.path : path.join(vault.path, args.path))
          : vault.path;
      }
    }
    if (!targetPath && args.path) {
      targetPath = args.path;
    }
    if (!targetPath) {
      return err({ kind: 'notFound' });
    }

    if (!await pathExists(targetPath)) {
      return err({ kind: 'ruleViolation', rule: 'Path does not exist on disk' });
    }

    try {
      const stat = await fs.promises.stat(targetPath);
      if (stat.isDirectory()) {
        if (this.shellOpenPath) {
          await this.shellOpenPath(targetPath);
        } else if (shell?.openPath) {
          await shell.openPath(targetPath);
        }
      } else {
        if (this.shellShowItemInFolder) {
          this.shellShowItemInFolder(targetPath);
        } else if (shell?.showItemInFolder) {
          shell.showItemInFolder(targetPath);
        }
      }
      return ok(undefined);
    } catch (error) {
      return err({ kind: 'unexpected', message: (error as Error | undefined)?.message || String(error) });
    }
  }

  /**
   * Prompts native folder selection dialog.
   */
  async selectFolderDialog(args: SelectFolderDialogArgs = {}): Promise<Result<string | null>> {
    try {
      let result: { canceled: boolean; filePaths: string[] };
      const dialogOpts: OpenDialogOptions = { properties: ['openDirectory'] };
      if (args.defaultPath !== undefined) {
        dialogOpts.defaultPath = args.defaultPath;
      }

      if (this.dialogShowOpenDialog) {
        result = await this.dialogShowOpenDialog(dialogOpts);
      } else if (dialog?.showOpenDialog) {
        result = await dialog.showOpenDialog(dialogOpts);
      } else {
        return ok(null);
      }

      if (result.canceled || result.filePaths.length === 0) {
        return ok(null);
      }
      return ok(result.filePaths[0] ?? null);
    } catch (error) {
      return err({ kind: 'unexpected', message: (error as Error | undefined)?.message || String(error) });
    }
  }

  /**
   * Closes active vault without removing it from known vaults.
   */
  async closeVault(): Promise<Result<void>> {
    this.activeVaultId = null;
    if (this.onActiveVaultChanged) {
      await this.onActiveVaultChanged(null);
    }
    return ok(undefined);
  }
}
