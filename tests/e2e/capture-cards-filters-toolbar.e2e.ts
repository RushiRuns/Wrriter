import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp, type LaunchOptions } from './app';

/**
 * Quick capture saving once (bug 58), card titles (61) and pictures (62), "_" in a tag or folder
 * name (65) and the toolbar's block name (69). The numbers are those of the bug scan report.
 */

let t: TestApp | undefined;

test.afterEach(async () => {
  if (!t) return;
  await t.close().catch(() => {});
  cleanUp(t);
  t = undefined;
});

async function start(options: LaunchOptions): Promise<Page> {
  t = await launchApp(options);
  return t.page;
}

const at = (rel: string) => path.join(t!.vaultDir, rel);
const read = (rel: string) => fs.readFileSync(at(rel), 'utf8').replace(/\r\n/g, '\n');
const editor = (page: Page) => page.locator('.wrriter-prosemirror');
const row = (page: Page, note: string) => page.locator(`.row[data-note-path="${note}"]`);
const shown = (page: Page) =>
  page.locator('.row[data-note-path]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-note-path')!).sort());

// ---------------------------------------------------------------- 58: quick capture

test('58: typing while the first save of a quick note is running makes one note, not two', async () => {
  const page = await start({ notes: { 'a.md': '# a\n' } });
  const opened = t!.app.waitForEvent('window');
  await page.evaluate(() => (window as any).wrriter.capture.openQuickCapture());
  const capture = await opened;
  await capture.waitForSelector('.wrriter-prosemirror');

  // The first save answers late, as on a slow or busy disk
  await t!.app.evaluate(({ ipcMain }) => {
    const handlers = (ipcMain as any)._invokeHandlers as Map<string, (...args: unknown[]) => Promise<unknown>>;
    const save = handlers.get('capture.saveQuickNote')!;
    (globalThis as any).quickSaves = 0;
    handlers.set('capture.saveQuickNote', async (...args) => {
      const first = ++(globalThis as any).quickSaves === 1;
      const result = await save(...args);
      if (first) await new Promise((resolve) => setTimeout(resolve, 3000));
      return result;
    });
  });

  await capture.locator('.wrriter-prosemirror').click();
  await capture.keyboard.type('An idea');
  await expect.poll(() => t!.app.evaluate(() => (globalThis as any).quickSaves)).toBe(1);
  await capture.keyboard.type(' and its second half');
  await expect.poll(() => t!.app.evaluate(() => (globalThis as any).quickSaves), { timeout: 15_000 }).toBeGreaterThan(1);
  await capture.waitForTimeout(2000);

  const inbox = fs.readdirSync(at('Inbox')).filter((f) => f.endsWith('.md'));
  expect(inbox).toHaveLength(1);
  expect(read(`Inbox/${inbox[0]}`)).toContain('An idea and its second half');
});

// ---------------------------------------------------------------- 61: card titles

test('61: a heading changed outside to "Untitled ideas" shows on the card', async () => {
  const page = await start({ notes: { 'Untitled ideas.md': '# Plan\n\nbody\n', 'other.md': '# other\n' } });
  await row(page, 'other.md').click();
  await expect(row(page, 'Untitled ideas.md').locator('.rtx')).toContainText('Untitled ideas');
  await page.waitForTimeout(1500);
  fs.writeFileSync(at('Untitled ideas.md'), '# Untitled ideas?\n\nbody\n');
  await expect(row(page, 'Untitled ideas.md')).toContainText('Untitled ideas?', { timeout: 15_000 });
});

