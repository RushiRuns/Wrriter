import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AttachmentService } from '../../src/main/services/attachment-service';
import { SafeWriter } from '../../src/main/services/safe-writer';

/** Enough of a PNG for its type to be read from the bytes */
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

/**
 * Two files with the same bytes are stored once. Each is still shown under its own name, not under
 * the name of the first one.
 */
describe('A file stored before under another name', () => {
  let vault: string;
  let outside: string;
  let service: AttachmentService;

  beforeEach(async () => {
    vault = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-name-vault-'));
    outside = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-name-src-'));
    service = new AttachmentService({ safeWriter: new SafeWriter(), hideFolder: async () => {} });
  });

  afterEach(async () => {
    await fs.promises.rm(vault, { recursive: true, force: true });
    await fs.promises.rm(outside, { recursive: true, force: true });
  });

  const stored = () => fs.readdirSync(path.join(vault, 'attachments'));

  it('is shown under its own name when dropped, and stored once', async () => {
    const january = path.join(outside, 'january.csv');
    const february = path.join(outside, 'february.csv');
    await fs.promises.writeFile(january, 'same');
    await fs.promises.writeFile(february, 'same');

    await service.saveDroppedFile(vault, 'Note.md', january);
    const second = await service.saveDroppedFile(vault, 'Note.md', february);

    expect(second.ok && second.value.fileName).toBe('february.csv');
    expect(second.ok && second.value.relativePath).toBe('attachments/january.csv');
    expect(second.ok && second.value.markdown).toBe('[february.csv](attachments/january.csv)');
    expect(stored()).toEqual(['january.csv']);
  });

  it('keeps the stored name for a pasted picture, which has no name of its own', async () => {
    await service.saveAttachment(vault, 'Note.md', 'diagram.png', PNG);
    const pasted = await service.savePastedImage(vault, 'Note.md', PNG);

    expect(pasted.ok && pasted.value.fileName).toBe('diagram.png');
    expect(stored()).toEqual(['diagram.png']);
  });
});
