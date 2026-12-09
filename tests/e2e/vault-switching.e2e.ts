import { test, expect, type Page } from '@playwright/test';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { launchApp, type TestApp } from './app';

/**
 * Changing vaults in the real app: what ends up in each vault's files, and what the window shows.
 */

let t: TestApp;
let root: string;
let data: string;
/** Settings for the next start, besides the ones every test uses */
let extraSettings: Record<string, unknown>;

test.beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-e2e-vaults-'));
  data = path.join(root, 'data');
  fs.mkdirSync(data);
  extraSettings = {};
});
test.afterEach(async () => {
  await t?.close().catch(() => {});
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

interface Vault {
  id: string;
  name: string;
  dir: string;
}

function makeVault(name: string, notes: Record<string, string>): Vault {
  const dir = path.join(root, name);
  const id = crypto.randomUUID();
  fs.mkdirSync(path.join(dir, '.wrriter'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.wrriter', 'vault.json'), JSON.stringify({ version: 1, vaultId: id }));
  for (const [rel, text] of Object.entries(notes)) fs.writeFileSync(path.join(dir, rel), text, 'utf8');
  return { id, name, dir };
}

/** Starts the app knowing these vaults; the first one is the one last open */
async function start(...vaults: Vault[]): Promise<Page> {
  const now = Date.now();
  fs.writeFileSync(
    path.join(data, 'vaults.json'),
    JSON.stringify({
      version: 1,
      vaults: vaults.map((v, i) => ({ id: v.id, name: v.name, path: v.dir, createdAt: now, lastOpenedAt: now - i * 1000 }))
    })
  );
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ version: 1, settings: { keepRunningInBackground: false, ...extraSettings } }));
  t = await launchApp({ reuse: { vaultDir: vaults[0]!.dir, dataDir: data } });
  return t.page;
}

const read = (vault: Vault, rel: string) => fs.readFileSync(path.join(vault.dir, rel), 'utf8');
const editor = (page: Page) => page.locator('.wrriter-prosemirror');
const row = (page: Page, note: string) => page.locator(`.row[data-note-path="${note}"]`);

async function typeAfter(page: Page, paragraph: string, typed: string): Promise<void> {
  const target = editor(page).locator('p', { hasText: paragraph }).last();
  await expect
    .poll(async () => {
      await target.click();
      await page.keyboard.press('End');
      return page.evaluate(() => getSelection()?.anchorNode?.textContent ?? '');
    })
    .toContain(paragraph);
  await page.keyboard.type(typed);
}

async function openVaultMenu(page: Page): Promise<void> {
  await page.locator('.vtrig').click();
  await expect(page.locator('.vmenu')).toBeVisible();
}
const vaultRow = (page: Page, name: string) =>
  page.locator('.vmenu .vi').filter({ has: page.locator('.vn', { hasText: new RegExp(`^${name}$`) }) });

async function switchTo(page: Page, name: string): Promise<void> {
  await openVaultMenu(page);
  await vaultRow(page, name).click();
}

/** The next folder picker answers with this folder instead of showing a window */
async function answerFolderDialog(folder: string): Promise<void> {
  await t.app.evaluate(({ dialog }, chosen) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [chosen] })) as never;
  }, folder);
}

test('typing just before a switch is saved in its own vault, and the other vault is untouched', async () => {
  const a = makeVault('Alpha', { 'Todo.md': '# Todo\n\nalpha line\n' });
  const b = makeVault('Beta', { 'Todo.md': '# Todo\n\nbeta line\n' });
  const page = await start(a, b);
  await row(page, 'Todo.md').click();
  await typeAfter(page, 'alpha line', ' typed-in-alpha');

  // At once: the autosave has not run yet
  await switchTo(page, 'Beta');

  await expect(editor(page)).toContainText('beta line');
  await expect(editor(page)).not.toContainText('alpha');
  await page.waitForTimeout(2500);
  expect(read(a, 'Todo.md')).toContain('alpha line typed-in-alpha');
  expect(read(b, 'Todo.md')).toBe('# Todo\n\nbeta line\n');

  await typeAfter(page, 'beta line', ' typed-in-beta');
  await page.waitForTimeout(2500);
  expect(read(b, 'Todo.md')).toContain('beta line typed-in-beta');
  expect(read(a, 'Todo.md')).not.toContain('typed-in-beta');

  await switchTo(page, 'Alpha');
  await expect(editor(page)).toContainText('alpha line typed-in-alpha');
  await expect(editor(page)).not.toContainText('beta');
});

