import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Result, ok, err } from '../../shared/result';

/**
 * Magic header identifying a Wrriter encrypted attachment (Version 2).
 * 8 bytes: ASCII 'WRRENC01' (WRRENC + version 01).
 */
export const ATTACHMENT_ENCRYPTION_MAGIC = Buffer.from('WRRENC01', 'ascii');
export const ATTACHMENT_HEADER_SIZE = 36; // 8 bytes magic + 12 bytes nonce + 16 bytes auth tag

export interface VaultKeyProvider {
  /**
   * Retrieves the 32-byte AES-256 vault key in memory for the vault,
   * or null if the vault is locked or key is unavailable.
   */
  getVaultKey(vaultRoot: string): Promise<Buffer | null> | Buffer | null;

  /**
   * Checks whether a specific note is encrypted (e.g. .wrrc / .wrrenc, or encrypted folder).
   */
  isNoteEncrypted(vaultRoot: string, noteRelPath: string): Promise<boolean> | boolean;
}

/**
 * Checks whether an attachment buffer or file begins with the WRRENC01 magic header.
 */
export function isEncryptedAttachmentBuffer(buffer: Buffer): boolean {
  if (!buffer || buffer.length < ATTACHMENT_HEADER_SIZE) return false;
  return buffer.subarray(0, 8).equals(ATTACHMENT_ENCRYPTION_MAGIC);
}

/**
 * Encrypts an attachment buffer in memory with AES-256-GCM.
 * Structure: [ 8-byte Magic "WRRENC01" | 12-byte Nonce | 16-byte Tag | Ciphertext ]
 * The 8-byte magic header is passed as Additional Authenticated Data (AAD)
 * so that any header tampering fails GCM verification.
 */
export function encryptAttachmentBuffer(plaintext: Buffer, vaultKey: Buffer): Buffer {
  if (vaultKey.length !== 32) {
    throw new Error(`Invalid vault key length: expected 32 bytes for AES-256-GCM, got ${vaultKey.length}`);
  }

  // 12-byte unique random nonce for every file
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', vaultKey, nonce);

  // Authenticate the 8-byte magic header
  cipher.setAAD(ATTACHMENT_ENCRYPTION_MAGIC);

  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag(); // 16 bytes

  return Buffer.concat([ATTACHMENT_ENCRYPTION_MAGIC, nonce, tag, ciphertext]);
}

/**
 * Decrypts an encrypted attachment buffer in memory with AES-256-GCM.
 * Validates the 8-byte magic header, extracts the 12-byte nonce and 16-byte auth tag,
 * verifies AAD, and decrypts the ciphertext.
 * Fails closed if the key is wrong, the tag does not match, or the header is tampered.
 */
export function decryptAttachmentBuffer(
  encryptedBuffer: Buffer,
  vaultKey: Buffer
): Result<Buffer> {
  if (!encryptedBuffer || encryptedBuffer.length < ATTACHMENT_HEADER_SIZE) {
    return err({ kind: 'unexpected', message: 'Attachment is corrupted or too short' });
  }

  if (vaultKey.length !== 32) {
    return err({ kind: 'unexpected', message: 'Invalid vault key length' });
  }

  const magic = encryptedBuffer.subarray(0, 8);
  if (!magic.equals(ATTACHMENT_ENCRYPTION_MAGIC)) {
    return err({ kind: 'unexpected', message: 'Invalid encrypted attachment magic header' });
  }

  const nonce = encryptedBuffer.subarray(8, 20); // 12 bytes
  const tag = encryptedBuffer.subarray(20, 36);   // 16 bytes
  const ciphertext = encryptedBuffer.subarray(36);

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', vaultKey, nonce);
    decipher.setAuthTag(tag);
    decipher.setAAD(ATTACHMENT_ENCRYPTION_MAGIC);

    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    return ok(plaintext);
  } catch (err_: any) {
    return err({
      kind: 'unexpected',
      message: 'Decryption failed: wrong key or tampered file'
    });
  }
}

/**
 * Writes an encrypted attachment file crash-safely using a temporary file and atomic rename.
 */
export async function writeEncryptedAttachmentFile(
  fullPath: string,
  encryptedBuffer: Buffer
): Promise<Result<void>> {
  const dir = path.dirname(fullPath);
  try {
    await fs.promises.mkdir(dir, { recursive: true });
    const tempFile = path.join(dir, `._tmp_enc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
    await fs.promises.writeFile(tempFile, encryptedBuffer);
    await fs.promises.rename(tempFile, fullPath);
    return ok(undefined);
  } catch (error: any) {
    return err({ kind: 'unexpected', message: error?.message || 'Failed to write encrypted attachment file' });
  }
}
