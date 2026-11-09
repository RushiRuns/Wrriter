import { test, expect } from '@playwright/test';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * A big note in the real editor (checklist: Replace all of 5,000 matches in a 1 MB note in under 1 s,
 * measured and reported). The earlier test ran the core function on a bare schema, which is fast; what
 * the user waits for is the whole window: the transaction, everything that looks at it afterwards, the
 * decorations of a 10,000 block note and the redraw. This test types in the real find bar, presses
 * Replace all, and times it until the text on screen has changed.
 *
 * History (see issue 52 in the audit report): Replace all took about 11 s here, opening the big note
 * 13 s and the find box 4 s. The block handles made 20,000 decorations, and Replace all made 5,000
 * steps, which TipTap and the undo history map through each other (time grows with the square of the
 * steps). Handles now exist only for the block under the pointer or caret, and Replace all is one step.
 */

let t: TestApp;

function bigNote(): string {
  let text = '# Big note\n\n';
  for (let i = 0; i < 5000; i++) text += `Block ${i}: testing TARGET_TERM in Wrriter notes.\n\n`;
  while (text.length < 1024 * 1024) text += 'Extra padding line for the one megabyte note.\n\n';
  return text;
}

test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

test('Replace all of 5,000 matches in a 1 MB note takes under a second in the real editor', async () => {
  test.setTimeout(240_000);
  const note = bigNote();
  expect(note.length).toBeGreaterThanOrEqual(1024 * 1024);
  t = await launchApp({ notes: { 'Big.md': note, 'Small.md': '# Small\n\nhi\n' } });
  const { page } = t;

  // The first note opened after a start waits for the search index to start (about 5 s on a cold
  // start, whatever the note), so a small note is opened first and the big note is timed on its own
  await page.locator('.row', { hasText: 'Small' }).first().click();
  await expect(page.locator('.wrriter-prosemirror')).toContainText('hi');

  const openStart = Date.now();
  await page.locator('.row', { hasText: 'Big' }).first().click();
  await page.waitForFunction(
    () => document.querySelector('.wrriter-prosemirror')?.textContent?.includes('TARGET_TERM'),
    null,
    { timeout: 120_000 }
  );
  const openMs = Date.now() - openStart;

  await page.locator('.wrriter-prosemirror').click();
  await page.keyboard.press('Control+h');
  const findStart = Date.now();
  await page.getByPlaceholder('Find').fill('TARGET_TERM');
  await expect(page.getByText(/5,?000/).first()).toBeVisible({ timeout: 30_000 });
  const findMs = Date.now() - findStart;
  await page.getByPlaceholder('Replace').fill('DONE_TERM');

  const replaceStart = Date.now();
  await page.evaluate(() => (document.querySelector('[title^="Replace all"]') as HTMLElement).click());
  await page.waitForFunction(
    () => !document.querySelector('.wrriter-prosemirror')?.textContent?.includes('TARGET_TERM'),
    null,
    { timeout: 60_000, polling: 50 }
  );
  const replaceMs = Date.now() - replaceStart;

  const text = await page.locator('.wrriter-prosemirror').textContent();
  expect(text).toContain('DONE_TERM');
  expect(text).not.toContain('TARGET_TERM');

  console.log(
    `1 MB note, 5,000 matches: open ${openMs} ms, find box ${findMs} ms, Replace all ${replaceMs} ms (spec for Replace all: under 1000 ms)`
  );
  expect(replaceMs).toBeLessThan(1000);
  // Loose ceilings that catch a return of the old slowness (open was 13 s and the find box 4 s)
  expect(openMs).toBeLessThan(5000);
  expect(findMs).toBeLessThan(4000);
});


test('typing in a 1 MB note stays responsive', async () => {
  test.setTimeout(240_000);
  t = await launchApp({ notes: { 'Big.md': bigNote(), 'Small.md': '# Small\n\nhi\n' } });
  const { page } = t;
  await page.locator('.row', { hasText: 'Small' }).first().click();
  await expect(page.locator('.wrriter-prosemirror')).toContainText('hi');
  await page.locator('.row', { hasText: 'Big' }).first().click();
  await expect(page.locator('.wrriter-prosemirror')).toContainText('TARGET_TERM', { timeout: 120_000 });

  // Click into a paragraph in the middle of the note, then time each key from the key to the next frame
  await page.locator('.wrriter-prosemirror p', { hasText: 'Block 2500:' }).first().click();
  await page.evaluate(() => {
    const w = window as unknown as { __keyTimes: number[] };
    w.__keyTimes = [];
    document.addEventListener(
      'keydown',
      () => {
        const start = performance.now();
        requestAnimationFrame(() => requestAnimationFrame(() => w.__keyTimes.push(performance.now() - start)));
      },
      true
    );
  });
  await page.keyboard.type('the quick brown fox', { delay: 120 });
  await page.waitForTimeout(300);
  const times = (await page.evaluate(() => (window as unknown as { __keyTimes: number[] }).__keyTimes)).sort((a, b) => a - b);
  const median = times[Math.floor(times.length / 2)]!;
  const worst = times[times.length - 1]!;
  console.log(`typing in a 1 MB note: ${times.length} keys, median ${Math.round(median)} ms, worst ${Math.round(worst)} ms`);
  expect(times.length).toBeGreaterThanOrEqual(15);
  // A small note answers in about 12 ms and this one in 50 to 90 ms (mostly the browser's own layout), so
  // the ceiling is loose: it catches a return of the old per-key cost, not small changes
  expect(median).toBeLessThan(150);
});
