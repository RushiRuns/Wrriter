import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { AttachmentService, COPY_CANCELLED_MESSAGE } from '../../src/main/services/attachment-service';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { AppDataStore } from '../../src/main/store/app-data-store';
import { WindowService } from '../../src/main/services/window-service';
import { IPC_VALIDATORS } from '../../src/shared/ipc/contracts';

vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => '.'), on: vi.fn() },
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { shouldUseDarkColors: false },
  nativeImage: { createFromBuffer: vi.fn(() => ({})) }
}));

/**
 * Regression tests for the main-process side of "Drop progress is a fake timer, and Cancel leaves an
 * orphaned file". A dropped file was read whole into memory (which fails above 2 GB), hashed and
 * written in one go, with no way to report how far it was or to be stopped. It is now copied in
 * pieces, reports real bytes, and a cancel removes the unfinished file.
 */

describe('Saving a dropped file, in pieces', () => {
  let tempDir: string;
  let vault: string;
  let external: string;
  let attachmentsDir: string;
  let service: AttachmentService;

  beforeEach(async () => {
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-stream-'));
    vault = path.join(tempDir, 'vault');
    external = path.join(tempDir, 'external');
    attachmentsDir = path.join(vault, 'attachments');
    await fs.promises.mkdir(vault, { recursive: true });
    await fs.promises.mkdir(external, { recursive: true });
    service = new AttachmentService({ safeWriter: new SafeWriter(), hideFolder: async () => {} });
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  });

  const makeFile = async (name: string, bytes: Buffer | string) => {
    const p = path.join(external, name);
    await fs.promises.writeFile(p, bytes);
    return p;
  };
  const stored = () => (fs.existsSync(attachmentsDir) ? fs.readdirSync(attachmentsDir) : []);
  const big = (megabytes: number, fill = 0x61) => Buffer.alloc(megabytes * 1024 * 1024, fill);

  it('copies the file byte for byte and describes it like any saved attachment', async () => {
    const bytes = Buffer.from([0, 1, 2, 3, 250, 251, 252, 253, 0, 0, 10, 13]);
    const src = await makeFile('Report.pdf', bytes);

    const res = await service.saveDroppedFile(vault, 'Work/Plan.md', src);

    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.value.fileName).toBe('Report.pdf');
    expect(res.value.relativePath).toBe('../attachments/Report.pdf');
    expect(res.value.size).toBe(bytes.length);
    expect(res.value.isImage).toBe(false);
    expect(fs.readFileSync(path.join(attachmentsDir, 'Report.pdf')).equals(bytes)).toBe(true);
  });

  it('never reads the whole file into memory', async () => {
    const src = await makeFile('Big.bin', big(3));
    const readFile = vi.spyOn(fs.promises, 'readFile');

    await service.saveDroppedFile(vault, 'Note.md', src);

    expect(readFile.mock.calls.filter((c) => String(c[0]) === src)).toEqual([]);
  });

  it('reports real bytes, in order, ending at the full size', async () => {
    const src = await makeFile('Video.mp4', big(6));
    const reports: Array<[number, number]> = [];

    await service.saveDroppedFile(vault, 'Note.md', src, { onProgress: (done, total) => reports.push([done, total]) });

    expect(reports.length).toBeGreaterThan(2);
    for (let i = 1; i < reports.length; i++) expect(reports[i]![0]).toBeGreaterThanOrEqual(reports[i - 1]![0]);
    expect(reports.every(([, total]) => total === 6 * 1024 * 1024)).toBe(true);
    expect(reports[0]![0]).toBeLessThan(6 * 1024 * 1024);
    expect(reports[reports.length - 1]![0]).toBe(6 * 1024 * 1024);
  });

  it('a cancel during the copy stops it and leaves nothing in attachments', async () => {
    const src = await makeFile('Cancel.mp4', big(8));
    const controller = new AbortController();

    const res = await service.saveDroppedFile(vault, 'Note.md', src, {
      signal: controller.signal,
      onProgress: (done) => {
        if (done > 0) controller.abort();
      }
    });

    expect(res.ok).toBe(false);
    if (!res.ok) expect((res.error as any).message).toBe(COPY_CANCELLED_MESSAGE);
    expect(stored()).toEqual([]);
  });

  it('a cancel before the copy starts copies nothing', async () => {
    const src = await makeFile('Early.mp4', big(1));
    const controller = new AbortController();
    controller.abort();

    const res = await service.saveDroppedFile(vault, 'Note.md', src, { signal: controller.signal });

    expect(res.ok).toBe(false);
    expect(stored()).toEqual([]);
  });

  it('a cancel does not touch a file that was already saved with the same name', async () => {
    const first = await makeFile('Keep.mp4', 'first version');
    await service.saveDroppedFile(vault, 'Note.md', first);
    const second = await makeFile('Keep2.mp4', big(8, 0x62));
    const controller = new AbortController();

    await service.saveDroppedFile(vault, 'Note.md', second, { signal: controller.signal, onProgress: () => controller.abort() });

    expect(stored()).toEqual(['Keep.mp4']);
    expect(fs.readFileSync(path.join(attachmentsDir, 'Keep.mp4'), 'utf8')).toBe('first version');
  });

  it('reuses an identical file already stored instead of saving it twice', async () => {
    const a = await makeFile('Contract.pdf', 'SAME-BYTES');
    const b = path.join(external, 'copy of contract.pdf');
    await fs.promises.writeFile(b, 'SAME-BYTES');

    const first = await service.saveDroppedFile(vault, 'Note.md', a);
    const second = await service.saveDroppedFile(vault, 'Note.md', b);

    expect(first.ok && second.ok).toBe(true);
    if (first.ok && second.ok) {
      expect(second.value.relativePath).toBe(first.value.relativePath);
      expect(second.value.fileName).toBe('copy of contract.pdf');
    }
    expect(stored()).toEqual(['Contract.pdf']);
  });

  it('numbers the name when a file with other content has it', async () => {
    const a = await makeFile('Scan.pdf', 'AAAA');
    await service.saveDroppedFile(vault, 'Note.md', a);
    await fs.promises.writeFile(a, 'BBBB');

    const res = await service.saveDroppedFile(vault, 'Note.md', a);

    expect(res.ok && res.value.fileName).toBe('Scan 2.pdf');
    expect(fs.readFileSync(path.join(attachmentsDir, 'Scan.pdf'), 'utf8')).toBe('AAAA');
  });

  it('two files dropped together with the same name never overwrite each other', async () => {
    const dirA = path.join(external, 'a');
    const dirB = path.join(external, 'b');
    await fs.promises.mkdir(dirA);
    await fs.promises.mkdir(dirB);
    await fs.promises.writeFile(path.join(dirA, 'Same.pdf'), big(1, 0x41));
    await fs.promises.writeFile(path.join(dirB, 'Same.pdf'), big(1, 0x42));

    const results = await Promise.all([
      service.saveDroppedFile(vault, 'Note.md', path.join(dirA, 'Same.pdf')),
      service.saveDroppedFile(vault, 'Note.md', path.join(dirB, 'Same.pdf'))
    ]);

    expect(results.every((r) => r.ok)).toBe(true);
    expect(stored().sort()).toEqual(['Same 2.pdf', 'Same.pdf']);
  });

  it('leaves no unfinished file behind when it is done', async () => {
    const src = await makeFile('Done.bin', big(2));

    await service.saveDroppedFile(vault, 'Note.md', src);

    expect(stored().filter((n) => n.startsWith('.'))).toEqual([]);
  });

  it('removes an old unfinished file left by a crash, and keeps a recent one', async () => {
    await fs.promises.mkdir(attachmentsDir, { recursive: true });
    const old = path.join(attachmentsDir, '.wr-copy-old.tmp');
    const recent = path.join(attachmentsDir, '.wr-copy-recent.tmp');
    await fs.promises.writeFile(old, 'x');
    await fs.promises.writeFile(recent, 'y');
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    await fs.promises.utimes(old, twoDaysAgo, twoDaysAgo);
    const src = await makeFile('Any.bin', 'z');

    await service.saveDroppedFile(vault, 'Note.md', src);

    expect(fs.existsSync(old)).toBe(false);
    expect(fs.existsSync(recent)).toBe(true);
  });

  it('refuses a folder and a file that does not exist', async () => {
    const folder = path.join(external, 'SomeFolder');
    await fs.promises.mkdir(folder);

    const dirRes = await service.saveDroppedFile(vault, 'Note.md', folder);
    const missingRes = await service.saveDroppedFile(vault, 'Note.md', path.join(external, 'nope.bin'));

    expect(dirRes.ok).toBe(false);
    expect(missingRes.ok).toBe(false);
    expect(stored()).toEqual([]);
  });
});

