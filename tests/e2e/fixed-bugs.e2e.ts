import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { launchApp, cleanUp, type TestApp, type LaunchOptions } from './app';

/**
 * Fixes to moves, renames, links, tags, folders and editor keys, checked in the real app by what ends
 * up in the vault's files and on screen. The numbers are those of the bug scan report.
 */

let t: TestApp | undefined;

test.afterEach(async () => {
  if (!t) return;
  await t.close().catch(() => {});
  unlockAll(t.vaultDir);
  cleanUp(t);
  t = undefined;
});

async function start(options: LaunchOptions): Promise<Page> {
  t = await launchApp(options);
  return t.page;
}
async function restart(): Promise<Page> {
  const reuse = { vaultDir: t!.vaultDir, dataDir: t!.dataDir };
  await t!.close();
  t = await launchApp({ reuse });
  return t.page;
}

function unlockAll(dir: string): void {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) unlockAll(full);
    else fs.chmodSync(full, 0o666);
  }
}

const at = (rel: string) => path.join(t!.vaultDir, rel);
const read = (rel: string) => fs.readFileSync(at(rel), 'utf8');
const readIfThere = (rel: string) => (fs.existsSync(at(rel)) ? read(rel) : '');
const md = (folder = '') => fs.readdirSync(at(folder)).filter((f) => f.endsWith('.md')).sort();

const editor = (page: Page) => page.locator('.wrriter-prosemirror');
const row = (page: Page, note: string) => page.locator(`.row[data-note-path="${note}"]`);
const folderRow = (page: Page, name: string) =>
  page.locator('.fr').filter({ has: page.locator('.nm', { hasText: new RegExp(`^${name}$`) }) });
// A menu item's name ends with its shortcut, where it has one
const menuItem = (page: Page, name: string) =>
  page.getByRole('menuitem', { name: new RegExp(`^${name.replace(/\./g, '\\.')}( (F\\d+|\\S*\\+\\S+|Del))?$`) });

async function noteMenu(page: Page, note: string, item: string): Promise<void> {
  await row(page, note).click({ button: 'right' });
  await menuItem(page, item).click();
}

async function moveNote(page: Page, note: string, folder: string): Promise<void> {
  await row(page, note).click({ button: 'right' });
  await menuItem(page, 'Move to folder').hover();
  await page.getByRole('menu', { name: 'Move to folder' }).getByRole('menuitem', { name: folder, exact: true }).click();
}

/** Renames the open note in the title field */
async function renameOpenNote(page: Page, name: string): Promise<void> {
  await page.keyboard.press('F2');
  const input = page.locator('input.rin');
  await input.fill(name);
  await input.press('Enter');
}

async function renameFolder(page: Page, folder: string, name: string): Promise<void> {
  await folderRow(page, folder).click({ button: 'right' });
  await menuItem(page, 'Rename').click();
  const input = page.locator('input:focus');
  await input.fill(name);
  await input.press('Enter');
}

async function renameTag(page: Page, tag: string, to: string): Promise<void> {
  await page.getByRole('button', { name: /^Tags/ }).or(page.getByTitle('Tags')).first().click();
  await folderRow(page, `#${tag}`).click({ button: 'right' });
  await menuItem(page, 'Rename tag').click();
  const input = page.getByPlaceholder('e.g. Work/V2');
  await input.fill(to);
  await input.press('Enter');
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpEcwAAAABJRU5ErkJggg==',
  'base64'
);
function putPicture(): void {
  fs.mkdirSync(at('attachments'), { recursive: true });
  fs.writeFileSync(at('attachments/p.png'), PNG);
}
const pictureShows = (page: Page) =>
  expect
    .poll(() => editor(page).locator('img').first().evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);

// ---------------------------------------------------------------- names, pins, attachments, links

