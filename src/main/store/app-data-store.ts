import * as fs from 'fs';
import * as path from 'path';
import { SafeWriter } from '../services/safe-writer';
import { Result, ok, err } from '../../shared/result';
import type { TabHistory } from '../../shared/domain/tab-history';
import type { SidebarPlace } from '../../shared/ipc/contracts';
import { DEFAULT_WINDOW_SIZE, SIDEBAR_WIDTH_LIMITS, LIST_WIDTH_LIMITS } from '../../shared/domain/layout';
import type { FirstPageView } from '../../shared/domain/first-page';

/**
 * The version of each file Wrriter keeps in its data folder (SCHEMA.md, Format Versions). A file with
 * no version was written before versions were checked and is read as version 1. A file from a newer
 * version is read as far as it can be and is never overwritten.
 */
export const FILE_FORMAT_VERSION = 1;

/** One step per version: MIGRATIONS[n] turns the data of version n into the data of version n + 1 */
export type Migration = (data: Record<string, unknown>) => Record<string, unknown>;
export const MIGRATIONS: Readonly<Record<string, readonly Migration[]>> = {
  // Version 1 is the first version of every file, so there is nothing to migrate yet.
  // The first change to a format adds its step here, with a test.
};

/** Brings data read from a file of an older version up to the current one, one version at a time */
export function migrateData(
  kind: string,
  data: Record<string, unknown>,
  fromVersion: number,
  currentVersion = FILE_FORMAT_VERSION,
  migrations: Readonly<Record<string, readonly Migration[]>> = MIGRATIONS
): Record<string, unknown> {
  let result = data;
  for (let version = fromVersion; version < currentVersion; version++) {
    const step = migrations[kind]?.[version - 1];
    if (step) result = step(result);
  }
  return result;
}

export type JsonFileRead =
  | { status: 'missing' }
  | { status: 'corrupt' }
  | { status: 'newer'; version: number; data: Record<string, unknown> }
  | { status: 'ok'; version: number; data: Record<string, unknown> };

export interface KnownVault {
  id: string;
  name: string;
  path: string;
  createdAt: number;
  lastOpenedAt: number;
}

export interface AppSettings {
  theme: 'light' | 'dark' | 'follow-windows';
  accent: 'sky' | 'yellow' | 'coral' | 'mint' | 'lilac';
  motion: 'follow-windows' | 'reduced' | 'full';
  noteMargin: number; // 16 to 96, default 24
  /** A table wider than the note: 'scroll' scrolls that table sideways; 'narrow' squeezes it to fit */
  tableOverflow: 'scroll' | 'narrow';
  showNoteInfo: boolean;
  keepRunningInBackground: boolean;
  startWithWindows: boolean;
  captureHotkey: string;
  captureVault: 'last-active' | string;
  /** 'on-demand' makes the capture window at the shortcut; 'ready' keeps one hidden, ready to show */
  captureMode: 'on-demand' | 'ready';
  /** Shut the index worker down while Wrriter sits in the tray, to save memory; it starts again when the window opens */
  shutdownIndexWorkerOnIdle: boolean;
  noteList: {
    sortBy: 'manual' | 'modified' | 'created' | 'title';
    showSortIcon: boolean;
    showPreviews: boolean;
    showDates: boolean;
    showImages: boolean;
  };
  dragHintShown: boolean;
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: 'follow-windows',
  accent: 'yellow',
  motion: 'follow-windows',
  noteMargin: 24,
  tableOverflow: 'scroll',
  showNoteInfo: false,
  keepRunningInBackground: true,
  startWithWindows: false,
  captureHotkey: 'Ctrl+Alt+N',
  captureVault: 'last-active',
  captureMode: 'on-demand',
  shutdownIndexWorkerOnIdle: false,
  noteList: {
    sortBy: 'manual',
    showSortIcon: false,
    showPreviews: true,
    showDates: true,
    showImages: true
  },
  dragHintShown: false
};

export interface WindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isMaximized: boolean;
  sidebarWidth: number;
  listWidth: number;
}

export const DEFAULT_WINDOW_STATE: WindowState = {
  width: DEFAULT_WINDOW_SIZE.width,
  height: DEFAULT_WINDOW_SIZE.height,
  isMaximized: false,
  sidebarWidth: SIDEBAR_WIDTH_LIMITS.default,
  listWidth: LIST_WIDTH_LIMITS.default
};

export interface CaptureWindowState {
  x?: number;
  y?: number;
  width: number;
  height: number;
  isAlwaysOnTop: boolean;
}

export const DEFAULT_CAPTURE_WINDOW_STATE: CaptureWindowState = {
  width: 520,
  height: 400,
  isAlwaysOnTop: true
};

