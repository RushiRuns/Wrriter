import { VAULT_ASSET_HOST, resolveAttachmentVaultPath, vaultAssetPath } from '../../shared/domain/attachments';

/**
 * The vault whose files this window shows. It is part of every picture's address, so a window keeps
 * showing its own pictures when another vault is opened, and two vaults never share a cached one.
 */
let assetVaultId = '';

export function setAssetVault(vaultId: string | null | undefined): void {
  assetVaultId = vaultId ?? '';
}

/** What goes at the end of a wrriter-vault address ('' when no vault is known) */
export function assetVaultQuery(): string {
  return assetVaultId ? `?vault=${encodeURIComponent(assetVaultId)}` : '';
}

/** The address of a file in the vault, given its path as it goes in an address */
export function vaultAddress(encodedPath: string): string {
  return `wrriter-vault://${VAULT_ASSET_HOST}/${encodedPath}${assetVaultQuery()}`;
}

/**
 * Where a picture written in a note is looked for: from the note's own folder, which is what the
 * path means, then from the vault folder, for notes that wrote it so.
 */
export function pictureSources(src: string, notePath: string): string[] {
  if (/^(data|https?|wrriter-vault|file):/.test(src)) return [src];
  const fromNote = resolveAttachmentVaultPath(notePath, src).split('/').map(encodeURIComponent).join('/');
  return [...new Set([fromNote, vaultAssetPath(src)].map(vaultAddress))];
}