test('2: a new note titled like an existing one, or a move onto a same name, replaces nothing', async () => {
  const page = await start({
    notes: {
      'Meeting.md': '# Meeting\n\nthe original\n',
      'Other.md': '# Other\n',
      'Inbox/n.md': '# n\n\nfrom inbox\n',
      'Work/n.md': '# n\n\nfrom work\n'
    }
  });
  await row(page, 'Other.md').click();
  await page.keyboard.press('Control+n');
  await expect(editor(page)).not.toContainText('Other');
  await page.waitForTimeout(500);
  await page.keyboard.type('Meeting');
  await page.waitForTimeout(2000);
  await row(page, 'Other.md').click();
  await page.waitForTimeout(2000);
  expect(read('Meeting.md')).toBe('# Meeting\n\nthe original\n');
  const added = md().filter((f) => f !== 'Meeting.md' && f !== 'Other.md');
  expect(added).toHaveLength(1);
  expect(added[0]).toMatch(/^Meeting.+\.md$/);

  await folderRow(page, 'Inbox').click();
  await moveNote(page, 'Inbox/n.md', 'Work');
  await expect.poll(() => md('Work').length).toBe(2);
  expect(read('Work/n.md')).toContain('from work');
  const moved = md('Work').find((f) => f !== 'n.md')!;
  expect(read(`Work/${moved}`)).toContain('from inbox');
  await expect(page.getByText(/Moved to Work/)).toContainText(moved.replace(/\.md$/, ''));
});

test('34: a pin stays with its note when the note is renamed', async () => {
  const page = await start({ notes: { 'a.md': '# a\n', 'c.md': '# c\n' } });
  await noteMenu(page, 'a.md', 'Pin note');
  await expect(row(page, 'a.md').locator('.rtx svg')).toHaveCount(1);
  await row(page, 'a.md').click();
  await renameOpenNote(page, 'b');
  await expect(row(page, 'b.md').locator('.rtx svg')).toHaveCount(1);

  fs.writeFileSync(at('a.md'), '# a again\n');
  await expect(row(page, 'a.md')).toBeVisible();
  await expect(row(page, 'a.md').locator('.rtx svg')).toHaveCount(0);
  expect(JSON.parse(read('.wrriter/pins.json')).pins).toEqual(['b.md']);
});

test('35: pictures still show after their note or folder moves, and a rename leaves other links', async () => {
  const page = await start({
    folders: ['B', 'Work'],
    notes: {
      'A/deep.md': '# deep\n\n![p](../attachments/p.png)\n',
      'n.md': '# n\n\n![p](attachments/p.png)\n',
      'Other/x.md': '# x\n\n[see](Alpha/N.md)\n',
      'Other/Alpha/N.md': '# N\n',
      'Alpha/N.md': '# N\n'
    }
  });
  putPicture();

  await moveNote(page, 'n.md', 'Work');
  await expect.poll(() => readIfThere('Work/n.md')).toContain('(../attachments/p.png)');
  await folderRow(page, 'Work').click();
  await row(page, 'Work/n.md').click();
  await pictureShows(page);

  await folderRow(page, 'A').click({ button: 'right' });
  await menuItem(page, 'Move folder').hover();
  await page.getByRole('menu', { name: 'Move folder' }).getByRole('menuitem', { name: 'B', exact: true }).click();
  await expect.poll(() => readIfThere('B/A/deep.md')).toContain('(../../attachments/p.png)');

  await renameFolder(page, 'Alpha', 'Omega');
  await expect.poll(() => fs.existsSync(at('Omega/N.md'))).toBe(true);
  await page.waitForTimeout(2000);
  expect(read('Other/x.md')).toBe('# x\n\n[see](Alpha/N.md)\n');
});

test('36: links written in another case, with %20 or with a heading follow a rename', async () => {
  const page = await start({
    notes: {
      'Projects/Alpha/N.md': '# N\n',
      'My Note.md': '# My Note\n\n## sec\n',
      'links.md': '# links\n\n[[projects/alpha/N]]\n\n[one](My%20Note.md)\n\n[two](My Note.md#sec)\n'
    }
  });
  await folderRow(page, 'Projects').locator('.ftg').click();
  await renameFolder(page, 'Alpha', 'Beta');
  await expect.poll(() => read('links.md')).toMatch(/\[\[Projects\/Beta\/N(\|[^\]]*)?\]\]/i);

  await row(page, 'My Note.md').click();
  await renameOpenNote(page, 'Your Note');
  await expect.poll(() => read('links.md')).not.toMatch(/My(%20| )Note\.md/);
  const text = read('links.md');
  expect(text).toMatch(/\[one\]\(<?Your(%20| )Note\.md>?\)/);
  expect(text).toMatch(/\[two\]\(<?Your(%20| )Note\.md#sec>?\)/);
});

// ---------------------------------------------------------------- tag and link jobs

const tagged = (tag: string, body: string) => `---\ntags:\n  - "${tag}"\n---\n\n${body}\n`;
const many = (count: number, tag: string) =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [`bulk/n${i}.md`, tagged(tag, `note ${i}`)]));
const rewritten = (needle: string) => md('bulk').filter((f) => read(`bulk/${f}`).includes(needle)).length;

