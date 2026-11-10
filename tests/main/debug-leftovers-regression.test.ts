import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

vi.mock('electron', () => ({
  app: { quit: vi.fn() },
  shell: { trashItem: vi.fn() }
}));

import { AppLifecycle } from '../../src/main/app/app-lifecycle';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { AttachmentService } from '../../src/main/services/attachment-service';
import { ImageDownloader } from '../../src/main/services/image-downloader';
import { formatPastedImageName } from '../../src/shared/domain/names';
import { isAcceptedDroppedImageType, isInlineImageExtension } from '../../src/shared/domain/attachments';
import { hotkeyStartupNotice } from '../../src/renderer/windows/main/hotkey-notice';

/**
 * Regression tests for "Debug leftovers and small code issues" (issue 56): debug logs, the undefined
 * --acc colour, the image types and failure behaviour, the extension of a pasted image, and the
 * hotkey result at startup.
 */

const root = path.join(__dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

// Real bytes of each type (the start of a file is enough to tell them apart)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP8z8Dwn4GBgYGJAQoAHhgCAh6X4CYAAAAASUVORK5CYII=', 'base64');
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const GIF = Buffer.from('GIF89a\x01\x00\x01\x00\x80\x00\x00', 'ascii');
const BMP = Buffer.from([0x42, 0x4d, 0x36, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x36, 0x00]);

describe('No debug logs ship', () => {
  it('has no [DEBUG-...] log in the source', () => {
    const offenders = walk(path.join(root, 'src'))
      .filter((f) => /\.(ts|tsx|js)$/.test(f))
      .filter((f) => /\[DEBUG-/.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(root, f));
    expect(offenders).toEqual([]);
  });
});

describe('The drag-drop line has a colour', () => {
  it('uses the accent token, not --acc, which no CSS defines', () => {
    const offenders = walk(path.join(root, 'src/renderer'))
      .filter((f) => /\.(css|tsx?)$/.test(f))
      .filter((f) => /var\(--acc\)/.test(fs.readFileSync(f, 'utf8')))
      .map((f) => path.relative(root, f));
    expect(offenders).toEqual([]);
    expect(read('src/renderer/styles/tokens.css')).toMatch(/--accent:\s*#/);
    expect(read('src/renderer/components/NoteRow.tsx')).toContain('2px solid var(--accent)');
    expect(read('src/renderer/styles/components.css')).toMatch(/\.wr-drop-indicator\s*\{[^}]*background:\s*var\(--accent\)/);
  });
});

describe('Images from a website', () => {
  let tmp: string;
  let attachments: AttachmentService;

  beforeEach(async () => {
    tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-leftovers-'));
    await fs.promises.mkdir(path.join(tmp, 'attachments'), { recursive: true });
    attachments = new AttachmentService({ safeWriter: new SafeWriter() });
  });
  afterEach(async () => {
    await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
  });

  const fetchOf = (bytes: Buffer) =>
    vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
    } as any);

  it('accepts every type the editor shows inline: a GIF and a BMP too', async () => {
    for (const type of ['png', 'jpg', 'webp', 'svg', 'avif', 'gif', 'bmp'] as const) {
      expect(isAcceptedDroppedImageType(type), type).toBe(true);
    }
    expect(isInlineImageExtension('a.gif')).toBe(true);
    expect(isInlineImageExtension('a.bmp')).toBe(true);

    const downloader = new ImageDownloader({ attachmentService: attachments, fetchFn: fetchOf(GIF) });
    const gif = await downloader.downloadAndSave(tmp, 'Note.md', 'https://example.com/a.gif', 'a');
    expect(gif.ok && gif.value.downloaded).toBe(true);

    const bmpDownloader = new ImageDownloader({ attachmentService: attachments, fetchFn: fetchOf(BMP) });
    const bmp = await bmpDownloader.downloadAndSave(tmp, 'Note.md', 'https://example.com/b.bmp', 'b');
    expect(bmp.ok && bmp.value.downloaded).toBe(true);
  });

  it('keeps the 20 MB limit, and an image over it falls back to a link with the reason', async () => {
    const downloader = new ImageDownloader({
      attachmentService: attachments,
      fetchFn: vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        headers: { get: (h: string) => (h.toLowerCase() === 'content-length' ? String(30 * 1024 * 1024) : null) },
        arrayBuffer: async () => new ArrayBuffer(0)
      } as any)
    });
    const res = await downloader.downloadAndSave(tmp, 'Note.md', 'https://example.com/huge.png', 'huge');
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.downloaded).toBe(false);
    expect(res.value.hasWebLink).toBe(true);
    expect(res.value.isOverLimit).toBe(true);
  });

  it('asks nothing when a download fails: the drop handler inserts the link and says why', () => {
    const drop = read('src/renderer/editor/extensions/drop-handler.ts');
    expect(drop).not.toContain('onRequestImageFailureModal');
    expect(drop).toContain('A link to the image was inserted instead.');
    expect(read('src/renderer/editor/EditorHost.tsx')).not.toMatch(/imageFailureModal|Couldn't save this image/);
  });
});