export interface FirstPaintState {
  openTabs: string[];
  activeTabPath: string | null;
  firstPageNotes: Array<{
    path: string;
    title: string;
    preview: string;
    modified: number;
  }>;
  /** The list the first page belongs to. Missing in files saved by older versions. */
  firstPageView?: FirstPageView;
  /** Back and forward history of each open tab. Missing in files saved by older versions. */
  tabHistories?: Record<string, TabHistory>;
  /** Where the sidebar was left */
  place?: SidebarPlace;
}

export class AppDataStore {
  private readonly appDataDir: string;
  private readonly safeWriter: SafeWriter;
  /** Damaged files already set aside in this run: a file is copied and logged once, not at every read */
  private readonly setAsideFiles = new Set<string>();
  /** The last save of each vault's first-paint state. The next one waits for it */
  private readonly firstPaintSaves = new Map<string, Promise<unknown>>();

  constructor(appDataDir: string, safeWriter: SafeWriter = new SafeWriter()) {
    this.appDataDir = appDataDir;
    this.safeWriter = safeWriter;
  }

  getLogsDir(): string {
    return path.join(this.appDataDir, 'logs');
  }

  getAppDataDir(): string {
    return this.appDataDir;
  }

  /**
   * Adds a line to logs/app.log (Settings, Open log folder): what happened to the files Wrriter keeps,
   * such as a damaged file that was set aside. Never throws: a missing log must not matter to the user.
   */
  async writeLog(text: string): Promise<void> {
    try {
      await fs.promises.mkdir(this.getLogsDir(), { recursive: true });
      await fs.promises.appendFile(path.join(this.getLogsDir(), 'app.log'), `${new Date().toISOString()} ${text}\n`);
    } catch {
      // Not written; nothing else depends on it
    }
  }

  /**
   * Reads a JSON file of the data folder and says what it found, with the version it has.
   * A file that cannot be read (damaged) is copied beside itself as <name>.corrupt-<time> and a line goes
   * to the log, so the next save, which writes a new file, never destroys the only copy.
   */
  async readJsonFile(file: string, kind: string): Promise<JsonFileRead> {
    let content: string;
    try {
      content = await fs.promises.readFile(file, 'utf8');
    } catch (error) {
      const failure = error as NodeJS.ErrnoException | undefined;
      if (failure?.code === 'ENOENT') return { status: 'missing' };
      await this.setAside(file, kind, `could not be read (${failure?.code ?? failure?.message ?? 'unknown error'})`);
      return { status: 'corrupt' };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      await this.setAside(file, kind, 'is not valid JSON');
      return { status: 'corrupt' };
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      await this.setAside(file, kind, 'does not hold an object');
      return { status: 'corrupt' };
    }

    const record = parsed as Record<string, unknown>;
    // No version means the file was written before versions were checked: version 1
    const version = typeof record['version'] === 'number' ? (record['version'] as number) : 1;
    if (version > FILE_FORMAT_VERSION) {
      return { status: 'newer', version, data: record };
    }
    return { status: 'ok', version, data: migrateData(kind, record, version) };
  }

  private async setAside(file: string, kind: string, reason: string): Promise<void> {
    if (this.setAsideFiles.has(file)) return;
    this.setAsideFiles.add(file);
    const copy = `${file}.corrupt-${Date.now()}`;
    try {
      await fs.promises.copyFile(file, copy);
      await this.writeLog(`${path.basename(file)} ${reason}; the damaged file was kept as ${path.basename(copy)} and Wrriter started with its defaults (${kind})`);
    } catch {
      await this.writeLog(`${path.basename(file)} ${reason}; it could not be copied aside (${kind})`);
    }
  }

  /**
   * Whether the file may be written: not when it is from a newer version of Wrriter (an older Wrriter
   * must not overwrite what a newer one saved).
   */
  private async checkWritable(file: string, kind: string): Promise<Result<void>> {
    const read = await this.readFileVersion(file);
    if (read !== null && read > FILE_FORMAT_VERSION) {
      await this.writeLog(`${path.basename(file)} is from a newer version of Wrriter (version ${read}); it was not overwritten (${kind})`);
      return err({
        kind: 'ruleViolation',
        rule: `${path.basename(file)} was saved by a newer version of Wrriter and is left as it is`
      });
    }
    return ok(undefined);
  }

  private async readFileVersion(file: string): Promise<number | null> {
    try {
      const parsed = JSON.parse(await fs.promises.readFile(file, 'utf8'));
      return typeof parsed?.version === 'number' ? parsed.version : 1;
    } catch {
      return null;
    }
  }

