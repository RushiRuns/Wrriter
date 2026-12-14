import * as path from 'path';
import { Result, ok, err } from '../../shared/result';
import type {
  IndexGetNotesArgs,
  IndexSearchArgs,
  IndexSnippetItem,
  IndexSearchResultItem,
  IndexFolderCount,
  IndexTitleItem,
  IndexStatus,
  IndexTagCount,
  BacklinkRecord,
  NoteListItem
} from '../../shared/ipc/contracts';
import type { IndexProgress, IndexSummary } from '../../workers/index/indexer';
import type {
  IndexWorkerIncomingMessage,
  IndexWorkerOutgoingMessage
} from '../../workers/index/index';

export interface IndexWorkerTransport {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (message: unknown) => void): void;
  kill?(): void;
  terminate?(): Promise<number> | void;
}

export interface IndexClientOptions {
  workerScriptPath?: string | undefined;
  transport?: IndexWorkerTransport | undefined;
}

export class IndexClient {
  private transport: IndexWorkerTransport | null = null;
  private readonly workerScriptPath: string;
  private pendingRequests = new Map<
    string,
    { resolve: (data: unknown) => void; reject: (err: Error) => void }
  >();
  private requestCounter = 0;
  private progressListeners: ((progress: IndexProgress) => void)[] = [];
  private changedListeners: (() => void)[] = [];
  private currentStatus: IndexStatus = { isIndexing: false, totalNotes: 0 };
  private isStarted = false;
  private opening: Promise<IndexWorkerTransport> | null = null;

  constructor(options: IndexClientOptions = {}) {
    this.workerScriptPath =
      options.workerScriptPath ?? path.join(__dirname, '../../workers/index.js');
    if (options.transport) {
      this.attachTransport(options.transport);
    }
  }

  onProgress(listener: (progress: IndexProgress) => void): () => void {
    this.progressListeners.push(listener);
    return () => {
      const idx = this.progressListeners.indexOf(listener);
      if (idx >= 0) this.progressListeners.splice(idx, 1);
    };
  }

  /**
   * Runs the listener after the index has changed: the worker has saved, changed or removed notes,
   * or a scan of the vault has ended. Windows use it to read lists such as backlinks again.
   */
  onChanged(listener: () => void): () => void {
    this.changedListeners.push(listener);
    return () => {
      const idx = this.changedListeners.indexOf(listener);
      if (idx >= 0) this.changedListeners.splice(idx, 1);
    };
  }

  private notifyChanged(): void {
    for (const listener of this.changedListeners) {
      try {
        listener();
      } catch {
        // safe skip
      }
    }
  }

  private attachTransport(transport: IndexWorkerTransport): void {
    this.transport = transport;
    this.transport.on('message', (rawMsg: unknown) => {
      const msg = rawMsg as IndexWorkerOutgoingMessage;
      if (!msg) return;

      if ('type' in msg && msg.type === 'progress') {
        this.currentStatus = {
          isIndexing: msg.payload.isIndexing,
          totalNotes: msg.payload.totalCount
        };
        for (const listener of this.progressListeners) {
          try {
            listener(msg.payload);
          } catch {
            // safe skip
          }
        }
        // A scan that has ended has put notes in the index
        if (!msg.payload.isIndexing) this.notifyChanged();
        return;
      }

      if ('id' in msg) {
        const pending = this.pendingRequests.get(msg.id);
        if (pending) {
          this.pendingRequests.delete(msg.id);
          if (msg.ok) {
            pending.resolve(msg.data);
          } else {
            pending.reject(new Error(msg.error));
          }
        }
      }
    });
  }

  private ensureTransport(): Promise<IndexWorkerTransport> {
    if (this.transport) return Promise.resolve(this.transport);
    // Requests that arrive while the worker is being made share it: each would otherwise make its own,
    // and the later ones would ask a worker that was never told which vault to read
    this.opening ??= this.openTransport().finally(() => {
      this.opening = null;
    });
    return this.opening;
  }

  private async openTransport(): Promise<IndexWorkerTransport> {
    // Try Electron utilityProcess (ADR-W11)
    try {
      const electron = await import('electron');
      if (electron.utilityProcess && typeof electron.utilityProcess.fork === 'function') {
        const child = electron.utilityProcess.fork(this.workerScriptPath);
        this.attachTransport(child);
        return child;
      }
    } catch {
      // Fallback to worker_threads in Node/test environments
    }

    const { Worker } = await import('worker_threads');
    const worker = new Worker(this.workerScriptPath);
    this.attachTransport(worker);
    return worker;
  }

  private async sendRequest<T>(
    type: IndexWorkerIncomingMessage['type'],
    payload: unknown
  ): Promise<Result<T>> {
    try {
      const transport = await this.ensureTransport();
      const id = `req-${++this.requestCounter}-${Date.now()}`;

      const promise = new Promise<T>((resolve, reject) => {
        this.pendingRequests.set(id, { resolve: resolve as (data: unknown) => void, reject });
      });

      transport.postMessage({ id, type, payload });
      const result = await promise;
      return ok(result);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      return err({ kind: 'unexpected', message });
    }
  }

  /**
   * Initializes the Index Worker for a specific vault.
   * Starts background indexing (active folder on screen first!).
   */
  async start(
    vaultId: string,
    vaultRoot: string,
    appDataDir: string,
    activeFolder = ''
  ): Promise<Result<void>> {
    this.isStarted = true;
    return this.sendRequest<void>('init', {
      vaultId,
      vaultRoot,
      appDataDir,
      activeFolder
    });
  }

