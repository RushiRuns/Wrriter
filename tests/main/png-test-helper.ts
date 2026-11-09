import * as zlib from 'zlib';

/**
 * A strict PNG reader for tests. It checks the signature, every chunk's checksum, the header and
 * the compressed picture data, and gives back the pixels, so a broken image is found here and not
 * by Windows showing nothing.
 */

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    let c = (crc ^ buf[n]!) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface DecodedPng {
  readonly width: number;
  readonly height: number;
  readonly bitDepth: number;
  readonly colorType: number;
  /** RGBA, 4 bytes per pixel, rows from the top */
  readonly pixels: Uint8Array;
  readonly chunkTypes: readonly string[];
}

/** Throws a plain error naming what is wrong if the PNG is not valid */
export function decodePng(buf: Buffer): DecodedPng {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (buf.length < 8 || !buf.subarray(0, 8).equals(signature)) throw new Error('not a PNG: bad signature');

  const chunkTypes: string[] = [];
  const idat: Buffer[] = [];
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let off = 8;
  let sawEnd = false;

  while (off < buf.length) {
    if (off + 12 > buf.length) throw new Error('truncated chunk header');
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    if (off + 12 + len > buf.length) throw new Error(`chunk ${type} runs past the end of the file`);
    const data = buf.subarray(off + 8, off + 8 + len);
    const crc = buf.readUInt32BE(off + 8 + len);
    if (crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])) !== crc) throw new Error(`bad checksum in chunk ${type}`);
    chunkTypes.push(type);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8]!;
      colorType = data[9]!;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      sawEnd = true;
    }
    off += 12 + len;
  }
  if (!sawEnd) throw new Error('no IEND chunk');
  if (chunkTypes[0] !== 'IHDR') throw new Error('IHDR is not the first chunk');
  if (bitDepth !== 8 || colorType !== 6) throw new Error('only 8-bit RGBA is read here');

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * 4;
  if (raw.length !== height * (stride + 1)) throw new Error(`picture data is ${raw.length} bytes, expected ${height * (stride + 1)}`);

  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    if (filter !== 0) throw new Error('only unfiltered rows are read here');
    raw.copy(pixels, y * stride, y * (stride + 1) + 1, y * (stride + 1) + 1 + stride);
  }
  return { width, height, bitDepth, colorType, pixels, chunkTypes };
}

export const pixelAt = (png: DecodedPng, x: number, y: number): [number, number, number, number] => {
  const i = (y * png.width + x) * 4;
  return [png.pixels[i]!, png.pixels[i + 1]!, png.pixels[i + 2]!, png.pixels[i + 3]!];
};
