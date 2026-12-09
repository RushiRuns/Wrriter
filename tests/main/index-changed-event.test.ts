import { describe, it, expect, vi } from 'vitest';
import * as os from 'os';
import { IndexClient, type IndexWorkerTransport } from '../../src/main/services/index-client';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { WindowService } from '../../src/main/services/window-service';

const electronMock = vi.hoisted(() => ({ windows: [] as any[] }));

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '.'), on: vi.fn() },
  BrowserWindow: { getAllWindows: () => electronMock.windows },
  nativeTheme: { shouldUseDarkColors: false }
}));

/**
 * Regression tests for the part of "Backlinks list: stale, title-based, and unindexed markdown
 * links" about a list that never updates. The index changed (a note saved, changed in another
 * app, a link job) but nothing told the open editor, so its backlinks were fetched again only when
 * the active tab changed.
 */

/** A worker that answers every request, and can also push messages of its own */
function fakeTransport(answer: (type: string) => { ok: boolean; error?: string }) {
  let listener: ((msg: unknown) => void) | null = null;
  const transport: IndexWorkerTransport = {
    postMessage: (msg: unknown) => {
      const { id, type } = msg as { id: string; type: string };
      const reply = answer(type);
      setImmediate(() => listener?.({ id, ...reply }));
    },
    on: (_event, l) => {
      listener = l;
    }
  };
  return { transport, push: (msg: unknown) => listener?.(msg) };
}

describe('IndexClient tells listeners when the index changed', () => {
  it.each([
    ['noteChanged', (c: IndexClient) => c.noteChanged('a.md')],
    ['notesBatchChanged', (c: IndexClient) => c.notesBatchChanged(['a.md', 'b.md'])],
    ['noteDeleted', (c: IndexClient) => c.noteDeleted('a.md')],
    ['foldersChanged', (c: IndexClient) => c.foldersChanged(['Work'])]
  ])('after %s has been done by the worker', async (_name, act) => {
    const { transport } = fakeTransport(() => ({ ok: true }));
    const client = new IndexClient({ transport });
    const changed = vi.fn();
    client.onChanged(changed);

    const res = await act(client);

    expect(res.ok).toBe(true);
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('only after the worker has finished, not when the request is sent', async () => {
    const { transport } = fakeTransport(() => ({ ok: true }));
    const client = new IndexClient({ transport });
    const changed = vi.fn();
    client.onChanged(changed);

    const pending = client.noteChanged('a.md');
    expect(changed).not.toHaveBeenCalled();
    await pending;
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('not when the worker could not do it', async () => {
    const { transport } = fakeTransport(() => ({ ok: false, error: 'disk error' }));
    const client = new IndexClient({ transport });
    const changed = vi.fn();
    client.onChanged(changed);

    const res = await client.noteChanged('a.md');

    expect(res.ok).toBe(false);
    expect(changed).not.toHaveBeenCalled();
  });

  it('when a scan of the vault ends, but not while it runs', () => {
    const { transport, push } = fakeTransport(() => ({ ok: true }));
    const client = new IndexClient({ transport });
    const changed = vi.fn();
    client.onChanged(changed);

    push({ type: 'progress', payload: { isIndexing: true, indexedCount: 5, totalCount: 10, message: 'Indexing 5 of 10' } });
    expect(changed).not.toHaveBeenCalled();

    push({ type: 'progress', payload: { isIndexing: false, indexedCount: 10, totalCount: 10, message: 'Indexing 10 of 10' } });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('stops telling a listener that has unsubscribed', async () => {
    const { transport } = fakeTransport(() => ({ ok: true }));
    const client = new IndexClient({ transport });
    const changed = vi.fn();
    const unsubscribe = client.onChanged(changed);

    unsubscribe();
    await client.noteChanged('a.md');

    expect(changed).not.toHaveBeenCalled();
  });
});

describe('Main sends index:changed to every open window', () => {
  it('sends it to open windows and not to a closed one', () => {
    let notify: (() => void) | undefined;
    const indexClient = {
      onProgress: vi.fn(() => () => {}),
      onChanged: vi.fn((listener: () => void) => {
        notify = listener;
        return () => {};
      })
    };
    const live = { isDestroyed: () => false, webContents: { send: vi.fn() } };
    const closed = { isDestroyed: () => true, webContents: { send: vi.fn() } };
    electronMock.windows = [live, closed];
    new WindowService({
      appDataStore: new AppDataStore(os.tmpdir(), new SafeWriter()),
      ipcRouter: { register: vi.fn() } as any,
      indexClient: indexClient as any
    });

    expect(indexClient.onChanged).toHaveBeenCalledTimes(1);
    notify!();

    expect(live.webContents.send).toHaveBeenCalledWith('index:changed', null);
    expect(closed.webContents.send).not.toHaveBeenCalled();
  });
});
