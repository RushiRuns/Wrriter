import { test, expect, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * Deleting a note that is open and was just typed in: it stays deleted (bug 12), and when the delete
 * does not work the tab and the text stay (bug 13). The notes go to the real Recycle Bin.
 */

let t: TestApp;
let lock: ChildProcess | null = null;
test.afterEach(async () => {
  lock?.kill();
  lock = null;
  await t.close();
  cleanUp(t);
});

const start = async (): Promise<Page> => {
  t = await launchApp({ notes: { 'Other.md': '# Other\n\nother\n', 'Note.md': '# Note\n\nstart\n' } });
  await t.page.locator('[data-note-path="Note.md"]').click();
  return t.page;
};

const file = () => path.join(t.vaultDir, 'Note.md');
const row = (page: Page) => page.locator('[data-note-path="Note.md"]');

// Keeps what was in each file at the moment it was sent to the Recycle Bin
const watchRecycleBin = () =>
  t.app.evaluate(({ shell }) => {
    const fsModule = (process as any).getBuiltinModule('node:fs');
    const real = shell.trashItem.bind(shell);
    (globalThis as any).trashed = [];
    shell.trashItem = (full: string) => {
      (globalThis as any).trashed.push(fsModule.readFileSync(full, 'utf8'));
      return real(full);
    };
  });
const trashed = () => t.app.evaluate(() => (globalThis as any).trashed as string[]);

// As another program does that has the file open and lets nobody write or remove it
const holdFile = (full: string) =>
  new Promise<ChildProcess>((resolve, reject) => {
    const child = spawn('powershell.exe', [
      '-NoProfile',
      '-Command',
      `$f=[IO.File]::Open('${full}','Open','Read','Read'); 'held'; Start-Sleep 60`
    ]);
    child.stdout.on('data', (data) => String(data).includes('held') && resolve(child));
    child.on('error', reject);
    child.on('exit', () => reject(new Error('the file could not be held')));
  });

async function typeAtEnd(page: Page, typed: string): Promise<void> {
  const line = page.locator('.wrriter-prosemirror p', { hasText: 'start' });
  await expect
    .poll(async () => {
      await line.click();
      await page.keyboard.press('End');
      return page.evaluate(() => getSelection()?.anchorNode?.textContent ?? '');
    })
    .toContain('start');
  await page.keyboard.type(typed);
}

async function deleteFromMenu(page: Page): Promise<void> {
  await row(page).click({ button: 'right' });
  await page.getByText('Delete note', { exact: true }).click();
}

test('12: a note deleted right after typing stays deleted, with the typing in the Recycle Bin', async () => {
  const page = await start();
  await watchRecycleBin();
  await typeAtEnd(page, ' typed just now');

  await deleteFromMenu(page);

  await expect(row(page)).toHaveCount(0);
  await page.waitForTimeout(2500); // past the autosave that was waiting
  expect(fs.existsSync(file())).toBe(false);
  expect((await trashed())[0]).toContain('start typed just now');
  await expect(page.getByText('moved or deleted outside Wrriter')).toHaveCount(0);
  // The editor takes typing again, on the note that is shown now
  const other = page.locator('.wrriter-prosemirror p', { hasText: 'other' });
  await other.click();
  await page.keyboard.press('End');
  await page.keyboard.type(' still works');
  await expect.poll(() => fs.readFileSync(path.join(t.vaultDir, 'Other.md'), 'utf8')).toContain('still works');
});

test('13: when the delete fails the note, its tab and the unsaved text stay', async () => {
  const page = await start();
  lock = await holdFile(file());
  await typeAtEnd(page, ' not saved yet');

  await deleteFromMenu(page);

  await expect(page.getByText('Could not delete "Note"')).toBeVisible({ timeout: 20_000 });
  await expect(row(page)).toBeVisible();
  expect((await row(page).boundingBox())!.height).toBeGreaterThan(20);
  await expect(page.locator('.wrriter-prosemirror')).toContainText('start not saved yet');
  expect(fs.existsSync(file())).toBe(true);

  // The other program lets go: the text is saved by the retry, and typing works
  lock.kill();
  lock = null;
  await expect(page.locator('.wrriter-prosemirror')).toHaveAttribute('contenteditable', 'true');
  await typeAtEnd(page, ' and more');
  await expect.poll(() => fs.readFileSync(file(), 'utf8'), { timeout: 40_000 }).toContain('not saved yet and more');
});

test('13: a pinned note that could not be deleted keeps its pin', async () => {
  const page = await start();
  await row(page).click({ button: 'right' });
  await page.getByText('Pin note', { exact: true }).click();
  const pins = () => {
    const meta = path.join(t.vaultDir, '.wrriter');
    // A save in progress has a temporary file there, gone before it can be read
    return fs.readdirSync(meta).filter((name) => !name.endsWith('.tmp')).map((name) => fs.readFileSync(path.join(meta, name), 'utf8')).join('');
  };
  await expect.poll(pins).toContain('Note.md');
  lock = await holdFile(file());

  await deleteFromMenu(page);

  await expect(page.getByText('Could not delete "Note"')).toBeVisible({ timeout: 20_000 });
  expect(pins()).toContain('Note.md');
});
