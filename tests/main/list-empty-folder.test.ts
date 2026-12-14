import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VaultReader } from '../../src/main/services/vault-reader';

describe('listing one folder without the index', () => {
  let vault: string;

  beforeEach(async () => {
    vault = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-one-folder-'));
    for (const file of ['Inbox/Drafts/deep.md', 'Other/elsewhere.md', 'Work/plan.md', 'Work/attachments/clip.md']) {
      await fs.promises.mkdir(path.dirname(path.join(vault, file)), { recursive: true });
      await fs.promises.writeFile(path.join(vault, file), 'Some text\n');
    }
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.promises.rm(vault, { recursive: true, force: true });
  });

  const list = async (folder: string) => {
    const res = await new VaultReader().listNotes(vault, { folder });
    return res.ok ? res.value.map((n) => n.path) : res.error.kind;
  };

  it('gives the notes directly in the folder and reads no other folder', async () => {
    const read = vi.spyOn(fs.promises, 'readdir');

    expect(await list('Work')).toEqual(['Work/plan.md']);
    expect(read.mock.calls.map((call) => String(call[0]))).toEqual([path.join(vault, 'Work')]);
  });

  it('answers an empty, a missing and a hidden folder with no notes', async () => {
    expect(await list('Inbox')).toEqual([]);
    expect(await list('Archive')).toEqual([]);
    expect(await list('Work/attachments')).toEqual([]);
    expect(await list('../outside')).toEqual([]);
  });

  it('says so when the vault itself is gone', async () => {
    await fs.promises.rm(vault, { recursive: true, force: true });

    expect(await list('Work')).toBe('notFound');
  });
});
