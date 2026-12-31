import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/** Quitting and starting again comes back to the folder and the note last looked at */

let t: TestApp;
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

const notes = {
  'Root.md': '# Root\n\nat the top\n',
  'Work/Ideas/First.md': '# First\n\nfirst idea\n',
  'Work/Ideas/Second.md': '# Second\n\nsecond idea\n',
  'Work/Plan.md': '# Plan\n\nthe plan\n'
};

const editor = (page: Page) => page.locator('.wrriter-prosemirror');
const row = (page: Page, notePath: string) => page.locator(`[data-note-path="${notePath}"]`);
const folderRow = (page: Page, name: string) => page.locator('.fr', { hasText: name });

/** Quits, which saves what the app keeps, and starts again on the same folders */
async function restart(whileClosed?: (vaultDir: string) => void): Promise<Page> {
  const { vaultDir, dataDir } = t;
  await t.page.waitForTimeout(1500);
  await t.close();
  whileClosed?.(vaultDir);
  t = await launchApp({ reuse: { vaultDir, dataDir } });
  return t.page;
}

test('the folder and the note come back', async () => {
  t = await launchApp({ notes });
  let { page } = t;
  await folderRow(page, 'Work').locator('[aria-label="Expand folder"]').click();
  await folderRow(page, 'Ideas').click();
  await row(page, 'Work/Ideas/Second.md').click();
  await expect(editor(page).locator('h1')).toHaveText('Second');

  page = await restart();

  await expect(editor(page).locator('h1')).toHaveText('Second');
  await expect(page.locator('.fr.sel')).toContainText('Ideas');
  await expect(row(page, 'Work/Ideas/First.md')).toBeVisible();
  await expect(row(page, 'Root.md')).toHaveCount(0);
});

test('folders stay open or closed as they were left, also with the chosen one inside a closed one', async () => {
  t = await launchApp({ notes: { ...notes, 'Home/Garden/Seeds.md': '# Seeds\n\nbeans\n' } });
  let { page } = t;
  const toggle = (name: string, what: 'Expand' | 'Collapse') => folderRow(page, name).locator(`[aria-label="${what} folder"]`);
  await toggle('Home', 'Expand').click();
  await toggle('Work', 'Expand').click();
  await folderRow(page, 'Ideas').click();
  // Closed again, with the chosen folder inside it
  await toggle('Work', 'Collapse').click();

  page = await restart();

  await expect(folderRow(page, 'Garden')).toBeVisible();
  await expect(toggle('Work', 'Expand')).toBeVisible();
  await expect(folderRow(page, 'Ideas')).toHaveCount(0);
  await expect(row(page, 'Work/Ideas/First.md')).toBeVisible();

  // Closing the other one is remembered as well
  await toggle('Home', 'Collapse').click();
  page = await restart();
  await expect(folderRow(page, 'Notes')).toBeVisible();
  await expect(toggle('Home', 'Expand')).toBeVisible();
  await expect(folderRow(page, 'Garden')).toHaveCount(0);
});

test('a folder deleted while Wrriter was closed is not reopened', async () => {
  t = await launchApp({ notes });
  let { page } = t;
  await folderRow(page, 'Work').click();
  await row(page, 'Work/Plan.md').click();
  await expect(editor(page).locator('h1')).toHaveText('Plan');

  page = await restart((vaultDir) => fs.rmSync(path.join(vaultDir, 'Work'), { recursive: true }));

  await expect(row(page, 'Root.md')).toBeVisible();
  await expect(page.locator('.fr.sel')).toContainText('Notes');
});

test('the first page of the list is saved, and a note deleted while closed does not stay in it', async () => {
  t = await launchApp({ notes });
  let { page } = t;
  await row(page, 'Root.md').click();
  await expect(editor(page).locator('h1')).toHaveText('Root');
  const { dataDir } = t;
  let saved = '';

  page = await restart((vaultDir) => {
    const file = (fs.readdirSync(dataDir, { recursive: true }) as string[]).find((n) => /first-paint[\\/].+\.json$/.test(n));
    saved = file ? fs.readFileSync(path.join(dataDir, file), 'utf8') : '';
    fs.rmSync(path.join(vaultDir, 'Root.md'));
  });

  expect(saved).toContain('"firstPageView"');
  expect(saved).toContain('Root.md');
  await expect(row(page, 'Work/Plan.md')).toBeVisible();
  await expect(row(page, 'Root.md')).toHaveCount(0);
});
