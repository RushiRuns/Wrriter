import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createDragExportCopy, pruneDragExports } from '../../src/main/services/drag-export';

/**
 * Regression tests for the part of "Dragging a note out to File Explorer needs a modifier key and
 * drags the original file" about the original: Windows was handed the vault's own file, so a move
 * in Explorer (its default for a drop on the same drive) could take the note out of the vault.
 * Explorer is now handed a temporary copy.
 */

describe('The copy that Explorer is handed', () => {
  let root: string;
  let vault: string;
  let tempRoot: string;

  beforeEach(async () => {
    root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-dragexport-'));
    vault = path.join(root, 'vault');
    tempRoot = path.join(root, 'temp', 'wrriter-dragout');
    await fs.promises.mkdir(path.join(vault, 'Ideas'), { recursive: true });
  });

  afterEach(async () => {
    await fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
  });

  const writeNote = async (rel: string, content: string | Buffer) => {
    const full = path.join(vault, rel);
    await fs.promises.writeFile(full, content);
    return full;
  };

  it('is a different file, outside the vault, with the same name', async () => {
    const original = await writeNote('Ideas/Roadmap.md', '# Roadmap');

    const res = await createDragExportCopy(original, tempRoot);

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value).not.toBe(original);
    expect(path.basename(res.value)).toBe('Roadmap.md');
    expect(path.relative(vault, res.value).startsWith('..')).toBe(true);
    expect(path.relative(tempRoot, res.value).startsWith('..')).toBe(false);
  });

  it('holds exactly the same bytes, including line endings and a byte order mark', async () => {
    const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('---\ntags: [a]\n---\r\n\r\n# Title\r\n\r\nBody\r\n')]);
    const original = await writeNote('Ideas/Exact.md', bytes);

    const res = await createDragExportCopy(original, tempRoot);

    expect(res.ok && fs.readFileSync(res.value).equals(bytes)).toBe(true);
  });

  it('keeps the modified time of the note', async () => {
    const original = await writeNote('Ideas/Dated.md', 'text');
    const old = new Date('2024-03-04T10:00:00Z');
    await fs.promises.utimes(original, old, old);

    const res = await createDragExportCopy(original, tempRoot);

    expect(res.ok && Math.round(fs.statSync(res.value).mtimeMs / 1000)).toBe(Math.round(old.getTime() / 1000));
  });

  it('leaves the original note untouched', async () => {
    const original = await writeNote('Ideas/Safe.md', 'original text');
    const before = fs.statSync(original);

    await createDragExportCopy(original, tempRoot);

    expect(fs.readFileSync(original, 'utf8')).toBe('original text');
    expect(fs.statSync(original).mtimeMs).toBe(before.mtimeMs);
  });

  it('a move or delete of the copy in Explorer cannot take the note out of the vault', async () => {
    const original = await writeNote('Ideas/Stays.md', 'stays');
    const res = await createDragExportCopy(original, tempRoot);
    expect(res.ok).toBe(true);
    if (!res.ok) return;

    await fs.promises.rename(res.value, path.join(root, 'Desktop-Stays.md'));

    expect(fs.existsSync(original)).toBe(true);
    expect(fs.readFileSync(original, 'utf8')).toBe('stays');
  });

  it('gives each drag of the same note its own copy', async () => {
    const original = await writeNote('Ideas/Twice.md', 'v1');
    const first = await createDragExportCopy(original, tempRoot, 1000);
    await fs.promises.writeFile(original, 'v2');
    const second = await createDragExportCopy(original, tempRoot, 2000);

    expect(first.ok && second.ok).toBe(true);
    if (first.ok && second.ok) {
      expect(first.value).not.toBe(second.value);
      expect(fs.readFileSync(first.value, 'utf8')).toBe('v1');
      expect(fs.readFileSync(second.value, 'utf8')).toBe('v2');
    }
  });

  it('says so when the note cannot be copied, and leaves nothing behind', async () => {
    const res = await createDragExportCopy(path.join(vault, 'Missing.md'), tempRoot);

    expect(res.ok).toBe(false);
    expect(fs.existsSync(tempRoot) ? fs.readdirSync(tempRoot) : []).toEqual([]);
  });
});

describe('Old copies are removed', () => {
  let tempRoot: string;

  beforeEach(async () => {
    tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-dragprune-'));
  });

  afterEach(async () => {
    await fs.promises.rm(tempRoot, { recursive: true, force: true }).catch(() => {});
  });

  const makeDrag = async (name: string, ageMs: number, now: number) => {
    const dir = path.join(tempRoot, name);
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(path.join(dir, 'Note.md'), 'x');
    const t = new Date(now - ageMs);
    await fs.promises.utimes(dir, t, t);
  };

  it('removes copies older than the limit and keeps recent ones', async () => {
    const now = Date.now();
    await makeDrag('old', 2 * 60 * 60 * 1000, now);
    await makeDrag('recent', 5 * 60 * 1000, now);

    await pruneDragExports(tempRoot, 60 * 60 * 1000, now);

    expect(fs.existsSync(path.join(tempRoot, 'old'))).toBe(false);
    expect(fs.existsSync(path.join(tempRoot, 'recent'))).toBe(true);
  });

  it('does nothing when there is no folder yet', async () => {
    await expect(pruneDragExports(path.join(tempRoot, 'missing'), 1000, Date.now())).resolves.toBeUndefined();
  });
});
