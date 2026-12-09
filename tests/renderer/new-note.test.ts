import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { VaultReader } from '../../src/main/services/vault-reader';
import { freeNotePath } from '../../src/renderer/windows/main/new-note';

// Against a real folder: the name has to be free on disk, whatever the list on screen shows
describe('28: a new note never takes the name of one that is there', () => {
  let vault: string;
  const reader = new VaultReader();
  const read = (rel: string) => reader.read(vault, rel);
  const write = (rel: string) => {
    fs.mkdirSync(path.dirname(path.join(vault, rel)), { recursive: true });
    fs.writeFileSync(path.join(vault, rel), 'text');
  };

  beforeEach(() => {
    vault = fs.mkdtempSync(path.join(os.tmpdir(), 'wr-new-'));
  });
  afterEach(() => {
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('passes over the files on disk, whatever their titles are', async () => {
    write('Untitled.md');
    write('Untitled 2.md');

    expect(await freeNotePath('', 'Untitled', read, [])).toEqual({ ok: true, path: 'Untitled 3.md', title: 'Untitled 3' });
  });

  it('passes over a new note that is open and not saved yet', async () => {
    const free = await freeNotePath('', 'Untitled', read, ['untitled.md']);

    expect(free).toMatchObject({ path: 'Untitled 2.md' });
  });

  it('looks in the folder the note goes into, also one that is not there yet', async () => {
    write('Untitled.md');
    write('Work/Untitled.md');

    expect(await freeNotePath('Work', 'Untitled', read, [])).toMatchObject({ path: 'Work/Untitled 2.md' });
    expect(await freeNotePath('Inbox', 'Untitled', read, [])).toMatchObject({ path: 'Inbox/Untitled.md' });
  });

  it('counts a held file as taken, and stops when the vault cannot be reached', async () => {
    const held = await freeNotePath('', 'Untitled', async (p) =>
      p === 'Untitled.md'
        ? { ok: false, error: { kind: 'locked', path: p } }
        : { ok: false, error: { kind: 'notFound' } },
      []
    );
    expect(held).toMatchObject({ path: 'Untitled 2.md' });

    const gone = await freeNotePath('', 'Untitled', async () => ({ ok: false, error: { kind: 'vaultUnavailable' } }), []);
    expect(gone).toMatchObject({ ok: false, error: { kind: 'vaultUnavailable' } });
  });
});
