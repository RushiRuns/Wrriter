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

  describe('Attachment Deletion Rule & Recycling', () => {
    it('recycles unreferenced image attachments when note is deleted', async () => {
      // Create note and image file
      const notePath = 'SoloNote.md';
      const noteFullPath = path.join(vaultRoot, notePath);
      const imageRelPath = 'attachments/solo-photo.png';
      const imageFullPath = path.join(vaultRoot, imageRelPath);

      await fs.promises.writeFile(noteFullPath, `![Solo](attachments/solo-photo.png)`, 'utf8');
      await fs.promises.writeFile(imageFullPath, 'fake-png-bytes', 'utf8');

      const mockIndexClient: any = {
        getUnreferencedAttachments: vi.fn().mockResolvedValue(ok([imageRelPath])),
        noteDeleted: vi.fn().mockResolvedValue(ok(undefined))
      };

      const noteService = new NoteService({
        safeWriter,
        indexClient: mockIndexClient
      });

      const delRes = await noteService.deleteNote(vaultRoot, notePath);
      expect(delRes.ok).toBe(true);

      // Both note and unreferenced image must be sent to Recycle Bin
      expect(trashedPaths.some((p) => p.endsWith('SoloNote.md'))).toBe(true);
      expect(trashedPaths.some((p) => p.endsWith('solo-photo.png'))).toBe(true);
      expect(fs.existsSync(imageFullPath)).toBe(false);
    });

    it('does NOT recycle image attachment if another surviving note references it', async () => {
      const noteAPath = 'NoteA.md';
      const noteBPath = 'NoteB.md';
      const imageRelPath = 'attachments/shared-photo.png';
      const imageFullPath = path.join(vaultRoot, imageRelPath);

      await fs.promises.writeFile(path.join(vaultRoot, noteAPath), `![Shared](attachments/shared-photo.png)`, 'utf8');
      await fs.promises.writeFile(path.join(vaultRoot, noteBPath), `![Shared](attachments/shared-photo.png)`, 'utf8');
      await fs.promises.writeFile(imageFullPath, 'shared-bytes', 'utf8');

      // Index returns empty list because NoteB still references shared-photo.png
      const mockIndexClient: any = {
        getUnreferencedAttachments: vi.fn().mockResolvedValue(ok([])),
        noteDeleted: vi.fn().mockResolvedValue(ok(undefined))
      };

      const noteService = new NoteService({
        safeWriter,
        indexClient: mockIndexClient
      });

      const delRes = await noteService.deleteNote(vaultRoot, noteAPath);
      expect(delRes.ok).toBe(true);

      // NoteA is trashed, but shared-photo.png is NOT trashed
      expect(trashedPaths.some((p) => p.endsWith('NoteA.md'))).toBe(true);
      expect(trashedPaths.some((p) => p.endsWith('shared-photo.png'))).toBe(false);
      expect(fs.existsSync(imageFullPath)).toBe(true);
    });

    it('preserves shared attachment on duplicate note deletion until last referencing note is deleted', async () => {
      const originalNote = 'Original.md';
      const duplicatedNote = 'Original Copy.md';
      const imageRelPath = 'attachments/duplicated-photo.png';
      const imageFullPath = path.join(vaultRoot, imageRelPath);

      await fs.promises.writeFile(path.join(vaultRoot, originalNote), `![Doc](attachments/duplicated-photo.png)`, 'utf8');
      await fs.promises.writeFile(path.join(vaultRoot, duplicatedNote), `![Doc](attachments/duplicated-photo.png)`, 'utf8');
      await fs.promises.writeFile(imageFullPath, 'photo-bytes', 'utf8');

      let referencingNotes = [originalNote, duplicatedNote];
      const mockIndexClient: any = {
        noteDeleted: vi.fn().mockResolvedValue(ok(undefined)),
        getUnreferencedAttachments: vi.fn().mockImplementation(async (deletedNotes: string[]) => {
          referencingNotes = referencingNotes.filter((n) => !deletedNotes.includes(n));
          if (referencingNotes.length === 0) {
            return ok([imageRelPath]);
          }
          return ok([]);
        })
      };

      const noteService = new NoteService({
        safeWriter,
        indexClient: mockIndexClient
      });

      // 1. Delete original note: attachment is NOT recycled because duplicated note still exists
      const del1 = await noteService.deleteNote(vaultRoot, originalNote);
      expect(del1.ok).toBe(true);
      expect(fs.existsSync(imageFullPath)).toBe(true);
      expect(trashedPaths.some((p) => p.endsWith('duplicated-photo.png'))).toBe(false);

      // 2. Delete duplicate note: now no surviving notes reference the image -> recycled
      const del2 = await noteService.deleteNote(vaultRoot, duplicatedNote);
      expect(del2.ok).toBe(true);
      expect(trashedPaths.some((p) => p.endsWith('duplicated-photo.png'))).toBe(true);
      expect(fs.existsSync(imageFullPath)).toBe(false);
    });

    it('recycles unreferenced images across all deleted notes on folder delete', async () => {
      const folderPath = 'ProjectDocs';
      const fullFolderPath = path.join(vaultRoot, folderPath);
      await fs.promises.mkdir(fullFolderPath, { recursive: true });

      const note1 = 'ProjectDocs/Chapter1.md';
      const note2 = 'ProjectDocs/Chapter2.md';
      const img1Rel = 'attachments/chapter1.png';
      const img2Rel = 'attachments/chapter2.png';
      const img1Full = path.join(vaultRoot, img1Rel);
      const img2Full = path.join(vaultRoot, img2Rel);

      await fs.promises.writeFile(path.join(vaultRoot, note1), `![](../attachments/chapter1.png)`, 'utf8');
      await fs.promises.writeFile(path.join(vaultRoot, note2), `![](../attachments/chapter2.png)`, 'utf8');
      await fs.promises.writeFile(img1Full, 'c1', 'utf8');
      await fs.promises.writeFile(img2Full, 'c2', 'utf8');

      const mockIndexClient: any = {
        getNotePathsInFolder: vi.fn().mockResolvedValue(ok([note1, note2])),
        getUnreferencedAttachments: vi.fn().mockResolvedValue(ok([img1Rel, img2Rel]))
      };

      const folderService = new FolderService({
        indexClient: mockIndexClient
      });

      const delRes = await folderService.deleteFolder(vaultRoot, folderPath);
      expect(delRes.ok).toBe(true);

      // Both images recycled
      expect(trashedPaths.some((p) => p.endsWith('chapter1.png'))).toBe(true);
      expect(trashedPaths.some((p) => p.endsWith('chapter2.png'))).toBe(true);
      expect(fs.existsSync(img1Full)).toBe(false);
      expect(fs.existsSync(img2Full)).toBe(false);
    });

    it('fails safe: keeps attachments on disk if index query errors or is incomplete', async () => {
      const notePath = 'ImportantNote.md';
      const imageRelPath = 'attachments/safe-photo.png';
      const imageFullPath = path.join(vaultRoot, imageRelPath);

      await fs.promises.writeFile(path.join(vaultRoot, notePath), `![Safe](attachments/safe-photo.png)`, 'utf8');
      await fs.promises.writeFile(imageFullPath, 'critical-data', 'utf8');

      // Mock index error or rebuilding state
      const mockIndexClient: any = {
        noteDeleted: vi.fn().mockResolvedValue(ok(undefined)),
        getUnreferencedAttachments: vi.fn().mockResolvedValue(err({ kind: 'unexpected', message: 'Index is busy' }))
      };

      const noteService = new NoteService({
        safeWriter,
        indexClient: mockIndexClient
      });

      const delRes = await noteService.deleteNote(vaultRoot, notePath);
      expect(delRes.ok).toBe(true); // Note deletion still succeeds

      // Image was NOT recycled because of fail-safe
      expect(trashedPaths.some((p) => p.endsWith('safe-photo.png'))).toBe(false);
      expect(fs.existsSync(imageFullPath)).toBe(true);
    });

    it('fails safe: note deletion succeeds even if trashing an image throws an error', async () => {
      const notePath = 'NoteWithLockedImage.md';
      const imageRelPath = 'attachments/locked.png';
      const imageFullPath = path.join(vaultRoot, imageRelPath);

      await fs.promises.writeFile(path.join(vaultRoot, notePath), `![Locked](attachments/locked.png)`, 'utf8');
      await fs.promises.writeFile(imageFullPath, 'locked-bytes', 'utf8');

      const mockIndexClient: any = {
        getUnreferencedAttachments: vi.fn().mockResolvedValue(ok([imageRelPath])),
        noteDeleted: vi.fn().mockResolvedValue(ok(undefined))
      };

      const noteService = new NoteService({
        safeWriter,
        indexClient: mockIndexClient
      });

      // Temporarily mock trashItem to reject for the image file
      const electron = await import('electron');
      const originalTrash = electron.shell.trashItem;
      (electron.shell.trashItem as any) = vi.fn(async (target: string) => {
        if (target.includes('locked.png')) {
          throw new Error('EPERM: file is locked by external process');
        }
        await fs.promises.rm(target, { recursive: true, force: true }).catch(() => {});
      });

      try {
        const delRes = await noteService.deleteNote(vaultRoot, notePath);
        // Note deletion itself must succeed
        expect(delRes.ok).toBe(true);
        // Note is gone
        expect(fs.existsSync(path.join(vaultRoot, notePath))).toBe(false);
        // Image remains on disk because trashing failed
        expect(fs.existsSync(imageFullPath)).toBe(true);
      } finally {
        (electron.shell.trashItem as any) = originalTrash;
      }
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

    it('rejects GIF and BMP from dropped images with correct modal reason', async () => {
      const gifBytes = Buffer.from('GIF89a\x01\x00\x01\x00\x80\x00\x00', 'ascii');
      const bmpBytes = Buffer.from([0x42, 0x4d, 0x36, 0x00, 0x00, 0x00]);

      expect(detectImageTypeFromBytes(gifBytes)).toBe('gif');
      expect(isAcceptedDroppedImageType('gif')).toBe(false);

      expect(detectImageTypeFromBytes(bmpBytes)).toBe('bmp');
      expect(isAcceptedDroppedImageType('bmp')).toBe(false);

      const gifArrayBuffer = gifBytes.buffer.slice(
        gifBytes.byteOffset,
        gifBytes.byteOffset + gifBytes.byteLength
      );

      const mockFetch = vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: () => 'image/gif' },
        arrayBuffer: async () => gifArrayBuffer
      } as any);

      const downloader = new ImageDownloader({
        attachmentService,
        fetchFn: mockFetch
      });

      const res = await downloader.downloadAndSave(
        vaultRoot,
        'Note.md',
        'https://example.com/animation.gif',
        'Animation'
      );

      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.value.downloaded).toBe(false);
      expect(res.value.reason).toBe('GIF images are not supported.');
      expect(res.value.hasWebLink).toBe(true);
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
