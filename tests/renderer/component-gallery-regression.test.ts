import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { createFakeApi } from '../../src/renderer/components/gallery/fake-api';

/**
 * Regression tests for "Component gallery shows fake markup, not the real components" (issue 58). What
 * the page draws in a real browser is checked by tests/e2e/gallery.e2e.ts.
 */

const root = path.join(__dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const gallery = read('src/renderer/components/gallery/Gallery.tsx');

describe('The gallery shows the real components', () => {
  const componentFiles = [
    ...fs.readdirSync(path.join(root, 'src/renderer/components')).filter((f) => f.endsWith('.tsx')),
    ...fs.readdirSync(path.join(root, 'src/renderer/components/menu')).filter((f) => f.endsWith('.tsx')).map((f) => `menu/${f}`)
  ];

  it('imports every shared component, so a new one cannot be left out', () => {
    // Menu.tsx is the look every menu is built from: it is drawn by the menus that are listed
    const missing = componentFiles
      .filter((file) => file !== 'menu/Menu.tsx')
      .filter((file) => {
        const name = file.replace(/\.tsx$/, '');
        return !new RegExp(`from '\\.\\./${name}'`).test(gallery);
      });
    expect(missing).toEqual([]);
  });

  it('draws the editor itself, with a note that uses every kind of block', () => {
    expect(gallery).toMatch(/<EditorHost\b/);
    const data = read('src/renderer/components/gallery/fake-data.ts');
    for (const part of ["'# ", '- [ ]', '> [!', '| Colour |', '```ts', '[report.pdf](attachments/report.pdf)', '![A drawn picture']) {
      expect(data, part).toContain(part);
    }
  });

  it('has no hand-written imitation of a component', () => {
    for (const imitation of ['className="row', 'className="tb"', 'className="tile', 'className="tstr', 'className="lmenu', 'className="vmenu', 'className="fchip']) {
      expect(gallery, imitation).not.toContain(imitation);
    }
  });

  it('offers light and dark and all five accents', () => {
    expect(gallery).toMatch(/\['light', 'dark'\]/);
    expect(gallery).toContain("['sky', 'yellow', 'coral', 'mint', 'lilac']");
  });
});

describe('The gallery is a development page, not part of the app', () => {
  it('the app window has no gallery route', () => {
    const entry = read('src/renderer/windows/main/index.tsx');
    expect(entry).not.toMatch(/gallery/i);
  });

  it('is not an input of the built app, and has a command of its own', () => {
    const config = read('renderer.vite.config.ts');
    expect(config).not.toMatch(/gallery/i);
    expect(JSON.parse(read('package.json')).scripts.gallery).toContain('/gallery/index.html');
    expect(fs.existsSync(path.join(root, 'src/renderer/gallery/index.html'))).toBe(true);
  });

  it('is imported by nothing but its own page', () => {
    const importers: string[] = [];
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry.name) && /from '[^']*components\/gallery[^']*'/.test(fs.readFileSync(full, 'utf8'))) {
          importers.push(path.relative(root, full).replace(/\\/g, '/'));
        }
      }
    };
    walk(path.join(root, 'src'));
    expect(importers.sort()).toEqual(['src/renderer/gallery/index.tsx', 'src/renderer/gallery/install-fake-api.ts']);
  });
});

describe('The stand-in for window.wrriter', () => {
  const api = createFakeApi() as any;

  it('answers the lists the components ask for with made-up data', async () => {
    expect((await api.vault.list({})).value.length).toBeGreaterThan(1);
    expect((await api.index.getTitleList({})).value.length).toBeGreaterThan(1);
    expect((await api.note.read({ path: 'Welcome.md' })).value.text).toContain('# Welcome to the gallery');
  });

  it('answers anything else with "done, nothing", and subscriptions give back a way to stop', async () => {
    expect(await api.folder.create({ name: 'x' })).toEqual({ ok: true, value: undefined });
    const stop = api.index.onProgress(() => {});
    expect(typeof stop).toBe('function');
    expect(api.getPathForFile({})).toBe('');
  });
});
