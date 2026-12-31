import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { placeStillThere } from '../../src/main/services/sidebar-place';
import { IPC_VALIDATORS } from '../../src/shared/ipc/contracts';

/** The sidebar opens where it was left, unless that folder has gone */
describe('the saved sidebar place', () => {
  let vault: string;

  beforeEach(() => {
    vault = fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-place-'));
    fs.mkdirSync(path.join(vault, 'Work', 'Ideas'), { recursive: true });
  });

  afterEach(() => fs.rmSync(vault, { recursive: true, force: true }));

  const folder = (name: string | null) => ({ tile: 'notes' as const, folder: name, tag: null });

  it('keeps a folder that is there, and every note', async () => {
    expect(await placeStillThere(vault, folder('Work/Ideas'))).toEqual(folder('Work/Ideas'));
    expect(await placeStillThere(vault, folder(null))).toEqual(folder(null));
  });

  it('shows every note when the folder has gone', async () => {
    expect(await placeStillThere(vault, folder('Work/Old'))).toEqual(folder(null));
  });

  it('keeps Inbox before its folder is made', async () => {
    const inbox = { tile: 'inbox' as const, folder: 'Inbox', tag: null };
    expect(await placeStillThere(vault, inbox)).toEqual(inbox);
  });

  it('is only saved for a view that lists notes', () => {
    const validate = IPC_VALIDATORS['window.setPlace'];
    expect(validate({ tile: 'tags', folder: null, tag: 'idea' })).toEqual({
      ok: true,
      value: { tile: 'tags', folder: null, tag: 'idea' }
    });
    expect(validate({ tile: 'search', folder: null, tag: null }).ok).toBe(false);
  });

  it('keeps the open folders with the place, and drops anything that is not a path', () => {
    const validate = IPC_VALIDATORS['window.setPlace'];
    expect(validate({ tile: 'notes', folder: null, tag: null, openFolders: ['Work', 7, 'Work/Ideas'] })).toEqual({
      ok: true,
      value: { tile: 'notes', folder: null, tag: null, openFolders: ['Work', 'Work/Ideas'] }
    });
  });
});
