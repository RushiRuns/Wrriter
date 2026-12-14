import * as fs from 'fs';
import * as path from 'path';
import type { SidebarPlace } from '../../shared/ipc/contracts';

/**
 * The saved sidebar place, without a folder that has since been deleted or renamed outside Wrriter:
 * that would open an empty list. Inbox and Archive may not have been made yet, and are kept.
 */
export async function placeStillThere(vaultPath: string, place: SidebarPlace): Promise<SidebarPlace> {
  if (place.folder === null || place.tile === 'inbox' || place.tile === 'archive') return place;
  try {
    if ((await fs.promises.stat(path.join(vaultPath, place.folder))).isDirectory()) return place;
  } catch {
    // Not there
  }
  return { ...place, folder: null };
}