describe('Main reports the progress to the window and takes a cancel', () => {
  let tempDir: string;
  let vault: string;
  let handlers: Map<string, (args: any, event?: any) => Promise<any>>;
  let service: WindowService;
  let sent: Array<{ channel: string; payload: any }>;
  const sender = () => ({
    isDestroyed: () => false,
    send: (channel: string, payload: unknown) => sent.push({ channel, payload })
  });

  beforeEach(async () => {
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-streamipc-'));
    vault = path.join(tempDir, 'vault');
    await fs.promises.mkdir(vault, { recursive: true });
    handlers = new Map();
    sent = [];
    service = new WindowService({
      appDataStore: new AppDataStore(os.tmpdir(), new SafeWriter()),
      ipcRouter: { register: (c: string, h: any) => handlers.set(c, h) } as any,
      attachmentService: new AttachmentService({ safeWriter: new SafeWriter(), hideFolder: async () => {} })
    } as any);
    (service as any).activeVault = { id: 'v', name: 'V', path: vault, createdAt: 0, lastOpenedAt: 0 };
  });

  afterEach(async () => {
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  });

  const makeBig = async (name: string, megabytes: number) => {
    const p = path.join(tempDir, name);
    await fs.promises.writeFile(p, Buffer.alloc(megabytes * 1024 * 1024, 0x63));
    return p;
  };

  it('sends progress with the job id and real byte counts, ending at the full size', async () => {
    const src = await makeBig('Video.mp4', 6);

    const res = await handlers.get('attachment.saveDroppedFile')!({ notePath: 'Note.md', sourcePath: src, jobId: 'job-1' }, { sender: sender() });

    expect(res.ok).toBe(true);
    const events = sent.filter((s) => s.channel === 'attachment:save-progress').map((s) => s.payload);
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((e) => e.jobId === 'job-1' && e.bytesTotal === 6 * 1024 * 1024)).toBe(true);
    expect(events[events.length - 1].bytesDone).toBe(6 * 1024 * 1024);
  });

  it('does not flood the window: far fewer events than pieces copied', async () => {
    const src = await makeBig('Video.mp4', 8);

    await handlers.get('attachment.saveDroppedFile')!({ notePath: 'Note.md', sourcePath: src, jobId: 'job-2' }, { sender: sender() });

    // 8 MB is 128 pieces of 64 KB; at most one event per 100 ms, plus the last
    expect(sent.filter((s) => s.channel === 'attachment:save-progress').length).toBeLessThan(30);
  });

  it('sends no progress when no job id is given (the old way of calling it still works)', async () => {
    const src = await makeBig('Plain.bin', 1);

    const res = await handlers.get('attachment.saveDroppedFile')!({ notePath: 'Note.md', sourcePath: src }, { sender: sender() });

    expect(res.ok).toBe(true);
    expect(sent).toEqual([]);
  });

  it('a cancel request stops that job and leaves no file', async () => {
    const src = await makeBig('Cancel.mp4', 8);

    const pending = handlers.get('attachment.saveDroppedFile')!({ notePath: 'Note.md', sourcePath: src, jobId: 'job-3' }, { sender: sender() });
    const cancelRes = await handlers.get('attachment.cancelSave')!({ jobId: 'job-3' });
    const res = await pending;

    expect(cancelRes.ok).toBe(true);
    expect(res.ok).toBe(false);
    expect(res.error.message).toBe(COPY_CANCELLED_MESSAGE);
    const left = fs.existsSync(path.join(vault, 'attachments')) ? fs.readdirSync(path.join(vault, 'attachments')) : [];
    expect(left).toEqual([]);
  });

  it('a cancel for a job that is not running does nothing and is not an error', async () => {
    const res = await handlers.get('attachment.cancelSave')!({ jobId: 'no-such-job' });

    expect(res.ok).toBe(true);
  });

  it('a cancel stops only its own job', async () => {
    const a = await makeBig('A.mp4', 4);
    const b = await makeBig('B.mp4', 4);

    const jobA = handlers.get('attachment.saveDroppedFile')!({ notePath: 'Note.md', sourcePath: a, jobId: 'A' }, { sender: sender() });
    const jobB = handlers.get('attachment.saveDroppedFile')!({ notePath: 'Note.md', sourcePath: b, jobId: 'B' }, { sender: sender() });
    await handlers.get('attachment.cancelSave')!({ jobId: 'A' });

    const [ra, rb] = await Promise.all([jobA, jobB]);
    expect(ra.ok).toBe(false);
    expect(rb.ok).toBe(true);
  });
});

describe('The requests are checked', () => {
  it('saveDroppedFile accepts an optional job id', () => {
    const validate = IPC_VALIDATORS['attachment.saveDroppedFile'];

    const withJob = validate({ notePath: 'N.md', sourcePath: 'C:/x.pdf', jobId: 'job-1' });
    const withoutJob = validate({ notePath: 'N.md', sourcePath: 'C:/x.pdf' });

    expect(withJob.ok && withJob.value.jobId).toBe('job-1');
    expect(withoutJob.ok && withoutJob.value.jobId).toBeUndefined();
  });

  it('cancelSave needs a job id', () => {
    const validate = IPC_VALIDATORS['attachment.cancelSave'];

    expect(validate({ jobId: 'job-1' }).ok).toBe(true);
    expect(validate({ jobId: '' }).ok).toBe(false);
    expect(validate({}).ok).toBe(false);
    expect(validate('job-1').ok).toBe(false);
  });
});
