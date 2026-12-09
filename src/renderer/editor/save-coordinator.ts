import type { AppError } from '../../shared/result';

/**
 * Rules for saving open notes that never lose typed text: failures are explained, retried
 * for as long as the text is unsaved, shown in the saved indicator, and block closing a tab
 * or the window until the text is on disk.
 */

/** What the saved indicator in the tab strip shows. */
export type SaveIndicator = 'saved' | 'saving' | 'failed';

export interface SaveableTab {
  /** There is text that is not on disk yet. */
  isDirty: boolean;
  /** Why the last save failed; null or undefined when the last save worked. */
  saveFailure?: string | null | undefined;
}

/** A note has text that is not safely on disk. */
export function hasUnsavedText(tab: SaveableTab): boolean {
  return tab.isDirty || Boolean(tab.saveFailure);
}

/** One line for the user that says what went wrong, in words that match the real error. */
export function describeSaveError(error: AppError): string {
  switch (error.kind) {
    case 'locked':
      return 'another program is holding the file';
    case 'diskFull':
      return 'the disk is full';
    case 'vaultUnavailable':
      return 'the vault folder is not reachable';
    case 'notFound':
      return 'the note no longer exists on disk';
    case 'outsideVault':
      return 'the note is outside the vault';
    case 'validation':
      return `${error.field} ${error.reason}`;
    case 'ruleViolation':
      return error.rule;
    case 'unexpected':
      return error.message || 'an unexpected error occurred';
    default: {
      const _exhaustive: never = error;
      return String(_exhaustive);
    }
  }
}

/** The notice shown when a save fails. The text stays in the editor and the save is retried. */
export function saveFailureNotice(title: string, reason: string): string {
  return `Could not save "${title}": ${reason}. Your text is kept and Wrriter keeps retrying.`;
}

/** The notice shown when a tab or window cannot close because its text is not saved. */
export function closeBlockedNotice(titles: readonly string[], reason: string): string {
  const what = titles.length === 1 ? `"${titles[0]}"` : `${titles.length} notes`;
  return `Not closed: ${what} could not be saved (${reason}). Your text is kept.`;
}

/** The notice shown when the vault is not changed because some text is not saved. */
export function vaultChangeBlockedNotice(titles: readonly string[], reason: string): string {
  const what = titles.length === 1 ? `"${titles[0]}"` : `${titles.length} notes`;
  return `Vault not changed: ${what} could not be saved (${reason}). Your text is kept.`;
}

const MAX_RETRY_DELAY_MS = 30_000;

/** Wait before retry number `failures` (1, 2, 4, 8 ... seconds, at most 30). Never gives up. */
export function retryDelayMs(failures: number): number {
  const n = Math.max(1, Math.floor(failures));
  return Math.min(1000 * 2 ** (n - 1), MAX_RETRY_DELAY_MS);
}

export function pickSaveIndicator(tabs: Iterable<SaveableTab>, saveInFlight: boolean): SaveIndicator {
  let anyDirty = false;
  for (const tab of tabs) {
    if (tab.saveFailure) return 'failed';
    if (tab.isDirty) anyDirty = true;
  }
  return anyDirty || saveInFlight ? 'saving' : 'saved';
}

export interface FlushResult<T> {
  readonly saved: T[];
  readonly failed: T[];
}

/**
 * Saves every tab that has unsaved text and reports which ones could not be saved.
 * A tab whose save reports failure (or throws) is returned in `failed`, never dropped.
 */
export async function flushTabs<T extends SaveableTab>(
  tabs: Iterable<T>,
  save: (tab: T) => Promise<boolean>
): Promise<FlushResult<T>> {
  const saved: T[] = [];
  const failed: T[] = [];
  for (const tab of Array.from(tabs)) {
    if (!hasUnsavedText(tab)) continue;
    let ok = false;
    try {
      ok = await save(tab);
    } catch {
      ok = false;
    }
    (ok ? saved : failed).push(tab);
  }
  return { saved, failed };
}

export interface TimerApi {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

const REAL_TIMERS: TimerApi = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)
};

/**
 * Retries failed saves with a growing wait until they work or the note is closed.
 * `run` must call `failed` again when it fails, and `succeeded` when it works.
 */
export class SaveRetryScheduler<K> {
  private readonly entries = new Map<K, { handle: unknown; failures: number }>();

  constructor(
    private readonly run: (key: K) => void,
    private readonly timers: TimerApi = REAL_TIMERS
  ) {}

  /** A save failed: schedule the next try. Returns the wait in ms. */
  failed(key: K): number {
    const previous = this.entries.get(key);
    if (previous) this.timers.clearTimeout(previous.handle);
    const failures = (previous?.failures ?? 0) + 1;
    const delay = retryDelayMs(failures);
    const handle = this.timers.setTimeout(() => {
      const entry = this.entries.get(key);
      if (entry) entry.handle = null;
      this.run(key);
    }, delay);
    this.entries.set(key, { handle, failures });
    return delay;
  }

  succeeded(key: K): void {
    this.cancel(key);
  }

  cancel(key: K): void {
    const entry = this.entries.get(key);
    if (entry) this.timers.clearTimeout(entry.handle);
    this.entries.delete(key);
  }

  cancelAll(): void {
    for (const key of Array.from(this.entries.keys())) this.cancel(key);
  }

  failureCount(key: K): number {
    return this.entries.get(key)?.failures ?? 0;
  }

  isRetrying(key: K): boolean {
    return this.entries.has(key);
  }
}
