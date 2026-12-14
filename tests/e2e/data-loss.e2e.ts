import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * The six "data loss and broken core" findings of the audit (issues 1 to 6), tried in the real window:
 * what is on disk afterwards is compared byte for byte.
 */

let t: TestApp;
test.afterEach(async () => {
  if (!t) return;
  await t.close().catch(() => {});
  cleanUp(t);
});

const samplesDir = path.resolve(__dirname, '../samples');
const samples = fs.readdirSync(samplesDir).filter((f) => f.endsWith('.md')).sort();

const file = (name: string) => path.join(t.vaultDir, name);
const readNote = (name: string) => fs.readFileSync(file(name), 'utf8');

async function openNote(page: Page, name: string, newTab = false): Promise<void> {
  const row = page.locator(`.row[data-note-path="${name}"]`);
  // The list draws only the rows on screen: scroll until this one is there. It can also re-sort as an
  // earlier save reaches it, taking the row out of view before the click: then it is looked for again
  await expect(async () => {
    await page.locator('.notes-scroll').first().evaluate((el) => (el.scrollTop = 0));
    for (let i = 0; i < 60 && (await row.count()) === 0; i++) {
      await page.locator('.notes-scroll').first().evaluate((el) => (el.scrollTop += 200));
      await page.waitForTimeout(100);
    }
    await row.click({ timeout: 3000, ...(newTab ? { modifiers: ['Control' as const] } : {}) });
  }).toPass({ timeout: 60_000 });
  await expect(page.locator('.wrriter-prosemirror')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
}

/** Puts the cursor at the end of the paragraph that holds this text, makes sure it is there, and types */
async function typeAfter(page: Page, paragraph: string, typed: string): Promise<void> {
  const target = page.locator('.wrriter-prosemirror p', { hasText: paragraph }).last();
  await target.scrollIntoViewIfNeeded();
  await expect
    .poll(async () => {
      await target.click();
      await page.keyboard.press('End');
      return page.evaluate(() => getSelection()?.anchorNode?.textContent ?? '');
    })
    .toContain(paragraph);
  await page.keyboard.type(typed);
}

/**
 * The note without the "created:" line Wrriter gives a note that has none, the first time it saves it
 * (a decided behaviour), so everything else can be compared byte for byte
 */
function withoutAddedCreated(after: string, before: string): string {
  if (/^created:/m.test(before)) return after;
  const bom = after.startsWith('\uFEFF') ? '\uFEFF' : '';
  const text = after.slice(bom.length);
  if (!/^\uFEFF?---\r?\n/.test(before)) return bom + text.replace(/^---\r?\ncreated: [^\r\n]*\r?\n---\r?\n/, '');
  return bom + text.replace(/^created: [^\r\n]*\r?\n/m, '');
}

const settle = (page: Page) => page.waitForTimeout(2500); // longer than the 1 s autosave

// The audit's own examples, in one note
const TORTURE = [
  '---',
  'status: open',
  '---',
  '',
  '# T',
  '',
  'Edit me',
  '',
  '',
  '',
  '| a | b | c |',
  '|:---|:-:|---:|',
  '| 1 | 2 | 3 |',
  '',
  '* star',
  '+ plus',
  '',
  '3) three',
  '4) four',
  '',
  '- dash',
  '\t- tabbed',
  '',
  '***',
  '',
  'A paragraph directly before a list',
  '- item',
  '',
  '- [-] dropped',
  '- [?] unsure',
  '- [!] urgent',
  '- [>] moved',
  '- [<] planned',
  '',
  '> [!NOTE] Upper case',
  '> body',
  '',
  '![a|400|center](attachments/x.png)',
  '',
  '```js',
  'const a = 1;',
  '```',
  '',
  'more after code',
  '',
  '```dataview',
  'LIST FROM #x',
  '```',
  '',
  '```mermaid',
  'graph TD; A-->B',
  '```',
  '',
  'The end',
  ''
].join('\n');

test('1 and 2: editing one paragraph changes only that paragraph, with all the audit examples around it', async () => {
  t = await launchApp({ notes: { 'Torture.md': TORTURE } });
  await openNote(t.page, 'Torture.md');
  await typeAfter(t.page, 'Edit me', ' now');
  await settle(t.page);
  expect(withoutAddedCreated(readNote('Torture.md'), TORTURE)).toBe(TORTURE.replace('Edit me', 'Edit me now'));

  // Saving again and reopening must not grow fences or move anything
  await typeAfter(t.page, 'The end', '.');
  await settle(t.page);
  expect(withoutAddedCreated(readNote('Torture.md'), TORTURE)).toBe(TORTURE.replace('Edit me', 'Edit me now').replace('The end', 'The end.'));
});

test('1 to 3: every sample note, opened and edited in the real window, keeps all its other bytes', async () => {
  test.setTimeout(600_000);
  const notes: Record<string, string> = {};
  for (const name of samples) {
    const original = fs.readFileSync(path.join(samplesDir, name), 'utf8');
    const eol = original.includes('\r\n') ? '\r\n' : '\n';
    // A paragraph of our own at the end is what gets edited
    const gap = original.endsWith('\n') ? eol : eol + eol;
    notes[name] = `${original}${gap}Zzedit target${eol}`;
  }
  t = await launchApp({ notes });
  const failures: string[] = [];
  for (const name of samples) {
    const before = readNote(name);
    await openNote(t.page, name);
    await t.page.waitForTimeout(1500);
    if (readNote(name) !== before) {
      failures.push(`${name}: changed by opening alone`);
      continue;
    }
    const target = t.page.locator('.wrriter-prosemirror p', { hasText: 'Zzedit target' });
    if ((await target.count()) === 0) {
      failures.push(`${name}: the added paragraph is not a paragraph in the editor`);
      continue;
    }
    await typeAfter(t.page, 'Zzedit target', ' ok');
    await settle(t.page);
    const after = withoutAddedCreated(readNote(name), before);
    const expected = before.replace('Zzedit target', 'Zzedit target ok');
    if (after !== expected) {
      let i = 0;
      while (i < expected.length && expected[i] === after[i]) i++;
      failures.push(`${name}: differs at ${i}: expected ${JSON.stringify(expected.slice(i - 20, i + 60))} got ${JSON.stringify(after.slice(i - 20, i + 60))}`);
    }
  }
  expect(failures).toEqual([]);
});

const BROKEN = '---\ntags: [unclosed\nstatus: : :\n---\n\nBody line\n';

test('4: typing in a note with broken frontmatter is saved, and the broken frontmatter is kept', async () => {
  t = await launchApp({ notes: { 'Broken.md': BROKEN } });
  await openNote(t.page, 'Broken.md');
  await typeAfter(t.page, 'Body line', ' typed');
  await settle(t.page);
  expect(readNote('Broken.md')).toBe(BROKEN.replace('Body line', 'Body line typed'));
});

/** Makes a note impossible to replace, as when another program holds it */
const lock = (name: string, on: boolean) => execFileSync('attrib', [on ? '+R' : '-R', file(name)]);
const windows = () => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);

