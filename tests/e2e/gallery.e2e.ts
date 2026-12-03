import { test, expect, chromium, type Browser, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

/**
 * The component gallery (npm run gallery) in a real browser: the page is served by the development server,
 * every section holds the real component drawn with made-up data, theme and accent change the page, and
 * none of it is in the built app. Uses the Edge that comes with Windows.
 */

const root = path.resolve(__dirname, '../..');

let server: { close: () => Promise<void> };
let browser: Browser;
let url = '';

test.beforeAll(async () => {
  const { createServer } = await import('vite');
  const dev = await createServer({
    configFile: path.join(root, 'renderer.vite.config.ts'),
    server: { port: 0, open: false },
    logLevel: 'error'
  });
  await dev.listen();
  url = dev.resolvedUrls!.local[0]! + 'gallery/index.html';
  server = dev;
  browser = await chromium.launch({ channel: 'msedge' });
});

test.afterAll(async () => {
  await browser?.close();
  await server?.close();
});

async function open(): Promise<{ page: Page; errors: string[] }> {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors: string[] = [];
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`);
  });
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    // A failed request is reported with its address by the response listener above
    if (m.type() === 'error' && !m.text().startsWith('Failed to load resource')) errors.push(m.text());
  });
  await page.goto(url);
  await expect(page.locator('[data-gallery="WindowShell"]')).toBeVisible({ timeout: 60_000 });
  return { page, errors };
}

const section = (page: Page, name: string) => page.locator(`[data-gallery="${name}"]`);

test('every section draws the real component with made-up data, with no errors', async () => {
  const { page, errors } = await open();

  await expect(section(page, 'WindowShell').locator('.tb')).toBeVisible();
  // The whole window fits its box, close button included
  const box = (await section(page, 'WindowShell').locator('.gallery-window').boundingBox())!;
  const close = (await section(page, 'WindowShell').locator('.wc button').last().boundingBox())!;
  expect(close.x + close.width).toBeLessThanOrEqual(box.x + box.width + 1);
  await expect(section(page, 'SidebarTiles').locator('.tile').first()).toBeVisible();
  await expect(section(page, 'FolderTree').getByText('Ideas')).toBeVisible();
  await expect(section(page, 'NoteRow').locator('.row[data-note-path="Welcome.md"]')).toBeVisible();
  const drawn = await section(page, 'VirtualList').locator('.row').count();
  expect(drawn).toBeGreaterThan(0);
  expect(drawn).toBeLessThan(40); // 200 rows: only those on screen
  await expect(section(page, 'TagTree').getByText('garden')).toBeVisible();
  await expect(section(page, 'SearchView').locator('input')).toBeVisible();
  await expect(section(page, 'BacklinksList').getByText('Garden plan')).toBeVisible();
  await expect(section(page, 'TabStrip').locator('.tstr-tab').first()).toBeVisible();
  await expect(section(page, 'BackgroundProgress').getByText('Indexing 12,400 of 50,000')).toBeVisible();
  await expect(section(page, 'FindBar').locator('.wr-find-bar')).toBeVisible();
  await expect(section(page, 'FirstRunScreen')).toContainText(/vault/i);
  const editor = section(page, 'EditorHost').locator('.wrriter-prosemirror');
  await expect(editor.locator('h1')).toHaveText(/Welcome to the gallery/, { timeout: 30_000 });
  await expect(editor.locator('.co').first()).toBeVisible();
  await expect(editor.locator('table')).toBeVisible();
  await expect(editor.locator('.fchip')).toHaveCount(1); // the PDF; the picture is drawn as a picture
  await expect(editor.locator('img').first()).toBeVisible();
  expect(await section(page, 'Icons').locator('svg').count()).toBeGreaterThan(40);

  expect(errors).toEqual([]);
  await page.close();
});

test('menus, popups and overlays open from their buttons', async () => {
  const { page, errors } = await open();

  const openAndSee = async (name: string, button: string, shows: string) => {
    await section(page, name).getByRole('button', { name: button, exact: true }).click();
    await expect(page.locator(shows).first(), name).toBeVisible();
    await page.keyboard.press('Escape');
    await page.mouse.click(2, 450);
  };

  await openAndSee('VaultMenu', 'Open the vault menu', 'text=Old drive');
  await openAndSee('NotesPaneMenu', 'Open the notes pane menu', 'text=Sort by');
  await openAndSee('EditorMenu', 'Open the editor menu', 'text=Show in File Explorer');
  await openAndSee('ContextMenu', 'Open a context menu', 'text=Move to folder');
  await openAndSee('SlashMenu', 'Show the slash menu', 'text=Heading');
  await openAndSee('FloatingToolbar', 'Show the format toolbar', 'button[title*="Bold"]');
  await openAndSee('WikilinkSuggest', 'Show note name suggestions', 'text=Meeting with the team >> nth=-1');
  await openAndSee('Notice', 'Success', 'text=Imported 3 notes');
  await openAndSee('Dialog', 'Open a dialog', 'text=The notes in this folder go to the Recycle Bin.');
  await openAndSee('CommandPalette', 'Open the command palette', 'text=Search all notes');
  await openAndSee('QuickSwitcher', 'Open the quick switcher', 'input[placeholder*="note" i]');
  await openAndSee('SettingsWindow', 'Open settings', 'text=Appearance');

  expect(errors).toEqual([]);
  await page.close();
});

test('light and dark and all five accents change the page', async () => {
  const { page } = await open();
  const html = page.locator('html');
  const header = page.locator('header');
  const background = () => page.evaluate(() => getComputedStyle(document.querySelector('header')!).backgroundColor);

  const light = await background();
  await header.getByRole('button', { name: 'dark', exact: true }).click();
  await expect(html).toHaveAttribute('data-theme', 'dark');
  expect(await background()).not.toBe(light);

  const seen = new Set<string>();
  for (const accent of ['sky', 'yellow', 'coral', 'mint', 'lilac']) {
    await header.getByRole('button', { name: accent, exact: true }).click();
    await expect(html).toHaveAttribute('data-accent', accent);
    seen.add(await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()));
  }
  expect(seen.size).toBe(5);
  await page.close();
});

test('the built app has no gallery in it', () => {
  // playwright runs after `npm run bundle` (npm run test:e2e)
  const out = path.join(root, 'out', 'renderer');
  const files = fs.readdirSync(out, { recursive: true }).map(String);
  expect(files.some((f) => /gallery/i.test(f))).toBe(false);
  for (const file of files.filter((f) => f.endsWith('.js') || f.endsWith('.html'))) {
    const text = fs.readFileSync(path.join(out, file), 'utf8');
    expect(text, file).not.toContain('Component gallery');
    expect(text, file).not.toContain('gallery=true');
  }
});
