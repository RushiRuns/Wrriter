import { test, expect } from '@playwright/test';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * Block handles in the real window. They are drawn only for the block under the pointer, the block
 * holding the caret and folded headings (so big notes stay fast), and must still be there when the
 * pointer goes for them in the margin, and still drag.
 */

let t: TestApp;
test.beforeEach(async () => {
  t = await launchApp({
    settings: { motion: 'reduced' },
    notes: { 'Three.md': 'Alpha paragraph.\n\nBravo paragraph.\n\nCharlie paragraph.\n\n## Folded heading\n\nUnder the heading.\n' }
  });
  await t.page.locator('.row').first().click();
  await t.page.waitForSelector('.col .wrriter-prosemirror p');
});
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

const paragraph = (text: string) => t.page.locator('.wrriter-prosemirror p', { hasText: text });

test('only the block under the pointer has a grip, and it stays while the pointer goes to it', async () => {
  const { page } = t;
  // The caret is in the first block, so that block has a grip; the others have none
  await expect(page.locator('.grip-handle')).toHaveCount(1);

  const bravo = (await paragraph('Bravo').boundingBox())!;
  await page.mouse.move(bravo.x + 30, bravo.y + bravo.height / 2);
  await expect(page.locator('.grip-handle')).toHaveCount(2);
  const gripAt = async (index: number) => (await page.locator('.grip-handle').nth(index).boundingBox())!;
  const bravoGrip = (await gripAt(0)).y > bravo.y - 10 ? await gripAt(0) : await gripAt(1);
  expect(Math.abs(bravoGrip.y - bravo.y)).toBeLessThan(20);

  // The grip is in the margin: going to it must not lose it
  await page.mouse.move(bravoGrip.x + bravoGrip.width / 2, bravoGrip.y + bravoGrip.height / 2, { steps: 8 });
  await expect(page.locator('.grip-handle')).toHaveCount(2);
  await expect(page.locator('.grip-handle').filter({ visible: true })).toHaveCount(2);

  // Another block: the grip moves there and Bravo's goes
  const charlie = (await paragraph('Charlie').boundingBox())!;
  await page.mouse.move(charlie.x + 30, charlie.y + charlie.height / 2);
  await expect(page.locator('.grip-handle')).toHaveCount(2);
  const ys = await page.locator('.grip-handle').evaluateAll((els) => els.map((e) => e.getBoundingClientRect().y));
  expect(Math.max(...ys)).toBeGreaterThan(bravoGrip.y + 10);
});

test('the grip moves the block when it is dragged', async () => {
  const { page } = t;
  const box = (await paragraph('Alpha').boundingBox())!;
  await page.mouse.move(box.x + 30, box.y + box.height / 2);
  const grip = page.locator('.grip-handle').first();
  await expect(grip).toBeVisible();
  const g = (await grip.boundingBox())!;

  const charlie = (await paragraph('Charlie').boundingBox())!;
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2);
  await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2, g.y + 40, { steps: 5 });
  await page.mouse.move(charlie.x + 30, charlie.y + charlie.height + 6, { steps: 10 });
  await page.mouse.up();

  const texts = (await page.locator('.wrriter-prosemirror > p').allTextContents()).map((x) => x.replace(/\s+/g, ' ').trim());
  expect(texts.slice(0, 3)).toEqual(['Bravo paragraph.', 'Charlie paragraph.', 'Alpha paragraph.']);
});

test('the block holding the caret has its grip without the pointer', async () => {
  const { page } = t;
  await paragraph('Bravo').click();
  await page.mouse.move(5, 5); // the pointer is elsewhere
  await expect(page.locator('.grip-handle')).toHaveCount(1);
});

test('a folded heading keeps its arrow', async () => {
  const { page } = t;
  const heading = page.locator('.wrriter-prosemirror h2');
  const box = (await heading.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.locator('.heading-fold-arrow').click();
  await page.mouse.move(5, 5);
  await expect(page.locator('.heading-fold-arrow.is-folded')).toHaveCount(1);
});

test('a click that lands in the same instant the pointer reaches a line keeps the cursor there', async () => {
  const { page } = t;
  // page.mouse.click moves and clicks at once: the grip's redraw would fall in the middle of the click
  for (const word of ['Bravo', 'Charlie', 'Alpha', 'Bravo']) {
    await page.mouse.move(5, 5);
    await page.waitForTimeout(150);
    const box = (await paragraph(word).boundingBox())!;
    await page.mouse.click(box.x + box.width - 5, box.y + box.height / 2);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => getSelection()?.anchorNode?.textContent ?? ''), word).toContain(word);
  }
  // Typing goes where the click was
  await page.keyboard.press('End');
  await page.keyboard.type(' typed');
  await expect(paragraph('Bravo')).toContainText('Bravo paragraph. typed');
  await expect(paragraph('Alpha')).not.toContainText('typed');

  // After clicks the grip still follows the pointer
  const charlie = (await paragraph('Charlie').boundingBox())!;
  await page.mouse.move(charlie.x + 30, charlie.y + charlie.height / 2);
  await expect(page.locator('.grip-handle')).toHaveCount(2);
});
