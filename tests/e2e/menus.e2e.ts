import { test, expect, type Locator } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * The menus in the real app. These are the checks the unit tests cannot make: that a menu opens when
 * its button is clicked, and that a flyout is really seen beside its row (a flyout can be "visible"
 * to the page and still be cut off by the row it hangs from).
 */

let t: TestApp;

test.beforeEach(async () => {
  t = await launchApp({
    folders: ['Projects', 'Ideas'],
    notes: {
      'First.md': '# First\n\nHello there.\n',
      'Second.md': '# Second\n\nMore text.\n'
    }
  });
});
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

/** True when the last row of the menu is what a click on it would hit, so nothing clips or covers it */
async function lastRowIsOnTop(menu: Locator): Promise<boolean> {
  return menu.evaluate((el) => {
    const rows = el.querySelectorAll('[role="menuitem"]');
    const row = rows[rows.length - 1] as HTMLElement;
    const r = row.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && row.contains(hit);
  });
}

test('the three-dot menu in the editor pane opens', async () => {
  const { page } = t;
  await page.locator('.row').first().click();
  await page.getByLabel('Note options').click();
  await expect(page.getByRole('menu', { name: 'Editor note options' })).toBeVisible();
});

test('the editor menu closes on Escape and when another menu opens', async () => {
  const { page } = t;
  await page.locator('.row').first().click();
  await page.getByLabel('Note options').click();
  const editorMenu = page.getByRole('menu', { name: 'Editor note options' });
  await expect(editorMenu).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(editorMenu).toBeHidden();

  await page.getByLabel('Note options').click();
  await expect(editorMenu).toBeVisible();
  await page.getByTitle('More options').first().click(); // the notes pane menu
  await expect(editorMenu).toBeHidden();
});

test('Move to folder in the note context menu opens a flyout that is seen, also when it is clicked', async () => {
  const { page } = t;
  await page.locator('.row').first().click({ button: 'right' });
  const item = page.getByRole('menuitem', { name: 'Move to folder' });
  await expect(item).toBeVisible();

  await item.hover();

  const flyout = page.getByRole('menu', { name: 'Move to folder' });
  await expect(flyout).toBeVisible();
  expect(await lastRowIsOnTop(flyout)).toBe(true);
  await item.click(); // a click must not close it
  await expect(flyout).toBeVisible();
  await expect(flyout.getByRole('menuitem', { name: 'Projects' })).toBeVisible();
  await expect(flyout.getByRole('menuitem', { name: 'Ideas' })).toBeVisible();
});

test('Move to folder in the note context menu moves the note when a folder is chosen', async () => {
  const { page } = t;
  await page.locator('.row', { hasText: 'First' }).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Move to folder' }).hover();
  await page.getByRole('menu', { name: 'Move to folder' }).getByRole('menuitem', { name: 'Projects' }).click();

  await expect.poll(() => fs.existsSync(path.join(t.vaultDir, 'Projects', 'First.md'))).toBe(true);
});

test('Move folder in the folder context menu opens a flyout that is seen, also when it is clicked', async () => {
  const { page } = t;
  await page.locator('.fr').filter({ hasText: 'Projects' }).first().click({ button: 'right' });
  const item = page.getByRole('menuitem', { name: 'Move folder' });
  await expect(item).toBeVisible();

  await item.hover();
  const flyout = page.getByRole('menu', { name: 'Move folder' });
  await expect(flyout).toBeVisible();
  expect(await lastRowIsOnTop(flyout)).toBe(true);

  await item.click(); // a click must not close it
  await expect(flyout).toBeVisible();
});

test('Sort by in the notes pane menu is a flyout, not rows inside the menu', async () => {
  const { page } = t;
  await page.getByTitle('More options').first().click();
  const menu = page.getByRole('menu').filter({ hasText: 'Show previews' });
  await expect(menu).toBeVisible();
  // Nothing of the sort choices is inside the menu until the row is hovered
  await expect(page.getByRole('menuitem', { name: 'Date modified' })).toHaveCount(0);

  await menu.getByRole('menuitem', { name: /Sort by/ }).hover();

  const flyout = page.getByRole('menu', { name: 'Sort by' });
  await expect(flyout).toBeVisible();
  await expect(flyout.getByRole('menuitem')).toHaveCount(3);
  expect(await lastRowIsOnTop(flyout)).toBe(true);

  await flyout.getByRole('menuitem', { name: 'Title' }).click();
  await expect(menu).toBeHidden();
});
