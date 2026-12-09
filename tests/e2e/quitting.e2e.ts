import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * Closing and quitting the real app: when its process ends, when it stays in the tray (bugs 55
 * and 56), and what carries on when a close is held back.
 */

let t: TestApp;
test.afterEach(async () => {
  await t.close().catch(() => {}); // it has often quit already
  cleanUp(t);
});

const start = async (settings: Record<string, unknown>): Promise<Page> => {
  t = await launchApp({
    notes: { 'Note.md': '# Note\n\nstart\n' },
    settings,
    preload: [path.join(__dirname, 'tray-hook.cjs')]
  });
  return t.page;
};

const trayQuit = () =>
  t.app
    .evaluate(() => (globalThis as any).trayMenu.find((item: any) => item.label === 'Quit').click())
    .catch(() => {}); // the app may be gone before it answers

// The window's own Close button, as a user would
const closeMainWindow = (page: Page) =>
  page.getByRole('button', { name: 'Close', exact: true }).click().catch(() => {});
const ended = () => t.app.waitForEvent('close', { timeout: 20_000 });
const windowCount = () => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
const saved = () => fs.readFileSync(path.join(t.vaultDir, 'Note.md'), 'utf8');
const readOnly = (on: boolean) => execFileSync('attrib', [on ? '+R' : '-R', path.join(t.vaultDir, 'Note.md')]);

async function typeInNote(page: Page, typed: string): Promise<void> {
  await page.locator('.row').first().click();
  const line = page.locator('.wrriter-prosemirror p', { hasText: 'start' });
  await expect
    .poll(async () => {
      await line.click();
      await page.keyboard.press('End');
      return page.evaluate(() => getSelection()?.anchorNode?.textContent ?? '');
    })
    .toContain('start');
  await page.keyboard.type(typed);
}

test('55: kept ready with keep running off: closing the window ends the app', async () => {
  const page = await start({ captureMode: 'ready', keepRunningInBackground: false });
  await expect.poll(windowCount).toBe(2); // the hidden capture window

  const gone = ended();
  await closeMainWindow(page);

  await gone;
});

test('55: the same after the quick capture window was used and closed', async () => {
  const page = await start({ captureMode: 'ready', keepRunningInBackground: false });
  await expect.poll(windowCount).toBe(2);
  const capture = t.app.windows().find((w) => w !== page)!;
  await page.evaluate(() => (window as any).wrriter.capture.openQuickCapture());
  await capture.waitForSelector('.wrriter-prosemirror');
  await capture.evaluate(() => void (window as any).wrriter.window.close());
  await expect.poll(windowCount).toBe(2); // the next hidden one

  const gone = ended();
  await closeMainWindow(page);

  await gone;
});

test('55: kept ready, Quit in the tray with the capture window open ends the app', async () => {
  const page = await start({ captureMode: 'ready', keepRunningInBackground: true });
  await expect.poll(windowCount).toBe(2);
  await page.evaluate(() => (window as any).wrriter.capture.openQuickCapture());

  const gone = ended();
  await trayQuit();

  await gone;
});

test('56: Quit in the tray with text still to save writes it and ends the app', async () => {
  const page = await start({ keepRunningInBackground: true });
  await typeInNote(page, ' last words');

  const gone = ended();
  await trayQuit();

  await gone;
  expect(saved()).toContain('start last words');
});

test('56: after a Quit that could not save, closing the window goes to the tray again', async () => {
  test.setTimeout(200_000);
  const page = await start({ keepRunningInBackground: true });
  await typeInNote(page, '');
  readOnly(true);
  try {
    await page.keyboard.type(' unsaved words');
    await trayQuit();
    await expect(page.getByText(/Not closed: "Note" could not be saved/).first()).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(2000);
    expect(await windowCount()).toBe(1);
  } finally {
    readOnly(false);
  }
  await expect.poll(saved, { timeout: 90_000 }).toContain('start unsaved words');

  await closeMainWindow(page);

  await expect.poll(windowCount).toBe(0);
  await new Promise((resolve) => setTimeout(resolve, 3000)); // the page is gone
  expect(await windowCount()).toBe(0); // still running, in the tray

  const gone = ended();
  await trayQuit();
  await gone;
});

test('a close held back by an unsaved note leaves the folder watched', async () => {
  test.setTimeout(200_000);
  const page = await start({ keepRunningInBackground: true });
  await typeInNote(page, '');
  readOnly(true);
  try {
    await page.keyboard.type(' unsaved words');
    await closeMainWindow(page);
    await expect(page.getByText(/Not closed: "Note" could not be saved/).first()).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(2000);

    fs.writeFileSync(path.join(t.vaultDir, 'Outside.md'), '# Outside\n');

    await expect(page.locator('.row[data-note-path="Outside.md"]')).toBeVisible({ timeout: 20_000 });
  } finally {
    readOnly(false);
  }
  await expect.poll(saved, { timeout: 90_000 }).toContain('start unsaved words');
  const gone = ended();
  await trayQuit();
  await gone;
});

test('a close that happens still goes idle, and the window opened again watches the folder', async () => {
  const page = await start({ keepRunningInBackground: true, shutdownIndexWorkerOnIdle: true });
  const log = path.join(t.dataDir, 'logs', 'performance.log');
  await expect(page.locator('.row').first()).toBeVisible();

  await closeMainWindow(page);
  await expect
    .poll(() => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : ''), { timeout: 15_000 })
    .toContain('index worker shut down while idle in the tray');

  const opening = t.app.waitForEvent('window');
  await t.app.evaluate(() => (globalThis as any).trayMenu.find((item: any) => item.label.startsWith('Open')).click());
  const again = await opening;
  await expect(again.locator('.row').first()).toBeVisible();
  fs.writeFileSync(path.join(t.vaultDir, 'Outside.md'), '# Outside');
  await expect(again.locator('.row[data-note-path="Outside.md"]')).toBeVisible({ timeout: 20_000 });

  const gone = ended();
  await trayQuit();
  await gone;
});
