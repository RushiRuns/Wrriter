import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { NoteService } from '../../src/main/services/note-service';
import { FolderService } from '../../src/main/services/folder-service';
import { AttachmentService } from '../../src/main/services/attachment-service';
import { ImageDownloader } from '../../src/main/services/image-downloader';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { ok, err } from '../../src/shared/result';
import {
  detectImageTypeFromBytes,
  isAcceptedDroppedImageType,
  canonicalizeAttachmentPath,
  formatAttachmentClashName
} from '../../src/shared/domain/attachments';
import { parseBrowserImageDrop } from '../../src/shared/domain/drag-drop';

// Track trashed items
const trashedPaths: string[] = [];
vi.mock('electron', () => ({
  shell: {
    trashItem: vi.fn(async (targetPath: string) => {
      trashedPaths.push(targetPath.replace(/\\/g, '/'));
      await fs.promises.rm(targetPath, { recursive: true, force: true }).catch(() => {});
    })
  }
}));

describe('Image Drop & Attachment Lifecycle Regression Suite', () => {
  let tempDir: string;
  let vaultRoot: string;
  let safeWriter: SafeWriter;
  let attachmentService: AttachmentService;

  beforeEach(async () => {
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-img-regression-'));
    vaultRoot = path.join(tempDir, 'vault');
    await fs.promises.mkdir(vaultRoot, { recursive: true });
    await fs.promises.mkdir(path.join(vaultRoot, 'attachments'), { recursive: true });
    safeWriter = new SafeWriter();
    attachmentService = new AttachmentService({ safeWriter });
    trashedPaths.length = 0;
  });

  afterEach(async () => {
    try {
      await fs.promises.rm(tempDir, { recursive: true, force: true });
    } catch {
      // safe cleanup
    }
  });

  describe('Attachments are never deleted with a note or a folder', () => {
    // The index offers images as "no note uses this": deleting a note or folder must not act on it
    const indexOffering = (images: string[], folderNotes: string[] = []): any => ({
      getUnreferencedAttachments: vi.fn().mockResolvedValue(ok(images)),
      getNotePathsInFolder: vi.fn().mockResolvedValue(ok(folderNotes)),
      noteDeleted: vi.fn().mockResolvedValue(ok(undefined))
    });

    it('deleting a note sends only the note to the Recycle Bin and keeps its image', async () => {
      const notePath = 'SoloNote.md';
      const imageRelPath = 'attachments/solo-photo.png';
      const imageFullPath = path.join(vaultRoot, imageRelPath);
      await fs.promises.writeFile(path.join(vaultRoot, notePath), `![Solo](attachments/solo-photo.png)`, 'utf8');
      await fs.promises.writeFile(imageFullPath, 'fake-png-bytes', 'utf8');
      const indexClient = indexOffering([imageRelPath]);

      const delRes = await new NoteService({ safeWriter, indexClient }).deleteNote(vaultRoot, notePath);

      expect(delRes.ok).toBe(true);
      expect(trashedPaths).toHaveLength(1);
      expect(trashedPaths[0]).toMatch(/SoloNote\.md$/);
      expect(fs.existsSync(imageFullPath)).toBe(true);
      expect(fs.readFileSync(imageFullPath, 'utf8')).toBe('fake-png-bytes');
    });

    it('does not even ask the index which images are unused', async () => {
      await fs.promises.writeFile(path.join(vaultRoot, 'A.md'), 'text', 'utf8');
      const indexClient = indexOffering([]);

      await new NoteService({ safeWriter, indexClient }).deleteNote(vaultRoot, 'A.md');

      expect(indexClient.getUnreferencedAttachments).not.toHaveBeenCalled();
    });

    it('keeps an image that both a note and its duplicate use, after both are deleted', async () => {
      const imageFullPath = path.join(vaultRoot, 'attachments', 'shared.png');
      await fs.promises.writeFile(imageFullPath, 'shared', 'utf8');
      await fs.promises.writeFile(path.join(vaultRoot, 'Orig.md'), '![](attachments/shared.png)', 'utf8');
      await fs.promises.writeFile(path.join(vaultRoot, 'Orig 2.md'), '![](attachments/shared.png)', 'utf8');
      const noteService = new NoteService({ safeWriter, indexClient: indexOffering(['attachments/shared.png']) });

      await noteService.deleteNote(vaultRoot, 'Orig.md');
      await noteService.deleteNote(vaultRoot, 'Orig 2.md');

      expect(fs.existsSync(imageFullPath)).toBe(true);
      expect(trashedPaths.every((p) => p.endsWith('.md'))).toBe(true);
    });

    it('keeps non-image attachments too', async () => {
      const pdf = path.join(vaultRoot, 'attachments', 'report.pdf');
      await fs.promises.writeFile(pdf, 'pdf-bytes', 'utf8');
      await fs.promises.writeFile(path.join(vaultRoot, 'R.md'), '[report](attachments/report.pdf)', 'utf8');

      await new NoteService({ safeWriter, indexClient: indexOffering(['attachments/report.pdf']) }).deleteNote(vaultRoot, 'R.md');

      expect(fs.existsSync(pdf)).toBe(true);
    });

    it('deleting a folder sends only the folder to the Recycle Bin and keeps the images of its notes', async () => {
      const folderPath = 'ProjectDocs';
      await fs.promises.mkdir(path.join(vaultRoot, folderPath), { recursive: true });
      const note1 = 'ProjectDocs/Chapter1.md';
      const note2 = 'ProjectDocs/Chapter2.md';
      const img1Full = path.join(vaultRoot, 'attachments', 'chapter1.png');
      const img2Full = path.join(vaultRoot, 'attachments', 'chapter2.png');
      await fs.promises.writeFile(path.join(vaultRoot, note1), `![](../attachments/chapter1.png)`, 'utf8');
      await fs.promises.writeFile(path.join(vaultRoot, note2), `![](../attachments/chapter2.png)`, 'utf8');
      await fs.promises.writeFile(img1Full, 'c1', 'utf8');
      await fs.promises.writeFile(img2Full, 'c2', 'utf8');
      const indexClient = indexOffering(['attachments/chapter1.png', 'attachments/chapter2.png'], [note1, note2]);

      const delRes = await new FolderService({ indexClient }).deleteFolder(vaultRoot, folderPath);

      expect(delRes.ok).toBe(true);
      expect(trashedPaths).toHaveLength(1);
      expect(trashedPaths[0]).toMatch(/ProjectDocs$/);
      expect(fs.existsSync(img1Full)).toBe(true);
      expect(fs.existsSync(img2Full)).toBe(true);
      expect(indexClient.getUnreferencedAttachments).not.toHaveBeenCalled();
    });

    it('deleting a note still works when there is no index', async () => {
      await fs.promises.writeFile(path.join(vaultRoot, 'Plain.md'), 'text', 'utf8');

      const delRes = await new NoteService({ safeWriter }).deleteNote(vaultRoot, 'Plain.md');

      expect(delRes.ok).toBe(true);
      expect(trashedPaths).toHaveLength(1);
    });
  });

  describe('Accepted Dropped Image Types & Byte Sniffing', () => {
    it('accepts real magic bytes for PNG, JPEG, WebP, SVG, AVIF', () => {
      const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
      const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
      const webpBytes = Buffer.concat([
        Buffer.from('RIFF', 'ascii'),
        Buffer.alloc(4),
        Buffer.from('WEBP', 'ascii')
      ]);
      const svgBytes = Buffer.from('<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg"></svg>');
      const avifBytes = Buffer.concat([
        Buffer.from([0x00, 0x00, 0x00, 0x1c]),
        Buffer.from('ftypavif', 'ascii')
      ]);

      expect(detectImageTypeFromBytes(pngBytes)).toBe('png');
      expect(isAcceptedDroppedImageType('png')).toBe(true);

      expect(detectImageTypeFromBytes(jpgBytes)).toBe('jpg');
      expect(isAcceptedDroppedImageType('jpg')).toBe(true);

      expect(detectImageTypeFromBytes(webpBytes)).toBe('webp');
      expect(isAcceptedDroppedImageType('webp')).toBe(true);

      expect(detectImageTypeFromBytes(svgBytes)).toBe('svg');
      expect(isAcceptedDroppedImageType('svg')).toBe(true);

      expect(detectImageTypeFromBytes(avifBytes)).toBe('avif');
      expect(isAcceptedDroppedImageType('avif')).toBe(true);
    });

    it('accepts a GIF and a BMP from the web, as the editor shows both inline', async () => {
      const gifBytes = Buffer.from('GIF89a\x01\x00\x01\x00\x80\x00\x00', 'ascii');
      const bmpBytes = Buffer.from([0x42, 0x4d, 0x36, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x36, 0x00]);

      expect(detectImageTypeFromBytes(gifBytes)).toBe('gif');
      expect(isAcceptedDroppedImageType('gif')).toBe(true);
      expect(detectImageTypeFromBytes(bmpBytes)).toBe('bmp');
      expect(isAcceptedDroppedImageType('bmp')).toBe(true);

      for (const [bytes, url, mime, ext] of [
        [gifBytes, 'https://example.com/animation.gif', 'image/gif', '.gif'],
        [bmpBytes, 'https://example.com/picture.bmp', 'image/bmp', '.bmp']
      ] as const) {
        const arrayBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        const mockFetch = vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          headers: { get: () => mime },
          arrayBuffer: async () => arrayBuffer
        } as any);
        const downloader = new ImageDownloader({ attachmentService, fetchFn: mockFetch });

        const res = await downloader.downloadAndSave(vaultRoot, 'Note.md', url, 'Picture');

        expect(res.ok).toBe(true);
        if (!res.ok) return;
        expect(res.value.downloaded).toBe(true);
        expect(res.value.fileName?.endsWith(ext)).toBe(true);
        expect(res.value.isImage).toBe(true);
      }
    });

    it('enforces 20 MB size limit and returns exact reason', async () => {
      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: {
          get: (h: string) => (h.toLowerCase() === 'content-length' ? String(34 * 1024 * 1024) : null)
        },
        arrayBuffer: async () => new ArrayBuffer(0)
      } as any);

      const downloader = new ImageDownloader({
        attachmentService,
        fetchFn: mockFetch
      });

      const res = await downloader.downloadAndSave(
        vaultRoot,
        'Note.md',
        'https://example.com/huge-image.png',
        'Huge'
      );

      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.value.downloaded).toBe(false);
      expect(res.value.reason).toBe('This image is 34 MB and the limit is 20 MB.');
      expect(res.value.isOverLimit).toBe(true);
    });
  });

  describe('Path Canonicalization & Clash Naming', () => {
    it('canonicalizes relative paths across folders, uppercase letters, and percent-encoding', () => {
      const notePath = 'Folder/Sub/MyNote.md';
      const rawRel = '../attachments/My%20Photo.PNG';

      const canonical = canonicalizeAttachmentPath(notePath, rawRel);
      expect(canonical).toBe('folder/attachments/my photo.png');
    });

    it('formats clash names using standard space-number convention (photo 2.png, photo 3.png)', () => {
      expect(formatAttachmentClashName('photo.png', 1)).toBe('photo.png');
      expect(formatAttachmentClashName('photo.png', 2)).toBe('photo 2.png');
      expect(formatAttachmentClashName('photo.png', 3)).toBe('photo 3.png');
    });
  });

  describe('Drag & Drop Detection Invariants', () => {
    it('distinguishes internal note drag from web image drop', () => {
      // Note drag has application/x-wrriter-note, which parseBrowserImageDrop ignores
      const imgDrop = parseBrowserImageDrop('', '', '', '');
      expect(imgDrop).toBeNull();

      // Browser image drop via HTML img tag
      const webImg = parseBrowserImageDrop('<img src="https://example.com/pic.webp" alt="Pic">', '', '', '');
      expect(webImg).toEqual({
        imageUrl: 'https://example.com/pic.webp',
        altText: 'Pic'
      });

      // Firefox text/x-moz-url
      const mozDrop = parseBrowserImageDrop('', '', '', 'https://example.com/ff.png\nFF Image');
      expect(mozDrop).toEqual({
        imageUrl: 'https://example.com/ff.png',
        altText: ''
      });
    });
  });
});
