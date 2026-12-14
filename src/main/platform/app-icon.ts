import * as zlib from 'zlib';

/**
 * The app icon, "Daylight": lines of writing that make a sun, warm orange to pink on a cream rounded
 * square, with the dot of the typing place in the last line. It is drawn and encoded here, so the
 * picture is always valid at any size. The tray and the drag draw it as they need it; build/icon.ico
 * (the .exe, taskbar, Start menu and installer) is made from it by `npm run icon`. Change the picture
 * in this one place, then run that. The Android app draws the same in ic_launcher_foreground.xml.
 */

type Rgb = readonly [number, number, number];

const CREAM: Rgb = [0xfb, 0xf5, 0xec];
const DOT_INK: Rgb = [0x2a, 0x1b, 0x3d];
/** The sun from top to bottom: where each colour sits, 0 to 1 */
const SUN: ReadonlyArray<readonly [number, Rgb]> = [
  [0, [0xff, 0xb0, 0x20]],
  [0.55, [0xf7, 0x60, 0x4f]],
  [1, [0xd9, 0x3a, 0x7c]]
];

const MAX_SIZE = 1024;
/** Sub-samples per side for each pixel, so edges are smooth at every size */
const SAMPLES = 4;
/** At this size and below, six lines run together, so there are four thicker ones on whole pixels */
const SMALL = 40;

/** The empty margin around the square, as a part of the picture */
const EDGE = 0.04;

/** A line with round ends, or the dot, in pixels */
interface Bar {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

interface Mark {
  readonly bars: readonly Bar[];
  readonly dot: { readonly x: number; readonly y: number; readonly r: number };
}

/** The full picture, written on a 100 by 100 square that fills the cream one */
function fullMark(size: number): Mark {
  const unit = ((1 - 2 * EDGE) * size) / 100;
  const at = (v: number): number => EDGE * size + v * unit;
  const lines: ReadonlyArray<readonly [number, number, number]> = [
    [34.8, 23.3, 30.4],
    [25.8, 32.7, 48.4],
    [22.4, 42.1, 55.2],
    [22.4, 51.5, 55.2],
    [25.8, 60.9, 48.4],
    [34.8, 70.3, 18.6]
  ];
  return {
    bars: lines.map(([x, y, w]) => ({ x: at(x), y: at(y), w: w * unit, h: 6.4 * unit })),
    dot: { x: at(61.8), y: at(73.5), r: 3.4 * unit }
  };
}

/** Four lines that start and end on whole pixels, for the tray and the small taskbar sizes */
function smallMark(size: number): Mark {
  const h = Math.max(1, Math.round(size * 0.125));
  const gap = Math.max(1, Math.round(size * 0.07));
  const total = 4 * h + 3 * gap;
  const top = Math.round((size - total) / 2);
  const middle = size / 2;
  const radius = size * 0.4;
  const half = (row: number): number => {
    const dy = top + row * (h + gap) + h / 2 - (top + total / 2);
    return Math.round(Math.sqrt(Math.max(0, radius * radius - dy * dy)));
  };
  const line = (row: number, w: number): Bar => ({ x: middle - half(row), y: top + row * (h + gap), w, h });
  const last = half(3);
  return {
    bars: [line(0, 2 * half(0)), line(1, 2 * half(1)), line(2, 2 * half(2)), line(3, Math.max(h, 2 * last - 2 * h))],
    dot: { x: middle + last - h / 2, y: top + 3 * (h + gap) + h / 2, r: h / 2 }
  };
}

/** Inside the rounded square, in pixels */
function inSquare(x: number, y: number, size: number): boolean {
  const lo = EDGE * size;
  const hi = size - lo;
  const r = 0.22 * size;
  if (x < lo || x > hi || y < lo || y > hi) return false;
  const cx = x < lo + r ? lo + r : x > hi - r ? hi - r : x;
  const cy = y < lo + r ? lo + r : y > hi - r ? hi - r : y;
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

function inBar(x: number, y: number, bar: Bar): boolean {
  const r = bar.h / 2;
  const cx = Math.max(bar.x + r, Math.min(bar.x + bar.w - r, x));
  return (x - cx) ** 2 + (y - bar.y - r) ** 2 <= r * r;
}

/** The sun colour at a height, 0 at its top line and 1 at its bottom one */
function sunAt(t: number): Rgb {
  const clamped = Math.max(0, Math.min(1, t));
  let from = SUN[0] as (typeof SUN)[number];
  for (const to of SUN) {
    if (clamped <= to[0] && to[0] > from[0]) {
      const k = (clamped - from[0]) / (to[0] - from[0]);
      const mix = (i: 0 | 1 | 2): number => from[1][i] + (to[1][i] - from[1][i]) * k;
      return [mix(0), mix(1), mix(2)];
    }
    from = to;
  }
  return from[1];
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
  const mark = size <= SMALL ? smallMark(size) : fullMark(size);
  const top = mark.bars[0]?.y ?? 0;
  const lowest = mark.bars[mark.bars.length - 1];
  const height = lowest ? lowest.y + lowest.h - top : size;

  const colourAt = (x: number, y: number): Rgb => {
    if ((x - mark.dot.x) ** 2 + (y - mark.dot.y) ** 2 <= mark.dot.r ** 2) return DOT_INK;
    return mark.bars.some((bar) => inBar(x, y, bar)) ? sunAt((y - top) / height) : CREAM;
  };

  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0; // no row filter
    for (let x = 0; x < size; x++) {
      let inside = 0;
      const sum: [number, number, number] = [0, 0, 0];
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const px = x + (sx + 0.5) / SAMPLES;
          const py = y + (sy + 0.5) / SAMPLES;
          if (inSquare(px, py, size)) {
            inside++;
            const [r, g, b] = colourAt(px, py);
            sum[0] += r;
            sum[1] += g;
            sum[2] += b;
          }
        }
      }
      const o = y * stride + 1 + x * 4;
      if (inside === 0) continue; // fully see-through
      raw[o] = Math.round(sum[0] / inside);
      raw[o + 1] = Math.round(sum[1] / inside);
      raw[o + 2] = Math.round(sum[2] / inside);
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
    // Packs a picture of a few kilobytes in memory; no file or process is waited for
    // eslint-disable-next-line no-restricted-syntax
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ]);
}
