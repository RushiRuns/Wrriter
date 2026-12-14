/** Highlight and text colour: set from the toolbar and the palette, saved as HTML in the note */
import { test, expect, type Page } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { launchApp, cleanUp } from './app';

const HEAD = '---\r\ncreated: 2026-01-01T09:00:00Z\r\n---\r\n# Title\r\n\r\n';
const PLAIN = `${HEAD}alpha beta gamma\r\n\r\nleft alone\r\n`;

/** Selects the word beta */
async function selectBeta(page: Page) {
  await page.locator('.tiptap p', { hasText: 'alpha' }).click();
  await page.keyboard.press('Home');
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight');
}

test('a highlight and a text colour change only the chosen words, and come off again', async () => {
  const t = await launchApp({ notes: { 'Title.md': PLAIN } });
  const { page, vaultDir } = t;
  const note = () => fs.readFileSync(path.join(vaultDir, 'Title.md'), 'utf8');
  const choose = async (name: string) => {
    await selectBeta(page);
    // The More button is last. Its title is taken off while the tooltip shows
    await page.getByRole('toolbar', { name: 'Format selection' }).locator('.ftb-btn').last().click();
    await page.getByRole('button', { name, exact: true }).click();
  };
  try {
    await page.locator('.row', { hasText: 'Title' }).click();
    await choose('Highlight green');
    await expect.poll(note).toBe(`${HEAD}alpha <mark class="wr-m2">beta</mark> gamma\r\n\r\nleft alone\r\n`);

    // The colour takes the highlight's place: a phrase is one or the other
    await choose('Text colour red');
    await expect.poll(note).toBe(`${HEAD}alpha <span class="wr-c1">beta</span> gamma\r\n\r\nleft alone\r\n`);

    await choose('No text colour');
    await expect.poll(note).toBe(PLAIN);
  } finally {
    await t.close();
    cleanUp(t);
  }
});

test('the palette sets a highlight on the selection too', async () => {
  const t = await launchApp({ notes: { 'Title.md': PLAIN } });
  const { page, vaultDir } = t;
  try {
    await page.locator('.row', { hasText: 'Title' }).click();
    await selectBeta(page);
    await page.keyboard.press('Control+Shift+P');
    await expect(page.locator('input:focus')).toBeVisible();
    await page.keyboard.type('Highlight pink');
    await page.keyboard.press('Enter');
    await expect
      .poll(() => fs.readFileSync(path.join(vaultDir, 'Title.md'), 'utf8'))
      .toBe(`${HEAD}alpha <mark class="wr-m4">beta</mark> gamma\r\n\r\nleft alone\r\n`);
  } finally {
    await t.close();
    cleanUp(t);
  }
});
