import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { AppDataStore, DEFAULT_WINDOW_STATE, FILE_FORMAT_VERSION, migrateData } from '../../src/main/store/app-data-store';
import { SafeWriter } from '../../src/main/services/safe-writer';
import { VaultReader, PREVIEW_BYTES } from '../../src/main/services/vault-reader';
import { VaultService, checkVaultMarkersOnDisk } from '../../src/main/services/vault-service';
import {
  getFileNameValidationError,
  getFolderNameValidationError,
  getPathLengthError,
  isValidFileName,
  isValidFolderName,
  WINDOWS_MAX_PATH_TRADITIONAL
} from '../../src/shared/domain/names';
import { DEFAULT_WINDOW_SIZE, MIN_WINDOW_SIZE, SIDEBAR_WIDTH_LIMITS, LIST_WIDTH_LIMITS } from '../../src/shared/domain/layout';
import { applyMotionSetting, DURATION_BASE } from '../../src/renderer/motion';
import { collapseElement, fadeInElement } from '../../src/renderer/motion/list-motion';

/**
 * Regression tests for "Smaller M1 gaps" (issue 54): list reading, the data folder's files, names,
 * startup, nested vaults, motion, and the recorded limits.
 */

const read = (rel: string) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

let tmp: string;
beforeEach(async () => {
  tmp = path.join(os.tmpdir(), `wrriter-m1-gaps-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  await fs.promises.mkdir(tmp, { recursive: true });
});
afterEach(async () => {
  await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
});

describe('VaultReader.listNotes', () => {
  it('reads only the start of a note for its preview, so a 5 MB note is not read whole', async () => {
    const early = '# Early\n![a](a.png)\n';
    const late = '# Late\n' + 'x'.repeat(PREVIEW_BYTES * 2) + '\n![b](b.png)\n';
    await fs.promises.writeFile(path.join(tmp, 'Early.md'), early);
    await fs.promises.writeFile(path.join(tmp, 'Late.md'), late);

    const res = await new VaultReader().listNotes(tmp);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const byTitle = Object.fromEntries(res.value.map((n) => [n.title, n]));
    expect(byTitle['Early']?.hasImage).toBe(true);
    // The image sits beyond the part that is read
    expect(byTitle['Late']?.hasImage).toBeFalsy();
  });

  it('opens no note at all when previews are off, and keeps the newest when limited', async () => {
    for (let i = 0; i < 5; i++) {
      const file = path.join(tmp, `N${i}.md`);
      await fs.promises.writeFile(file, `# N${i}\nbody ${i}`);
      const t = new Date(Date.now() - (5 - i) * 10_000);
      await fs.promises.utimes(file, t, t);
    }
    const reader = new VaultReader();
    const noPreview = await reader.listNotes(tmp, { previews: false });
    expect(noPreview.ok && noPreview.value.every((n) => n.preview === '')).toBe(true);

    const limited = await reader.listNotes(tmp, { limit: 2 });
    expect(limited.ok && limited.value.map((n) => n.title)).toEqual(['N4', 'N3']);
  });

  it('gives an error, not an empty list, when the vault cannot be read', async () => {
    const res = await new VaultReader().listNotes(path.join(tmp, 'does-not-exist'));
    expect(res.ok).toBe(false);
  });
});