test('each vault gets back the tabs it had open', async () => {
  const a = makeVault('Alpha', { 'One.md': '# One\n', 'Two.md': '# Two\n' });
  const b = makeVault('Beta', { 'Three.md': '# Three\n' });
  const page = await start(a, b);
  await row(page, 'One.md').click();
  await row(page, 'Two.md').click({ modifiers: ['Control'] });
  await expect(page.locator('.tstr-tab')).toHaveCount(2);

  await switchTo(page, 'Beta');
  await expect(editor(page)).toContainText('Three');
  await expect(page.locator('.tstr-tab')).toHaveCount(1);
  await expect(row(page, 'One.md')).toHaveCount(0);

  await switchTo(page, 'Alpha');
  await expect(page.locator('.tstr-tab')).toHaveCount(2);
  await expect(page.locator('.tstr-tab')).toContainText(['One', 'Two']);
});

test('removing the open vault, and opening another folder, save the open note first', async () => {
  const a = makeVault('Alpha', { 'Todo.md': '# Todo\n\nalpha line\n' });
  const b = makeVault('Beta', { 'Todo.md': '# Todo\n\nbeta line\n' });
  const c = makeVault('Gamma', { 'Todo.md': '# Todo\n\ngamma line\n' });
  const page = await start(a, b);

  await row(page, 'Todo.md').click();
  await typeAfter(page, 'alpha line', ' before-open');
  await openVaultMenu(page);
  await page.locator('.vmenu .vi.add').click();
  await answerFolderDialog(c.dir);
  await page.getByText('Open folder as vault...').click();
  await expect(editor(page)).toContainText('gamma line');
  await page.waitForTimeout(2000);
  expect(read(a, 'Todo.md')).toContain('alpha line before-open');
  expect(read(c, 'Todo.md')).toBe('# Todo\n\ngamma line\n');

  await typeAfter(page, 'gamma line', ' before-remove');
  await openVaultMenu(page);
  await vaultRow(page, 'Gamma').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove from Wrriter' }).click();
  await expect(editor(page)).not.toContainText('gamma line');
  await page.waitForTimeout(2500);
  expect(read(c, 'Todo.md')).toContain('gamma line before-remove');
  expect(read(a, 'Todo.md')).not.toContain('gamma');
  expect(read(b, 'Todo.md')).toBe('# Todo\n\nbeta line\n');
});

test('the vault does not change while a note cannot be saved, and typing carries on', async () => {
  const a = makeVault('Alpha', { 'Todo.md': '# Todo\n\nalpha line\n' });
  const b = makeVault('Beta', { 'Todo.md': '# Todo\n\nbeta line\n' });
  const page = await start(a, b);
  await row(page, 'Todo.md').click();
  await expect(editor(page)).toContainText('alpha line');
  const note = path.join(a.dir, 'Todo.md');
  fs.chmodSync(note, 0o444);
  await typeAfter(page, 'alpha line', ' unsaved');

  await switchTo(page, 'Beta');

  await expect(page.getByText(/Vault not changed/)).toBeVisible();
  await expect(editor(page)).toContainText('alpha line unsaved');
  await page.keyboard.press('Escape');
  await typeAfter(page, 'alpha line unsaved', ' more');
  expect(read(b, 'Todo.md')).toBe('# Todo\n\nbeta line\n');

  fs.chmodSync(note, 0o666);
  await expect.poll(() => read(a, 'Todo.md'), { timeout: 45_000 }).toContain('alpha line unsaved more');
});

test('a vault folder that was moved is found again without a restart', async () => {
  const a = makeVault('Alpha', { 'One.md': '# One\n\none line\n', 'Two.md': '# Two\n\ntwo line\n' });
  let page = await start(a);
  await row(page, 'One.md').click();
  await row(page, 'Two.md').click({ modifiers: ['Control'] });
  await expect(page.locator('.tstr-tab')).toHaveCount(2);
  await page.waitForTimeout(1500);
  await t.close();

  const moved = { ...a, dir: path.join(root, 'moved') };
  fs.renameSync(a.dir, moved.dir);
  t = await launchApp({ reuse: { vaultDir: moved.dir, dataDir: data } });
  page = t.page;
  await page.waitForTimeout(2000);
  await expect(page.locator('.tstr-tab')).toHaveCount(0);

  await openVaultMenu(page);
  await vaultRow(page, 'Alpha').click({ button: 'right' });
  await answerFolderDialog(moved.dir);
  await page.getByRole('menuitem', { name: 'Locate vault...' }).click();

  await expect(row(page, 'One.md')).toBeVisible();
  await expect(page.locator('.tstr-tab')).toHaveCount(2);
  await expect(editor(page)).toContainText('two line');
  await typeAfter(page, 'two line', ' after-locate');
  await page.waitForTimeout(2500);
  expect(read(moved, 'Two.md')).toContain('two line after-locate');
  expect(fs.existsSync(a.dir)).toBe(false);
});

