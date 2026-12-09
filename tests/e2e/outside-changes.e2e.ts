import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * Another program changes a note that is open: its properties stay as they are on disk (bug 5), and
 * a save made before the change was noticed does not write over it (bug 24).
 */

let t: TestApp;
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

const NOTE = '---\ntags: [oldtag]\n---\n# Note\n\nstart\n';

const start = async (): Promise<Page> => {
  t = await launchApp({ notes: { 'Note.md': NOTE } });
  await t.page.locator('.row').first().click();
  await expect(t.page.locator('.props .htag')).toContainText('oldtag');
  return t.page;
};

const file = (name = 'Note.md') => path.join(t.vaultDir, name);
const saved = (name = 'Note.md') => fs.readFileSync(file(name), 'utf8');
const copies = (dir = '') => fs.readdirSync(path.join(t.vaultDir, dir)).filter((n) => n.includes('(External'));

// The windows hear nothing from the file watcher, as when a save is made before it has reported
const deafToWatcher = () =>
  t.app.evaluate(({ BrowserWindow }) => {
    for (const { webContents } of BrowserWindow.getAllWindows()) {
      const send = webContents.send.bind(webContents);
      webContents.send = (channel: string, ...args: unknown[]) => {
        if (channel !== 'note:saved') send(channel, ...args);
      };
    }
  });

async function typeAtEndOf(page: Page, lineText: string, typed: string): Promise<void> {
  const line = page.locator('.wrriter-prosemirror p', { hasText: lineText });
  await expect
    .poll(async () => {
      await line.click();
      await page.keyboard.press('End');
      return page.evaluate(() => getSelection()?.anchorNode?.textContent ?? '');
    })
    .toContain(lineText);
  await page.keyboard.type(typed);
}

test('5: tags, status and other keys changed outside are kept by the next save', async () => {
  const page = await start();
  fs.writeFileSync(file(), '---\ntags: [newtag]\nstatus: done\nowner: sam\n---\n# Note\n\nstart\n');
  await expect(page.locator('.props .htag')).toContainText('newtag');
  await expect(page.locator('.props .hstatus')).toContainText('done');

  await typeAtEndOf(page, 'start', ' and more');

  await expect.poll(saved).toContain('start and more');
  expect(saved()).toContain('newtag');
  expect(saved()).toContain('status: done');
  expect(saved()).toContain('owner: sam');
  expect(saved()).not.toContain('oldtag');
  expect(copies()).toEqual([]);
});

test('5: a tag rename is not undone by typing in the open note', async () => {
  const page = await start();
  await typeAtEndOf(page, 'start', ' typed');

  const row = page.locator('.fr', { hasText: 'oldtag' });
  if (!(await row.isVisible())) await page.getByRole('button', { name: 'Tags', exact: true }).click();
  await row.click({ button: 'right' });
  await page.getByText('Rename tag', { exact: true }).click();
  const input = page.getByPlaceholder('e.g. Work/V2');
  await input.fill('renamed');
  await input.press('Enter');
  await expect(page.locator('.props .htag')).toContainText('renamed');
  await typeAtEndOf(page, 'start typed', ' again');

  await expect.poll(saved).toContain('start typed again');
  expect(saved()).toContain('renamed');
  expect(saved()).not.toContain('oldtag');
  expect(copies()).toEqual([]);
});

test('24: a change made just after a save is not written over by the next one', async () => {
  const page = await start();
  await deafToWatcher();
  await typeAtEndOf(page, 'start', ' mine');
  await expect.poll(saved, { intervals: [50] }).toContain('start mine');
  fs.writeFileSync(file(), NOTE.replace('start', 'their text'));

  await page.keyboard.type(' more');

  await expect.poll(saved).toContain('start mine more');
  expect(copies()).toHaveLength(1);
  expect(saved(copies()[0]!)).toContain('their text');
  await expect(page.getByText('was edited outside Wrriter')).toBeVisible();
});

test('24: properties changed just after a save are taken, without a copy', async () => {
  const page = await start();
  await deafToWatcher();
  await typeAtEndOf(page, 'start', ' mine');
  await expect.poll(saved, { intervals: [50] }).toContain('start mine');
  fs.writeFileSync(file(), saved().replace('oldtag', 'theirtag'));

  await page.keyboard.type(' more');

  await expect.poll(saved).toContain('start mine more');
  expect(saved()).toContain('theirtag');
  expect(copies()).toEqual([]);
  await expect(page.locator('.props .htag')).toContainText('theirtag');
});

test('24: the same in the quick capture window', async () => {
  const page = await start();
  const opened = t.app.waitForEvent('window');
  await page.evaluate(() => (window as any).wrriter.capture.openQuickCapture());
  const capture = await opened;
  await capture.waitForSelector('.wrriter-prosemirror');
  await capture.locator('.wrriter-prosemirror').click();
  await capture.keyboard.type('An idea');
  const inbox = () => (fs.existsSync(file('Inbox')) ? fs.readdirSync(file('Inbox')) : []);
  const idea = () => saved('Inbox/An idea.md');
  await expect.poll(() => inbox().includes('An idea.md') && idea(), { intervals: [50] }).toContain('An idea');
  fs.writeFileSync(file('Inbox/An idea.md'), 'their idea\n');

  await capture.keyboard.type(' of mine');

  await expect.poll(idea).toContain('An idea of mine');
  expect(copies('Inbox')).toHaveLength(1);
  expect(saved(`Inbox/${copies('Inbox')[0]}`)).toContain('their idea');
});
