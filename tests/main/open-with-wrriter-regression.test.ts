import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { markdownFileIn, vaultContaining, openFileFromWindows } from '../../src/main/app/open-file';

/**
 * Bug 50: "Open with Wrriter" in File Explorer only showed the app; the file named on the command
 * line was ignored, at startup and while Wrriter was running.
 */

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-open-with-'));
const vault = { id: 'v1', path: path.join(root, 'Notes') };
const other = { id: 'v2', path: path.join(root, 'Notes 2') };
const inVault = path.join(vault.path, 'Work', 'plan.md');
const outside = path.join(root, 'loose.md');

beforeAll(() => {
  fs.mkdirSync(path.dirname(inVault), { recursive: true });
  fs.mkdirSync(other.path, { recursive: true });
  fs.writeFileSync(inVault, '# plan\n');
  fs.writeFileSync(outside, '# loose\n');
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('The file named on the command line', () => {
  it.each([
    ['what the installer registers', ['Wrriter.exe', inVault], inVault],
    ['a development start', ['electron.exe', 'C:\\Dev\\App', '--user-data-dir=x', inVault], inVault],
    ['the flags a second launch adds', ['Wrriter.exe', '--allow-file-access-from-files', inVault], inVault],
    ['a path from the folder it was started in', ['Wrriter.exe', 'Work\\plan.md'], inVault],
    ['an upper case ending', ['Wrriter.exe', 'Work\\PLAN.MD'], path.join(vault.path, 'Work', 'PLAN.MD')]
  ])('is found in %s', (_name, argv, expected) => {
    expect(markdownFileIn(argv, vault.path)).toBe(expected);
  });

  it.each([
    [['Wrriter.exe']],
    [['Wrriter.exe', '--quick-note']],
    [['Wrriter.exe', 'picture.png']],
    [['C:\\somewhere\\odd.md']]
  ])('is not made up from %j', (argv) => {
    expect(markdownFileIn(argv, vault.path)).toBeNull();
  });
});

describe('Which vault a file is in', () => {
  it('gives the vault and the path inside it, however the path is cased', () => {
    expect(vaultContaining(inVault, [other, vault])).toEqual({ vault, relPath: 'Work/plan.md' });
    expect(vaultContaining(inVault.toUpperCase(), [vault])?.vault).toBe(vault);
  });

  it('does not take a folder with a similar name for the vault', () => {
    expect(vaultContaining(path.join(other.path, 'a.md'), [vault])).toBeNull();
    expect(vaultContaining(outside, [vault, other])).toBeNull();
  });
});

describe('Opening it', () => {
  const deps = (shown = true) => ({
    getVaults: async () => [vault, other],
    openMainWindow: vi.fn(async () => undefined),
    showNote: vi.fn(async () => ({ ok: shown })),
    showOutside: vi.fn(async (_file: string) => ({ ok: shown })),
    notice: vi.fn(async (_message: string) => undefined)
  });

  it('shows a note of a vault', async () => {
    const d = deps();
    await openFileFromWindows(inVault, d);
    expect(d.showNote).toHaveBeenCalledWith(vault, 'Work/plan.md');
    expect(d.notice).not.toHaveBeenCalled();
  });

  it('shows a file outside every vault as a temporary tab, and leaves it as it was', async () => {
    const d = deps();
    await openFileFromWindows(outside, d);
    expect(d.showNote).not.toHaveBeenCalled();
    expect(d.showOutside).toHaveBeenCalledWith(outside);
    expect(d.notice).not.toHaveBeenCalled();
    expect(fs.readFileSync(outside, 'utf8')).toBe('# loose\n');
  });

  it('says so when a file outside every vault cannot be shown', async () => {
    const d = deps(false);
    await openFileFromWindows(outside, d);
    expect(d.notice.mock.calls[0]![0]).toMatch(/"loose\.md" could not be opened/);
  });

  it('says so when the vault cannot be shown, or the file is gone', async () => {
    const unavailable = deps(false);
    await openFileFromWindows(inVault, unavailable);
    expect(unavailable.notice.mock.calls[0]![0]).toMatch(/could not be opened/);

    const gone = deps();
    await openFileFromWindows(path.join(vault.path, 'gone.md'), gone);
    expect(gone.notice.mock.calls[0]![0]).toMatch(/was not found/);
    expect(gone.showOutside).not.toHaveBeenCalled();
  });
});
