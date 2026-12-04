import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { APP_ID, APP_NAME } from '../../src/shared/app-identity';
import { renderAppIconPng } from '../../src/main/platform/app-icon';
import { decodePng } from './png-test-helper';

/**
 * This app is tried beside an older, separately installed "wrriter", so nothing Windows keys on may be
 * shared with it (docs/trial-name.md).
 */

const root = path.join(__dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');

describe('The trial name', () => {
  it('is not the old app\'s: its own name (and so settings folder) and id', () => {
    expect(APP_NAME.toLowerCase()).not.toBe('wrriter');
    expect(APP_ID).not.toBe('app.wrriter');
  });

  it('is the same in the code, package.json, the installer config and the window titles', () => {
    expect(JSON.parse(read('package.json')).productName).toBe(APP_NAME);
    expect(read('electron-builder.yml').match(/^appId: (\S+)$/m)?.[1]).toBe(APP_ID);
    expect(read('src/renderer/windows/main/index.html')).toContain(`<title>${APP_NAME}</title>`);
    expect(read('src/renderer/windows/capture/index.html')).toContain(`<title>${APP_NAME} Capture</title>`);
  });

  it('the installer script names nothing after the old app', () => {
    const script = read('build/installer.nsh')
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith(';'))
      .join('\n');
    // Only the script's own page and variable names may still say Wrriter
    expect(script.replace(/Wrriter(ShortcutPage\w+|DesktopShortcut\w+)|WRRITER_INSTALLER_KEY/g, '')).not.toMatch(/wrriter/i);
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