test("61: a new note's card never falls back to Untitled once it has its title", async () => {
  const page = await start({ notes: { 'other.md': '# other\n' } });
  await row(page, 'other.md').click();
  // Every title a card of a new note shows, however briefly
  await page.evaluate(() => {
    const seen: string[] = [];
    (window as any).cardTitles = seen;
    new MutationObserver(() => {
      for (const card of document.querySelectorAll('.row[data-note-path]')) {
        if (card.getAttribute('data-note-path') === 'other.md') continue;
        const title = card.querySelector('.rtx')?.textContent ?? '';
        if (seen[seen.length - 1] !== title) seen.push(title);
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });

  await page.keyboard.press('Control+n');
  await expect(editor(page)).not.toContainText('other');
  await page.waitForTimeout(300);
  await page.keyboard.type('Groceries');
  // Away at once, before the save and the index have caught up
  await row(page, 'other.md').click();
  await page.waitForTimeout(5000);

  const titles = await page.evaluate(() => (window as any).cardTitles as string[]);
  const from = titles.findIndex((title) => title.includes('Groceries'));
  expect(from).toBeGreaterThanOrEqual(0);
  expect(titles.slice(from).filter((title) => title.startsWith('Untitled'))).toEqual([]);
});

// ---------------------------------------------------------------- 62: card pictures

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpEcwAAAABJRU5ErkJggg==',
  'base64'
);

test('62: cards of notes in subfolders show their pictures', async () => {
  const page = await start({
    notes: {
      'Inbox/up.md': '# up\n\n![a](../attachments/x.png)\n',
      'Work/beside.md': '# beside\n\n![b](pic.png)\n',
      'My Folder/spaced.md': '# spaced\n\n![c](my%20pic.png)\n',
      'Old/from-root.md': '# from-root\n\n![d](attachments/x.png)\n'
    }
  });
  for (const file of ['attachments/x.png', 'Work/pic.png', 'My Folder/my pic.png']) {
    fs.mkdirSync(path.dirname(at(file)), { recursive: true });
    fs.writeFileSync(at(file), PNG);
  }
  for (const note of ['Inbox/up.md', 'Work/beside.md', 'My Folder/spaced.md', 'Old/from-root.md']) {
    const picture = row(page, note).locator('.thumb img');
    await expect(picture, note).toBeAttached({ timeout: 30_000 });
    await expect
      .poll(() => picture.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth), { message: note })
      .toBeGreaterThan(0);
  }
});

// ---------------------------------------------------------------- 65: "_" in names

test('65: the tag "a_b" lists only its own notes', async () => {
  const page = await start({
    notes: {
      'mine.md': '---\ntags: [a_b]\n---\n# mine\n\nzebra\n',
      'child.md': '---\ntags: [a_b/child]\n---\n# child\n\nzebra\n',
      'other.md': '---\ntags: [aXb/child]\n---\n# other\n\nzebra\n'
    }
  });
  await expect.poll(async () => (await shown(page)).length, { timeout: 30_000 }).toBe(3);
  await page.getByRole('button', { name: /^Tags/ }).or(page.getByTitle('Tags')).first().click();
  await page.locator('.fr').filter({ has: page.locator('.nm', { hasText: /^#a_b$/ }) }).click();
  await expect.poll(() => shown(page), { timeout: 15_000 }).toEqual(['child.md', 'mine.md']);

  await page.getByTitle('Search (Ctrl+Shift+F)').or(page.getByRole('button', { name: /^Search/ })).first().click();
  await page.getByPlaceholder(/Search notes/).fill('zebra tag:a_b');
  await expect(page.locator('.sr-snippet')).toHaveCount(2);
});

// ---------------------------------------------------------------- 69: the toolbar's block name

test('69: the toolbar names a quote and the lower headings', async () => {
  const page = await start({ notes: { 'n.md': '# n\n\n> quoted words\n\n#### fourth words\n\n###### sixth words\n\nplain words\n' } });
  await row(page, 'n.md').click();
  const label = page.getByTitle('Block type');
  for (const [text, name] of [
    ['quoted words', 'Quote'],
    ['fourth words', 'Heading 4'],
    ['sixth words', 'Heading 6'],
    ['plain words', 'Text']
  ] as const) {
    await editor(page).getByText(text).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Shift+Home');
    await expect(label).toHaveText(name);
  }
});