  async reindex(activeFolder = ''): Promise<Result<IndexSummary>> {
    return this.sendRequest<IndexSummary>('reindex', { activeFolder });
  }

  async noteChanged(relPath: string): Promise<Result<void>> {
    return this.notifyIfDone(await this.sendRequest<void>('noteChanged', { path: relPath }));
  }

  async notesBatchChanged(relPaths: string[]): Promise<Result<void>> {
    return this.notifyIfDone(await this.sendRequest<void>('notesBatchChanged', { paths: relPaths }));
  }

  async noteDeleted(relPath: string): Promise<Result<void>> {
    return this.notifyIfDone(await this.sendRequest<void>('noteDeleted', { path: relPath }));
  }

  /** Folders renamed, moved, made or deleted: the index drops and adds the notes under them */
  async foldersChanged(folders: string[]): Promise<Result<void>> {
    return this.notifyIfDone(await this.sendRequest<void>('foldersChanged', { folders }));
  }

  /**
   * Runs an action while the worker reads no file: Windows refuses to rename a folder while a file
   * inside it is open. A worker that is not running reads nothing, and is not started for this.
   */
  async whileNotReading<T>(action: () => Promise<T>): Promise<T> {
    if (!this.transport && !this.opening) return action();
    await this.sendRequest<void>('holdReading', {});
    try {
      return await action();
    } finally {
      void this.sendRequest<void>('releaseReading', {});
    }
  }

  /** Tells the listeners that the index changed, when the worker did what it was asked */
  private notifyIfDone(result: Result<void>): Result<void> {
    if (result.ok) this.notifyChanged();
    return result;
  }

  async getNotes(args: IndexGetNotesArgs = {}): Promise<Result<readonly NoteListItem[]>> {
    return this.sendRequest<readonly NoteListItem[]>('query.getNotes', args);
  }

  async getFolderCounts(): Promise<Result<readonly IndexFolderCount[]>> {
    return this.sendRequest<readonly IndexFolderCount[]>('query.getFolderCounts', {});
  }

  async getTitleList(): Promise<Result<readonly IndexTitleItem[]>> {
    return this.sendRequest<readonly IndexTitleItem[]>('query.getTitleList', {});
  }

  async search(
    query: string,
    limit = 50
  ): Promise<Result<readonly IndexSearchResultItem[]>> {
    return this.sendRequest<readonly IndexSearchResultItem[]>('query.search', {
      query,
      limit
    });
  }

  /** The snippets of some rows of a search, for the rows the window is showing */
  async getSnippets(query: string, paths: readonly string[]): Promise<Result<readonly IndexSnippetItem[]>> {
    return this.sendRequest<readonly IndexSnippetItem[]>('query.snippets', { query, paths });
  }

  async getStatus(): Promise<Result<IndexStatus>> {
    if (!this.isStarted) {
      return ok({ isIndexing: false, totalNotes: 0 });
    }
    return this.sendRequest<IndexStatus>('query.getStatus', {});
  }

  async getStatuses(): Promise<Result<readonly string[]>> {
    if (!this.isStarted) {
      return ok([]);
    }
    return this.sendRequest<readonly string[]>('query.getStatuses', {});
  }

  async getTags(): Promise<Result<readonly string[]>> {
    if (!this.isStarted) {
      return ok([]);
    }
    return this.sendRequest<readonly string[]>('query.getTags', {});
  }

  async getTagCounts(): Promise<Result<readonly IndexTagCount[]>> {
    if (!this.isStarted) {
      return ok([]);
    }
    return this.sendRequest<readonly IndexTagCount[]>('query.getTagCounts', {});
  }

  async getNotePathsWithTag(tag: string): Promise<Result<readonly string[]>> {
    if (!this.isStarted) {
      return ok([]);
    }
    return this.sendRequest<readonly string[]>('query.getNotePathsWithTag', { tag });
  }

  async getTagNotesCount(tag: string): Promise<Result<{ count: number }>> {
    if (!this.isStarted) {
      return ok({ count: 0 });
    }
    return this.sendRequest<{ count: number }>('query.getTagNotesCount', { tag });
  }

  async getBacklinks(target: string, altTarget?: string): Promise<Result<readonly BacklinkRecord[]>> {
    if (!this.isStarted) {
      return ok([]);
    }
    return this.sendRequest<readonly BacklinkRecord[]>('query.getBacklinks', { target, altTarget });
  }

  async getUnreferencedAttachments(notePaths: string[]): Promise<Result<readonly string[]>> {
    if (!this.isStarted || this.currentStatus.isIndexing) {
      // Fail safe: index not started or actively rebuilding/indexing -> refuse to mark anything unreferenced
      return ok([]);
    }
    return this.sendRequest<readonly string[]>('query.getUnreferencedAttachments', { notePaths });
  }

  async getNotePathsInFolder(folderRelPath: string): Promise<Result<readonly string[]>> {
    if (!this.isStarted) {
      return ok([]);
    }
    return this.sendRequest<readonly string[]>('query.getNotePathsInFolder', { folderRelPath });
  }

  async close(): Promise<void> {
    // A worker still being made is closed too, not left running behind
    if (this.opening) await this.opening.catch(() => undefined);
    if (!this.transport) return;
    try {
      await this.sendRequest<void>('close', {});
    } catch {
      // Safe skip
    }
    if (this.transport.kill) {
      this.transport.kill();
    } else if (this.transport.terminate) {
      void this.transport.terminate();
    }
    this.transport = null;
    this.isStarted = false;
  }
}
