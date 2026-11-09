import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AttachmentService } from '../../src/main/services/attachment-service';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { WindowService } from '../../src/main/services/window-service';
import { subscribeToNoteSaved } from '../../src/renderer/editor/EditorHost';

const electronMock = vi.hoisted(() => ({ windows: [] as any[] }));

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '.'), on: vi.fn() },
  BrowserWindow: { getAllWindows: () => electronMock.windows },
  nativeTheme: { shouldUseDarkColors: false },
  nativeImage: { createFromBuffer: vi.fn(() => ({})) }
}));

/**
 * Regression tests for "Pop-out windows stay in sync by polling the disk, and the sync event is dead
 * code". Main sent `note:saved` only for changes made outside Wrriter and for link jobs. A save made
 * in one window (the main window or a pop-out) told no one, and the file watcher ignores Wrriter's
 * own writes, so the other windows found out at their next focus or backup check.
 */

const known = (id: string, p: string) => ({ id, name: id, path: p, lastOpenedAt: 1 });

/** A window that records what main sends it, and can hand it on as the window event the preload makes */
function fakeWindow(id: number) {
  const target = new EventTarget();
  const sent: Array<{ channel: string; payload: any }> = [];
  const win = {
    isDestroyed: () => false,
    webContents: {
      id,
      send: (channel: string, payload: any) => {
        sent.push({ channel, payload });
        // What the preload does with this message
        if (channel === 'note:saved') target.dispatchEvent(new Event('wrriter:note-saved'));
      }
    }
  };
  return { win, sent, target };
}

describe('A save in one window is reported to the other windows', () => {
  let tempDir: string;
  let vaultA: string;
  let vaultB: string;
  let handlers: Map<string, (args: any, event?: any) => Promise<any>>;
  let service: WindowService;

  const save = (senderId: number, notePath = 'Plan.md', text = 'new text') =>
    handlers.get('note.save')!({ path: notePath, text }, { sender: { id: senderId } });
  const noteSaved = (w: { sent: Array<{ channel: string; payload: any }> }) => w.sent.filter((s) => s.channel === 'note:saved');

  beforeEach(async () => {
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-notesaved-'));
    vaultA = path.join(tempDir, 'A');
    vaultB = path.join(tempDir, 'B');
    await fs.promises.mkdir(vaultA, { recursive: true });
    await fs.promises.mkdir(vaultB, { recursive: true });
    handlers = new Map();
    service = new WindowService({
      appDataStore: new AppDataStore(os.tmpdir(), new SafeWriter()),
      ipcRouter: { register: (c: string, h: any) => handlers.set(c, h) } as any,
      attachmentService: new AttachmentService({ safeWriter: new SafeWriter(), hideFolder: async () => {} })
    } as any);
    (service as any).activeVault = known('a', vaultA);
  });

  afterEach(async () => {
    electronMock.windows = [];
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  });

  it('tells the other windows which note was saved, and not the window that saved it', async () => {
    const main = fakeWindow(1);
    const popOut = fakeWindow(2);
    electronMock.windows = [main.win, popOut.win];

    const res = await save(2);

    expect(res.ok).toBe(true);
    expect(noteSaved(main).map((s) => s.payload)).toEqual([{ paths: ['Plan.md'] }]);
    // No echo: the window that saved already has the text
    expect(noteSaved(popOut)).toEqual([]);
  });

  it('reaches every other pop-out too', async () => {
    const main = fakeWindow(1);
    const popOutOne = fakeWindow(2);
    const popOutTwo = fakeWindow(3);
    electronMock.windows = [main.win, popOutOne.win, popOutTwo.win];

    await save(1);

    expect(noteSaved(popOutOne)).toHaveLength(1);
    expect(noteSaved(popOutTwo)).toHaveLength(1);
    expect(noteSaved(main)).toHaveLength(0);
  });

  it('reports nothing when the save failed', async () => {
    const main = fakeWindow(1);
    const popOut = fakeWindow(2);
    electronMock.windows = [main.win, popOut.win];
    (service as any).activeVault = null;

    const res = await save(2);

    expect(res.ok).toBe(false);
    expect(noteSaved(main)).toEqual([]);
  });

  it('does not tell a window that shows another vault', async () => {
    const main = fakeWindow(1);
    const captureOnB = fakeWindow(7);
    electronMock.windows = [main.win, captureOnB.win];
    service.registerWindowVault(7, known('b', vaultB));

    await save(1);

    expect(noteSaved(captureOnB)).toEqual([]);
  });

  it('tells a window that has the same vault as the saving capture window', async () => {
    const main = fakeWindow(1);
    const captureOnB = fakeWindow(7);
    const otherOnB = fakeWindow(8);
    electronMock.windows = [main.win, captureOnB.win, otherOnB.win];
    service.registerWindowVault(7, known('b', vaultB));
    service.registerWindowVault(8, known('b', vaultB));

    await save(7);

    expect(noteSaved(otherOnB)).toHaveLength(1);
    expect(noteSaved(main)).toEqual([]);
    expect(noteSaved(captureOnB)).toEqual([]);
  });

  it('writes the note to the vault of the saving window', async () => {
    electronMock.windows = [fakeWindow(1).win];

    await save(1);

    expect(await fs.promises.readFile(path.join(vaultA, 'Plan.md'), 'utf8')).toBe('new text');
  });

  it('two windows: a save in the pop-out makes the main window check its open notes at once', async () => {
    const main = fakeWindow(1);
    const popOut = fakeWindow(2);
    electronMock.windows = [main.win, popOut.win];
    const mainChecks = vi.fn();
    const popOutChecks = vi.fn();
    // What each window's editor does for the event
    subscribeToNoteSaved(main.target, mainChecks);
    subscribeToNoteSaved(popOut.target, popOutChecks);

    await save(2);

    expect(mainChecks).toHaveBeenCalledTimes(1);
    expect(popOutChecks).not.toHaveBeenCalled();
  });
});