test('a right-click on a tag opens its menu, which closes like any other', async () => {
  const page = await start({ notes: { 'a.md': tagged('work', 'a'), 'b.md': tagged('home', 'b') } });
  await page.getByRole('button', { name: 'Tags', exact: true }).click();

  await folderRow(page, '#work').click({ button: 'right' });
  await expect(menuItem(page, 'Rename tag')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);

  // A second right-click moves the one menu to that tag
  await folderRow(page, '#work').click({ button: 'right' });
  await folderRow(page, '#home').click({ button: 'right' });
  await expect(page.getByRole('menu')).toHaveCount(1);
  await menuItem(page, 'Merge tag into...').click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(page.getByRole('dialog')).toContainText('#home');
  await page.keyboard.press('Escape');

  // A click elsewhere closes it, and so does the menu of a note
  await folderRow(page, '#work').click({ button: 'right' });
  await page.getByText('TAGS', { exact: true }).click();
  await expect(page.getByRole('menu')).toHaveCount(0);
  await folderRow(page, '#work').click({ button: 'right' });
  await page.locator('.row[data-note-path]').first().click({ button: 'right' });
  await expect(menuItem(page, 'Delete note')).toBeVisible();
  await expect(page.getByRole('menu')).toHaveCount(1);
});

test('a tag written with # shows one, and adding it again adds nothing', async () => {
  const text = tagged('#work/sub', 'a');
  const page = await start({ notes: { 'a.md': text } });
  await row(page, 'a.md').click();
  const chips = editor(page).locator('.htag');
  await expect(chips).toHaveText(['#work/sub']);

  await editor(page).locator('.props-add-btn').click();
  const input = page.getByPlaceholder(/^Tag name/);
  await input.fill('Work/Sub');
  await input.press('Enter');
  await expect(input).toBeHidden();
  await page.waitForTimeout(2500);
  await expect(chips).toHaveText(['#work/sub']);
  expect(read('a.md')).toBe(text);
});

test('a click on a tag under a note shows the notes that have it, and keeps the note open', async () => {
  const page = await start({
    notes: {
      'Work/one.md': tagged('#work/sub', 'first body'),
      'two.md': tagged('work/sub', 'second body'),
      'other.md': tagged('home', 'third body')
    }
  });
  const shown = () =>
    page.locator('.row[data-note-path]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-note-path')!).sort());
  const tagRow = folderRow(page, '#sub');

  await folderRow(page, 'Work').click();
  await row(page, 'Work/one.md').click();
  await expect(editor(page)).toContainText('first body');
  await editor(page).locator('.htag').click();

  await expect(page.getByRole('button', { name: 'Tags', exact: true })).toHaveAttribute('aria-pressed', 'true');
  // A tag inside another is opened out and marked as chosen
  await expect(tagRow).toHaveClass(/sel/);
  await expect.poll(shown).toEqual(['Work/one.md', 'two.md']);
  await expect(editor(page)).toContainText('first body');

  // From the search view, and with both panes hidden
  await page.keyboard.press('Control+Shift+F');
  await expect(page.getByPlaceholder(/Search notes/)).toBeVisible();
  await editor(page).locator('.htag').click();
  await expect.poll(shown).toEqual(['Work/one.md', 'two.md']);
  await page.keyboard.press('Control+\\');
  await expect(tagRow).toBeHidden();
  await editor(page).locator('.htag').click();
  await expect(tagRow).toBeVisible();
  await expect.poll(shown).toEqual(['Work/one.md', 'two.md']);
  await expect(row(page, 'two.md')).toBeInViewport();
});

