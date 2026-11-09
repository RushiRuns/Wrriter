import { test, expect } from '@playwright/test';
import { launchApp, cleanUp, type TestApp } from './app';

let t: TestApp;
test.beforeEach(async () => {
  t = await launchApp({ notes: { 'First.md': '# First\n' } });
});
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

test('right-clicking a vault in the vault menu opens its menu and keeps the vault menu open', async () => {
  const { page } = t;
  await page.getByTitle('Vault menu').click();
  const row = page.locator('.vmenu .vi').filter({ hasText: 'Test vault' });
  await expect(row).toBeVisible();

  await row.click({ button: 'right' });

  await expect(page.getByRole('menuitem', { name: 'Rename display name' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Show in File Explorer' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Remove from Wrriter' })).toBeVisible();
  await expect(page.locator('.vmenu')).toBeVisible();
});

test('Rename display name from the vault right-click menu renames the vault', async () => {
  const { page } = t;
  await page.getByTitle('Vault menu').click();
  await page.locator('.vmenu .vi').filter({ hasText: 'Test vault' }).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Rename display name' }).click();

  const input = page.locator('.vmenu input[type="text"]');
  await expect(input).toBeVisible();
  await input.fill('Renamed vault');
  await input.press('Enter');

  await expect(page.locator('.vmenu .vi').filter({ hasText: 'Renamed vault' })).toBeVisible();
});
