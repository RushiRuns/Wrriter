import { protocol, net } from 'electron';
import { pathToFileURL } from 'url';
import * as path from 'path';
import * as fs from 'fs';
import { resolveInsideVault } from '../services/vault-reader';
import type { VaultService } from '../services/vault-service';
import {
  isEncryptedAttachmentBuffer,
  decryptAttachmentBuffer,
  type VaultKeyProvider
} from '../services/attachment-crypto';
import { detectImageMimeType } from '../../shared/domain/attachments';

export const VAULT_PROTOCOL_SCHEME = 'wrriter-vault';

let activeKeyProvider: VaultKeyProvider | null = null;

export function setVaultKeyProvider(provider: VaultKeyProvider | null): void {
  activeKeyProvider = provider;
}

export function getVaultKeyProvider(): VaultKeyProvider | null {
  return activeKeyProvider;
}

/**
 * Registers wrriter-vault as a secure privileged scheme before app ready.
 * Must be called before app.whenReady().
 */
export function registerVaultProtocolPrivileges(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: VAULT_PROTOCOL_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true
      }
    }
  ]);
}

/**
 * Handles wrriter-vault:// requests:
 * Resolves paths strictly inside the currently active vault root.
 * Directory traversal or escaping vault returns 403 Forbidden.
 * Decrypts encrypted attachments in memory only using the active vault key.
 */
export function setupVaultProtocolHandler(
  vaultService: VaultService,
  keyProvider?: VaultKeyProvider
): void {
  if (keyProvider) {
    activeKeyProvider = keyProvider;
  }

  protocol.handle(VAULT_PROTOCOL_SCHEME, async (request) => {
    try {
      const activeRes = await vaultService.getActiveVault();
      if (!activeRes.ok || !activeRes.value) {
        return new Response('Vault not available', { status: 404 });
      }

      const vaultRoot = activeRes.value.path;
      const url = new URL(request.url);

      // Decoded path inside vault (e.g. /attachments/photo.png or wrriter-vault://attachments/photo.png)
      const rawPath = url.host ? `${url.host}${url.pathname}` : url.pathname;
      let relativePath = decodeURIComponent(rawPath);
      if (relativePath.startsWith('/')) {
        relativePath = relativePath.slice(1);
      }

      const resolved = resolveInsideVault(vaultRoot, relativePath);
      if (!resolved.ok) {
        return new Response('Access Denied: Path escapes vault boundary', { status: 403 });
      }

      const filePath = resolved.value;
      if (!fs.existsSync(filePath)) {
        return new Response('File not found', { status: 404 });
      }

      // Check if file is an encrypted attachment (WRRENC01 header)
      const stat = await fs.promises.stat(filePath);
      if (stat.isFile() && stat.size >= 36) {
        const headerBuf = Buffer.alloc(36);
        const fd = await fs.promises.open(filePath, 'r');
        try {
          await fd.read(headerBuf, 0, 36, 0);
        } finally {
          await fd.close();
        }

        if (isEncryptedAttachmentBuffer(headerBuf)) {
          const provider = keyProvider || activeKeyProvider;
          if (!provider) {
            return new Response('Vault locked: encrypted attachment cannot be viewed', {
              status: 403,
              statusText: 'Locked'
            });
          }

          const key = await provider.getVaultKey(vaultRoot);
          if (!key) {
            return new Response('Vault locked: key unavailable', {
              status: 403,
              statusText: 'Locked'
            });
          }

          const fullEncBuffer = await fs.promises.readFile(filePath);
          const decRes = decryptAttachmentBuffer(fullEncBuffer, key);
          if (!decRes.ok) {
            return new Response("Can't open this image: corrupted or wrong key", {
              status: 422,
              statusText: 'Corrupted'
            });
          }

          const plaintext = decRes.value;
          const mime = detectImageMimeType(plaintext);
          return new Response(plaintext, {
            status: 200,
            headers: {
              'Content-Type': mime,
              'Cache-Control': 'no-store'
            }
          });
        }
      }

      return net.fetch(pathToFileURL(filePath).toString());
    } catch {
      return new Response('Internal error serving vault file', { status: 500 });
    }
  });
}
