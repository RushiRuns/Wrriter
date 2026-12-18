import { test, expect } from '@playwright/test';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * Picking words: a double-click picks a word, a triple-click the paragraph, a double-click held
 * while the mouse moves grows the pick a word at a time. The same in the note and in the note list.
 */

let t: TestApp;
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

const NOTE = "# Note title here\n\nhello world don't well-known end\n\nsecond paragraph here\n";

async function open(): Promise<void> {
  t = await launchApp({ notes: { 'Note.md': NOTE } });
  await t.page.locator('[data-note-path="Note.md"]').click();
  await expect(t.page.locator('.wrriter-prosemirror').getByText('hello world')).toBeVisible();
}

const selected = () => t.page.evaluate(() => getSelection()!.toString());

/** The middle of a word in a line of text on the page (the line may be split into several pieces) */
const POINT_ON = `(root, w) => {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
  const all = nodes.map((n) => n.data).join('');
  let at = all.indexOf(w) + Math.floor(w.length / 2);
  for (const n of nodes) {
    if (at < n.length) {
      const r = document.createRange();
      r.setStart(n, at);
      r.setEnd(n, at + 1);
      const b = r.getBoundingClientRect();
      return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
    }
    at -= n.length;
  }
  return null;
}`;

async function pointOn(word: string, selector = '.wrriter-prosemirror p:nth-of-type(1)'): Promise<{ x: number; y: number }> {
  return t.page.evaluate(
    ([source, w, sel]) => {
      const root = [...document.querySelectorAll(sel!)].find((e) => e.textContent?.includes(w!)) ?? document.querySelector(sel!)!;
      return (0, eval)(`(${source})`)(root, w);
    },
    [POINT_ON, word, selector]
  );
}

test('double-click picks the word, without the space after it', async () => {
  await open();
  const p = await pointOn('world');
  await t.page.mouse.dblclick(p.x, p.y);
  expect(await selected()).toBe('world');
});

test('double-click keeps "don\'t" and "well-known" in one piece', async () => {
  await open();
  let p = await pointOn("don't");
  await t.page.mouse.dblclick(p.x, p.y);
  expect(await selected()).toBe("don't");
  p = await pointOn('well-known');
  // Not a third press in a row
  await t.page.waitForTimeout(600);
  await t.page.mouse.dblclick(p.x, p.y);
  expect(await selected()).toBe('well-known');
});

test('triple-click picks the whole paragraph', async () => {
  await open();
  const p = await pointOn('world');
  // Three presses in a row, as a hand makes them
  for (const clickCount of [1, 2, 3]) {
    await t.page.mouse.move(p.x, p.y);
    await t.page.mouse.down({ clickCount });
    await t.page.mouse.up({ clickCount });
  }
  // A whole paragraph, so the page counts the paragraph break at its end as well
  expect((await selected()).trim()).toBe("hello world don't well-known end");
});

test('a double-click held while the mouse moves grows the pick a word at a time', async () => {
  await open();
  const from = await pointOn('hello');
  const to = await pointOn("don't");
  await t.page.mouse.move(from.x, from.y);
  await t.page.mouse.down({ clickCount: 1 });
  await t.page.mouse.up({ clickCount: 1 });
  await t.page.mouse.down({ clickCount: 2 });
  // Part way into the third word: the whole word is in the pick
  await t.page.mouse.move(to.x - 2, to.y, { steps: 5 });
  expect(await selected()).toBe("hello world don't");
  await t.page.mouse.up({ clickCount: 2 });
  expect(await selected()).toBe("hello world don't");
});

test('in the note list, double-click picks a word of the preview and triple-click the line', async () => {
  await open();
  const point = await pointOn('world', '[data-note-path="Note.md"] .pv');
  await t.page.mouse.dblclick(point.x, point.y);
  expect(await selected()).toBe('world');
  const dont = await pointOn("don't", '[data-note-path="Note.md"] .pv');
  await t.page.mouse.dblclick(dont.x, dont.y);
  expect(await selected()).toBe("don't");
  await t.page.mouse.click(point.x, point.y, { clickCount: 3 });
  expect(await selected()).toContain('hello world');
});