  private async writeJson(dir: string, name: string, kind: string, payload: unknown): Promise<Result<void>> {
    await fs.promises.mkdir(dir, { recursive: true });
    const writable = await this.checkWritable(path.join(dir, name), kind);
    if (!writable.ok) return writable;
    const res = await this.safeWriter.write(dir, name, JSON.stringify(payload, null, 2));
    // A new file now stands where the damaged one was
    this.setAsideFiles.delete(path.join(dir, name));
    if (!res.ok) return res;
    return ok(undefined);
  }

  // --- Vaults List ---
  async getVaults(): Promise<KnownVault[]> {
    const read = await this.readJsonFile(path.join(this.appDataDir, 'vaults.json'), 'vaults');
    if (read.status !== 'ok' && read.status !== 'newer') return [];
    const vaults = read.data['vaults'];
    return Array.isArray(vaults) ? (vaults as KnownVault[]) : [];
  }

  async saveVaults(vaults: KnownVault[]): Promise<Result<void>> {
    return this.writeJson(this.appDataDir, 'vaults.json', 'vaults', { version: FILE_FORMAT_VERSION, vaults });
  }

  // --- Settings ---
  async getSettings(): Promise<AppSettings> {
    const read = await this.readJsonFile(path.join(this.appDataDir, 'settings.json'), 'settings');
    if (read.status !== 'ok' && read.status !== 'newer') return { ...DEFAULT_APP_SETTINGS };
    const settings = read.data['settings'];
    return { ...DEFAULT_APP_SETTINGS, ...(settings && typeof settings === 'object' ? (settings as object) : {}) };
  }

  async saveSettings(settings: Partial<AppSettings>): Promise<Result<AppSettings>> {
    const current = await this.getSettings();
    const updated = { ...current, ...settings };
    const res = await this.writeJson(this.appDataDir, 'settings.json', 'settings', {
      version: FILE_FORMAT_VERSION,
      settings: updated
    });
    if (!res.ok) return res;
    return ok(updated);
  }

  // --- Window State ---
  async getWindowState(): Promise<WindowState> {
    const read = await this.readJsonFile(path.join(this.appDataDir, 'window-state.json'), 'window-state');
    if (read.status !== 'ok' && read.status !== 'newer') return { ...DEFAULT_WINDOW_STATE };
    const state = read.data['windowState'];
    return { ...DEFAULT_WINDOW_STATE, ...(state && typeof state === 'object' ? (state as object) : {}) };
  }

  async saveWindowState(state: WindowState): Promise<Result<void>> {
    return this.writeJson(this.appDataDir, 'window-state.json', 'window-state', {
      version: FILE_FORMAT_VERSION,
      windowState: state
    });
  }

  // --- Capture Window State ---
  async getCaptureWindowState(): Promise<CaptureWindowState> {
    const read = await this.readJsonFile(path.join(this.appDataDir, 'capture-window-state.json'), 'capture-window-state');
    if (read.status !== 'ok' && read.status !== 'newer') return { ...DEFAULT_CAPTURE_WINDOW_STATE };
    const state = read.data['captureWindowState'] ?? read.data;
    return { ...DEFAULT_CAPTURE_WINDOW_STATE, ...(state && typeof state === 'object' ? (state as object) : {}) };
  }

  async saveCaptureWindowState(state: CaptureWindowState): Promise<Result<void>> {
    return this.writeJson(this.appDataDir, 'capture-window-state.json', 'capture-window-state', {
      version: FILE_FORMAT_VERSION,
      captureWindowState: state
    });
  }

  // --- First Paint Cache ---
  async getFirstPaintState(vaultId: string): Promise<FirstPaintState | null> {
    // A save still under way is waited for, or the state before it would be read and written back
    await this.firstPaintSaves.get(vaultId)?.catch(() => undefined);
    const read = await this.readJsonFile(path.join(this.appDataDir, 'first-paint', `${vaultId}.json`), 'first-paint');
    if (read.status !== 'ok' && read.status !== 'newer') return null;
    const { version: _version, ...state } = read.data;
    void _version;
    return state as unknown as FirstPaintState;
  }

  async saveFirstPaintState(vaultId: string, state: FirstPaintState): Promise<Result<void>> {
    // One at a time, in the order asked for: saves come close together, and an older one that
    // finished last would put back what a newer one changed
    const before = this.firstPaintSaves.get(vaultId) ?? Promise.resolve();
    const save = before
      .catch(() => undefined)
      .then(() => this.writeJson(path.join(this.appDataDir, 'first-paint'), `${vaultId}.json`, 'first-paint', {
        version: FILE_FORMAT_VERSION,
        ...state
      }));
    this.firstPaintSaves.set(vaultId, save);
    return save;
  }
}
