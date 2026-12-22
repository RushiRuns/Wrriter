import { test, expect, type Page } from '@playwright/test';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * A selected picture or attached file has no text toolbar (its buttons change text, and there is
 * none). The picture keeps its own Left / Center / Right menu.
 */

let t: TestApp | undefined;

test.afterEach(async () => {
  if (!t) return;
  await t.close().catch(() => {});
  cleanUp(t);
  t = undefined;
});

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="420" height="300"><rect width="420" height="300" fill="#223"/></svg>';

async function open(): Promise<Page> {
  t = await launchApp({
    notes: {
      'n.md': '# Head\n\nsome words here\n\n![p|420](p.svg)\n\n[report.pdf](report.pdf)\n',
      'p.svg': SVG,
      'report.pdf': 'x'
    }
  });
  const { page } = t;
  await page.locator('.row[data-note-path="n.md"]').click();
  await expect(page.locator('.phw img')).toBeVisible();
  return page;
}

const toolbar = (page: Page) => page.locator('.ftb:not(.leaving)');
/** A word selected first, so there is a toolbar that has to go away */
const selectWord = async (page: Page) => {
  await page.locator('.wrriter-prosemirror h1').dblclick();
  await expect(toolbar(page)).toBeVisible();
};

test('a selected picture shows its own menu and no text toolbar', async () => {
  const page = await open();
  await selectWord(page);
  await page.locator('.phw img').click();
  await expect(page.locator('.phw .phbar')).toBeVisible();
  await expect(toolbar(page)).toHaveCount(0);

  // Text selected again brings the toolbar back
  await selectWord(page);
});

test('a selected attached file shows no text toolbar', async () => {
  const page = await open();
  await selectWord(page);
  await page.locator('.fchip .fname').click();
  await expect(toolbar(page)).toHaveCount(0);
});
