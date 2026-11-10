import { test, expect } from '@playwright/test';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * Settings changed in one window reach the others (checklist: a theme or accent change is one
 * cross-fade of every open window). The windows are loaded from files, and BroadcastChannel only
 * works between pages of the same origin, so this is checked with two real windows.
 */

let t: TestApp;
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

test('a theme chosen in the main window reaches a pop-out window', async () => {
  t = await launchApp({ settings: { theme: 'light', motion: 'reduced' }, notes: { 'First.md': '# First\n\nText.\n' } });
  const { page, app } = t;

  await page.locator('.row').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pop out' }).click();
  await expect.poll(() => app.windows().length).toBe(2);
  const popOut = app.windows().find((w) => w !== page)!;
  await popOut.waitForSelector('.wr');
  await expect.poll(() => popOut.evaluate(() => document.documentElement.getAttribute('data-theme'))).not.toBe('dark');

  await page.getByRole('button', { name: /Settings/ }).first().click();
  await page.getByRole('dialog').getByText('Dark', { exact: true }).click();

  await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('dark');
  await expect.poll(() => popOut.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('dark');
});

test('an accent chosen in the main window reaches a pop-out window', async () => {
  t = await launchApp({ settings: { accent: 'yellow', motion: 'reduced' }, notes: { 'First.md': '# First\n' } });
  const { page, app } = t;

  await page.locator('.row').first().click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Pop out' }).click();
  await expect.poll(() => app.windows().length).toBe(2);
  const popOut = app.windows().find((w) => w !== page)!;
  await popOut.waitForSelector('.wr');

  await page.getByRole('button', { name: /Settings/ }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Coral' }).click();

  await expect.poll(() => page.evaluate(() => document.documentElement.getAttribute('data-accent'))).toBe('coral');
  await expect.poll(() => popOut.evaluate(() => document.documentElement.getAttribute('data-accent'))).toBe('coral');
});

test('a first start opens at 1440 x 900, or 90% of the screen when that is smaller, and not under 800 x 600', async () => {
  t = await launchApp({ notes: { 'One.md': '# One\n' } });
  const size = await t.app.evaluate(({ BrowserWindow, screen }) => {
    const win = BrowserWindow.getAllWindows()[0]!;
    const [width, height] = win.getSize();
    const area = screen.getPrimaryDisplay().workAreaSize;
    return { width, height, area };
  });
  const expectedWidth = Math.min(1440, Math.floor(size.area.width * 0.9));
  const expectedHeight = Math.min(900, Math.floor(size.area.height * 0.9));
  expect(Math.abs(size.width - expectedWidth)).toBeLessThanOrEqual(2);
  expect(Math.abs(size.height - expectedHeight)).toBeLessThanOrEqual(2);
  expect(size.width).toBeGreaterThanOrEqual(800);
  expect(size.height).toBeGreaterThanOrEqual(600);
});
