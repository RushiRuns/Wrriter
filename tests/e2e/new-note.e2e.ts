import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/** New notes: Ctrl+N never reopens a file (bug 28), and "Create X" keeps X as the title (bug 57) */

let t: TestApp;
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

const files = () => fs.readdirSync(t.vaultDir).filter((n) => n.endsWith('.md')).sort();
const saved = (name: string) => fs.readFileSync(path.join(t.vaultDir, name), 'utf8');
const editor = (page: Page) => page.locator('.wrriter-prosemirror');
const tabs = (page: Page) => page.locator('.tstr-tab .tstr-title');

// Waits until the new, empty note is on screen with the cursor in it (a person is never faster)
const ctrlN = async (page: Page) => {
  await page.keyboard.press('Control+n');
  await expect(editor(page)).toHaveText('');
  await expect(editor(page)).toBeFocused();
};

test('28: Ctrl+N does not reopen an Untitled file that has another title', async () => {
  const old = '# Plan\n\nthe old note\n';
  t = await launchApp({ notes: { 'Untitled.md': old } });
  const page = t.page;
  await expect(page.locator('[data-note-path="Untitled.md"]')).toBeVisible();

  await ctrlN(page);
  await page.keyboard.type('brand new');

  await expect.poll(files).toEqual(['Untitled 2.md', 'Untitled.md']);
  await expect.poll(() => saved('Untitled 2.md')).toContain('brand new');
  expect(saved('Untitled.md')).toBe(old);
});

test('28: Ctrl+N again before leaving the note makes another one', async () => {
  t = await launchApp({ notes: { 'Note.md': '# Note\n' } });
  const page = t.page;
  await page.locator('[data-note-path="Note.md"]').click();

  await ctrlN(page);
  await page.keyboard.type('# Plan');
  await page.keyboard.press('Enter');
  await page.keyboard.type('first');
  await expect.poll(files).toContain('Untitled.md');
  await ctrlN(page);
  await page.keyboard.type('second');

  // The first one takes the name of its title as it is left; neither holds the other's text
  await expect.poll(files).toEqual(['Note.md', 'Plan.md', 'Untitled 2.md']);
  await expect.poll(() => saved('Untitled 2.md')).toContain('second');
  expect(saved('Untitled 2.md')).not.toContain('first');
  expect(saved('Plan.md')).toContain('first');
  expect(saved('Plan.md')).not.toContain('second');
});

test('28: two presses with nothing typed give two notes, one row each', async () => {
  t = await launchApp({ notes: { 'Note.md': '# Note\n' } });
  const page = t.page;
  await page.locator('[data-note-path="Note.md"]').click();

  await ctrlN(page);
  await expect(tabs(page)).toHaveText(['Note', 'Untitled']);
  await page.keyboard.press('Control+n');

  await expect(tabs(page)).toHaveText(['Note', 'Untitled', 'Untitled 2']);
  await expect(page.locator('[data-note-path="Untitled.md"]')).toHaveCount(1);
  expect(files()).toEqual(['Note.md']);
});

test('57: "Create" in the quick switcher starts the note with that title', async () => {
  t = await launchApp({ notes: { 'Note.md': '# Note\n\ntext\n' } });
  const page = t.page;
  await page.locator('[data-note-path="Note.md"]').click();

  await page.keyboard.press('Control+p');
  await expect(page.locator('.quick-switcher-in')).toBeFocused();
  await page.keyboard.type('Project plan');
  await page.getByText('Create "Project plan"').click();
  await expect(editor(page).locator('h1')).toHaveText('Project plan');
  await expect(editor(page)).toBeFocused();
  await page.keyboard.type('Agenda');

  await expect.poll(() => saved('Project plan.md')).toContain('Agenda');
  expect(saved('Project plan.md')).toMatch(/# Project plan\n\nAgenda\n/);
  // Leaving the note does not rename it after the first thing typed
  await page.locator('[data-note-path="Note.md"]').click();
  await expect(editor(page)).toContainText('text');
  await page.waitForTimeout(1000);
  expect(files()).toEqual(['Note.md', 'Project plan.md']);
});
