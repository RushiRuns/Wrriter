import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { LinkService } from '../../src/main/services/link-service';
import { JobService } from '../../src/main/services/job-service';
import { JobsStore } from '../../src/main/store/jobs-store';
import { VaultReader } from '../../src/main/services/vault-reader';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { WindowService } from '../../src/main/services/window-service';
import { subscribeToNoteSaved } from '../../src/renderer/editor/EditorHost';

const electronMock = vi.hoisted(() => ({ windows: [] as any[] }));

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '.'), on: vi.fn() },
  BrowserWindow: { getAllWindows: () => electronMock.windows },
  nativeTheme: { shouldUseDarkColors: false }
}));

/**
 * Regression tests for the last symptom of "Link-update jobs ... rewrite more than they should":
 * an open tab was only brought up to date by the 2.5 second poll or a focus refresh, because
 * main never told the windows that a job had rewritten notes.
 */

describe('Main tells the windows when a job has rewritten notes', () => {
  let root: string;
  let vault: string;

  beforeEach(async () => {
    root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-event-'));
    vault = path.join(root, 'vault');
    await fs.promises.mkdir(vault, { recursive: true });
    electronMock.windows = [];
  });

  afterEach(async () => {
    await fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
  });

  it('LinkService reports the rewritten notes after a rename', async () => {
    await fs.promises.writeFile(path.join(vault, 'Old.md'), '# Old');
    await fs.promises.writeFile(path.join(vault, 'ref.md'), 'See [[Old]]');
    const onNotesRewritten = vi.fn();
    const jobService = new JobService(new JobsStore(path.join(root, 'appdata')));
    const service = new LinkService({
      jobService,
      vaultReader: new VaultReader(),
      safeWriter: new SafeWriter(),
      onNotesRewritten
    });

    const res = await service.renameNoteWithLinks('v1', vault, 'Old.md', 'New.md');
    await jobService.whenIdle();

    expect(res.ok).toBe(true);
    expect(await fs.promises.readFile(path.join(vault, 'ref.md'), 'utf8')).toBe('See [[New]]');
    expect(onNotesRewritten).toHaveBeenCalledWith(['ref.md']);
  });

  it('WindowService sends note:saved with the paths to every open window', () => {
    const live = { isDestroyed: () => false, webContents: { send: vi.fn() } };
    const other = { isDestroyed: () => false, webContents: { send: vi.fn() } };
    const closed = { isDestroyed: () => true, webContents: { send: vi.fn() } };
    electronMock.windows = [live, closed, other];
    const windowService = new WindowService({
      appDataStore: new AppDataStore(root, new SafeWriter()),
      ipcRouter: { register: vi.fn() } as any
    });

    windowService.broadcastNotesChanged(['a.md', 'b/c.md']);

    expect(live.webContents.send).toHaveBeenCalledWith('note:saved', { paths: ['a.md', 'b/c.md'] });
    expect(other.webContents.send).toHaveBeenCalledWith('note:saved', { paths: ['a.md', 'b/c.md'] });
    expect(closed.webContents.send).not.toHaveBeenCalled();
  });

  it('the editor checks its open notes as soon as the event arrives, and stops when unsubscribed', () => {
    const target = new EventTarget();
    const check = vi.fn();

    const unsubscribe = subscribeToNoteSaved(target, check);
    target.dispatchEvent(new CustomEvent('wrriter:note-saved', { detail: { paths: ['a.md'] } }));
    expect(check).toHaveBeenCalledTimes(1);

    unsubscribe();
    target.dispatchEvent(new CustomEvent('wrriter:note-saved', { detail: { paths: ['a.md'] } }));
    expect(check).toHaveBeenCalledTimes(1);
  });
});
