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