test('23: renaming a parent tag keeps a child written with #', async () => {
  const page = await start({ notes: { 'a.md': tagged('#work/sub', 'a') } });
  await renameTag(page, 'work', 'job');
  await expect.poll(() => read('a.md')).toContain('job/sub');
  expect(read('a.md')).not.toContain('job//');
  expect(read('a.md')).not.toContain('work');
});

test('22: quitting in the middle of a tag rename does not apply it twice', async () => {
  test.setTimeout(180_000);
  const total = 1500;
  const page = await start({ notes: many(total, 'work') });
  await expect(folderRow(page, 'bulk').locator('.ct')).toHaveText(String(total), { timeout: 60_000 });
  // Ended outright, a little way into the job: closing the window lets a job this size finish first
  const pid = t!.app.process().pid;
  const done = new Set<string>();
  let killed = false;
  let ended!: () => void;
  const whenEnded = new Promise<void>((resolve) => (ended = resolve));
  const watcher = fs.watch(at('bulk'), (_event, name) => {
    if (killed || !t || !name?.endsWith('.md') || !readIfThere(`bulk/${name}`).includes('work/old')) return;
    if (done.add(name).size < 30) return;
    killed = true;
    execSync(`taskkill /pid ${pid} /T /F`, { stdio: 'ignore' });
    ended();
  });
  await renameTag(page, 'work', 'work/old').catch((error) => {
    if (!killed) throw error;
  });
  await whenEnded;
  watcher.close();
  const doneAtQuit = rewritten('work/old');
  console.log(`rewritten when the app was ended: ${doneAtQuit} of ${total}`);
  expect(doneAtQuit).toBeLessThan(total);
  t = await launchApp({ reuse: { vaultDir: t!.vaultDir, dataDir: t!.dataDir } });
  await expect.poll(() => rewritten('work/old'), { timeout: 90_000 }).toBe(total);
  await t.page.waitForTimeout(2000);
  expect(rewritten('work/old/old')).toBe(0);
});

test('37: a linking note that was locked during a rename is updated after a restart', async () => {
  const page = await start({ notes: { 'Target.md': '# Target\n', 'ref.md': '# ref\n\n[[Target]]\n' } });
  await row(page, 'Target.md').click();
  await expect(editor(page)).toContainText('Target');
  fs.chmodSync(at('ref.md'), 0o444);
  await renameOpenNote(page, 'Renamed');
  await expect.poll(() => fs.existsSync(at('Renamed.md'))).toBe(true);
  await page.waitForTimeout(4000);
  expect(read('ref.md')).toContain('[[Target]]');

  fs.chmodSync(at('ref.md'), 0o666);
  await restart();
  await expect.poll(() => read('ref.md'), { timeout: 30_000 }).toMatch(/\[\[Renamed(\|[^\]]*)?\]\]/);
});

test('38: renaming a note does not wait for a tag rename that is still running', async () => {
  test.setTimeout(180_000);
  // Big enough that the tag rename is still going several seconds later
  const total = 3000;
  const page = await start({
    notes: { ...many(total, 'work'), 'Top/Target.md': '# Target\n', 'Top/ref.md': '# ref\n\n[[Target]]\n', 'Top/z.md': '# z\n\nzed\n' }
  });
  await expect(folderRow(page, 'bulk').locator('.ct')).toHaveText(String(total), { timeout: 90_000 });
  let writing = false;
  const watcher = fs.watch(at('bulk'), (_event, name) => {
    if (!writing && t && name?.endsWith('.md') && readIfThere(`bulk/${name}`).includes('job')) writing = true;
  });
  await renameTag(page, 'work', 'job');
  await expect.poll(() => writing, { timeout: 90_000, intervals: [100] }).toBe(true);
  watcher.close();

  await page.getByRole('button', { name: 'Notes', exact: true }).click();
  await folderRow(page, 'Top').click();
  await row(page, 'Top/Target.md').click();
  await renameOpenNote(page, 'Renamed');
  // The list shows the new name once the rename call has returned
  await expect(row(page, 'Top/Renamed.md')).toBeVisible({ timeout: 3000 });
  await row(page, 'Top/z.md').click();
  await expect(editor(page)).toContainText('zed', { timeout: 2000 });
  // Its links are a job behind the tag rename. A rename that waited for that job would find them
  // written by now.
  expect(read('Top/ref.md')).toContain('[[Target]]');

  await expect.poll(() => read('Top/ref.md'), { timeout: 90_000 }).toMatch(/\[\[Renamed(\|[^\]]*)?\]\]/);
  await expect.poll(() => rewritten('job'), { timeout: 90_000 }).toBe(total);
});

