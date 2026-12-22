import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { launchApp, cleanUp, type TestApp, type LaunchOptions } from './app';

/**
 * Failed moves (bug 39), files dropped on an empty list (bug 44), find (bug 46) and "Open with
 * Wrriter" (bug 50) in the real app. The numbers are those of the bug scan report.
 */

let t: TestApp | undefined;
let extra: string[] = [];

test.afterEach(async () => {
  if (t) {
    await t.close().catch(() => {});
    cleanUp(t);
    t = undefined;
  }
  for (const dir of extra) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  extra = [];
});

async function start(options: LaunchOptions): Promise<Page> {
  t = await launchApp(options);
  return t.page;
}

const at = (rel: string) => path.join(t!.vaultDir, rel);
const editor = (page: Page) => page.locator('.wrriter-prosemirror');
const row = (page: Page, note: string) => page.locator(`.row[data-note-path="${note}"]`);
const folderRow = (page: Page, name: string) =>
  page.locator('.fr').filter({ has: page.locator('.nm', { hasText: new RegExp(`^${name}$`) }) });
const tabs = (page: Page) => page.locator('.tstr-title').allTextContents();
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-e2e-outside-'));
  extra.push(dir);
  return dir;
};

// ---------------------------------------------------------------- 39: failed moves

test('39: a folder move or note drag that fails says why', async () => {
  const page = await start({ notes: { 'X/one.md': '# one\n', 'A/X/two.md': '# two\n' } });
  await folderRow(page, 'X').first().dragTo(folderRow(page, 'A'));
  await expect(page.getByText(/Could not move "X": .*already exists/)).toBeVisible();
  expect(fs.existsSync(at('X/one.md'))).toBe(true);

  // A note that is gone by the time it is dropped
  await folderRow(page, 'A').evaluate((target) => {
    const data = new DataTransfer();
    data.setData('application/x-wrriter-note', JSON.stringify({ path: 'gone.md' }));
    target.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }));
  });
  await expect(page.getByText(/Could not move "gone": /)).toBeVisible();
});

// ---------------------------------------------------------------- 44: empty list

test('44: a file dropped on an empty folder list is imported there', async () => {
  const page = await start({ folders: ['Empty'], notes: { 'a.md': '# a\n' } });
  const source = path.join(tempDir(), 'dropped.md');
  fs.writeFileSync(source, '# dropped\n');
  await folderRow(page, 'Empty').click();
  const emptyText = page.getByText('No notes yet.');
  await expect(emptyText).toBeVisible();

  // A File with a real path, as one dragged from File Explorer has
  await page.evaluate(() => {
    const input = document.createElement('input');
    input.type = 'file';
    input.id = '__e2e_files';
    input.style.display = 'none';
    document.body.appendChild(input);
  });
  await page.setInputFiles('#__e2e_files', [source]);
  const accepted = await emptyText.evaluate((target) => {
    const data = new DataTransfer();
    data.items.add((document.getElementById('__e2e_files') as HTMLInputElement).files![0]!);
    const init = { bubbles: true, cancelable: true, dataTransfer: data };
    const over = new DragEvent('dragover', init);
    target.dispatchEvent(over);
    target.dispatchEvent(new DragEvent('drop', init));
    // Without this the real drag shows "not allowed" and no drop follows
    return over.defaultPrevented;
  });

  expect(accepted).toBe(true);
  await expect.poll(() => fs.existsSync(at('Empty/dropped.md'))).toBe(true);
  await expect(row(page, 'Empty/dropped.md')).toBeVisible();
});

// ---------------------------------------------------------------- 46: find

test('46: whole words with accents are found, and money is not math', async () => {
  const page = await start({ notes: { 'n.md': '# n\n\nrésumé über café cafés\n\ncost $5 and $10 total\n' } });
  await row(page, 'n.md').click();
  await editor(page).getByText('cost').click();
  await page.keyboard.press('Control+h');
  await page.getByTitle('Whole word').click();
  const find = page.getByPlaceholder('Find');
  for (const word of ['résumé', 'über', 'café']) {
    await find.fill(word);
    await expect(page.getByText('1 of 1')).toBeVisible();
  }

  await find.fill('and');
  await expect(page.getByText('1 of 1')).toBeVisible();
  await page.getByPlaceholder('Replace').fill('plus');
  await page.getByTitle('Replace all in one undo step').click();
  await expect.poll(() => fs.readFileSync(at('n.md'), 'utf8')).toContain('cost $5 plus $10 total');
});

// ---------------------------------------------------------------- 50: Open with Wrriter

/** Starts Wrriter again with a file, as File Explorer does while it is running */
function openWith(file: string): void {
  const root = path.resolve(__dirname, '../..');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const electron = require('electron') as unknown as string;
  spawnSync(electron, [root, file, `--user-data-dir=${t!.dataDir}`], {
    cwd: root,
    env: { ...process.env, NODE_ENV: 'production' },
    timeout: 30_000
  });
}

