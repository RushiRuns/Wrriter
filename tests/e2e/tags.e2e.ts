import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/** Tags typed in a note, the + beside them, and the changes made from the tag list */

let t: TestApp;
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

const editor = (page: Page) => page.locator('.wrriter-prosemirror');
const pills = (page: Page) => editor(page).locator('.props .htag');
const note = (page: Page, name: string) => page.locator(`[data-note-path="${name}"]`);
const tagRow = (page: Page, name: string) => page.locator('.tag-row', { hasText: name });
const file = (name: string) => fs.readFileSync(path.join(t.vaultDir, name), 'utf8').replace(/\r\n/g, '\n');

test('a #word typed in a note is a tag, and + appears after it', async () => {
  t = await launchApp({ notes: { 'a.md': '# A\n\nBody\n' } });
  const { page } = t;
  await note(page, 'a.md').click();
  await expect(editor(page).locator('.props')).toHaveCount(0);

  await editor(page).locator('p', { hasText: 'Body' }).click();
  await page.keyboard.press('End');
  await page.keyboard.type(' #hom');
  await expect(pills(page)).toHaveCount(0);
  await page.keyboard.type('e ');
  await expect(pills(page)).toHaveText(['#home']);
  await expect(editor(page).locator('.itag')).toHaveText('#home');
  await expect.poll(() => file('a.md')).toContain('Body #home');

  await editor(page).locator('.props-add-btn').click();
  await page.getByPlaceholder('Tag name').fill('later');
  await page.keyboard.press('Enter');
  await expect(pills(page)).toHaveText(['#later', '#home']);
  await expect.poll(() => file('a.md')).toContain('- later');

  await pills(page).filter({ hasText: '#home' }).hover();
  await page.getByRole('button', { name: 'Remove #home from this note' }).click();
  await expect(pills(page)).toHaveText(['#later']);
  await expect.poll(() => file('a.md')).toContain('Body home');

  await pills(page).filter({ hasText: '#later' }).click({ button: 'right' });
  await page.getByText('Change in this note').click();
  await page.getByPlaceholder('Tag name').fill('soon');
  await page.keyboard.press('Enter');
  await expect(pills(page)).toHaveText(['#soon']);
  await expect.poll(() => file('a.md')).toContain('- soon');
});

test('the tag list adds by drag or +, renames and deletes', async () => {
  t = await launchApp({
    notes: { 'a.md': '# A\n\nSee #garden today.\n', 'b.md': '# B\n\nNothing yet.\n' }
  });
  const { page } = t;
  await note(page, 'a.md').click();
  await page.getByRole('button', { name: 'Tags', exact: true }).click();
  await expect(tagRow(page, 'garden')).toBeVisible();
  await expect(page.locator('.ib.pnl')).toHaveCount(0);

  await note(page, 'b.md').dragTo(tagRow(page, 'garden'));
  await expect.poll(() => file('b.md')).toContain('- garden');
  await expect(tagRow(page, 'garden').locator('.ct')).toHaveText('2');

  await page.getByRole('button', { name: 'New tag' }).click();
  await page.getByLabel('New tag name').fill('plants');
  await page.keyboard.press('Enter');
  await expect(tagRow(page, 'plants')).toBeVisible();

  await tagRow(page, 'garden').click();
  await expect(page.locator('.tagname')).toContainText('garden');
  await page.screenshot({ path: 'test-results/tags.png' });

  await tagRow(page, 'garden').hover();
  await page.getByRole('button', { name: 'Options for #garden' }).click();
  await page.getByText('Rename tag').click();
  await page.locator('input[placeholder="e.g. Work/V2"]').fill('yard');
  await page.keyboard.press('Enter');
  await expect.poll(() => file('a.md')).toContain('See #yard today.');
  await expect.poll(() => file('b.md')).toContain('- yard');
  await expect(tagRow(page, 'yard')).toBeVisible();

  await tagRow(page, 'yard').click({ button: 'right' });
  await page.getByText('Delete tag…').click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect.poll(() => file('a.md')).toContain('See yard today.');
  await expect.poll(() => file('b.md')).not.toContain('yard');
  await expect(tagRow(page, 'yard')).toHaveCount(0);
  await expect(page.locator('.show-all')).toHaveCount(0);
});
