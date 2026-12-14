import * as fs from 'fs';
import * as path from 'path';
import { isUtf8 } from 'buffer';

/** What Windows-1252 puts at 0x80 to 0x9F. Everywhere else it is the same as Latin-1. */
const WINDOWS_1252_HIGH =
  '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F' +
  '\u0090‘’“”•\u2013\u2014˜™š›œ\u009DžŸ';

export type ImportedText =
  /** Already UTF-8: the text is the file as it is, a byte order mark included */
  | { readonly kind: 'utf8'; readonly text: string }
  /** UTF-16 or Windows-1252: the text must be written out as UTF-8 */
  | { readonly kind: 'converted'; readonly text: string }
  /** Not text in any of these: the bytes must be copied unchanged */
  | { readonly kind: 'unreadable' };

/**
 * Reads the bytes of a note that is being imported. Wrriter reads and writes UTF-8, so a file in
 * another encoding is converted; reading it as UTF-8 would lose its accented characters for good.
 */
export function decodeImportedText(bytes: Buffer): ImportedText {
  const first = bytes[0];
  const second = bytes[1];
  const isUtf16Le = first === 0xff && second === 0xfe;
  const isUtf16Be = first === 0xfe && second === 0xff;

  if (isUtf16Le || isUtf16Be) {
    const rest = Buffer.from(bytes.subarray(2));
    // An odd length is not UTF-16, and FF FE 00 00 is UTF-32
    if (rest.length % 2 !== 0 || (isUtf16Le && rest[0] === 0 && rest[1] === 0)) {
      return { kind: 'unreadable' };
    }
    if (isUtf16Be) rest.swap16();
    return { kind: 'converted', text: rest.toString('utf16le') };
  }

  // Text has no NUL bytes (UTF-16 without a byte order mark does, and would pass as UTF-8)
  if (bytes.includes(0)) return { kind: 'unreadable' };

  if (isUtf8(bytes)) return { kind: 'utf8', text: bytes.toString('utf8') };

  // What older Windows programs write
  const text = bytes
    .toString('latin1')
    .replace(/[\u0080-\u009F]/g, (c) => WINDOWS_1252_HIGH[c.charCodeAt(0) - 0x80]!);
  return { kind: 'converted', text };
}

/**
 * Takes a file name for a new file by creating it empty, which fails if anything has that name.
 * Unlike looking first and writing later, nothing that appears in between can be written over.
 */
export async function claimNewFile(fullPath: string): Promise<boolean> {
  await fs.promises.mkdir(path.dirname(fullPath), { recursive: true });
  try {
    const handle = await fs.promises.open(fullPath, 'wx');
    await handle.close();
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException | undefined)?.code === 'EEXIST') return false;
    throw error;
  }
}

/** The true path of a file or folder (links and short names followed), lower case for comparing */
async function comparablePath(p: string): Promise<string> {
  const real = await fs.promises.realpath(p).catch(() => path.resolve(p));
  return real.toLowerCase();
}

/**
 * Makes a test for "is this the vault, or something in it". An import must never copy those: a
 * folder that holds the vault would otherwise bring every note in a second time.
 */
export async function vaultContentTest(vaultRoot: string): Promise<(p: string) => Promise<boolean>> {
  const vault = await comparablePath(vaultRoot);
  const prefix = vault.endsWith(path.sep) ? vault : vault + path.sep;
  return async (p: string) => {
    const candidate = await comparablePath(p);
    return candidate === vault || candidate.startsWith(prefix);
  };
}
