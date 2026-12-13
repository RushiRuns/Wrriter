import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { APP_ID, APP_NAME } from '../../src/shared/app-identity';
import { renderAppIconPng } from '../../src/main/platform/app-icon';
import { decodePng } from './png-test-helper';

const root = path.join(__dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('The app name', () => {
  it('is Wrriter', () => {
    expect(APP_NAME).toBe('Wrriter');
  });

  it('is the same in the code, package.json, the installer config and the window titles', () => {
    expect(JSON.parse(read('package.json')).productName).toBe(APP_NAME);
    expect(read('electron-builder.yml').match(/^appId: (\S+)$/m)?.[1]).toBe(APP_ID);
    expect(read('src/renderer/windows/main/index.html')).toContain(`<title>${APP_NAME}</title>`);
    expect(read('src/renderer/windows/capture/index.html')).toContain(`<title>${APP_NAME} Capture</title>`);
  });
});

describe('build/icon.ico', () => {
  const ico = fs.readFileSync(path.join(root, 'build', 'icon.ico'));
  const entries = Array.from({ length: ico.readUInt16LE(4) }, (_, i) => {
    const at = 6 + 16 * i;
    const offset = ico.readUInt32LE(at + 12);
    return { size: ico[at] || 256, png: ico.subarray(offset, offset + ico.readUInt32LE(at + 8)) };
  });

  it('holds the sizes Windows asks for, 256 px included', () => {
    expect(entries.map((e) => e.size)).toEqual(expect.arrayContaining([16, 32, 48, 256]));
  });

  it('is the picture the app draws (run `npm run icon` after changing it)', () => {
    for (const { size, png } of entries) {
      expect(decodePng(Buffer.from(png)).pixels, `${size} px`).toEqual(decodePng(renderAppIconPng(size)).pixels);
    }
  });
});
