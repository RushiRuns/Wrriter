import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp, type LaunchOptions } from './app';

/**
 * Found while checking bugs 62 and 65: a tag's list also showed whatever note was open, and a
 * picture kept beside a note in a folder showed on the card but not in the note.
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
const editor = (page: Page) => page.locator('.wrriter-prosemirror');
const row = (page: Page, note: string) => page.locator(`.row[data-note-path="${note}"]`);
const shown = (page: Page) =>
  page.locator('.row[data-note-path]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-note-path')!).sort());

// ---------------------------------------------------------------- the list of a tag

const TAGGED = {
  'mine.md': '---\ntags: [work]\n---\n# mine\n\nfirst\n',
  'other.md': '# other\n\nsecond\n'
};

async function showTag(page: Page, tag: string): Promise<void> {
  await page.getByRole('button', { name: /^Tags/ }).or(page.getByTitle('Tags')).first().click();
  await page.locator('.fr').filter({ has: page.locator('.nm', { hasText: new RegExp(`^#${tag}$`) }) }).click();
}

test("a tag's list leaves out the open note that does not have the tag", async () => {
  const page = await start({ notes: TAGGED });
  await row(page, 'other.md').click();
  await expect(editor(page)).toContainText('second');
  await showTag(page, 'work');
  await expect.poll(() => shown(page), { timeout: 15_000 }).toEqual(['mine.md']);

  // Still open, and still not listed after it is saved and indexed again
  await editor(page).getByText('second').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' and more');
  await expect.poll(() => fs.readFileSync(at('other.md'), 'utf8'), { timeout: 15_000 }).toContain('and more');
  await page.waitForTimeout(2500);
  expect(await shown(page)).toEqual(['mine.md']);
});

test("a new note made in a tag's list stays on show while it is written", async () => {
  const page = await start({ notes: TAGGED });
  await row(page, 'mine.md').click();
  await showTag(page, 'work');
  await expect.poll(() => shown(page), { timeout: 15_000 }).toEqual(['mine.md']);

  await page.keyboard.press('Control+n');
  await expect(editor(page)).not.toContainText('first');
  await page.waitForTimeout(300);
  await page.keyboard.type('Groceries');
  await expect.poll(() => fs.existsSync(at('Untitled.md')), { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(2500);
  expect(await shown(page)).toEqual(['Untitled.md', 'mine.md']);

  // Renamed while it is open, it is still the new note
  await page.locator('.pnb').click();
  await page.locator('input.rin').fill('Shopping');
  await page.locator('input.rin').press('Enter');
  await expect.poll(() => fs.existsSync(at('Shopping.md')), { timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(2500);
  expect(await shown(page)).toEqual(['Shopping.md', 'mine.md']);

  // Left behind, it is a note without the tag like any other, from the next time the list is read
  await row(page, 'mine.md').click();
  await editor(page).getByText('first').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' again');
  await expect.poll(() => shown(page), { timeout: 15_000 }).toEqual(['mine.md']);
});

// ---------------------------------------------------------------- pictures in the note

/** Pictures one pixel high, told apart by their width */
const PNG: Record<number, string> = {
  1: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGM4YWMDAAMQAUEiFmcFAAAAAElFTkSuQmCC',
  2: 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAADUlEQVR4nGM4YWMDRAAJ3wKBms6QkAAAAABJRU5ErkJggg==',
  3: 'iVBORw0KGgoAAAANSUhEUgAAAAMAAAABCAIAAACUgoPjAAAADUlEQVR4nGM4YWMDQQAUbgPBwytqlwAAAABJRU5ErkJggg==',
  4: 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAABCAIAAAB2XpiaAAAADUlEQVR4nGM4YWMDRwAivQUBgsPAqAAAAABJRU5ErkJggg==',
  5: 'iVBORw0KGgoAAAANSUhEUgAAAAUAAAABCAIAAACZnPOkAAAADUlEQVR4nGM4YWODjAA0zAZBDErcWgAAAABJRU5ErkJggg==',
  6: 'iVBORw0KGgoAAAANSUhEUgAAAAYAAAABCAIAAAByq0inAAAADUlEQVR4nGM4YWODhgBKmweBzb3jVwAAAABJRU5ErkJggg=='
};

const picture = (name: string, src: string) => `# ${name}\n\n![p](${src})\n\ntext of ${name}\n`;

test('a note shows the picture written from its own folder', async () => {
  const page = await start({
    notes: {
      // The same words in two folders, for two different pictures
      'Work/a.md': picture('a', 'pic.png'),
      'Home/b.md': picture('b', 'pic.png'),
      'Dépenses/c.md': picture('c', 'pic.png'),
      '2024/d.md': picture('d', 'pic.png'),
      'Inbox/e.md': picture('e', '../attachments/x.png'),
      'Old/f.md': picture('f', 'attachments/x.png')
    }
  });
  const files: Array<[string, number]> = [
    ['Work/pic.png', 1],
    ['Home/pic.png', 2],
    ['Dépenses/pic.png', 3],
    ['2024/pic.png', 4],
    ['attachments/x.png', 5]
  ];
  for (const [file, width] of files) {
    fs.mkdirSync(path.dirname(at(file)), { recursive: true });
    fs.writeFileSync(at(file), Buffer.from(PNG[width]!, 'base64'));
  }

  const widthOf = (selector: string) =>
    page.locator(selector).evaluate((img: HTMLImageElement) => (img.complete ? img.naturalWidth : 0));
  const expected: Array<[string, string, number]> = [
    ['Work/a.md', 'a', 1],
    ['Home/b.md', 'b', 2],
    ['Work/a.md', 'a', 1],
    ['Dépenses/c.md', 'c', 3],
    ['2024/d.md', 'd', 4],
    ['Inbox/e.md', 'e', 5],
    ['Old/f.md', 'f', 5],
    ['Home/b.md', 'b', 2]
  ];
  for (const [note, name, width] of expected) {
    await row(page, note).click();
    await expect(editor(page)).toContainText(`text of ${name}`);
    await expect.poll(() => widthOf('.wrriter-prosemirror img'), { message: `${note} in the note` }).toBe(width);
    await expect.poll(() => widthOf(`.row[data-note-path="${note}"] .thumb img`), { message: `${note} card` }).toBe(width);
  }
});