test('5: text typed just before the window is closed is on disk', async () => {
  t = await launchApp({ notes: { 'Quick.md': '# Quick\n\nstart\n' } });
  await openNote(t.page, 'Quick.md');
  await typeAfter(t.page, 'start', ' last words');
  const closed = t.app.waitForEvent('close', { timeout: 20_000 });
  await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close()).catch(() => {});
  await closed;
  expect(withoutAddedCreated(readNote('Quick.md'), '# Quick')).toBe('# Quick\n\nstart last words\n');
});

test('5: text typed just before Quit is on disk, and the app does quit', async () => {
  // Nothing kept running in the tray: a bare quit then goes the way the tray's Quit does
  t = await launchApp({ notes: { 'Quick.md': '# Quick\n\nstart\n' } });
  await openNote(t.page, 'Quick.md');
  await typeAfter(t.page, 'start', ' before quit');
  const closed = t.app.waitForEvent('close', { timeout: 20_000 });
  await t.app.evaluate(({ app }) => app.quit()).catch(() => {});
  await closed;
  expect(withoutAddedCreated(readNote('Quick.md'), '# Quick')).toBe('# Quick\n\nstart before quit\n');
});

test('5: a note that cannot be saved keeps its text, says why, is not shown as saved, and holds back closing', async () => {
  test.setTimeout(200_000);
  t = await launchApp({ notes: { 'Held.md': '# Held\n\nstart\n', 'Other.md': '# Other\n\nx\n' } });
  await openNote(t.page, 'Held.md');
  lock('Held.md', true);
  try {
    await typeAfter(t.page, 'start', ' unsaved words');
    await expect(t.page.getByText(/Could not save "Held"/)).toBeVisible({ timeout: 15_000 });
    await expect(t.page.getByText('Saved', { exact: true })).toHaveCount(0);

    // Long after the first retries, closing the tab and then the window are both refused
    await t.page.waitForTimeout(9000);
    await t.page.locator('.tstr-tab').first().locator('.tstr-close').click();
    await t.page.waitForTimeout(1500);
    await expect(t.page.locator('.wrriter-prosemirror')).toContainText('unsaved words');

    await openNote(t.page, 'Other.md');
    await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close());
    await t.page.waitForTimeout(3000);
    expect(await windows()).toBe(1);
    expect(readNote('Held.md')).toBe('# Held\n\nstart\n');
  } finally {
    lock('Held.md', false);
  }
  // Once the file can be written, the kept text reaches it without being typed again
  await expect.poll(() => withoutAddedCreated(readNote('Held.md'), '# Held'), { timeout: 90_000 }).toBe('# Held\n\nstart unsaved words\n');
});

test('6: undo in a newly opened tab never brings in text from the tab before', async () => {
  const second = '# Second\n\nsecond body\n';
  t = await launchApp({ notes: { 'First.md': '# First\n\nfirst body\n', 'Second.md': second } });
  await openNote(t.page, 'First.md');
  await typeAfter(t.page, 'first body', ' typed in first');
  await settle(t.page);

  for (const newTab of [true, false]) {
    await openNote(t.page, 'Second.md', newTab);
    await t.page.locator('.wrriter-prosemirror p', { hasText: 'second body' }).click();
    for (let i = 0; i < 6; i++) await t.page.keyboard.press('Control+z');
    await settle(t.page);
    await expect(t.page.locator('.wrriter-prosemirror')).not.toContainText('first');
    await expect(t.page.locator('.wrriter-prosemirror')).toContainText('second body');
    expect(readNote('Second.md')).toBe(second);
  }
});
