// Writes build/icon.ico from the drawing in src/main/platform/app-icon.ts.
//
//   npm run icon
//
// electron-builder gives this icon to the .exe, the installer and the shortcuts.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderAppIconPng } from '../src/main/platform/app-icon.ts';

const SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];

const images = SIZES.map(renderAppIconPng);
const head = Buffer.alloc(6 + 16 * SIZES.length);
head.writeUInt16LE(1, 2); // an icon file
head.writeUInt16LE(SIZES.length, 4);
let offset = head.length;
SIZES.forEach((size, i) => {
  const at = 6 + 16 * i;
  head[at] = size % 256; // 0 stands for 256
  head[at + 1] = size % 256;
  head.writeUInt16LE(1, at + 4);
  head.writeUInt16LE(32, at + 6);
  head.writeUInt32LE(images[i].length, at + 8);
  head.writeUInt32LE(offset, at + 12);
  offset += images[i].length;
});

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'build', 'icon.ico');
fs.writeFileSync(out, Buffer.concat([head, ...images]));
console.log(`Wrote ${out} (${SIZES.join(', ')} px)`);