describe('AppDataStore: versions, damaged files, log', () => {
  const makeStore = () => new AppDataStore(tmp, new SafeWriter());

  it('writes a version into the first-paint file and still reads one written without it', async () => {
    const store = makeStore();
    const state = { openTabs: ['A.md'], activeTabPath: 'A.md', firstPageNotes: [] };
    await store.saveFirstPaintState('v1', state as any);
    const saved = JSON.parse(await fs.promises.readFile(path.join(tmp, 'first-paint', 'v1.json'), 'utf8'));
    expect(saved.version).toBe(FILE_FORMAT_VERSION);
    expect(await store.getFirstPaintState('v1')).toEqual(state);

    // An older file has no version: it is version 1 and is read
    await fs.promises.writeFile(path.join(tmp, 'first-paint', 'v2.json'), JSON.stringify(state));
    expect(await store.getFirstPaintState('v2')).toEqual(state);
  });

  it('keeps a copy of a damaged vaults.json, logs it, and starts empty', async () => {
    const store = makeStore();
    await fs.promises.writeFile(path.join(tmp, 'vaults.json'), '{ this is not json');

    expect(await store.getVaults()).toEqual([]);
    // Read again and again, it is still one copy and one line in the log
    await store.getVaults();
    await store.getVaults();

    const copies = (await fs.promises.readdir(tmp)).filter((f) => f.startsWith('vaults.json.corrupt-'));
    expect(copies).toHaveLength(1);
    expect(await fs.promises.readFile(path.join(tmp, copies[0]!), 'utf8')).toBe('{ this is not json');
    const log = await fs.promises.readFile(path.join(tmp, 'logs', 'app.log'), 'utf8');
    expect(log).toContain('vaults.json');
    expect(log).toContain('not valid JSON');
    expect(log.trim().split('\n')).toHaveLength(1);

    // The next save writes a new file; the copy is still there
    await store.saveVaults([{ id: 'x', name: 'X', path: tmp, createdAt: 1, lastOpenedAt: 1 }]);
    expect((await fs.promises.readdir(tmp)).some((f) => f.startsWith('vaults.json.corrupt-'))).toBe(true);
  });

  it('starts with the default settings when settings.json is damaged', async () => {
    const store = makeStore();
    await fs.promises.writeFile(path.join(tmp, 'settings.json'), '[]');
    const settings = await store.getSettings();
    expect(settings).toBeDefined();
    expect((await fs.promises.readdir(tmp)).some((f) => f.startsWith('settings.json.corrupt-'))).toBe(true);
  });

  it('never overwrites a file saved by a newer version', async () => {
    const store = makeStore();
    const newer = JSON.stringify({ version: FILE_FORMAT_VERSION + 1, vaults: [{ id: 'future' }] });
    await fs.promises.writeFile(path.join(tmp, 'vaults.json'), newer);

    const res = await store.saveVaults([]);
    expect(res.ok).toBe(false);
    expect(await fs.promises.readFile(path.join(tmp, 'vaults.json'), 'utf8')).toBe(newer);
  });

  it('migrates old data one version at a time', () => {
    const steps = {
      demo: [
        (d: Record<string, unknown>) => ({ ...d, a: 1 }),
        (d: Record<string, unknown>) => ({ ...d, b: (d['a'] as number) + 1 })
      ]
    };
    expect(migrateData('demo', {}, 1, 3, steps)).toEqual({ a: 1, b: 2 });
    expect(migrateData('demo', { a: 5 }, 2, 3, steps)).toEqual({ a: 5, b: 6 });
    expect(migrateData('demo', { z: 1 }, 3, 3, steps)).toEqual({ z: 1 });
  });
});

describe('Names and paths', () => {
  it('uses the path limit of 260 that Windows has', () => {
    const base = 'C:\\' + 'a'.repeat(WINDOWS_MAX_PATH_TRADITIONAL);
    expect(getPathLengthError(base.slice(0, 259))).toBeNull();
    expect(getPathLengthError(base.slice(0, 260))).toMatch(/259/);
  });

  it('allows a folder name longer than the 100 characters of a note name', () => {
    const long = 'f'.repeat(150);
    expect(isValidFolderName(long)).toBe(true);
    expect(getFolderNameValidationError(long)).toBeNull();
    expect(isValidFileName(long)).toBe(false);
    expect(getFileNameValidationError(long)).not.toBeNull();
  });

  it('rejects control characters in note and folder names', () => {
    for (const bad of ['a\u0000b', 'a\u0007b', 'a\tb', 'a\u001fb']) {
      expect(isValidFileName(bad)).toBe(false);
      expect(isValidFolderName(bad)).toBe(false);
    }
  });
});

