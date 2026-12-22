import { test, expect, type Page } from '@playwright/test';
import { launchApp, cleanUp, type TestApp } from './app';

/** Choosing a tab moves the panes to its note, and a task list looks like the mockup */

let t: TestApp;
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

const many = Object.fromEntries(
  Array.from({ length: 30 }, (_, i) => {
    const name = `Note ${String(i + 1).padStart(2, '0')}`;
    return [`Watch/${name}.md`, `# ${name}\n\ntext\n`];
  })
);

const notes = {
  'Root.md': '# Root\n\nat the top\n',
  'Career/Companies.md': '# Companies\n\n- [x] first company\n- [x] second company\n- [ ] third company\n',
  'Career/Prep/Guide.md': '# Guide\n\nquestions\n',
  'Career/Prep/Links.md': '# Links\n\nSee [[Root]]\n',
  ...many
};

const editor = (page: Page) => page.locator('.wrriter-prosemirror');
const row = (page: Page, notePath: string) => page.locator(`[data-note-path="${notePath}"]`);
const folderRow = (page: Page, name: string) => page.locator('.fr', { hasText: name });
const tab = (page: Page, notePath: string) => page.locator(`.tstr-tab[title="${notePath}"]`);

test('the folder and the list follow the chosen tab', async () => {
  t = await launchApp({ notes });
  const { page } = t;

  await folderRow(page, 'Career').locator('[aria-label="Expand folder"]').click();
  await folderRow(page, 'Prep').click();
  await row(page, 'Career/Prep/Guide.md').click();
  await expect(editor(page).locator('h1')).toHaveText('Guide');

  await folderRow(page, 'Watch').click();
  await page.locator('[data-note-path^="Watch/"]').first().waitFor();
  await page.locator('.notes-scroll').evaluate((el) => (el.scrollTop = el.scrollHeight));
  const last = page.locator('[data-note-path^="Watch/"]').last();
  const lastPath = (await last.getAttribute('data-note-path'))!;
  await last.click({ modifiers: ['Control'] });
  await expect(tab(page, lastPath)).toBeVisible();

  await tab(page, 'Career/Prep/Guide.md').click();
  await expect(editor(page).locator('h1')).toHaveText('Guide');
  await expect(page.locator('.fr.sel')).toContainText('Prep');
  await expect(row(page, 'Career/Prep/Guide.md')).toBeInViewport();
  await expect(row(page, lastPath)).toHaveCount(0);

  // The other way, to a row far down a long list: it is scrolled to
  await page.locator('.notes-scroll').evaluate((el) => (el.scrollTop = 0));
  await tab(page, lastPath).click();
  await expect(page.locator('.fr.sel')).toContainText('Watch');
  await expect(row(page, lastPath)).toBeInViewport();
});

test('a finished task has a tick, sits close to the next and has no box in the preview', async () => {
  t = await launchApp({ notes });
  const { page } = t;

  await folderRow(page, 'Career').click();
  await row(page, 'Career/Companies.md').click();
  await expect(editor(page).locator('.task')).toHaveCount(3);
  await expect(row(page, 'Career/Companies.md')).toContainText('first company');
  await expect(row(page, 'Career/Companies.md')).not.toContainText('[x]');

  const tick = editor(page).locator('.task.done .chk-tick-svg').first();
  expect(await tick.evaluate((el) => el.namespaceURI)).toBe('http://www.w3.org/2000/svg');
  expect((await tick.boundingBox())!.width).toBeGreaterThan(8);

  const tops = await editor(page)
    .locator('.task')
    .evaluateAll((items) => items.map((el) => (el as HTMLElement).offsetTop));
  expect(tops[1]! - tops[0]!).toBeLessThanOrEqual(36);

  await expect(editor(page).locator('.task.done .task-content').first()).toHaveAttribute('spellcheck', 'false');
  await editor(page).locator('.task').nth(2).locator('.chk').click();
  await expect(editor(page).locator('.task.done')).toHaveCount(3);

  await page.screenshot({ path: 'test-results/task-list.png' });
});

test('the folder and the list follow links, Back, Forward and the quick switcher', async () => {
  t = await launchApp({ notes });
  const { page } = t;

  await folderRow(page, 'Career').locator('[aria-label="Expand folder"]').click();
  await folderRow(page, 'Prep').click();
  await row(page, 'Career/Prep/Links.md').click();
  await expect(editor(page).locator('h1')).toHaveText('Links');

  await editor(page).getByText('Root', { exact: true }).click();
  await expect(editor(page).locator('h1')).toHaveText('Root');
  await expect(page.locator('.fr.sel')).toContainText('Notes');
  await expect(row(page, 'Root.md')).toBeInViewport();

  await page.keyboard.press('Alt+ArrowLeft');
  await expect(editor(page).locator('h1')).toHaveText('Links');
  await expect(page.locator('.fr.sel')).toContainText('Prep');
  await expect(row(page, 'Career/Prep/Links.md')).toBeInViewport();

  await page.keyboard.press('Alt+ArrowRight');
  await expect(editor(page).locator('h1')).toHaveText('Root');
  await expect(page.locator('.fr.sel')).toContainText('Notes');

  await page.keyboard.press('Control+p');
  await page.locator('.quick-switcher-in').fill('Companies');
  await expect(page.locator('.quick-switcher-item.sel')).toContainText('Companies');
  await page.keyboard.press('Enter');
  await expect(editor(page).locator('h1')).toHaveText('Companies');
  await expect(page.locator('.fr.sel')).toContainText('Career');
  await expect(row(page, 'Career/Companies.md')).toBeInViewport();
});
