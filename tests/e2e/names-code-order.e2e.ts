import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp, type LaunchOptions } from './app';

/**
 * "[[" in code (bug 21), the name field of a long note name (bug 32) and manual order (bug 33),
 * checked by what ends up on screen and in the vault. The numbers are those of the bug scan report.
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
const md = () => fs.readdirSync(at('')).filter((f) => f.endsWith('.md')).sort();
const editor = (page: Page) => page.locator('.wrriter-prosemirror');
const row = (page: Page, note: string) => page.locator(`.row[data-note-path="${note}"]`);
const popup = (page: Page) => page.locator('.wls-popover');

// ---------------------------------------------------------------- 21: [[ in code

test('21: "[[" in a code block is only code, and Enter is a new line', async () => {
  const page = await start({
    notes: { 'Some Note.md': '# Some Note\n', 'n.md': '# n\n\n```js\nlet a\n```\n\nafter\n' }
  });
  await row(page, 'n.md').click();
  await editor(page).getByText('let a').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('const m = [[');
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.keyboard.type('if [[Some');
  await page.waitForTimeout(500);
  await page.keyboard.press('Tab');
  await expect.poll(() => read('n.md')).toContain('const m = [[\nif [[Some');
  expect(read('n.md')).not.toContain('Some Note');
});

test('21: "[[" between backticks is left alone, and still links in prose', async () => {
  const page = await start({ notes: { 'Some Note.md': '# Some Note\n', 'n.md': '# n\n\nstart\n' } });
  await row(page, 'n.md').click();
  await editor(page).getByText('start').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' `x[[');
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await page.keyboard.type('see [[Some');
  await page.waitForTimeout(500);
  await page.keyboard.press('Enter');
  await expect.poll(() => read('n.md')).toContain('see [[Some Note]]');
  expect(read('n.md')).toContain('start `x[[');
});

test('21: clicking after "[[words" already there does not offer to replace them', async () => {
  const page = await start({
    notes: { 'Some Note.md': '# Some Note\n', 'n.md': '# n\n\nsee [[some words\n\nother\n' }
  });
  await row(page, 'n.md').click();
  await editor(page).getByText('see').click();
  await page.keyboard.press('End');
  await page.waitForTimeout(500);
  await expect(popup(page)).toHaveCount(0);
  await page.keyboard.press('Enter');
  await page.keyboard.type('below');
  await expect.poll(() => read('n.md')).toContain('below');
  expect(read('n.md')).toContain('some words');
  expect(read('n.md')).not.toContain('Some Note');
});

test('21: once the suggestions are clicked away, Enter is a new line again', async () => {
  const page = await start({ notes: { 'Some Note.md': '# Some Note\n', 'n.md': '# n\n\nstart\n' } });
  await row(page, 'n.md').click();
  await editor(page).getByText('start').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' [[Some');
  await expect(popup(page)).toBeVisible();
  // A click outside the editor, which then has its focus back with the caret where it was
  await page.locator('.tb').click({ position: { x: 300, y: 20 } });
  await expect(popup(page)).toHaveCount(0);
  await editor(page).evaluate((dom: HTMLElement) => dom.focus());
  await page.keyboard.press('Enter');
  await page.keyboard.type('below');
  await expect.poll(() => read('n.md')).toContain('below');
  expect(read('n.md')).not.toContain('Some Note');
});

test('21: pasting "[[words" does not offer to replace them', async () => {
  const page = await start({ notes: { 'Some Note.md': '# Some Note\n', 'n.md': '# n\n\nstart\n' } });
  await row(page, 'n.md').click();
  await editor(page).getByText('start').click();
  await page.keyboard.press('End');
  // A paste with its own data, so the computer's clipboard is not touched
  await editor(page).evaluate((dom) => {
    const data = new DataTransfer();
    data.setData('text/plain', ' see [[Some');
    dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await expect(editor(page)).toContainText('see [[Some');
  await page.waitForTimeout(500);
  await expect(popup(page)).toHaveCount(0);
});

// ---------------------------------------------------------------- 32: long names

const LONG = 'A very long note name that goes well past the sixty characters of the field';

test('32: opening the name field of a long name and leaving it renames nothing', async () => {
  const page = await start({ notes: { [`${LONG}.md`]: `# ${LONG}\n\nbody\n` } });
  await row(page, `${LONG}.md`).click();
  const name = page.locator('.pnb');
  await expect(name).toHaveText(LONG);

  const input = page.locator('input.rin');
  for (const leave of [() => editor(page).getByText('body').click(), () => input.press('Enter'), () => input.press('Escape')]) {
    await name.click();
    await expect(input).toHaveValue(LONG);
    await leave();
    await expect(input).toHaveCount(0);
  }
  await page.waitForTimeout(1500);
  expect(md()).toEqual([`${LONG}.md`]);
});

test('32: a long name can be edited without losing its end', async () => {
  const page = await start({ notes: { [`${LONG}.md`]: `# ${LONG}\n` } });
  await row(page, `${LONG}.md`).click();
  await page.locator('.pnb').click();
  const input = page.locator('input.rin');
  await page.keyboard.press('Home');
  for (let i = 0; i < 'A very'.length; i++) await page.keyboard.press('Delete');
  await page.keyboard.type('One');
  await input.press('Enter');
  await expect.poll(md).toEqual([`${LONG.replace('A very', 'One')}.md`]);
});

test('32: a short name still takes at most sixty typed characters', async () => {
  const page = await start({ notes: { 'short.md': '# short\n' } });
  await row(page, 'short.md').click();
  await page.locator('.pnb').click();
  const input = page.locator('input.rin');
  await expect(input).toHaveValue('short');
  await page.keyboard.type('b'.repeat(70));
  await expect(input).toHaveValue('b'.repeat(60));
  await input.press('Enter');
  await expect.poll(md).toEqual([`${'b'.repeat(60)}.md`]);
});

// ---------------------------------------------------------------- 33: manual order

const shown = (page: Page) =>
  page.locator('.row[data-note-path]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-note-path')!));

async function moveUp(page: Page, note: string): Promise<void> {
  await row(page, note).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Move note up/ }).click();
}

/** Drags one row onto the top or bottom half of another */
async function drag(page: Page, from: string, to: string, half: 'top' | 'bottom'): Promise<void> {
  const box = (await row(page, to).boundingBox())!;
  await row(page, from).dragTo(row(page, to), {
    targetPosition: { x: box.width / 2, y: half === 'top' ? 8 : box.height - 8 }
  });
}