// ---------------------------------------------------------------- editor keys

const SECTIONS = '## A\n\nbody a\n\n## B\n\nbody b\n';
const heading = (page: Page, name: string) => editor(page).locator('h1, h2, h3', { hasText: new RegExp(`${name}$`) });

async function fold(page: Page, name: string): Promise<void> {
  await heading(page, name).hover();
  await heading(page, name).locator('.heading-fold-arrow').click();
  await expect(heading(page, name).locator('.heading-fold-arrow')).toHaveClass(/is-folded/);
}

async function caretIn(page: Page, name: string, where: 'Home' | 'End'): Promise<void> {
  const target = editor(page).locator('h1, h2, h3, p', { hasText: new RegExp(`${name}$`) }).first();
  // The cursor is checked, not only the line. ProseMirror writes its own cursor back 20 ms after the
  // editor first gets the focus, so a key pressed that fast (no person can) is now and then undone.
  await expect
    .poll(async () => {
      await target.click();
      await page.keyboard.press(where);
      return page.evaluate((key) => {
        const { $from } = (document.querySelector('.wrriter-prosemirror') as any).editor.state.selection;
        const there = $from.parentOffset === (key === 'Home' ? 0 : $from.parent.content.size);
        return there ? $from.parent.textContent : 'cursor not there';
      }, where);
    })
    .toContain(name);
}

async function openOnly(text: string): Promise<Page> {
  const page = await start({ notes: { 'n.md': text } });
  await row(page, 'n.md').click();
  await expect(editor(page).locator(':scope > *').first()).toBeVisible();
  return page;
}

const saved = async (page: Page) => {
  await page.waitForTimeout(2500);
  return read('n.md');
};

test('47: Backspace and Delete beside a folded heading open it and remove nothing', async () => {
  const page = await openOnly(SECTIONS);
  await fold(page, 'A');
  await expect(editor(page).getByText('body a')).toBeHidden();
  await caretIn(page, 'B', 'Home');
  await page.keyboard.press('Backspace');
  await expect(editor(page).getByText('body a')).toBeVisible();
  expect(await saved(page)).toBe(SECTIONS);

  await fold(page, 'A');
  await caretIn(page, 'A', 'End');
  await page.keyboard.press('Delete');
  await expect(editor(page).getByText('body a')).toBeVisible();
  expect(await saved(page)).toBe(SECTIONS);
});

