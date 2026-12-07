import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { ImportService } from '../../src/main/services/import-service';
import { AttachmentService } from '../../src/main/services/attachment-service';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { claimNewFile, decodeImportedText } from '../../src/main/services/import-files';

let root: string;
let vault: string;
let source: string;

beforeEach(async () => {
  root = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-import-d-'));
  vault = path.join(root, 'Vault');
  source = path.join(root, 'Source');
  await fs.promises.mkdir(vault);
  await fs.promises.mkdir(source);
});

afterEach(async () => {
  await fs.promises.rm(root, { recursive: true, force: true }).catch(() => {});
});

const write = async (full: string, content: string | Buffer) => {
  await fs.promises.mkdir(path.dirname(full), { recursive: true });
  await fs.promises.writeFile(full, content);
  return full;
};

const allFiles = (dir: string): string[] =>
  fs
    .readdirSync(dir, { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? allFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]))
    .map((p) => p.replace(/\\/g, '/'));

const inVault = () => allFiles(vault).map((p) => p.slice(vault.length + 1)).sort();

describe('importing x.md together with x.txt (bug 15)', () => {
  it('keeps both notes, whichever of the two comes first', async () => {
    const md = await write(path.join(source, 'meeting.md'), '# The markdown note\n');
    const txt = await write(path.join(source, 'meeting.txt'), 'plain text file');

    for (const [run, order] of [[md, txt], [txt, md], [md, txt], [txt, md]].entries()) {
      const folder = `run${run}`;
      const res = await new ImportService().importPaths(vault, folder, order);
      expect(res.ok && res.value.notesCount).toBe(2);
      expect(await fs.promises.readFile(path.join(vault, folder, 'meeting.md'), 'utf8')).toContain(
        '# The markdown note'
      );
      expect(await fs.promises.readFile(path.join(vault, folder, 'meeting 2.md'), 'utf8')).toContain(
        'attachments/meeting.txt'
      );
    }
  });

  it('does not write over a note made at the planned name while the import runs', async () => {
    const first = await write(path.join(source, 'a.md'), '# a');
    const second = await write(path.join(source, 'late.md'), '# imported');
    const service = new ImportService({ concurrency: 1 });
    // The first progress event arrives after planning, before late.md is copied
    let made = false;
    service.onProgress(() => {
      if (made) return;
      made = true;
      fs.writeFileSync(path.join(vault, 'late.md'), '# written by the user');
    });

    const res = await service.importPaths(vault, '', [first, second]);

    expect(res.ok && res.value.renamedCount).toBe(1);
    expect(await fs.promises.readFile(path.join(vault, 'late.md'), 'utf8')).toBe('# written by the user');
    expect(await fs.promises.readFile(path.join(vault, 'late 2.md'), 'utf8')).toContain('# imported');
    expect(inVault()).toEqual(['a.md', 'late 2.md', 'late.md']);
  });

  it('claimNewFile takes a free name once', async () => {
    const target = path.join(vault, 'sub', 'n.md');
    expect(await claimNewFile(target)).toBe(true);
    expect(await claimNewFile(target)).toBe(false);
  });
});

describe('importing a note that is not UTF-8 (bug 18)', () => {
  // "café “quoted” €5" as Windows-1252
  const cp1252 = Buffer.from([
    0x63, 0x61, 0x66, 0xe9, 0x20, 0x93, 0x71, 0x75, 0x6f, 0x74, 0x65, 0x64, 0x94, 0x20, 0x80, 0x35
  ]);
  const expected = 'café “quoted” €5';
  const utf16le = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('café ✓', 'utf16le')]);
  const utf16be = Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from('café ✓', 'utf16le').swap16()]);

  it('reads Windows-1252 and both kinds of UTF-16', () => {
    expect(decodeImportedText(cp1252)).toEqual({ kind: 'converted', text: expected });
    expect(decodeImportedText(utf16le)).toEqual({ kind: 'converted', text: 'café ✓' });
    expect(decodeImportedText(utf16be)).toEqual({ kind: 'converted', text: 'café ✓' });
    expect(decodeImportedText(Buffer.from('café ✓'))).toEqual({ kind: 'utf8', text: 'café ✓' });
    expect(decodeImportedText(Buffer.from('hi', 'utf16le'))).toEqual({ kind: 'unreadable' });
  });

  it('writes the imported note as UTF-8 and says that it converted', async () => {
    const a = await write(path.join(source, 'ansi.md'), cp1252);
    const b = await write(path.join(source, 'wide.md'), utf16le);

    const res = await new ImportService().importPaths(vault, '', [a, b]);

    expect(res.ok && res.value.summary).toBe('Imported 2 notes, 2 converted to UTF-8');
    expect(await fs.promises.readFile(path.join(vault, 'ansi.md'), 'utf8')).toContain(expected);
    expect(await fs.promises.readFile(path.join(vault, 'wide.md'), 'utf8')).toContain('café ✓');
    expect((await fs.promises.readFile(a)).equals(cp1252)).toBe(true);
  });

  it('copies bytes it cannot read unchanged and says so', async () => {
    const bytes = Buffer.from([0x41, 0x00, 0xff, 0x10]);
    const src = await write(path.join(source, 'odd.md'), bytes);

    const res = await new ImportService().importPaths(vault, '', [src]);

    expect(res.ok && res.value.summary).toContain('1 copied unchanged because the text could not be read');
    expect((await fs.promises.readFile(path.join(vault, 'odd.md'))).equals(bytes)).toBe(true);
  });

  it('converts on the drop route too, for a file and for a folder', async () => {
    const service = new AttachmentService({ safeWriter: new SafeWriter() });
    const single = await write(path.join(source, 'one.md'), cp1252);
    await write(path.join(source, 'Folder', 'two.md'), cp1252);

    await service.importDroppedPath(vault, '', single);
    await service.importDroppedPath(vault, '', path.join(source, 'Folder'));

    expect(await fs.promises.readFile(path.join(vault, 'one.md'), 'utf8')).toBe(expected);
    expect(await fs.promises.readFile(path.join(vault, 'Folder', 'two.md'), 'utf8')).toBe(expected);
  });
});

describe('importing a folder that holds the vault (bug 54)', () => {
  beforeEach(async () => {
    await write(path.join(vault, 'mine.md'), '# already in the vault');
    await write(path.join(root, 'outside.md'), '# outside');
  });

  it('leaves the vault out', async () => {
    const res = await new ImportService().importPaths(vault, '', [root]);

    expect(res.ok && res.value.notesCount).toBe(1);
    const name = path.basename(root);
    expect(inVault()).toEqual([`${name}/outside.md`, 'mine.md'].sort());
  });

  it('leaves the vault out on the drop route too', async () => {
    const res = await new AttachmentService({ safeWriter: new SafeWriter() }).importDroppedPath(vault, '', root);

    expect(res.ok).toBe(true);
    const name = path.basename(root);
    expect(inVault()).toEqual([`${name}/outside.md`, 'mine.md'].sort());
  });
});
