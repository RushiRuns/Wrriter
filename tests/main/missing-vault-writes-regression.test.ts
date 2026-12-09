import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { NoteService } from '../../src/main/services/note-service';
import { VaultService } from '../../src/main/services/vault-service';
import { OrderService } from '../../src/main/services/order-service';
import { FolderService } from '../../src/main/services/folder-service';
import { AttachmentService } from '../../src/main/services/attachment-service';
import { CaptureService } from '../../src/main/services/capture-service';
import { AppDataStore } from '../../src/main/store/app-data-store';

vi.mock('electron', () => ({
  app: { getPath: () => '.', on: () => {} },
  BrowserWindow: class {},
  dialog: {},
  shell: {}
}));

/**
 * A vault that was moved, deleted or unplugged while Wrriter is open: nothing may be written, as
 * making the folders again would leave a second vault at the old path and put the typed text there.
 */
describe('Writes into a vault folder that is gone', () => {
  let tmp: string;
  let vault: string;
  let moved: string;
  let outside: string;

  const unavailable = { ok: false, error: { kind: 'vaultUnavailable' } };

  beforeEach(async () => {
    tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-missing-vault-'));
    vault = path.join(tmp, 'Notes');
    moved = path.join(tmp, 'Moved');
    outside = path.join(tmp, 'photo.png');
    await fs.promises.mkdir(vault);
    await fs.promises.writeFile(path.join(vault, 'Plan.md'), '# Plan\n');
    await fs.promises.writeFile(outside, 'picture');
  });

  afterEach(async () => {
    await fs.promises.rm(tmp, { recursive: true, force: true });
  });

  const moveVaultAway = () => fs.promises.rename(vault, moved);

  it('keeps a save of an open note back, and takes it when the folder is there again', async () => {
    const notes = new NoteService();
    await moveVaultAway();

    expect(await notes.saveNote(vault, 'Plan.md', '# Plan\nmore\n')).toMatchObject(unavailable);
    expect(await notes.saveNote(vault, 'Sub/New.md', '# New\n')).toMatchObject(unavailable);
    expect(fs.existsSync(vault)).toBe(false);

    await fs.promises.rename(moved, vault);
    expect(await notes.saveNote(vault, 'Plan.md', '# Plan\nmore\n')).toMatchObject({ ok: true });
    expect(await notes.saveNote(vault, 'Sub/New.md', '# New\n')).toMatchObject({ ok: true });
    expect(await fs.promises.readFile(path.join(vault, 'Plan.md'), 'utf8')).toBe('# Plan\nmore\n');
  });

  it('does not make the folder again for a quick capture', async () => {
    const store = new AppDataStore(path.join(tmp, 'app-data'));
    await store.saveVaults([{ id: 'v1', name: 'Notes', path: vault, createdAt: 1, lastOpenedAt: 1 }]);
    const capture = new CaptureService({
      appDataStore: store,
      safeWriter: new SafeWriter(),
      vaultService: { getActiveVaultId: () => 'v1' } as any,
      windowService: {} as any,
      ipcRouter: { register: () => {} } as any
    });
    await moveVaultAway();

    expect(await capture.saveQuickNote('A thought')).toMatchObject(unavailable);
    expect(await capture.saveQuickNote('A thought', 'Inbox/A thought.md')).toMatchObject(unavailable);
    expect(fs.existsSync(vault)).toBe(false);
  });

  it('does not make the folder again for an attachment or a dropped file', async () => {
    const attachments = new AttachmentService({ safeWriter: new SafeWriter(), hideFolder: async () => {} });
    await moveVaultAway();

    expect(await attachments.saveAttachment(vault, 'Plan.md', 'a.png', Buffer.from('a'))).toMatchObject(unavailable);
    expect(await attachments.saveDroppedFile(vault, 'Plan.md', outside)).toMatchObject(unavailable);
    expect(await attachments.importFileAsNote(vault, '', outside)).toMatchObject(unavailable);
    expect(await attachments.importDroppedPath(vault, '', path.join(tmp, 'Moved'))).toMatchObject(unavailable);
    expect(fs.existsSync(vault)).toBe(false);
  });

  it('does not make the folder again for a new folder, a pin or a manual order', async () => {
    const order = new OrderService();
    await moveVaultAway();

    expect(await new FolderService().createFolder(vault, 'Ideas')).toMatchObject(unavailable);
    expect(await order.setPin(vault, 'Plan.md', true)).toMatchObject(unavailable);
    expect(await order.setOrderKey(vault, '', 'Plan.md', 'a0')).toMatchObject(unavailable);
    expect(await order.reorder(vault, '', 'Plan.md', [{ path: 'Plan.md', modified: 1 }])).toMatchObject(unavailable);
    expect(fs.existsSync(vault)).toBe(false);
  });

  it('still makes new vaults, their folders and the app data folder', async () => {
    const store = new AppDataStore(path.join(tmp, 'fresh', 'app-data'));
    const vaults = new VaultService({ appDataStore: store });
    const target = path.join(tmp, 'deeper', 'New vault');

    expect(await vaults.createVault({ path: target })).toMatchObject({ ok: true });
    expect(fs.existsSync(path.join(target, '.wrriter', 'vault.json'))).toBe(true);
    expect(await vaults.openVault({ path: vault })).toMatchObject({ ok: true });
    expect((await store.getVaults()).length).toBe(2);

    expect(await new OrderService().setPin(vault, 'Plan.md', true)).toMatchObject({ ok: true });
    expect(await new NoteService().saveNote(target, 'A/B/Deep.md', 'x')).toMatchObject({ ok: true });
  });
});