test('47: Enter at the end of a folded heading types where it can be seen', async () => {
  const page = await openOnly(SECTIONS);
  await fold(page, 'A');
  await caretIn(page, 'A', 'End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('fresh');
  await expect(editor(page).getByText('fresh')).toBeVisible();
  const text = await saved(page);
  expect(text.indexOf('fresh')).toBeLessThan(text.indexOf('body a'));
});

test('68: moving a folded heading keeps it folded', async () => {
  const page = await openOnly(SECTIONS);
  await fold(page, 'A');
  await caretIn(page, 'A', 'End');
  await page.keyboard.press('Alt+ArrowDown');
  await expect(heading(page, 'A').locator('.heading-fold-arrow')).toHaveClass(/is-folded/);
  await expect(editor(page).getByText('body a')).toBeHidden();
  await expect(editor(page).getByText('body b')).toBeVisible();
  expect((await saved(page)).indexOf('## B')).toBeLessThan(read('n.md').indexOf('## A'));
});

const order = (text: string, ...parts: string[]) => {
  const found = parts.map((p) => text.indexOf(p));
  expect(found.every((i) => i >= 0)).toBe(true);
  expect(found).toEqual([...found].sort((x, y) => x - y));
};

test('48: Alt+Up on a heading passes the whole section above it', async () => {
  const page = await openOnly('# A\n\n## A1\n\n# B\n');
  await caretIn(page, 'B', 'End');
  await page.keyboard.press('Alt+ArrowUp');
  // Wait for the save itself: on a busy machine it can take longer than the usual pause
  await expect.poll(() => read('n.md').indexOf('# B') < read('n.md').indexOf('## A1'), { timeout: 20_000 }).toBe(true);
  order(await saved(page), '# B', '# A\n', '## A1');
});

test('Alt+Down on a paragraph steps over a heading only, and Alt+Up brings it back', async () => {
  const before = 'mover\n\n## A\n\nbody a\n\nlast\n';
  const page = await openOnly(before);
  await caretIn(page, 'mover', 'End');
  await page.keyboard.press('Alt+ArrowDown');
  order(await saved(page), '## A', 'mover', 'body a', 'last');
  await page.keyboard.press('Alt+ArrowUp');
  // The first save adds the created date above the text
  expect((await saved(page)).replace(/^---[\s\S]*?\n---\n+/, '')).toBe(before);
});

test('49: a selected picture moves with Alt+Up', async () => {
  const page = await start({ notes: { 'n.md': 'first line\n\n![p](attachments/p.png)\n' } });
  putPicture();
  await row(page, 'n.md').click();
  await pictureShows(page);
  await editor(page).locator('img').click();
  await page.keyboard.press('Alt+ArrowUp');
  order(await saved(page), 'attachments/p.png', 'first line');
});

// ---------------------------------------------------------------- manual order

test('manual order: moving a note in All notes sticks, through a restart too', async () => {
  let page = await start({ notes: { 'a.md': '# a\n', 'Work/b.md': '# b\n', 'Work/c.md': '# c\n' } });
  const shown = (p: Page) => p.locator('.row[data-note-path]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-note-path')!));
  await expect.poll(async () => (await shown(page)).length, { timeout: 30_000 }).toBe(3);
  const before = await shown(page);
  await noteMenu(page, before[2]!, 'Move note up');
  const after = [before[0], before[2], before[1]];
  await expect.poll(() => shown(page)).toEqual(after);
  await noteMenu(page, before[2]!, 'Move note up');
  const top = [before[2], before[0], before[1]];
  await expect.poll(() => shown(page)).toEqual(top);

  page = await restart();
  await expect.poll(() => shown(page)).toEqual(top);
});

// ---------------------------------------------------------------- folders: search and counts

async function search(page: Page, word: string): Promise<void> {
  await page.getByTitle('Search (Ctrl+Shift+F)').or(page.getByRole('button', { name: /^Search/ })).first().click();
  await page.getByPlaceholder(/Search notes/).fill(word);
}

test('27: renamed, moved-outside and deleted folders leave no ghosts in search', async () => {
  const page = await start({ notes: { 'Old/x.md': '# x\n\nzebrafish\n', 'Gone/y.md': '# y\n\nquokka\n' } });
  await expect(folderRow(page, 'Old')).toBeVisible();
  await page.waitForTimeout(1500);

  await renameFolder(page, 'Old', 'New');
  await expect.poll(() => fs.existsSync(at('New/x.md'))).toBe(true);
  await page.waitForTimeout(2000);
  await search(page, 'zebrafish');
  await expect(page.locator('.sr-snippet')).toHaveCount(1);

  await expect
    .poll(() => {
      try {
        fs.renameSync(at('Gone'), at('Elsewhere'));
        return true;
      } catch {
        return false;
      }
    })
    .toBe(true);
  await page.waitForTimeout(3000);
  await search(page, 'quokka');
  await expect(page.locator('.sr-snippet')).toHaveCount(1);

  fs.rmSync(at('Elsewhere'), { recursive: true, force: true });
  await page.waitForTimeout(3000);
  await search(page, '');
  await page.getByPlaceholder(/Search notes/).fill('quokka');
  await expect(page.locator('.sr-snippet')).toHaveCount(0);
});

test('64: the delete question counts the notes in subfolders', async () => {
  const page = await start({ notes: { 'Top/Sub/one.md': '# one\n', 'Top/Sub/two.md': '# two\n' } });
  await folderRow(page, 'Top').click({ button: 'right' });
  await menuItem(page, 'Delete folder').click();
  await expect(page.getByText(/Delete folder "Top" and its 2 notes\?/)).toBeVisible();
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect(fs.existsSync(at('Top/Sub/one.md'))).toBe(true);
});