const NOTES = { 'a.md': '# a\n\nfirst\n', 'Work/b.md': '# b\n\nsecond\n' };

test('50: a note opened with Wrriter at start is shown in a tab of its own', async () => {
  let page = await start({ notes: NOTES });
  await row(page, 'a.md').click();
  await expect(editor(page)).toContainText('first');
  await page.waitForTimeout(1500);
  const reuse = { vaultDir: t!.vaultDir, dataDir: t!.dataDir };
  await t!.close();

  t = await launchApp({ reuse, args: [path.join(reuse.vaultDir, 'Work', 'b.md')] });
  page = t.page;
  await expect(editor(page)).toContainText('second');
  await expect.poll(() => tabs(page)).toEqual(['a', 'b']);
});

test('50: a file outside the vault opened at start is a temporary tab, saved back and not remembered', async () => {
  let page = await start({ notes: NOTES });
  await row(page, 'a.md').click();
  await expect(editor(page)).toContainText('first');
  await page.waitForTimeout(1500);
  const reuse = { vaultDir: t!.vaultDir, dataDir: t!.dataDir };
  await t!.close();

  const loose = path.join(tempDir(), 'loose.md');
  fs.writeFileSync(loose, '# loose\n\nstays here\n');
  t = await launchApp({ reuse, args: [loose] });
  page = t.page;
  await expect(editor(page)).toContainText('stays here');
  await expect.poll(() => tabs(page)).toEqual(['a', 'loose']);
  await editor(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' and was edited');
  await expect.poll(() => fs.readFileSync(loose, 'utf8'), { timeout: 10_000 }).toContain('stays here and was edited');
  expect(fs.existsSync(path.join(reuse.vaultDir, 'loose.md'))).toBe(false);
  await page.waitForTimeout(1500);
  await t.close();

  // Temporary: the next start shows the vault's own tabs only
  t = await launchApp({ reuse });
  await expect.poll(() => tabs(t!.page)).toEqual(['a']);
});

test('50: while running, a note, a file outside the vault and a note of another vault', async () => {
  let page = await start({ notes: NOTES });
  const second = tempDir();
  const secondId = crypto.randomUUID();
  fs.mkdirSync(path.join(second, '.wrriter'), { recursive: true });
  fs.writeFileSync(path.join(second, '.wrriter', 'vault.json'), JSON.stringify({ version: 1, vaultId: secondId }));
  fs.writeFileSync(path.join(second, 'far.md'), '# far\n\nelsewhere\n');
  const reuse = { vaultDir: t!.vaultDir, dataDir: t!.dataDir };
  await t!.close();
  const listFile = path.join(reuse.dataDir, 'vaults.json');
  const list = JSON.parse(fs.readFileSync(listFile, 'utf8'));
  list.vaults.push({ id: secondId, name: 'Second', path: second, createdAt: 1, lastOpenedAt: 1 });
  fs.writeFileSync(listFile, JSON.stringify(list));
  t = await launchApp({ reuse });
  page = t.page;

  await row(page, 'a.md').click();
  await expect(editor(page)).toContainText('first');

  openWith(at('Work/b.md'));
  await expect(editor(page)).toContainText('second');
  await expect.poll(() => tabs(page)).toEqual(['a', 'b']);

  // A file outside every vault: a temporary tab, saved back to where it is, never copied into the vault
  const loose = path.join(tempDir(), 'loose.md');
  fs.writeFileSync(loose, '# loose\n\nstays here\n');
  openWith(loose);
  await expect(editor(page)).toContainText('stays here');
  await expect.poll(() => tabs(page)).toEqual(['a', 'b', 'loose']);
  expect(fs.existsSync(at('loose.md'))).toBe(false);
  await editor(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' and was edited');
  await expect.poll(() => fs.readFileSync(loose, 'utf8'), { timeout: 10_000 }).toContain('stays here and was edited');
  expect(fs.existsSync(at('loose.md'))).toBe(false);
  expect(path.basename(loose)).toBe('loose.md');

  openWith(path.join(second, 'far.md'));
  await expect(editor(page)).toContainText('elsewhere');
  await expect(row(page, 'far.md')).toBeVisible();
});

test('50: a note opened while Wrriter sits in the tray opens a window with it', async () => {
  await start({ notes: NOTES, settings: { keepRunningInBackground: true } });
  await row(t!.page, 'a.md').click();
  await expect(editor(t!.page)).toContainText('first');
  const closed = t!.page.waitForEvent('close');
  await t!.app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()
      .find((win) => win.isVisible())!
      .close();
  });
  await closed;
  await new Promise((resolve) => setTimeout(resolve, 1500));

  const opened = t!.app.waitForEvent('window', {
    predicate: async (win) => (await win.locator('.wr').count().catch(() => 0)) > 0 || win.url().includes('main')
  });
  openWith(at('Work/b.md'));
  const page = await opened;
  await expect(editor(page)).toContainText('second');
  await expect.poll(() => tabs(page)).toEqual(['a', 'b']);
});