test('a folder that disappears while open is not made again, and the text lands where it went', async () => {
  const a = makeVault('Alpha', { 'Todo.md': '# Todo\n\nalpha line\n' });
  const page = await start(a);
  await row(page, 'Todo.md').click();
  await expect(editor(page)).toContainText('alpha line');
  // The watcher holds the folder, so it is renamed from inside the app's own process
  const moved = { ...a, dir: path.join(root, 'moved') };
  await expect
    .poll(() => {
      try {
        fs.renameSync(a.dir, moved.dir);
        return true;
      } catch {
        return false;
      }
    })
    .toBe(true);

  await typeAfter(page, 'alpha line', ' while-gone');
  await page.waitForTimeout(3000);
  expect(fs.existsSync(a.dir)).toBe(false);

  await openVaultMenu(page);
  await vaultRow(page, 'Alpha').click({ button: 'right' });
  await answerFolderDialog(moved.dir);
  await page.getByRole('menuitem', { name: 'Locate vault...' }).click();

  await expect.poll(() => read(moved, 'Todo.md'), { timeout: 45_000 }).toContain('alpha line while-gone');
  await expect(editor(page)).toContainText('alpha line while-gone');
  expect(fs.existsSync(a.dir)).toBe(false);
});

test('opening a copy of a vault adds it and keeps the original', async () => {
  const a = makeVault('Alpha', { 'Todo.md': '# Todo\n\nalpha line\n' });
  const copy = { ...a, name: 'Alpha copy', dir: path.join(root, 'Alpha copy') };
  fs.cpSync(a.dir, copy.dir, { recursive: true });
  const page = await start(a);

  await openVaultMenu(page);
  await page.locator('.vmenu .vi.add').click();
  await answerFolderDialog(copy.dir);
  await page.getByText('Open folder as vault...').click();
  await expect(page.locator('.vtrig')).toContainText('Alpha copy');
  await expect(page.locator('.vmenu')).toHaveCount(0);

  await openVaultMenu(page);
  await expect(vaultRow(page, 'Alpha')).toHaveCount(1);
  await expect(vaultRow(page, 'Alpha copy')).toHaveCount(1);
  const idIn = (v: Vault) => JSON.parse(read(v, '.wrriter/vault.json')).vaultId;
  expect(idIn(a)).toBe(a.id);
  expect(idIn(copy)).not.toBe(a.id);
});

// ---- Capture and pop-out windows keep to their own vault (bugs 16, 51, 63) ----

/** A plain picture of this size, so two files with one name can be told apart on screen */
function png(width: number, height: number): Buffer {
  const chunk = (type: string, body: Buffer) => {
    const typed = Buffer.concat([Buffer.from(type, 'latin1'), body]);
    const out = Buffer.alloc(typed.length + 8);
    out.writeUInt32BE(body.length, 0);
    typed.copy(out, 4);
    out.writeUInt32BE(zlib.crc32(typed) >>> 0, typed.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 0, 0, 0, 0], 8); // 8 bit grey
  const pixels = Buffer.alloc((width + 1) * height, 0x80);
  for (let y = 0; y < height; y++) pixels[y * (width + 1)] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(pixels)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}

/** Runs the action and returns the window it opens */
async function newWindow(action: () => Promise<unknown>): Promise<Page> {
  const opening = t.app.waitForEvent('window');
  await action();
  const opened = await opening;
  await opened.waitForSelector('.wrriter-prosemirror');
  return opened;
}

const quickCapture = (page: Page) =>
  newWindow(() => page.evaluate(() => (window as any).wrriter.capture.openQuickCapture()));

async function captureIdea(capture: Page, vault: Vault): Promise<void> {
  await editor(capture).click();
  await capture.keyboard.type('Idea');
  await expect.poll(() => fs.existsSync(path.join(vault.dir, 'Inbox', 'Idea.md'))).toBe(true);
}

const pictureWidth = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate((el) => (el as HTMLImageElement).naturalWidth);

test('16 and 51: a quick note stays in its vault, and opens in the main window from there', async () => {
  const a = makeVault('Alpha', { 'One.md': '# One\n\nalpha line\n' });
  const b = makeVault('Beta', { 'Two.md': '# Two\n\nbeta line\n' });
  fs.mkdirSync(path.join(b.dir, 'Inbox'));
  fs.writeFileSync(path.join(b.dir, 'Inbox', 'Idea.md'), 'the idea beta already had\n');
  const page = await start(a, b);
  const capture = await quickCapture(page);
  await captureIdea(capture, a);

  await switchTo(page, 'Beta');
  await expect(row(page, 'Two.md')).toBeVisible();
  await editor(capture).click();
  await capture.keyboard.press('Control+End');
  await capture.keyboard.type(' typed-after-the-switch');
  await expect.poll(() => read(a, 'Inbox/Idea.md')).toContain('typed-after-the-switch');
  expect(read(b, 'Inbox/Idea.md')).toBe('the idea beta already had\n');

  await capture.getByRole('button', { name: 'Open in main window' }).click();

  await expect(page.locator('.vtrig')).toContainText('Alpha');
  await expect(editor(page)).toContainText('typed-after-the-switch');
  await expect(editor(page)).not.toContainText('beta');
  await editor(page).click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' typed-in-main');
  await expect.poll(() => read(a, 'Inbox/Idea.md')).toContain('typed-in-main');
  expect(read(b, 'Inbox/Idea.md')).toBe('the idea beta already had\n');
});

