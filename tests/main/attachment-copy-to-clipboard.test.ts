import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readFileSync } from 'node:fs';
import { AttachmentService } from '../../src/main/services/attachment-service';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { WindowService } from '../../src/main/services/window-service';
import { IPC_VALIDATORS } from '../../src/shared/ipc/contracts';
import { ok } from '../../src/shared/result';

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '.'), on: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { shouldUseDarkColors: false },
  nativeImage: { createFromBuffer: vi.fn(() => ({})) }
}));

/**
 * Regression tests for the "Copy" part of "Dropped non-image files can break the editor, and Copy
 * copies text". Copy on a file chip put the markdown text [name](path) on the clipboard. It now puts
 * the file on the Windows clipboard, so it can be pasted into File Explorer, the desktop or an email.
 */

describe('Copying an attachment file to the clipboard', () => {
  let tempDir: string;
  let vault: string;
  let copied: string[];

  beforeEach(async () => {
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-copyclip-'));
    vault = path.join(tempDir, 'vault');
    await fs.promises.mkdir(path.join(vault, 'attachments'), { recursive: true });
    await fs.promises.mkdir(path.join(vault, 'Work'), { recursive: true });
    await fs.promises.writeFile(path.join(vault, 'attachments', 'Report.pdf'), 'PDF');
    copied = [];
  });

  afterEach(async () => {
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  });

  const makeService = (copyFileToClipboard?: (p: string) => Promise<void>) =>
    new AttachmentService({
      safeWriter: new SafeWriter(),
      hideFolder: async () => {},
      copyFileToClipboard:
        copyFileToClipboard ??
        (async (p) => {
          copied.push(p);
        })
    });

  it('hands the full path of the file in the vault to the clipboard', async () => {
    const res = await makeService().copyAttachmentFile(vault, 'Work/Plan.md', '../attachments/Report.pdf');

    expect(res.ok).toBe(true);
    expect(copied).toEqual([path.join(vault, 'attachments', 'Report.pdf')]);
  });

  it('understands a percent-encoded path, as chips store it', async () => {
    await fs.promises.writeFile(path.join(vault, 'attachments', 'Annual Budget.pdf'), 'PDF');

    const res = await makeService().copyAttachmentFile(vault, 'Work/Plan.md', '../attachments/Annual%20Budget.pdf');

    expect(res.ok).toBe(true);
    expect(copied).toEqual([path.join(vault, 'attachments', 'Annual Budget.pdf')]);
  });

  it('says notFound for a file that is gone, and copies nothing', async () => {
    const res = await makeService().copyAttachmentFile(vault, 'Work/Plan.md', '../attachments/Gone.pdf');

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.kind).toBe('notFound');
    expect(copied).toEqual([]);
  });

  it('refuses a path that leaves the vault, and copies nothing', async () => {
    await fs.promises.writeFile(path.join(tempDir, 'secret.txt'), 'secret');

    const res = await makeService().copyAttachmentFile(vault, 'Work/Plan.md', '../../../secret.txt');

    expect(res.ok).toBe(false);
    expect(copied).toEqual([]);
  });

  it('does not copy a folder', async () => {
    const res = await makeService().copyAttachmentFile(vault, 'Work/Plan.md', '../attachments');

    expect(res.ok).toBe(false);
    expect(copied).toEqual([]);
  });

  it('reports a failure of the clipboard instead of saying it worked', async () => {
    const res = await makeService(async () => {
      throw new Error('clipboard is busy');
    }).copyAttachmentFile(vault, 'Work/Plan.md', '../attachments/Report.pdf');

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.kind).toBe('unexpected');
      expect((res.error as any).message).toContain('clipboard is busy');
    }
  });

  it('by default uses Windows PowerShell Set-Clipboard, with the path passed safely', () => {
    const source = readFileSync(path.join(__dirname, '../../src/main/services/attachment-service.ts'), 'utf-8');

    expect(source).toContain('Set-Clipboard -LiteralPath');
    expect(source).toMatch(/execFile\(\s*'powershell\.exe'/);
    // The path travels in the environment, never inside the command text
    expect(source).toMatch(/env:\s*\{[^}]*WRRITER_COPY_PATH/);
    expect(source).toMatch(/process\.platform\s*!==\s*'win32'/);
  });
});

describe('The request for it', () => {
  it('needs a path, and a note path may be empty', () => {
    const validate = IPC_VALIDATORS['attachment.copyToClipboard'];

    expect(validate({ notePath: 'Work/Plan.md', path: '../attachments/a.pdf' }).ok).toBe(true);
    expect(validate({ notePath: '', path: 'attachments/a.pdf' }).ok).toBe(true);
    expect(validate({ notePath: 'Work/Plan.md', path: '' }).ok).toBe(false);
    expect(validate({ notePath: 'Work/Plan.md' }).ok).toBe(false);
    expect(validate('x').ok).toBe(false);
  });

  const makeWindowService = (attachmentService: unknown) => {
    const handlers = new Map<string, (args: any) => Promise<any>>();
    const service = new WindowService({
      appDataStore: new AppDataStore(os.tmpdir(), new SafeWriter()),
      ipcRouter: { register: (c: string, h: any) => handlers.set(c, h) } as any,
      attachmentService: attachmentService as any
    } as any);
    return { handlers, service };
  };

  it('main answers it with the attachment service, for the open vault', async () => {
    const copyAttachmentFile = vi.fn(async () => ok(undefined));
    const { handlers, service } = makeWindowService({ copyAttachmentFile });
    (service as any).activeVault = { id: 'v', name: 'V', path: '/vault', createdAt: 0, lastOpenedAt: 0 };

    const res = await handlers.get('attachment.copyToClipboard')!({ notePath: 'Work/Plan.md', path: '../attachments/a.pdf' });

    expect(res).toEqual(ok(undefined));
    expect(copyAttachmentFile).toHaveBeenCalledWith('/vault', 'Work/Plan.md', '../attachments/a.pdf');
  });

  it('main says the vault is unavailable when none is open', async () => {
    const copyAttachmentFile = vi.fn();
    const { handlers } = makeWindowService({ copyAttachmentFile });

    const res = await handlers.get('attachment.copyToClipboard')!({ notePath: '', path: 'attachments/a.pdf' });

    expect(res.ok).toBe(false);
    expect(copyAttachmentFile).not.toHaveBeenCalled();
  });

  it('the bridge carries it to the window', () => {
    const source = readFileSync(path.join(__dirname, '../../src/preload/index.ts'), 'utf-8');

    expect(source).toContain("invoke('attachment.copyToClipboard'");
  });
});