for (const folder of ['', 'Work/']) {
  test(`33: Move up and dragging put notes where asked ${folder ? 'in a folder' : 'in All notes'}`, async () => {
    const page = await start({
      notes: Object.fromEntries(['A', 'B', 'C', 'D'].map((n) => [`${folder}${n}.md`, `# ${n}\n`]))
    });
    if (folder) await page.locator('.fr').filter({ hasText: 'Work' }).first().click();
    await expect.poll(async () => (await shown(page)).length, { timeout: 30_000 }).toBe(4);
    const names = async () => (await shown(page)).map((p) => p.slice(folder.length, -3)).join('');
    const path_ = (n: string) => `${folder}${n}.md`;

    // Whatever order they start in, move the third one up
    const before = (await names()).split('');
    await moveUp(page, path_(before[2]!));
    const swapped = [before[0], before[2], before[1], before[3]] as string[];
    await expect.poll(names).toBe(swapped.join(''));

    // Drag the last above the first, then the first below the third
    await drag(page, path_(swapped[3]!), path_(swapped[0]!), 'top');
    const dragged = [swapped[3], swapped[0], swapped[1], swapped[2]] as string[];
    await expect.poll(names).toBe(dragged.join(''));
    await drag(page, path_(dragged[0]!), path_(dragged[2]!), 'bottom');
    const last = [dragged[1], dragged[2], dragged[0], dragged[3]].join('');
    await expect.poll(names).toBe(last);

    // It is still so when the list is read again
    await page.waitForTimeout(1500);
    expect(await names()).toBe(last);
  });
}
