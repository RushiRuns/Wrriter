import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { readdirSync, readFileSync, statSync } from 'node:fs';

const electronMock = vi.hoisted(() => ({
  handler: null as null | ((request: { url: string }) => Promise<Response>),
  fetch: vi.fn(async () => new Response('IMAGE BYTES', { status: 200 }))
}));

vi.mock('electron', () => ({
  protocol: {
    handle: (_scheme: string, handler: (request: { url: string }) => Promise<Response>) => {
      electronMock.handler = handler;
    },
    registerSchemesAsPrivileged: vi.fn()
  },
  net: { fetch: electronMock.fetch }
}));

import { setupVaultProtocolHandler } from '../../src/main/platform/vault-protocol';

/**
 * Regression tests for "Version 2 encryption code was built before Version 1 was finished". The
 * attachment encryption (a WRRENC01 header and a key provider) belongs to Version 2. It was never
 * switched on, but the image protocol still opened and read 36 bytes of every file it served to look
 * for its header.
 */

describe('The image protocol serves files without looking for an encryption header', () => {
  let vault: string;

  beforeEach(async () => {
    vault = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-v2enc-'));
    await fs.promises.mkdir(path.join(vault, 'attachments'), { recursive: true });
    electronMock.handler = null;
    electronMock.fetch.mockClear();
    setupVaultProtocolHandler({
      getActiveVault: async () => ({ ok: true, value: { id: 'v', name: 'V', path: vault } })
    } as any);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await fs.promises.rm(vault, { recursive: true, force: true }).catch(() => {});
  });

  const request = (name: string) => electronMock.handler!({ url: `wrriter-vault:///attachments/${name}` });

  it('does not open the file to read a header', async () => {
    await fs.promises.writeFile(path.join(vault, 'attachments', 'photo.png'), Buffer.alloc(4096, 7));
    const open = vi.spyOn(fs.promises, 'open');

    const res = await request('photo.png');

    expect(res.status).toBe(200);
    expect(open).not.toHaveBeenCalled();
    expect(electronMock.fetch).toHaveBeenCalledTimes(1);
  });

  it('serves a file that happens to start with the old header like any other file', async () => {
    const bytes = Buffer.concat([Buffer.from('WRRENC01'), Buffer.alloc(200, 1)]);
    await fs.promises.writeFile(path.join(vault, 'attachments', 'odd.bin'), bytes);

    const res = await request('odd.bin');

    // It is not a locked file: Version 1 has no encryption
    expect(res.status).toBe(200);
    expect(electronMock.fetch).toHaveBeenCalledTimes(1);
  });

  it('still refuses a path that escapes the vault', async () => {
    const res = await electronMock.handler!({ url: 'wrriter-vault:///..%2F..%2Fsecret.txt' });

    expect(res.status).toBe(403);
  });
});

describe('Version 2 encryption is not in the Version 1 code', () => {
  const srcRoot = path.join(__dirname, '../../src');

  function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      if (statSync(full).isDirectory()) return sourceFiles(full);
      return /\.(ts|tsx)$/.test(name) ? [full] : [];
    });
  }

  it('has no attachment encryption module', () => {
    expect(fs.existsSync(path.join(srcRoot, 'main/services/attachment-crypto.ts'))).toBe(false);
  });

  it.each(['WRRENC01', 'attachment-crypto', 'VaultKeyProvider', 'setVaultKeyProvider', 'encryptAttachmentBuffer'])(
    'no source file mentions %s',
    (word) => {
      const hits = sourceFiles(srcRoot).filter((file) => readFileSync(file, 'utf-8').includes(word));

      expect(hits).toEqual([]);
    }
  );

  it('the drag-out check does not know encrypted note extensions', () => {
    const source = readFileSync(path.join(srcRoot, 'main/services/window-service.ts'), 'utf-8');

    expect(source).not.toContain('.wrrc');
    expect(source).not.toContain('.wrrenc');
  });
});
