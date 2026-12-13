import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/** A web address written as it is shows as a link, opens on a click, and is saved as typed */

let t: TestApp;
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

const note = '# Home\n\nRead https://example.com/loaded, then reply.\n\nEnd\n';

test('loaded, typed and pasted addresses are links, and the file keeps plain text', async () => {
  t = await launchApp({ notes: { 'Home.md': note } });
  const { page } = t;
  await page.locator('[data-note-path="Home.md"]').click();
  const editor = page.locator('.wrriter-prosemirror');
  const links = editor.locator('a.wl.web');
  const saved = () => fs.readFileSync(path.join(t.vaultDir, 'Home.md'), 'utf8');

  await expect(links).toHaveText(['https://example.com/loaded']);
  // Opening a note writes nothing to it
  expect(saved()).toBe(note);

  await editor.locator('p', { hasText: 'End' }).click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('www.example.org is typed');
  await expect(links).toHaveText(['https://example.com/loaded', 'www.example.org']);

  await page.keyboard.press('Enter');
  await editor.evaluate((element) => {
    const data = new DataTransfer();
    data.setData('text/plain', 'https://example.com/pasted');
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(links).toHaveText(['https://example.com/loaded', 'www.example.org', 'https://example.com/pasted']);

  await expect.poll(saved).toContain('https://example.com/pasted');
  // The app's own date header is added on the first change
  expect(saved().replace(/^---\n[\s\S]*?\n---\n/, '')).toBe(
    '# Home\n\nRead https://example.com/loaded, then reply.\n\nEnd\n\nwww.example.org is typed\n\nhttps://example.com/pasted\n'
  );

  // The browser is not really opened
  await page.evaluate(() => {
    window.open = (url) => {
      (window as any).opened = String(url);
      return null;
    };
  });
  // Type at the end, then click a link: the caret stays where it was
  await editor.locator('p', { hasText: 'End' }).click();
  await page.keyboard.press('End');
  await links.nth(1).click();
  await expect.poll(() => page.evaluate(() => (window as any).opened)).toBe('https://www.example.org');
  await page.keyboard.type(' here');
  await expect.poll(saved).toContain('End here');
  await page.screenshot({ path: process.env['SHOT'] ?? 'test-results/bare-links.png' });
});
