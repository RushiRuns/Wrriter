import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from '@playwright/test';
import { launchApp, cleanUp, type TestApp } from './app';

let t: TestApp;

test.afterEach(async () => {
  await t?.close();
  if (t) cleanUp(t);
});

test('Ctrl+D pins and unpins the open note, also while typing in it, and leaves its bytes alone', async () => {
  const text = '# Note\r\n\r\nbody\r\n';
  t = await launchApp({ notes: { 'Note.md': text } });
  const { page, vaultDir } = t;
  const pins = (): string => {
    const file = path.join(vaultDir, '.wrriter', 'pins.json');
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  };
  await page.locator('.row', { hasText: 'Note' }).first().click();
  await expect(page.locator('.wrriter-prosemirror')).toContainText('body');

  await page.locator('.wrriter-prosemirror p', { hasText: 'body' }).click();
  await page.keyboard.press('Control+d');
  await expect.poll(pins).toContain('Note.md');
  // The list shows the pin before the key is pressed again
  await expect(page.locator('.grp', { hasText: 'PINNED' })).toBeVisible();

  await page.keyboard.press('Control+d');
  await expect.poll(pins).not.toContain('Note.md');
  expect(fs.readFileSync(path.join(vaultDir, 'Note.md'), 'utf8')).toBe(text);
});
