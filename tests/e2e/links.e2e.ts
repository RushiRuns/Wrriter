import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/** Clicking links: no note is ever written over (bug 4), and a backlink opens its own note (bug 26) */

let t: TestApp;
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

const start = async (notes: Record<string, string>, open: string): Promise<Page> => {
  t = await launchApp({ notes });
  await openRow(t.page, open);
  return t.page;
};

const openRow = (page: Page, notePath: string) => page.locator(`[data-note-path="${notePath}"]`).click();
const saved = (rel: string) => fs.readFileSync(path.join(t.vaultDir, rel), 'utf8');
const exists = (rel: string) => fs.existsSync(path.join(t.vaultDir, rel));
const filesIn = (dir: string) => fs.readdirSync(path.join(t.vaultDir, dir)).filter((n) => n.endsWith('.md')).sort();
const link = (page: Page, text: string) => page.locator('.wrriter-prosemirror .wl', { hasText: text });
const editor = (page: Page) => page.locator('.wrriter-prosemirror');
// Creating waits for the index to be built; a click before that only says so
const clickUntil = async (page: Page, text: string, file: string) => {
  await expect(async () => {
    if (!exists(file)) await link(page, text).click();
    expect(exists(file)).toBe(true);
  }).toPass({ timeout: 20_000 });
};

test('4: a link whose name loses characters does not write over the note with that name', async () => {
  const meeting = 'minutes of the meeting\n';
  const page = await start({ 'Home.md': '# Home\n\nSee [[Meeting?]]\n', 'Meeting.md': meeting }, 'Home.md');

  await clickUntil(page, 'Meeting?', 'Meeting 2.md');

  await expect(editor(page).locator('h1')).toHaveText('Meeting?');
  expect(saved('Meeting.md')).toBe(meeting);
  await openRow(page, 'Home.md');
  // The editor takes a second click on the same spot within half a second as a double click
  await page.waitForTimeout(600);
  await link(page, 'Meeting?').click();
  await expect(editor(page).locator('h1')).toHaveText('Meeting?');
  expect(filesIn('.')).toEqual(['Home.md', 'Meeting 2.md', 'Meeting.md']);
});

test('4: a [[Folder/Note]] link makes the note in the folder and never resets it', async () => {
  const page = await start({ 'Home.md': '# Home\n\nSee [[Work/Plan]]\n' }, 'Home.md');
  await clickUntil(page, 'Plan', 'Work/Plan.md');
  await expect(editor(page).locator('h1')).toHaveText('Plan');
  await editor(page).locator('h1').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('typed in the plan');
  await expect.poll(() => saved('Work/Plan.md')).toContain('typed in the plan');

  // The note list has followed the link into Work, so Home.md is not in it: go Back
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(editor(page).locator('h1')).toHaveText('Home');
  await page.waitForTimeout(600);
  await link(page, 'Plan').click();

  await expect(editor(page)).toContainText('typed in the plan');
  expect(saved('Work/Plan.md')).toContain('typed in the plan');
  expect(filesIn('.')).toEqual(['Home.md']);
  expect(filesIn('Work')).toEqual(['Plan.md']);
});

test('an email link opens the mail app and makes no note', async () => {
  const page = await start(
    { 'Home.md': '# Home\n\n[Write to me](mailto:someone@example.com?subject=Hi&attach=C:/secret.txt)\n' },
    'Home.md'
  );
  // Stands in for Windows, so no mail program is started
  const standsIn = await t.app.evaluate(({ shell }) => {
    const opened: string[] = [];
    (globalThis as any).opened = opened;
    const standIn = async (url: string) => void opened.push(url);
    shell.openExternal = standIn;
    return shell.openExternal === standIn;
  });
  // Without this the click below would start the real one
  expect(standsIn).toBe(true);

  await editor(page).getByText('Write to me').click();

  await expect
    .poll(() => t.app.evaluate(() => (globalThis as any).opened))
    .toEqual(['mailto:someone@example.com?subject=Hi']);
  expect(filesIn('.')).toEqual(['Home.md']);
});

test('26: a backlink from a note in a folder opens that note and makes nothing', async () => {
  const page = await start(
    { 'Work/Ref.md': '# Ref\n\nSee [[Target]]\n', 'Work/Target.md': '# Target\n\nthe target\n' },
    'Work/Target.md'
  );
  const card = page.locator('.note-backlink-card', { hasText: 'Ref' });
  await expect(async () => {
    if (!(await card.isVisible())) await page.locator('.note-backlinks-header').click({ timeout: 2000 });
    await expect(card).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 20_000 });

  await card.click();

  await expect(editor(page).locator('h1')).toHaveText('Ref');
  expect(exists('Work/Work')).toBe(false);
  expect(filesIn('Work')).toEqual(['Ref.md', 'Target.md']);
});

test('4: Copy wikilink copies the file name, and says when a name cannot be linked', async () => {
  const page = await start({ 'Meeting.md': '# Meeting?\n\ntext\n', 'C# tips.md': '# C# tips\n\ntext\n' }, 'Meeting.md');
  // The real clipboard is left alone
  await page.evaluate(() => {
    navigator.clipboard.writeText = async (text: string) => void ((window as any).copied = text);
  });
  const copy = async (notePath: string) => {
    await page.locator(`[data-note-path="${notePath}"]`).click({ button: 'right' });
    await page.getByText('Copy wikilink', { exact: true }).click();
  };

  await copy('Meeting.md');
  await expect.poll(() => page.evaluate(() => (window as any).copied)).toBe('[[Meeting]]');

  await copy('C# tips.md');
  await expect(page.getByText('A [[link]] cannot point at "C# tips"')).toBeVisible();
  expect(await page.evaluate(() => (window as any).copied)).toBe('[[Meeting]]');
});
