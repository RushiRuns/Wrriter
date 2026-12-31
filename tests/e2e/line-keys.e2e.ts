import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * Backspace, Delete, Tab and the checkbox shortcuts, pressed in the real app and checked by what
 * ends up in the note's file.
 */

let t: TestApp | undefined;

test.afterEach(async () => {
  if (!t) return;
  await t.close().catch(() => {});
  cleanUp(t);
  t = undefined;
});

/** The note's text without the properties block the app adds at the top when it saves */
const read = () =>
  fs
    .readFileSync(path.join(t!.vaultDir, 'n.md'), 'utf8')
    .replace(/\r\n/g, '\n')
    .replace(/^---\n[\s\S]*?\n---\n+/, '')
    .trimEnd();
const editor = (page: Page) => page.locator('.wrriter-prosemirror');

async function open(text: string): Promise<Page> {
  t = await launchApp({ notes: { 'n.md': text } });
  const { page } = t;
  await page.locator('.row[data-note-path="n.md"]').click();
  await expect(editor(page).locator(':scope > *').first()).toBeVisible();
  return page;
}

/** Puts the caret at the start or end of the line that is exactly `text` */
async function caretIn(page: Page, text: string, where: 'Home' | 'End'): Promise<void> {
  const target = editor(page).getByText(text, { exact: true }).first();
  await expect
    .poll(async () => {
      await target.click();
      await page.keyboard.press(where);
      return page.evaluate((key) => {
        const { $from } = (document.querySelector('.wrriter-prosemirror') as any).editor.state.selection;
        const there = $from.parentOffset === (key === 'Home' ? 0 : $from.parent.content.size);
        return there ? $from.parent.textContent : 'cursor not there';
      }, where);
    })
    .toBe(text);
}

test('Backspace at the start of a list point joins it to the line above', async () => {
  const page = await open('- one\n- two\n- three\n');
  await caretIn(page, 'two', 'Home');
  await page.keyboard.press('Backspace');
  await expect.poll(read).toBe('- onetwo\n- three');
});

// The browser removes the letter itself here, and the editor then asks the key handlers about it
for (const [what, before, after] of [
  ['a line under another', 'text 1\n\ntext 2\n', 'text 1\n\next 2'],
  ['a list point', '- text 1\n- text 2\n', '- text 1\n- ext 2'],
  ['a heading under a line', 'text 1\n\n## text 2\n', 'text 1\n\n## ext 2'],
  ['a heading at the top of the note', '## text 2\n\nmore\n', '## ext 2\n\nmore'],
  ['the only list point', '- text 2\n', '- ext 2']
] as const) {
  test(`Backspace on the first letter of ${what} removes only that letter`, async () => {
    const page = await open(before);
    await caretIn(page, 'text 2', 'Home');
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Backspace');
    await expect.poll(read).toBe(after);
    // The caret stayed at the start of that line
    await page.keyboard.type('T');
    await expect.poll(read).toBe(after.replace('ext 2', 'Text 2'));
  });
}

test('Delete at the end of a list point brings the next one up', async () => {
  const page = await open('- one\n- two\n');
  await caretIn(page, 'one', 'End');
  await page.keyboard.press('Delete');
  await expect.poll(read).toBe('- onetwo');
});

test('"- [x] " and "- [ ] " typed make checkboxes', async () => {
  const page = await open('start\n');
  await caretIn(page, 'start', 'End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('- [x] milk');
  await page.keyboard.press('Enter');
  await page.keyboard.type('bread');
  await expect.poll(read).toBe('start\n\n- [x] milk\n- [ ] bread');
});

test('Tab stays in the note, indents code, and Escape then Tab leaves', async () => {
  const page = await open('plain\n\n```\ncode\n```\n');
  await caretIn(page, 'plain', 'End');
  await page.keyboard.press('Tab');
  await page.keyboard.type('!');
  await expect.poll(read).toContain('plain!');

  await caretIn(page, 'code', 'Home');
  await page.keyboard.press('Tab');
  await expect.poll(read).toContain('```\n  code\n```');
  await page.keyboard.press('Shift+Tab');
  await expect.poll(read).toContain('```\ncode\n```');

  await page.keyboard.press('Escape');
  await page.keyboard.press('Tab');
  await expect
    .poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('.wrriter-prosemirror .cbody'))))
    .toBe(false);
});

test('Backspace at the start of a code block or a callout destroys nothing', async () => {
  const note = 'intro\n\n```\nline1\nline2\n```\n\n> [!info] Head\n> body text\n';
  const page = await open(note);
  await caretIn(page, 'body text', 'Home');
  await page.keyboard.press('Backspace');
  await editor(page).locator('pre').click();
  await page.keyboard.press('Control+Home');
  await editor(page).locator('pre').click({ position: { x: 1, y: 8 } });
  await page.keyboard.press('Home');
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(2500);
  expect(read()).toBe(note.trimEnd());
});

test('Shift+Enter starts a new line that is still there in the file', async () => {
  const page = await open('plain\n\n- point\n');
  await caretIn(page, 'plain', 'End');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('more');
  await caretIn(page, 'point', 'End');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('under');
  await expect.poll(read).toBe('plain\nmore\n\n- point\\\n  under');
  // Drawn as two lines, not one
  const heights = await editor(page)
    .locator('p.edp')
    .evaluateAll((lines) => lines.map((p) => Math.round(p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight))));
  expect(heights).toEqual([2, 2]);
});

test('a picture in a table cell is still a picture, and pasted lists do not break the table', async () => {
  const table = '| a | b |\n| --- | --- |\n| ![cat](cat.png) | x |';
  const page = await open(`${table}\n`);
  await expect(editor(page).locator('td .phw')).toHaveCount(1);
  await editor(page).getByText('x', { exact: true }).click();
  await page.evaluate(() => {
    (document.querySelector('.wrriter-prosemirror') as any).editor.view.pasteHTML('<ul><li>one</li><li>two</li></ul>');
  });
  // The list goes into the cell as lines, and the table stays three lines long
  await expect.poll(read).toBe('| a | b |\n| --- | --- |\n| ![cat](cat.png) | x- one<br>- two |');
});