describe('Nested vaults are judged by the folders, not only by the list', () => {
  const mark = async (dir: string) => {
    await fs.promises.mkdir(path.join(dir, '.wrriter'), { recursive: true });
    await fs.promises.writeFile(path.join(dir, '.wrriter', 'vault.json'), JSON.stringify({ version: 1, vaultId: 'x' }));
  };

  it('refuses a folder inside a vault that is not in vaults.json', async () => {
    const outer = path.join(tmp, 'Outer');
    const inner = path.join(outer, 'Sub', 'Inner');
    await fs.promises.mkdir(inner, { recursive: true });
    await mark(outer);
    const res = await checkVaultMarkersOnDisk(inner);
    expect(res.ok).toBe(false);
  });

  it('refuses a folder that holds a vault below it', async () => {
    const parent = path.join(tmp, 'Parent');
    const child = path.join(parent, 'Deep', 'Child');
    await fs.promises.mkdir(child, { recursive: true });
    await mark(child);
    const res = await checkVaultMarkersOnDisk(parent);
    expect(res.ok).toBe(false);
  });

  it('accepts a vault opened again and a folder with no vault around it', async () => {
    const vault = path.join(tmp, 'Vault');
    await fs.promises.mkdir(vault, { recursive: true });
    await mark(vault);
    expect((await checkVaultMarkersOnDisk(vault)).ok).toBe(true);
    const plain = path.join(tmp, 'Plain');
    await fs.promises.mkdir(plain, { recursive: true });
    expect((await checkVaultMarkersOnDisk(plain)).ok).toBe(true);
  });

  it('is applied when a vault is opened', async () => {
    const appData = path.join(tmp, 'appdata');
    await fs.promises.mkdir(appData, { recursive: true });
    const writer = new SafeWriter();
    const service = new VaultService({
      appDataStore: new AppDataStore(appData, writer),
      safeWriter: writer,
      suggestedDocsDir: path.join(tmp, 'Docs')
    });
    const outer = path.join(tmp, 'Outer');
    const inner = path.join(outer, 'Inner');
    await fs.promises.mkdir(inner, { recursive: true });
    await mark(outer);
    const res = await service.openVault({ path: inner });
    expect(res.ok).toBe(false);
  });

  it('builds Documents\\Wrriter from the Documents folder Windows reports, not from the home folder', () => {
    const index = read('src/main/index.ts');
    expect(index).toMatch(/suggestedDocsDir:\s*app\.getPath\('documents'\)/);
  });
});

