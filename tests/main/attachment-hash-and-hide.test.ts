import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readFileSync } from 'node:fs';
import { AttachmentService } from '../../src/main/services/attachment-service';
import { SafeWriter } from '../../src/main/services/safe-writer';

/**
 * Regression tests for the parts of "Deleting a note or folder also recycles its attachments"
 * about memory and about the attachments folder: every stored file of the same size was read
 * whole into memory to be compared, and the folder was hidden only inside Wrriter, not on disk.
 */

describe('Saving an attachment', () => {
  let tempDir: string;
  let vault: string;
  let attachmentsDir: string;

  beforeEach(async () => {
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-att-hash-'));
    vault = path.join(tempDir, 'vault');
    attachmentsDir = path.join(vault, 'attachments');
    await fs.promises.mkdir(vault, { recursive: true });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  });

  describe('comparing with the files already stored', () => {
    it('reuses an identical file without reading the stored file whole into memory', async () => {
      await fs.promises.mkdir(attachmentsDir, { recursive: true });
      const bytes = Buffer.from('the same picture bytes');
      await fs.promises.writeFile(path.join(attachmentsDir, 'first.png'), bytes);
      const readFile = vi.spyOn(fs.promises, 'readFile');
      const service = new AttachmentService({ safeWriter: new SafeWriter(), hideFolder: async () => {} });

      const res = await service.saveAttachment(vault, 'Note.md', 'copy.png', bytes);

      expect(res.ok).toBe(true);
      if (res.ok) expect(res.value.relativePath).toBe('attachments/first.png');
      const readStored = readFile.mock.calls.filter((c) => String(c[0]).includes('attachments'));
      expect(readStored).toEqual([]);
    });

    it('does not reuse a file of the same size with different bytes', async () => {
      await fs.promises.mkdir(attachmentsDir, { recursive: true });
      await fs.promises.writeFile(path.join(attachmentsDir, 'first.png'), Buffer.from('AAAAAAAA'));
      const service = new AttachmentService({ safeWriter: new SafeWriter(), hideFolder: async () => {} });

      const res = await service.saveAttachment(vault, 'Note.md', 'first.png', Buffer.from('BBBBBBBB'));

      expect(res.ok).toBe(true);
      if (res.ok) expect(res.value.fileName).toBe('first 2.png');
      expect(fs.readFileSync(path.join(attachmentsDir, 'first.png'), 'utf8')).toBe('AAAAAAAA');
      expect(fs.readFileSync(path.join(attachmentsDir, 'first 2.png'), 'utf8')).toBe('BBBBBBBB');
    });

    it('finds the identical file among several of the same size', async () => {
      await fs.promises.mkdir(attachmentsDir, { recursive: true });
      await fs.promises.writeFile(path.join(attachmentsDir, 'a.png'), Buffer.from('1111'));
      await fs.promises.writeFile(path.join(attachmentsDir, 'b.png'), Buffer.from('2222'));
      await fs.promises.writeFile(path.join(attachmentsDir, 'c.png'), Buffer.from('3333'));
      const service = new AttachmentService({ safeWriter: new SafeWriter(), hideFolder: async () => {} });

      const res = await service.saveAttachment(vault, 'Note.md', 'new.png', Buffer.from('3333'));

      expect(res.ok && res.value.relativePath).toBe('attachments/c.png');
    });
  });

  describe('the attachments folder is hidden on disk', () => {
    it('is marked hidden when the first attachment is saved', async () => {
      const hideFolder = vi.fn(async () => {});
      const service = new AttachmentService({ safeWriter: new SafeWriter(), hideFolder });

      const res = await service.saveAttachment(vault, 'Note.md', 'pic.png', Buffer.from('x'));

      expect(res.ok).toBe(true);
      expect(hideFolder).toHaveBeenCalledTimes(1);
      expect(hideFolder).toHaveBeenCalledWith(attachmentsDir);
    });

    it('is marked hidden when it already existed visible from an earlier version', async () => {
      await fs.promises.mkdir(attachmentsDir, { recursive: true });
      const hideFolder = vi.fn(async () => {});
      const service = new AttachmentService({ safeWriter: new SafeWriter(), hideFolder });

      await service.saveAttachment(vault, 'Note.md', 'pic.png', Buffer.from('x'));

      expect(hideFolder).toHaveBeenCalledWith(attachmentsDir);
    });

    it('is marked only once for a vault, however many attachments are saved', async () => {
      const hideFolder = vi.fn(async () => {});
      const service = new AttachmentService({ safeWriter: new SafeWriter(), hideFolder });

      await service.saveAttachment(vault, 'Note.md', 'a.png', Buffer.from('a'));
      await service.saveAttachment(vault, 'Note.md', 'b.png', Buffer.from('b'));
      await service.saveAttachment(vault, 'Note.md', 'c.png', Buffer.from('c'));

      expect(hideFolder).toHaveBeenCalledTimes(1);
    });

    it('does not stop the attachment being saved if the folder cannot be hidden', async () => {
      const hideFolder = vi.fn(async () => {
        throw new Error('attrib failed');
      });
      const service = new AttachmentService({ safeWriter: new SafeWriter(), hideFolder });

      const res = await service.saveAttachment(vault, 'Note.md', 'pic.png', Buffer.from('x'));

      expect(res.ok).toBe(true);
      expect(fs.existsSync(path.join(attachmentsDir, 'pic.png'))).toBe(true);
    });

    it('by default uses the Windows hidden flag, and does nothing on other systems', () => {
      const source = readFileSync(path.join(__dirname, '../../src/main/services/attachment-service.ts'), 'utf-8');

      expect(source).toMatch(/execFile\(\s*'attrib',\s*\['\+h'/);
      expect(source).toMatch(/process\.platform\s*!==\s*'win32'/);
    });
  });
});
