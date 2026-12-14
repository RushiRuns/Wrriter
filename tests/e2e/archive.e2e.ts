import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { launchApp, cleanUp, type TestApp } from './app';

let t: TestApp;

test.afterEach(async () => {
  await t?.close();
  if (t) cleanUp(t);
});

const read = (rel: string): string => {
  const file = path.join(t.vaultDir, rel);
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
};

test('Archive moves the open note with the last typing in it, fixes its links, and the tile lists it', async () => {
  t = await launchApp({ notes: { 'Old.md': '# Old\r\n\r\nbody\r\n', 'Other.md': '# Other\n\nsee [it](Old.md)\n' } });
  const { page } = t;
  await page.locator('.row', { hasText: 'Old' }).first().click();
  await page.locator('.wrriter-prosemirror p', { hasText: 'body' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' typed');

  // At once, before the pause that saves
  await page.getByRole('button', { name: 'Note options' }).click();
  await page.getByRole('menuitem', { name: 'Archive' }).click();

  // The first save also adds the created date, as for any note
  await expect.poll(() => read('Archive/Old.md')).toMatch(/# Old\r\n\r\nbody typed\r\n$/);
  await expect.poll(() => fs.existsSync(path.join(t.vaultDir, 'Old.md'))).toBe(false);
  await expect.poll(() => read('Other.md')).toBe('# Other\n\nsee [it](Archive/Old.md)\n');
  // Nothing saves to the old place afterwards
  await page.waitForTimeout(2_000);
  expect(fs.existsSync(path.join(t.vaultDir, 'Old.md'))).toBe(false);

  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(page.locator('.row')).toHaveCount(1);
  await expect(page.locator('.row')).toContainText('Old');

  await page.getByRole('button', { name: 'Note options' }).click();
  await expect(page.getByRole('menuitem', { name: 'Delete note' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Archive' })).toHaveCount(0);
});

test('an existing "archive" folder is used as it is, and the right-click menu archives too', async () => {
  t = await launchApp({ notes: { 'Note.md': '# Note\n', 'archive/Kept.md': '# Kept\n' } });
  const { page } = t;
  await page.locator('.row', { hasText: 'Note' }).first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Archive' }).click();
  await expect.poll(() => fs.readdirSync(path.join(t.vaultDir, 'archive')).sort()).toEqual(['Kept.md', 'Note.md']);
  expect(fs.readdirSync(t.vaultDir).filter((n) => n.toLowerCase() === 'archive')).toEqual(['archive']);

  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(page.locator('.row')).toHaveCount(2);
});

test('Move to folder is in the editor menu, and the Archive tile is empty before anything is archived', async () => {
  t = await launchApp({ notes: { 'Note.md': '# Note\n' }, folders: ['Work'] });
  const { page } = t;
  await page.getByRole('button', { name: 'Archive', exact: true }).click();
  await expect(page.locator('.row')).toHaveCount(0);
  expect(fs.existsSync(path.join(t.vaultDir, 'Archive'))).toBe(false);

  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await page.locator('.row', { hasText: 'Note' }).first().click();
  await page.getByRole('button', { name: 'Note options' }).click();
  await page.getByRole('menuitem', { name: 'Move to folder' }).click();
  await expect(page.getByRole('dialog')).toContainText('Work');
});