describe('Startup does little before the window exists', () => {
  it('reads only the settings and the window state before creating the window', () => {
    const src = read('src/main/services/window-service.ts');
    const body = src.slice(src.indexOf('async createMainWindow'));
    const beforeWindow = body.slice(0, body.indexOf('createSecureWindow('));
    expect(beforeWindow).not.toMatch(/vaultService\.initialize/);
    expect(beforeWindow).not.toMatch(/getVaults\(/);
    expect(beforeWindow).not.toMatch(/getFirstPaintState\(/);
    expect(src).toMatch(/loadActiveVaultState\(\)/);
  });

  it('does not use the synchronous existsSync while choosing the active vault', () => {
    const src = read('src/main/services/vault-service.ts');
    const start = src.indexOf('async initialize()');
    expect(src.slice(start, src.indexOf('getActiveVaultId(): string', start))).not.toMatch(/existsSync/);
  });
});

describe('Recorded pane limits and window size', () => {
  it('keeps the approved numbers in one place', () => {
    expect(DEFAULT_WINDOW_SIZE).toEqual({ width: 1440, height: 900 });
    expect(MIN_WINDOW_SIZE).toEqual({ width: 800, height: 600 });
    expect([SIDEBAR_WIDTH_LIMITS.min, SIDEBAR_WIDTH_LIMITS.max]).toEqual([180, 400]);
    expect([LIST_WIDTH_LIMITS.min, LIST_WIDTH_LIMITS.max]).toEqual([240, 500]);
    expect(DEFAULT_WINDOW_STATE.width).toBe(1440);
    expect(DEFAULT_WINDOW_STATE.height).toBe(900);
  });

  it('is what the window, the window service and the panes use', () => {
    expect(read('src/main/services/window-service.ts')).toContain('MIN_WINDOW_SIZE');
    expect(read('src/main/windows/window-factory.ts')).toContain('layout');
    expect(read('src/renderer/windows/main/MainWindow.tsx')).toContain('SIDEBAR_WIDTH_LIMITS');
  });
});

describe('Motion of the note list and the folders', () => {
  const fakeElement = () => {
    const calls: Array<{ keyframes: any[]; options: any }> = [];
    const element: any = {
      style: {} as Record<string, string>,
      getBoundingClientRect: () => ({ height: 40, top: 0, left: 0 }),
      animate: (keyframes: any[], options: any) => {
        calls.push({ keyframes, options });
        return { finished: Promise.resolve() };
      }
    };
    return { element, calls };
  };

  afterEach(() => applyMotionSetting('follow-windows', null));

  it('collapses a deleted row to zero height and opacity at Base, then resolves', async () => {
    applyMotionSetting('full', null);
    const { element, calls } = fakeElement();
    await collapseElement(element);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.keyframes[0]).toMatchObject({ height: '40px', opacity: 1 });
    expect(calls[0]!.keyframes[1]).toMatchObject({ height: '0px', opacity: 0 });
    expect(calls[0]!.options.duration).toBe(DURATION_BASE);
  });

  it('fades the new list in at Base', () => {
    applyMotionSetting('full', null);
    const { element, calls } = fakeElement();
    fadeInElement(element);
    expect(calls[0]!.keyframes).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(calls[0]!.options.duration).toBe(DURATION_BASE);
  });

  it('does not animate at all under reduced motion', async () => {
    applyMotionSetting('reduced', null);
    const { element, calls } = fakeElement();
    await collapseElement(element);
    fadeInElement(element);
    expect(calls).toHaveLength(0);
  });

  it('wires the delete collapse, the list fade, the pin glide between lists and the folder opening', () => {
    const main = read('src/renderer/windows/main/MainWindow.tsx');
    // The row collapses while the note is deleted, and leaves the list once both are done
    expect(main).toMatch(/collapseElement\(row\)[\s\S]{0,400}await collapsed;[\s\S]{0,800}setNotes\(remaining\)/);
    expect(main).toMatch(/fadeInElement\(list\)/);
    expect(main).toMatch(/flipGlide\(row, pinGlide\.rect\)/);
    expect(read('src/renderer/components/NoteRow.tsx')).toContain('data-note-path={note.path}');
    expect(read('src/renderer/components/FolderTree.tsx')).toContain('className="ftree-children"');
    expect(read('src/renderer/styles/components.css')).toMatch(/\.ftree-children\s*\{[^}]*wr-folder-open/);
  });
});

describe('Governance docs match the code', () => {
  it('no longer say that no code exists or that nothing is measured', () => {
    expect(read('SCHEMA.md')).not.toContain('No code exists yet');
    expect(read('UTILITIES.md')).not.toContain('No code is written yet');
    expect(read('claude/Wrriter_V1_Phases_and_Tasks.md')).not.toContain('No code exists yet');
    expect(read('PERFORMANCE.md')).not.toContain('None has been measured yet');
  });

  it('records the approved pane limits and window size', () => {
    expect(read('ARCHITECTURE.md')).toMatch(/Pane limits \(approved by Krishna/);
    expect(read('CHANGELOG_INTERNAL.md')).toMatch(/APPROVED by Krishna: pane limits/);
  });

  it('has the mockup images in docs/', () => {
    const files = fs.readdirSync(path.join(__dirname, '..', '..', 'docs', 'mockups'));
    expect(files.filter((f) => f.endsWith('.png')).length).toBeGreaterThanOrEqual(15);
  });
});
