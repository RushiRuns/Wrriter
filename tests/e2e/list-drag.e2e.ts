import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/** One point of a list picked up by its handle with the mouse, checked by the note's file */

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

const line = (page: Page, text: string) => page.locator('.wrriter-prosemirror').getByText(text, { exact: true });

async function open(text: string): Promise<Page> {
  t = await launchApp({ notes: { 'n.md': text } });
  const { page } = t;
  await page.locator('.row[data-note-path="n.md"]').click();
  await expect(page.locator('.wrriter-prosemirror > *').first()).toBeVisible();
  return page;
}

/**
 * Points at the line, walks across to its handle as a hand does, and drags it so the pointer ends at
 * the height of `onto`: its lower edge, or its upper edge. `right` moves the pointer into the text.
 */
async function drag(page: Page, point: string, onto: string, edge: 'top' | 'bottom', right = false): Promise<void> {
  const from = (await line(page, point).boundingBox())!;
  const y = from.y + from.height / 2;
  await page.mouse.move(from.x + 10, y);
  const grip = page.locator('.grip-handle').last();
  await expect(grip).toBeVisible();
  const handle = (await grip.boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, y, { steps: 10 });
  await page.mouse.down();
  const to = (await line(page, onto).boundingBox())!;
  await page.mouse.move(right ? to.x + 60 : handle.x, edge === 'top' ? to.y + 1 : to.y + to.height - 1, { steps: 12 });
  await page.mouse.up();
}

test('a checkbox has a handle that can be reached, and keeps its tick when dragged', async () => {
  const page = await open('- [ ] todo\n- [x] done\n');
  await drag(page, 'done', 'todo', 'top');
  await expect.poll(read).toBe('- [x] done\n- [ ] todo');
});

test('a point moves to another list', async () => {
  const page = await open('- alpha\n- bravo\n\nbetween\n\n1. uno\n2. dos\n');
  await drag(page, 'alpha', 'uno', 'bottom');
  await expect.poll(read).toBe('- bravo\n\nbetween\n\n1. uno\n2. alpha\n3. dos');
});

test('a point dropped further right becomes a sub-point', async () => {
  const page = await open('- alpha\n- bravo\n');
  await drag(page, 'bravo', 'alpha', 'bottom', true);
  await expect.poll(read).toBe('- alpha\n  - bravo');
});

test('a line shows where the point will land, and steps inwards for a sub-point', async () => {
  const page = await open('- alpha\n- bravo\n- charlie\n');
  const from = (await line(page, 'charlie').boundingBox())!;
  const y = from.y + from.height / 2;
  await page.mouse.move(from.x + 10, y);
  const grip = page.locator('.grip-handle').last();
  await expect(grip).toBeVisible();
  const handle = (await grip.boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, y, { steps: 10 });
  await page.mouse.down();
  const to = (await line(page, 'alpha').boundingBox())!;
  const marker = page.locator('.wr-drop-indicator');
  // The line itself must be on screen, at the height of the place it points to
  const drawn = async () => {
    await expect(marker).toBeVisible();
    return (await marker.boundingBox())!;
  };

  await page.mouse.move(handle.x, to.y + to.height - 1, { steps: 8 });
  // It glides to its place, so it is waited for
  await expect.poll(async () => Math.abs((await drawn()).y - (to.y + to.height))).toBeLessThan(4);
  const beside = await drawn();
  await expect(marker).not.toHaveClass(/wr-drop-sub/);

  await page.mouse.move(to.x + 60, to.y + to.height - 1, { steps: 8 });
  await expect(marker).toHaveClass(/wr-drop-sub/);
  expect((await drawn()).x - beside.x).toBeGreaterThan(20);

  await page.keyboard.press('Escape');
  await expect(marker).toHaveCount(0);
  await page.mouse.up();
});