test('51: with the main window closed, "Open in main window" opens the vault of the note', async () => {
  const a = makeVault('Alpha', { 'One.md': '# One\n' });
  const b = makeVault('Beta', { 'Two.md': '# Two\n' });
  const page = await start(a, b);
  const capture = await quickCapture(page);
  await captureIdea(capture, a);
  await switchTo(page, 'Beta');
  await expect(row(page, 'Two.md')).toBeVisible();
  await page.close();

  const main = await newWindow(() => capture.getByRole('button', { name: 'Open in main window' }).click());

  await expect(main.locator('.vtrig')).toContainText('Alpha');
  await expect(editor(main)).toContainText('Idea');
});

test('16: the capture window kept ready is made again for the vault now open', async () => {
  const a = makeVault('Alpha', { 'One.md': '# One\n' });
  const b = makeVault('Beta', { 'Two.md': '# Two\n' });
  extraSettings = { captureMode: 'ready' };
  const page = await start(a, b);
  const hidden = () => t.app.windows().filter((w) => w !== page);
  await expect.poll(() => hidden().length).toBe(1);
  const first = hidden()[0]!;

  await switchTo(page, 'Beta');
  await expect.poll(() => first.isClosed() && hidden().length === 1).toBe(true);
  const capture = hidden()[0]!;
  await capture.waitForSelector('.wrriter-prosemirror');
  await page.evaluate(() => (window as any).wrriter.capture.openQuickCapture());
  await captureIdea(capture, b);

  expect(fs.existsSync(path.join(a.dir, 'Inbox'))).toBe(false);
  expect(hidden()).toEqual([capture]);
});

test('63: pop-outs and their pictures stay with their vault', async () => {
  const note = '# Pic\n\n![p](attachments/p.png)\n\nend line\n';
  const a = makeVault('Alpha', { 'Pic.md': note });
  const b = makeVault('Beta', { 'Pic.md': note });
  for (const [vault, width] of [[a, 60], [b, 90]] as const) {
    fs.mkdirSync(path.join(vault.dir, 'attachments'));
    fs.writeFileSync(path.join(vault.dir, 'attachments', 'p.png'), png(width, 40));
  }
  const page = await start(a, b);
  const popOutOfPic = () =>
    newWindow(() => page.evaluate(() => (window as any).wrriter.capture.openPopOut({ path: 'Pic.md' })));

  const fromA = await popOutOfPic();
  await expect.poll(() => pictureWidth(fromA, '.wrriter-prosemirror img')).toBe(60);
  await switchTo(page, 'Beta');
  await row(page, 'Pic.md').click();
  await expect.poll(() => pictureWidth(page, '.wrriter-prosemirror img')).toBe(90);
  const fromB = await popOutOfPic();
  await expect.poll(() => pictureWidth(fromB, '.wrriter-prosemirror img')).toBe(90);

  // The first one draws its picture again after the switch: it is still its own
  await fromA.reload();
  await fromA.waitForSelector('.wrriter-prosemirror');
  await expect.poll(() => pictureWidth(fromA, '.wrriter-prosemirror img')).toBe(60);

  // Copying a picture writes the path from the note, not the address it is shown from
  await editor(page).locator('p', { hasText: 'end line' }).click();
  await page.evaluate(() => {
    const dom = document.querySelector('.wrriter-prosemirror') as HTMLElement;
    const view = (dom as any).editor.view;
    const clipboardData = new DataTransfer();
    let at = -1;
    view.state.doc.descendants((n: any, pos: number) => {
      if (n.type.name === 'image') at = pos;
    });
    const Selection = view.state.selection.constructor;
    view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(at))));
    (dom as any).editor.commands.setNodeSelection(at);
    dom.dispatchEvent(new ClipboardEvent('copy', { clipboardData, bubbles: true, cancelable: true }));
    (dom as any).editor.commands.focus('end');
    dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
  });
  await expect(editor(page).locator('img')).toHaveCount(2);
  await expect.poll(() => read(b, 'Pic.md').match(/attachments\/p\.png/g)?.length).toBe(2);
  expect(read(b, 'Pic.md')).not.toContain('wrriter-vault');
  expect(read(a, 'Pic.md')).toBe(note);
});
