import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/** Enter or Tab on a line starting with "/" must not delete it (bug 8), and the menu still works */

let t: TestApp;
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

const saved = () => fs.readFileSync(path.join(t.vaultDir, 'Note.md'), 'utf8').replace(/\r\n/g, '\n');
const editor = (page: Page) => page.locator('.wrriter-prosemirror');
const menu = (page: Page) => page.getByRole('menu', { name: 'Insert blocks' });

async function open(body: string) {
  t = await launchApp({ notes: { 'Note.md': `# Note\n\n${body}\n` } });
  await t.page.locator('[data-note-path="Note.md"]').click();
  await expect(editor(t.page).locator('h1')).toHaveText('Note');
  return t.page;
}

/** A new empty line at the end of the note */
async function newLine(page: Page) {
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
}

test('8: clicking into a line that starts with "/" and pressing Enter keeps it', async () => {
  const page = await open('/etc/hosts is the file we edit\n\n/data');

  await editor(page).getByText('/etc/hosts').click();
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('after');
  await expect.poll(saved).toContain('after');
  expect(saved()).toContain('/etc/hosts is the file we edit');

  await editor(page).getByText('/data').click();
  await expect(menu(page)).toHaveCount(0);
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('more');
  await expect.poll(saved).toContain('more');
  expect(saved()).toContain('/data');
  expect(saved()).not.toContain('|');
});

test('8: a typed path with no matching item is kept by Enter', async () => {
  const page = await open('start');
  await editor(page).getByText('start').click();
  await newLine(page);
  await page.keyboard.type('/etc/hosts');
  await expect(menu(page)).toContainText('Nothing matches that');
  await page.keyboard.press('Enter');
  await page.keyboard.type('next line');

  await expect.poll(saved).toContain('next line');
  expect(saved()).toContain('/etc/hosts');
  await expect(menu(page)).toHaveCount(0);
});

test('8: the menu still inserts by Enter and by mouse', async () => {
  const page = await open('start');
  await editor(page).getByText('start').click();
  await newLine(page);
  await page.keyboard.type('/head');
  await expect(menu(page)).toBeVisible();
  await page.keyboard.press('Enter');
  await page.keyboard.type('By keyboard');
  await expect.poll(saved).toContain('# By keyboard');

  await newLine(page);
  await page.keyboard.type('/');
  await menu(page).getByRole('menuitem', { name: /Bullet list/ }).click();
  await page.keyboard.type('By mouse');
  await expect.poll(saved).toContain('- By mouse');
  expect(saved()).not.toContain('/head');
});

test('8: "/" typed before words that are there takes only the command', async () => {
  const page = await open('words already here');
  await editor(page).getByText('words already here').click();
  await page.keyboard.press('Home');
  await page.keyboard.type('/head');
  await page.keyboard.press('Enter');

  await expect.poll(saved).toContain('# words already here');
});

test('8: a menu closed by clicking elsewhere does not run on Enter', async () => {
  const page = await open('start');
  await editor(page).getByText('start').click();
  await newLine(page);
  await page.keyboard.type('/data');
  await expect(menu(page)).toBeVisible();
  await page.locator('.tstr-tab').first().click();
  await expect(menu(page)).toHaveCount(0);
  await editor(page).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.type('plain');

  await expect.poll(saved).toContain('plain');
  expect(saved()).toContain('/data');
  expect(saved()).not.toContain('|');
});
