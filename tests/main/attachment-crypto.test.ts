import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import * as crypto from 'crypto';
import {
  encryptAttachmentBuffer,
  decryptAttachmentBuffer,
  writeEncryptedAttachmentFile,
  isEncryptedAttachmentBuffer,
  ATTACHMENT_ENCRYPTION_MAGIC,
  ATTACHMENT_HEADER_SIZE
} from '../../src/main/services/attachment-crypto';

describe('Attachment Crypto Engine', () => {
  let tempDir: string;
  let testKey: Buffer;

  beforeEach(async () => {
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-crypto-test-'));
    testKey = crypto.randomBytes(32);
  });

  afterEach(async () => {
    try {
      await fs.promises.rm(tempDir, { recursive: true, force: true });
    } catch {
      // safe cleanup
    }
  });

  it('encrypts in memory with WRRENC01 header, AES-256-GCM, and decrypts accurately', () => {
    const plainData = Buffer.from('hello attachment world SVG and PNG content', 'utf8');
    const encBuf = encryptAttachmentBuffer(plainData, testKey);

    // Header format: 8 bytes magic ('WRRENC01') + 12 bytes IV + 16 bytes auth tag = 36 bytes minimum
    expect(encBuf.length).toBe(ATTACHMENT_HEADER_SIZE + plainData.length);
    expect(encBuf.subarray(0, 8)).toEqual(ATTACHMENT_ENCRYPTION_MAGIC);
    expect(isEncryptedAttachmentBuffer(encBuf)).toBe(true);

    // Decrypt in memory
    const decRes = decryptAttachmentBuffer(encBuf, testKey);
    expect(decRes.ok).toBe(true);
    if (!decRes.ok) return;

    expect(decRes.value).toEqual(plainData);
  });

  it('fails verification if header magic or version is altered (AAD protection)', () => {
    const plainData = Buffer.from('protected content', 'utf8');
    const encBuf = encryptAttachmentBuffer(plainData, testKey);

    const tampered = Buffer.from(encBuf);
    // Alter magic byte from 'WRRENC01' to 'WRRENC02'
    tampered[7] = 0x32; // '2' instead of '1'

    const decRes = decryptAttachmentBuffer(tampered, testKey);
    expect(decRes.ok).toBe(false);
  });

  it('fails verification if ciphertext payload is tampered with', () => {
    const plainData = Buffer.from('sensitive note attachment', 'utf8');
    const encBuf = encryptAttachmentBuffer(plainData, testKey);

    const tampered = Buffer.from(encBuf);
    // Tamper with the last byte of ciphertext
    tampered[tampered.length - 1] ^= 0x01;

    const decRes = decryptAttachmentBuffer(tampered, testKey);
    expect(decRes.ok).toBe(false);
  });

  it('fails verification when attempting to decrypt with the wrong key', () => {
    const plainData = Buffer.from('confidential image', 'utf8');
    const encBuf = encryptAttachmentBuffer(plainData, testKey);

    const wrongKey = crypto.randomBytes(32);
    const decRes = decryptAttachmentBuffer(encBuf, wrongKey);
    expect(decRes.ok).toBe(false);
  });

  it('fails verification if vault key has invalid length', () => {
    const plainData = Buffer.from('test', 'utf8');
    expect(() => encryptAttachmentBuffer(plainData, Buffer.alloc(16))).toThrow();

    const encBuf = encryptAttachmentBuffer(plainData, testKey);
    const decRes = decryptAttachmentBuffer(encBuf, Buffer.alloc(16));
    expect(decRes.ok).toBe(false);
  });

  it('handles a full 20 MB image buffer correctly without memory corruption', () => {
    const twentyMb = 20 * 1024 * 1024;
    const largeBuffer = Buffer.alloc(twentyMb, 0x42);

    const encBuf = encryptAttachmentBuffer(largeBuffer, testKey);
    expect(encBuf.length).toBe(ATTACHMENT_HEADER_SIZE + twentyMb);

    const decRes = decryptAttachmentBuffer(encBuf, testKey);
    expect(decRes.ok).toBe(true);
    if (!decRes.ok) return;

    expect(decRes.value.length).toBe(twentyMb);
    expect(decRes.value[0]).toBe(0x42);
    expect(decRes.value[twentyMb - 1]).toBe(0x42);
  });

  it('handles SVG content encryption and in-memory decryption safely', () => {
    const svgContent = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><circle cx="50" cy="50" r="40" stroke="green" stroke-width="4" fill="yellow" /></svg>',
      'utf8'
    );

    const encBuf = encryptAttachmentBuffer(svgContent, testKey);
    const decRes = decryptAttachmentBuffer(encBuf, testKey);
    expect(decRes.ok).toBe(true);
    if (!decRes.ok) return;

    expect(decRes.value.toString('utf8')).toBe(svgContent.toString('utf8'));
  });

  it('writes encrypted data crash-safely to a temp file before renaming', async () => {
    const targetFile = path.join(tempDir, 'attachments', 'encrypted-photo.png');
    const plainData = Buffer.from('safe write photo binary content', 'utf8');
    const encBuf = encryptAttachmentBuffer(plainData, testKey);

    const saveRes = await writeEncryptedAttachmentFile(targetFile, encBuf);
    expect(saveRes.ok).toBe(true);

    expect(fs.existsSync(targetFile)).toBe(true);
    const onDisk = await fs.promises.readFile(targetFile);
    expect(isEncryptedAttachmentBuffer(onDisk)).toBe(true);

    // Decrypt file content from disk in memory
    const decRes = decryptAttachmentBuffer(onDisk, testKey);
    expect(decRes.ok).toBe(true);
    if (!decRes.ok) return;
    expect(decRes.value).toEqual(plainData);

    // No temp files left in directory
    const files = await fs.promises.readdir(path.dirname(targetFile));
    expect(files).toEqual(['encrypted-photo.png']);
  });
});
