import * as zlib from 'zlib';

/**
 * The Wrriter icon for the tray and the drag: a rounded square in the default yellow with dark note
 * lines on it. It is drawn and encoded here, so the picture is always valid at any size and nothing
 * has to be found on disk in a packaged app. It stands in until a designed icon exists; a designed
 * one replaces renderAppIconPng in this one place.
 */

/** The default accent (tokens.css) and the text colour used on it */
const YELLOW = [0xff, 0xe0, 0x66] as const;
const INK = [0x2a, 0x22, 0x08] as const;

const MAX_SIZE = 1024;
/** Sub-samples per side for each pixel, so edges are smooth at every size */
const SAMPLES = 4;

/** Inside the rounded square, with coordinates 0 to 1 across the picture */
function inSquare(u: number, v: number): boolean {
  const lo = 0.04;
  const hi = 0.96;
  const r = 0.22;
  if (u < lo || u > hi || v < lo || v > hi) return false;
  const cx = u < lo + r ? lo + r : u > hi - r ? hi - r : u;
  const cy = v < lo + r ? lo + r : v > hi - r ? hi - r : v;
  const dx = u - cx;
  const dy = v - cy;
  return dx * dx + dy * dy <= r * r;
}

/** On one of the three note lines (the last is shorter) */
function inLines(u: number, v: number): boolean {
  // Thick enough to stay crisp at 16 px: each line covers whole pixel rows
  const half = 0.065;
  const bars: ReadonlyArray<readonly [number, number, number]> = [
    [0.3, 0.26, 0.74],
    [0.5, 0.26, 0.74],
    [0.7, 0.26, 0.56]
  ];
  return bars.some(([y, x0, x1]) => v >= y - half && v <= y + half && u >= x0 && u <= x1);
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    let c = (crc ^ buf[n]!) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  typeAndData.copy(out, 4);
  out.writeUInt32BE(crc32(typeAndData), 8 + data.length);
  return out;
}

/** The icon as PNG bytes (8-bit RGBA, size by size pixels) */
export function renderAppIconPng(size: number): Buffer {
  if (!Number.isInteger(size) || size < 1 || size > MAX_SIZE) {
    throw new RangeError(`Icon size must be a whole number from 1 to ${MAX_SIZE}, not ${size}`);
  }

  const stride = size * 4 + 1;
  const raw = Buffer.alloc(size * stride);
  const total = SAMPLES * SAMPLES;

  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0; // no row filter
    for (let x = 0; x < size; x++) {
      let inside = 0;
      let ink = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const u = (x + (sx + 0.5) / SAMPLES) / size;
          const v = (y + (sy + 0.5) / SAMPLES) / size;
          if (inSquare(u, v)) {
            inside++;
            if (inLines(u, v)) ink++;
          }
        }
      }
      const o = y * stride + 1 + x * 4;
      if (inside === 0) continue; // fully see-through
      const k = ink / inside;
      raw[o] = Math.round(YELLOW[0] + (INK[0] - YELLOW[0]) * k);
      raw[o + 1] = Math.round(YELLOW[1] + (INK[1] - YELLOW[1]) * k);
      raw[o + 2] = Math.round(YELLOW[2] + (INK[2] - YELLOW[2]) * k);
      raw[o + 3] = Math.round((255 * inside) / total);
    }
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}
