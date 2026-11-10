import { test, expect } from '@playwright/test';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * Search and the tag list in the real window: snippets are fetched for the rows on screen only, the
 * folder: filter ignores case, and a parent tag shows the same kind of number whether or not it has
 * notes of its own.
 */

let t: TestApp;

/** The index starts a few seconds after the window; searching before it is ready finds nothing, so wait for it */
async function waitForIndex(page: import('@playwright/test').Page, query: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(async (q) => {
          const res = await (window as unknown as { wrriter: any }).wrriter.index.search({ query: q, limit: 1 });
          return res.ok ? res.value.length : 0;
        }, query),
      { timeout: 60_000 }
    )
    .toBeGreaterThan(0);
}
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

test('snippets show for the rows on screen, and for the rows that scroll into view', async () => {
  const notes: Record<string, string> = {};
  for (let i = 0; i < 80; i++) notes[`Harvest ${String(i).padStart(2, '0')}.md`] = `# Harvest ${i}

The harvest moon rose over field ${i}.
`;
  t = await launchApp({ notes });
  const { page } = t;

  await waitForIndex(page, 'harvest');
  await page.getByTitle('Search (Ctrl+Shift+F)').click();
  await page.getByPlaceholder(/Search notes/).fill('harvest');

  // Rows are drawn only for what is on screen (plus a few), and each of them gets its snippet
  await expect(page.locator('.sr-snippet mark').first()).toBeVisible({ timeout: 30_000 });
  const drawn = await page.locator('.sr-snippet').count();
  expect(drawn).toBeGreaterThan(0);
  expect(drawn).toBeLessThan(80);
  await expect.poll(async () => page.locator('.sr-snippet:not(:has(mark))').count()).toBe(0);

  // Scroll to the end: the rows that come into view get theirs too
  await page.locator('.search-view .notes-scroll').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(page.locator('.sr-snippet', { hasText: 'field 0' }).first()).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => page.locator('.sr-snippet:not(:has(mark))').count()).toBe(0);
});

test('folder: finds a folder whatever the case', async () => {
  t = await launchApp({
    notes: { 'Work/Plan.md': '# Plan\n\nquarterly review\n', 'Home/Chores.md': '# Chores\n\nquarterly review\n' }
  });
  const { page } = t;
  await waitForIndex(page, 'quarterly');
  await page.getByTitle('Search (Ctrl+Shift+F)').click();
  await page.getByPlaceholder(/Search notes/).fill('folder:WORK quarterly');
  const results = page.locator('.search-view');
  await expect(results.getByText('Plan', { exact: true }).first()).toBeVisible({ timeout: 20_000 });
  await expect(results.getByText('Chores', { exact: true })).toHaveCount(0);
});

test('a parent tag shows the number of different notes under it, with or without notes of its own', async () => {
  t = await launchApp({
    notes: {
      'n1.md': '---\ntags: [work, work/a]\n---\n# One\n',
      'n2.md': '---\ntags: [work/a]\n---\n# Two\n',
      'n3.md': '---\ntags: [work/b]\n---\n# Three\n',
      'n4.md': '---\ntags: [proj/x]\n---\n# Four\n',
      'n5.md': '---\ntags: [proj/y]\n---\n# Five\n'
    }
  });
  const { page } = t;
  await page.getByTitle('Tags').click();

  const count = (name: string) => page.locator('.fr', { hasText: `#${name}` }).first().locator('.ct');
  await expect(count('work')).toHaveText('3', { timeout: 20_000 }); // n1, n2, n3: the note with two tags once
  await expect(count('proj')).toHaveText('2'); // a parent with no notes of its own
});
