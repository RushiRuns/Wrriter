import { protocol, net } from 'electron';
import { pathToFileURL } from 'url';
import * as path from 'path';
import * as fs from 'fs';
import { resolveInsideVault } from '../services/vault-reader';
import type { VaultService } from '../services/vault-service';
import { APP_PROTOCOL_PRIVILEGES } from './app-protocol';
import { VAULT_ASSET_HOST } from '../../shared/domain/attachments';
import { pathExists } from './path-exists';

export const VAULT_PROTOCOL_SCHEME = 'wrriter-vault';

/**
 * Registers wrriter-vault (vault files) and wrriter-app (the windows themselves) as privileged schemes
 * before app ready, in one call. Must be called before app.whenReady().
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
    },
    APP_PROTOCOL_PRIVILEGES
  ]);
}

/** The folder of the named vault, or of the active one when none is named */
async function vaultRootFor(vaultService: VaultService, vaultId: string | null): Promise<string | null> {
  if (vaultId) {
    const listed = await vaultService.listVaults();
    return (listed.ok && listed.value.find((v) => v.id === vaultId)?.path) || null;
  }
  const active = await vaultService.getActiveVault();
  return active.ok && active.value ? active.value.path : null;
}

/**
 * Handles wrriter-vault:// requests:
 * Resolves paths strictly inside one vault root: the vault named by `?vault=<id>`, which a window
 * adds so its pictures stay its own when another vault is opened, or else the active one.
 * Directory traversal or escaping vault returns 403 Forbidden.
 */
export function setupVaultProtocolHandler(vaultService: VaultService): void {
  protocol.handle(VAULT_PROTOCOL_SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      const vaultRoot = await vaultRootFor(vaultService, url.searchParams.get('vault'));
      if (!vaultRoot) {
        return new Response('Vault not available', { status: 404 });
      }

      // Decoded path inside vault (e.g. /attachments/photo.png or wrriter-vault://attachments/photo.png)
      const rawPath = url.host && url.host !== VAULT_ASSET_HOST ? `${url.host}${url.pathname}` : url.pathname;
      let relativePath = decodeURIComponent(rawPath);
      if (relativePath.startsWith('/')) {
        relativePath = relativePath.slice(1);
      }

      const resolved = resolveInsideVault(vaultRoot, relativePath);
      if (!resolved.ok) {
        return new Response('Access Denied: Path escapes vault boundary', { status: 403 });
      }

      const filePath = resolved.value;
      if (!await pathExists(filePath)) {
        return new Response('File not found', { status: 404 });
      }

      return net.fetch(pathToFileURL(filePath).toString());
    } catch {
      return new Response('Internal error serving vault file', { status: 500 });
    }
  });
}