describe('A pasted image is named for what it is', () => {
  it('names a screenshot .png as before, and any other type with its own extension', () => {
    const d = new Date(2026, 10, 10, 19, 30, 5);
    expect(formatPastedImageName(d)).toBe('Pasted image 20261110-193005.png');
    expect(formatPastedImageName(d, '.jpg')).toBe('Pasted image 20261110-193005.jpg');
  });

  it('saves a JPEG as .jpg, a GIF as .gif, a BMP as .bmp and a PNG as .png', async () => {
    const tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-paste-'));
    try {
      await fs.promises.mkdir(path.join(tmp, 'attachments'), { recursive: true });
      const attachments = new AttachmentService({ safeWriter: new SafeWriter() });
      const saved: Record<string, string> = {};
      for (const [name, bytes] of [['png', PNG], ['jpeg', JPEG], ['gif', GIF], ['bmp', BMP]] as const) {
        const res = await attachments.savePastedImage(tmp, 'Note.md', bytes);
        expect(res.ok, name).toBe(true);
        if (res.ok) saved[name] = res.value.fileName;
        // A second paste in the same second must not collide with the first
        await new Promise((r) => setTimeout(r, 5));
      }
      expect(saved['png']).toMatch(/^Pasted image \d{8}-\d{6}.*\.png$/);
      expect(saved['jpeg']).toMatch(/^Pasted image \d{8}-\d{6}.*\.jpg$/);
      expect(saved['gif']).toMatch(/^Pasted image \d{8}-\d{6}.*\.gif$/);
      expect(saved['bmp']).toMatch(/^Pasted image \d{8}-\d{6}.*\.bmp$/);
    } finally {
      await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  });
});

describe('A taken quick capture shortcut is not silent at startup', () => {
  let tmp: string;
  beforeEach(async () => {
    tmp = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-hotkey-'));
  });
  afterEach(async () => {
    await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
  });

  const lifecycleWith = (registered: boolean) => {
    const store = new AppDataStore(tmp, new SafeWriter());
    const hotkey = {
      register: vi.fn((acc: string) => ({
        registered,
        accelerator: acc,
        ...(registered ? {} : { error: `Shortcut "${acc}" is already used by another application.` })
      })),
      unregister: vi.fn(),
      isRegistered: vi.fn(() => registered),
      getCurrentAccelerator: vi.fn(() => null)
    };
    const lifecycle = new AppLifecycle({
      appDataStore: store,
      windowService: { getMainWindow: vi.fn(() => null), createMainWindow: vi.fn(async () => null), pauseForTrayIdle: vi.fn() } as any,
      singleInstanceAdapter: { requestLock: vi.fn(() => true), hasLock: vi.fn(() => true), registerSecondInstance: vi.fn() } as any,
      trayAdapter: { createTray: vi.fn(), destroyTray: vi.fn(), isCreated: vi.fn(() => true), setToolTip: vi.fn() } as any,
      hotkeyAdapter: hotkey as any,
      loginItemAdapter: { setStartWithWindows: vi.fn(), getStartWithWindows: vi.fn(() => false) } as any
    });
    return lifecycle;
  };

  it('writes a line to the log when the shortcut cannot be registered', async () => {
    await lifecycleWith(false).initialize({ isHiddenStartup: true });
    const log = await fs.promises.readFile(path.join(tmp, 'logs', 'app.log'), 'utf8');
    expect(log).toContain('Ctrl+Alt+N');
    expect(log).toContain('could not be registered');
  });

  it('writes nothing when it is registered', async () => {
    await lifecycleWith(true).initialize({ isHiddenStartup: true });
    expect(fs.existsSync(path.join(tmp, 'logs', 'app.log'))).toBe(false);
  });

  it('gives the main window a notice only when it is taken', () => {
    expect(hotkeyStartupNotice({ registered: true, accelerator: 'Ctrl+Alt+N' })).toBeNull();
    expect(hotkeyStartupNotice(null)).toBeNull();
    const notice = hotkeyStartupNotice({ registered: false, accelerator: 'Ctrl+Alt+N' });
    expect(notice).toContain('Ctrl+Alt+N');
    expect(notice).toContain('Settings');
  });

  it('asks for the status when the main window opens and shows the notice', () => {
    const main = read('src/renderer/windows/main/MainWindow.tsx');
    expect(main).toContain('hotkeyStartupNotice(res.value)');
    expect(main).toMatch(/getHotkeyStatus\?\.\(\{\}\)/);
  });
});
