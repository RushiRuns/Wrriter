/**
 * Keeps markdown links and images pointing at the same file when the note that holds them, or the
 * file they point at, gets a new path. A link is read from where the note was, and written from
 * where it is now. Pure domain logic (no Node or DOM imports).
 */

import { LINK_DESTINATION, safeDestination, splitDestination } from '../markdown/link-patterns';
import { decodeAttachmentPath, encodeAttachmentPath } from './attachments';
import { computeRelativePosix, getParentDir, resolvePosix } from './image-paths';

/** Whether the vault holds a file or folder at this path now */
export type PathExists = (vaultPath: string) => boolean;

export interface LinkMove {
  /** The path the note holding the links had when they were written */
  readonly from: string;
  /** The path it has now */
  readonly to: string;
  /** Where a file or folder that was at this vault path is now */
  readonly moved: (vaultPath: string) => string;
  /**
   * When given, a link to a file this change did not move is only rewritten if the rewritten link
   * finds something. A link to a file it did move always follows: a later change, waiting its turn,
   * may have moved the file on already.
   */
  readonly exists?: PathExists | undefined;
  /** Folder renames: other apps write paths from the vault root, and these follow too */
  readonly rootPaths?: boolean;
}

/** Web and mail addresses, drive letters, and places inside the same note */
const NOT_A_VAULT_PATH = /^(?:[a-z][a-z0-9+.-]*:|\/\/|www\.|#)/i;

/** The end of every link and image: ](address "title") */
const LINK_END = new RegExp(String.raw`\]\((${LINK_DESTINATION})\)`, 'g');

/** Whether a written path has more ../ than its folder is deep, which other apps cannot follow */
function climbsOutOfVault(folder: string, written: string): boolean {
  if (written.startsWith('/')) return false;
  let depth = folder ? folder.split('/').length : 0;
  for (const part of written.split('/')) {
    if (part === '..') depth--;
    else if (part !== '' && part !== '.') depth++;
    if (depth < 0) return true;
  }
  return false;
}

/** The new path, written the way the old one was where that still finds the file */
function writePath(written: string, target: string, next: string, toDir: string): string {
  const oldName = target.slice(target.lastIndexOf('/') + 1);
  const newName = next.slice(next.lastIndexOf('/') + 1);

  if (oldName && written.toLowerCase().endsWith(oldName.toLowerCase())) {
    const sameShape = written.slice(0, written.length - oldName.length) + newName;
    if (!climbsOutOfVault(toDir, sameShape) && resolvePosix(toDir, sameShape) === next) return sameShape;
  }
  if (written.startsWith('/')) return `/${next}`;

  let relative = computeRelativePosix(toDir, next) || '.';
  if (written.startsWith('./') && !relative.startsWith('.')) relative = `./${relative}`;
  return written.endsWith('/') ? `${relative}/` : relative;
}

/** The path this address should hold now, or null when it can stay as it is */
function findNewPath(written: string, move: LinkMove): string | null {
  const toDir = getParentDir(move.to);
  const target = resolvePosix(getParentDir(move.from), written);
  const next = move.moved(target);

  if (move.rootPaths && !written.startsWith('.') && !written.startsWith('/')) {
    const fromRoot = resolvePosix('', written);
    const nextFromRoot = move.moved(fromRoot);
    // Meant from the root when read from the note's folder it finds nothing
    const meantFromRoot = move.exists ? !move.exists(next) : next === target;
    if (nextFromRoot !== fromRoot && meantFromRoot) return nextFromRoot;
  }

  const current = resolvePosix(toDir, written);
  const stillRight =
    !climbsOutOfVault(toDir, written) &&
    current.toLowerCase() === next.toLowerCase() &&
    (next === target || current === next);
  if (stillRight || (next === target && move.exists && !move.exists(next))) return null;

  return writePath(written, target, next, toDir);
}

function rewriteAddress(href: string, move: LinkMove): string | null {
  if (!href || NOT_A_VAULT_PATH.test(href)) return null;

  // A note link can name a heading; in other names # is part of the name
  const anchored = /^(.*?\.md)(#.*)$/i.exec(href);
  const encoded = anchored ? anchored[1]! : href;
  const newPath = findNewPath(decodeAttachmentPath(encoded).replace(/\\/g, '/'), move);
  if (newPath === null) return null;

  const address = /%[0-9a-f]{2}/i.test(encoded)
    ? encodeAttachmentPath(newPath)
    : safeDestination(
        newPath.replace(/%(?=[0-9a-f]{2})/gi, '%25').replace(/#/g, '%23').replace(/\?/g, '%3F')
      );
  return address + (anchored ? anchored[2]! : '');
}

/** Rewrites the addresses of the links and images in a piece of text that holds no code */
export function rewriteLinkAddresses(text: string, move: LinkMove): string {
  return text.replace(LINK_END, (whole: string, destination: string) => {
    const { href, title } = splitDestination(destination);
    const address = rewriteAddress(href, move);
    if (address === null) return whole;
    return `](${title ? `${address} ${title}` : address})`;
  });
}
