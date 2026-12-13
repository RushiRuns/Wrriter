import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/** A pin made on the phone arrives as a changed .wrriter/pins.json, and the open window shows it */

let t: TestApp;
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

/** As a sync tool writes it: a temporary file, then a rename onto the real name */
function syncPins(vaultDir: string, pins: string[]): void {
  const file = path.join(vaultDir, '.wrriter', 'pins.json');
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ version: 1, pins }, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}

test('pinned and unpinned from outside, without touching the window', async () => {
  t = await launchApp({ notes: { 'Alpha.md': '# Alpha\n\nfirst\n', 'Beta.md': '# Beta\n\nsecond\n' } });
  const { page, vaultDir } = t;
  const pinned = page.locator('.grp', { hasText: 'PINNED' });
  await expect(page.locator('[data-note-path="Alpha.md"]')).toBeVisible();
  await expect(page).toHaveTitle('Wrriter');
  await expect(pinned).toHaveCount(0);

  syncPins(vaultDir, ['Alpha.md']);
  await expect(pinned).toBeVisible();
  if (process.env.PIN_SHOT) await page.screenshot({ path: process.env.PIN_SHOT });

  syncPins(vaultDir, []);
  await expect(pinned).toHaveCount(0);
});
