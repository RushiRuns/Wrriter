import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * Wide tables in the real app: scroll mode keeps readable columns and scrolls only that table, narrow
 * mode fits the note, a dragged column border changes one column and is saved in the note.
 */

let t: TestApp;
const LONG = 'Vithal Nagar Phata No. 1 Aditya Nagar Saidapur Satara 415001';
const HEAD = Array.from({ length: 8 }, (_, i) => `Col${i}`);
const WIDE = [
  `| ${HEAD.join(' | ')} |`,
  `| ${HEAD.map(() => '---').join(' | ')} |`,
  `| ${HEAD.map(() => LONG).join(' | ')} |`
].join('\n');
const SMALL = '| A | B |\n| --- | --- |\n| 1 | 2 |';
const NOTE = `# Tables\n\n${SMALL}\n\nBetween.\n\n${WIDE}\n\nEnd.\n`;

async function open(settings?: Record<string, unknown>) {
  t = await launchApp({ notes: { 'Tables.md': NOTE }, ...(settings ? { settings } : {}) });
  await t.page.locator('.row').first().click();
  await t.page.waitForSelector('.col .wrriter-prosemirror table');
}

const tables = () =>
  t.page.locator('.tw').evaluateAll((els) =>
    els.map((el) => ({ box: el.clientWidth, content: el.scrollWidth }))
  );

test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

test('scroll mode: only the wide table scrolls, and the small one fits', async () => {
  await open();
  const [small, wide] = await tables();
  expect(small!.content).toBeLessThanOrEqual(small!.box + 1);
  expect(wide!.content).toBeGreaterThan(wide!.box + 50);
});

test('narrow mode: both tables fit the note', async () => {
  await open({ tableOverflow: 'narrow' });
  for (const tbl of await tables()) expect(tbl.content).toBeLessThanOrEqual(tbl.box + 1);
});

test('dragging a column border widens that column and saves the widths in the note', async () => {
  await open();
  const firstHeader = t.page.locator('.tw').nth(0).locator('th').first();
  const before = (await firstHeader.boundingBox())!;
  const x = before.x + before.width; // the border to the right of column A
  const y = before.y + before.height / 2;
  await t.page.mouse.move(x, y);
  await t.page.mouse.down();
  await t.page.mouse.move(x + 60, y, { steps: 6 });
  await t.page.mouse.up();

  const after = (await firstHeader.boundingBox())!;
  expect(after.width).toBeGreaterThan(before.width + 40);

  const file = path.join(t.vaultDir, 'Tables.md');
  await expect
    .poll(() => fs.readFileSync(file, 'utf8'), { timeout: 10000 })
    .toMatch(/<!-- wr-cols: \d+ \d+ -->\n\| A \| B \|/);
  // The other table was not touched
  expect(fs.readFileSync(file, 'utf8')).toContain(WIDE);
});

test('narrow mode: a dragged column cannot push the table past the note', async () => {
  await open({ tableOverflow: 'narrow' });
  const tbl = t.page.locator('.tw').nth(1);
  const header = tbl.locator('th').first();
  const box = (await header.boundingBox())!;
  const x = box.x + box.width;
  const y = box.y + box.height / 2;
  await t.page.mouse.move(x, y);
  await t.page.mouse.down();
  await t.page.mouse.move(x + 900, y, { steps: 8 });
  await t.page.mouse.up();
  const [, wide] = await tables();
  expect(wide!.content).toBeLessThanOrEqual(wide!.box + 1);
});

test('the Settings close button is drawn, and the Wide tables setting switches the mode', async () => {
  await open();
  await t.page.getByRole('button', { name: /Settings/ }).first().click();
  const close = t.page.getByRole('button', { name: 'Close settings' });
  await expect(close).toBeVisible();
  const icon = await close.locator('svg').evaluate((svg) => {
    const r = svg.getBoundingClientRect();
    return { w: r.width, stroke: getComputedStyle(svg).stroke };
  });
  expect(icon.w).toBeGreaterThan(8);
  expect(icon.stroke).not.toBe('none');

  await t.page.getByRole('button', { name: 'Narrow table' }).click();
  const [, wide] = await tables();
  expect(wide!.content).toBeLessThanOrEqual(wide!.box + 1);
  await t.page.getByRole('button', { name: 'Scroll table' }).click();
  const [, wide2] = await tables();
  expect(wide2!.content).toBeGreaterThan(wide2!.box + 50);

  await close.click();
  await expect(close).toBeHidden();
});
