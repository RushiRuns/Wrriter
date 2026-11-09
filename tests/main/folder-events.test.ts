import { describe, it, expect, vi } from 'vitest';
import * as os from 'os';
import { affectsFolderTree, type WatcherEvent } from '../../src/main/services/watcher-adapter';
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
 * Regression tests for "The folder tree reads every folder in the vault every 2.5 seconds".
 *
 * A folder made, removed or renamed outside Wrriter only reached the window through a poll every
 * 2.5 seconds, because the watcher passed on note paths (.md) and dropped everything else.
 */

const ev = (type: WatcherEvent['type'], p: string): WatcherEvent => ({ type, path: p });

describe('Which watcher events can change the folder tree', () => {
  it('a folder or a file that is not a note, created or deleted, can', () => {
    expect(affectsFolderTree([ev('create', 'New Folder')])).toBe(true);
    expect(affectsFolderTree([ev('delete', 'Work/Old plans')])).toBe(true);
    expect(affectsFolderTree([ev('create', 'Work/Plans/diagram.png')])).toBe(true);
  });

  it('a folder renamed outside Wrriter (one deleted, one created) can', () => {
    expect(affectsFolderTree([ev('delete', 'Work'), ev('create', 'Projects')])).toBe(true);
  });

  it('a note, saved, made or removed, does not: its count comes from the index', () => {
    expect(affectsFolderTree([ev('update', 'Work/A.md'), ev('create', 'B.md'), ev('delete', 'C.md')])).toBe(false);
  });

  it('a change inside a dot folder or the attachments folder does not', () => {
    expect(
      affectsFolderTree([
        ev('create', '.git/objects/ab'),
        ev('create', '.stfolder'),
        ev('create', 'Work/.hidden/x'),
        ev('create', 'attachments/pic.png'),
        ev('delete', 'attachments')
      ])
    ).toBe(false);
  });

  it('an update to a file that is not a note does not, since no folder appeared or went', () => {
    expect(affectsFolderTree([ev('update', 'Work/data.json')])).toBe(false);
  });

  it('one folder change among many note changes is enough', () => {
    const events = [ev('update', 'A.md'), ev('update', 'B.md'), ev('create', 'Fresh folder'), ev('update', 'C.md')];

    expect(affectsFolderTree(events)).toBe(true);
  });

  it('no events, no change', () => {
    expect(affectsFolderTree([])).toBe(false);
  });
});

describe('Main sends folders:changed to every open window', () => {
  function makeService() {
    return new WindowService({
      appDataStore: new AppDataStore(os.tmpdir(), new SafeWriter()),
      ipcRouter: { register: vi.fn() } as any
    });
  }

  it('sends it to the open windows and not to a closed one', () => {
    const live = { isDestroyed: () => false, webContents: { send: vi.fn() } };
    const other = { isDestroyed: () => false, webContents: { send: vi.fn() } };
    const closed = { isDestroyed: () => true, webContents: { send: vi.fn() } };
    electronMock.windows = [live, closed, other];

    makeService().broadcastFoldersChanged();

    expect(live.webContents.send).toHaveBeenCalledWith('folders:changed', null);
    expect(other.webContents.send).toHaveBeenCalledWith('folders:changed', null);
    expect(closed.webContents.send).not.toHaveBeenCalled();
  });
});
