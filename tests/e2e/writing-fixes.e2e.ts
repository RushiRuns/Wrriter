import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/** Long links, blank space, handles, empty lines and the note information */

let t: TestApp;
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

const link = `https://www.instagram.com/p/${'abcdefgh'.repeat(30)}`;

test('a long link wraps, handles wait for the pointer, and the word count is hidden', async () => {
  t = await launchApp({ notes: { 'Link.md': `# Link\n\n${link}\n` } });
  const { page } = t;
  await page.locator('[data-note-path="Link.md"]').click();
  await expect(page.locator('.wl.web')).toBeVisible();
  const sideways = await page.locator('.edscroll').evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(sideways).toBeLessThanOrEqual(0);
  await expect(page.locator('.tstr-stats')).toHaveCount(0);
  await page.locator('.wrriter-prosemirror h1').click();
  await page.mouse.move(2, 2);
  await expect(page.locator('.grip-handle, .heading-fold-arrow')).toHaveCount(0);
  await page.locator('.wrriter-prosemirror h1').hover();
  await expect(page.locator('.heading-fold-arrow')).toHaveCount(1);
});

test('a click by a divider makes a line to write on, and empty lines are still there afterwards', async () => {
  t = await launchApp({ notes: { 'Day.md': '# Day\n\n---\n\n## Next\n', 'Other.md': '# Other\n' } });
  const { page, vaultDir } = t;
  const file = () => fs.readFileSync(path.join(vaultDir, 'Day.md'), 'utf8').replace(/\r\n/g, '\n');
  const editor = page.locator('.wrriter-prosemirror');
  await page.locator('[data-note-path="Day.md"]').click();
  await editor.locator('hr, .hr, .dots').first().click();
  await page.keyboard.type('written');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect.poll(file).toContain('written\n\n\n\n');
  const saved = file();
  const paragraphs = await editor.locator('> p').count();

  await page.locator('[data-note-path="Other.md"]').click();
  await expect(editor.locator('h1')).toHaveText('Other');
  await page.locator('[data-note-path="Day.md"]').click();
  await expect(editor.locator('h2')).toHaveText('Next');
  await expect(editor.locator('> p')).toHaveCount(paragraphs);

  // Below the note: the caret goes to a line at the end
  const box = (await page.locator('.edscroll').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 30);
  await page.keyboard.type('end');
  await expect.poll(file).toContain('end');
  expect(file().startsWith(saved.slice(0, saved.indexOf('## Next')))).toBe(true);
});
