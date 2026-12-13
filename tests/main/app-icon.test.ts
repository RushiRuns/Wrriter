import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderAppIconPng } from '../../src/main/platform/app-icon';
import { decodePng, pixelAt } from './png-test-helper';

/**
 * Regression tests for "The tray icon image is corrupt".
 *
 * The tray icon was a PNG typed out by hand as base64 text. Its picture-data chunk failed its
 * checksum and its compressed data was garbled, so Windows got an empty image and the tray icon
 * was blank. The drag icon had the same fault. The icon is now drawn and encoded by code, and
 * these tests read it back as strictly as an image reader would.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src', p), 'utf-8');

describe('The app icon is a valid PNG', () => {
  it.each([16, 24, 32, 48, 64, 256])('at %i px: good signature, checksums, header and picture data', (size) => {
    const png = decodePng(renderAppIconPng(size));

    expect(png.width).toBe(size);
    expect(png.height).toBe(size);
    expect(png.chunkTypes[0]).toBe('IHDR');
    expect(png.chunkTypes[png.chunkTypes.length - 1]).toBe('IEND');
    expect(png.chunkTypes).toContain('IDAT');
  });

  it('is the same bytes every time it is drawn', () => {
    expect(renderAppIconPng(32).equals(renderAppIconPng(32))).toBe(true);
  });

  it('is drawn separately for each size, not scaled from one', () => {
    expect(renderAppIconPng(16).equals(renderAppIconPng(32))).toBe(false);
  });

  it('refuses a size that makes no sense', () => {
    expect(() => renderAppIconPng(0)).toThrow();
    expect(() => renderAppIconPng(-4)).toThrow();
    expect(() => renderAppIconPng(1.5)).toThrow();
    expect(() => renderAppIconPng(5000)).toThrow();
  });
});

describe('The app icon shows something', () => {
  const stats = (size: number) => {
    const png = decodePng(renderAppIconPng(size));
    let opaque = 0;
    let cream = 0;
    let warm = 0;
    let dot = 0;
    for (let i = 0; i < png.pixels.length; i += 4) {
      const [r, g, b, a] = [png.pixels[i]!, png.pixels[i + 1]!, png.pixels[i + 2]!, png.pixels[i + 3]!];
      if (a > 200) opaque++;
      if (a > 200 && r > 240 && g > 235 && b > 225) cream++;
      if (a > 200 && r > 200 && g < 190 && b < 150) warm++;
      if (a > 200 && r < 100 && g < 90 && b < 110) dot++;
    }
    return { total: size * size, opaque, cream, warm, dot };
  };

  it.each([16, 32, 256])('at %i px most of the picture is solid, not blank or see-through', (size) => {
    const s = stats(size);

    expect(s.opaque / s.total).toBeGreaterThan(0.6);
  });

  it.each([16, 20, 24, 32, 256])('at %i px has the cream square, the lines of the sun and the dot', (size) => {
    const s = stats(size);

    expect(s.cream / s.total).toBeGreaterThan(0.3);
    expect(s.warm / s.total).toBeGreaterThan(0.12);
    expect(s.dot).toBeGreaterThan(0);
  });

  it('has rounded corners: the very corner is see-through and the middle is solid', () => {
    const png = decodePng(renderAppIconPng(32));

    expect(pixelAt(png, 0, 0)[3]).toBe(0);
    expect(pixelAt(png, 31, 31)[3]).toBe(0);
    expect(pixelAt(png, 16, 4)[3]).toBeGreaterThan(200);
  });
});

describe('The tray and drag icons are no longer typed-out text', () => {
  it('the tray does not carry a hand-written PNG', () => {
    const source = read('main/platform/tray.ts');

    expect(source).not.toContain('iVBORw0KGgo');
    expect(source).toContain('renderAppIconPng(');
  });

  it('the drag icon does not carry a hand-written PNG', () => {
    const source = read('main/services/window-service.ts');

    expect(source).not.toContain('iVBORw0KGgo');
    expect(source).toContain('renderAppIconPng(');
  });
});
