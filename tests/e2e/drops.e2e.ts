import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * Drops in the real Wrriter window, with real payloads and real files:
 * - text, a link and a picture as Chrome and Edge really hand them over (recorded by
 *   scripts/capture-browser-drags.mjs, kept in tests/fixtures/browser-drags),
 * - files from disk as Explorer hands them over (real File objects with real paths),
 * - a note dragged out to Explorer.
 * The drop events are dispatched into the real editor; what is checked is what ends up in the note
 * and in the vault on disk.
 */

interface Drag {
  types: string[];
  data: Record<string, string>;
}
interface Capture {
  browser: string;
  version: string;
  origin: string;
  richText: Drag;
  listText: Drag;
  link: Drag;
  image: Drag;
}

const fixtureDir = path.join(__dirname, '..', 'fixtures', 'browser-drags');
const captures: Capture[] = ['chrome', 'edge'].map((n) => JSON.parse(fs.readFileSync(path.join(fixtureDir, `${n}.json`), 'utf8')));

// A 2 x 2 pixel PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP8z8Dwn4GBgYGJAQoAHhgCAh6X4CYAAAAASUVORK5CYII=',
  'base64'
);

let t: TestApp;
let web: http.Server | undefined;
let scratch: string;

test.beforeEach(() => {
  scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-e2e-drop-'));
});
test.afterEach(async () => {
  await t?.close();
  if (t) cleanUp(t);
  web?.close();
  web = undefined;
  fs.rmSync(scratch, { recursive: true, force: true });
});

/** A small web server for the picture a browser drag points at: /picture.png works, everything else is 404 */
async function startWeb(): Promise<string> {
  web = http.createServer((req, res) => {
    if (req.url === '/picture.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(PNG);
    } else {
      res.writeHead(404);
      res.end('no');
    }
  });
  await new Promise<void>((resolve) => web!.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(web!.address() as { port: number }).port}`;
}

/** The drag as recorded, with the address of the page it was recorded on replaced by the test server */
function replay(drag: Drag, from: string, to: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [type, value] of Object.entries(drag.data)) out[type] = value.split(from).join(to);
  return out;
}

async function openNote(page: Page, name: string): Promise<void> {
  await page.locator(`.row[data-note-path="${name}"]`).click({ timeout: 30_000 });
  await expect(page.locator('.wrriter-prosemirror')).toBeVisible({ timeout: 30_000 });
}

/**
 * Drops onto an element: dragenter, dragover and drop events with a DataTransfer that holds the given
 * types and, for files, real File objects with real paths (chosen through a file input, which is how the
 * page gets a File whose path webUtils.getPathForFile can read, as for a file dragged from Explorer).
 */
async function drop(
  page: Page,
  selector: string,
  what: { data?: Record<string, string>; files?: string[] } = {}
): Promise<void> {
  await page.evaluate(() => {
    let input = document.getElementById('__e2e_files') as HTMLInputElement | null;
    if (!input) {
      input = document.createElement('input');
      input.type = 'file';
      input.multiple = true;
      input.id = '__e2e_files';
      input.style.display = 'none';
      document.body.appendChild(input);
    }
  });
  await page.setInputFiles('#__e2e_files', what.files ?? []);
  await page.evaluate(
    ({ sel, data }) => {
      const target = document.querySelector(sel)!;
      const rect = target.getBoundingClientRect();
      const dt = new DataTransfer();
      const input = document.getElementById('__e2e_files') as HTMLInputElement;
      for (const file of Array.from(input.files ?? [])) dt.items.add(file);
      for (const [type, value] of Object.entries(data ?? {})) dt.setData(type, value);
      const init = {
        bubbles: true,
        cancelable: true,
        dataTransfer: dt,
        clientX: rect.left + Math.min(rect.width / 2, 200),
        clientY: rect.top + rect.height / 2
      };
      target.dispatchEvent(new DragEvent('dragenter', init));
      target.dispatchEvent(new DragEvent('dragover', init));
      target.dispatchEvent(new DragEvent('drop', init));
    },
    { sel: selector, data: what.data }
  );
}

const noteText = (name: string) => () => fs.readFileSync(path.join(t.vaultDir, name), 'utf8');
const START = '# Note\n\nStart here\n';
const EDITOR_LINE = '.wrriter-prosemirror > p';

for (const capture of captures) {
  test.describe(`${capture.browser} ${capture.version}`, () => {
    test('selected text keeps its bold, italic and the link inside it', async () => {
      const live = await startWeb();
      t = await launchApp({ notes: { 'Note.md': START } });
      await openNote(t.page, 'Note.md');

      await drop(t.page, EDITOR_LINE, { data: replay(capture.richText, capture.origin, live) });

      await expect
        .poll(noteText('Note.md'), { timeout: 15_000 })
        .toContain(`Some **bold** and *italic* words with a [link inside](${live}/inside) them.`);
    });

    test('a selected list becomes a list', async () => {
      const live = await startWeb();
      t = await launchApp({ notes: { 'Note.md': START } });
      await openNote(t.page, 'Note.md');

      await drop(t.page, EDITOR_LINE, { data: replay(capture.listText, capture.origin, live) });

      await expect.poll(noteText('Note.md'), { timeout: 15_000 }).toMatch(/- first item\r?\n- second item/);
    });

    test('a dragged link becomes a markdown link with the text of the link', async () => {
      const live = await startWeb();
      t = await launchApp({ notes: { 'Note.md': START } });
      await openNote(t.page, 'Note.md');

      await drop(t.page, EDITOR_LINE, { data: replay(capture.link, capture.origin, live) });

      await expect.poll(noteText('Note.md'), { timeout: 15_000 }).toContain(`[Example Article Title](${live}/article)`);
    });

    test('a dragged picture is downloaded into attachments at the moment of the drop', async () => {
      const live = await startWeb();
      t = await launchApp({ notes: { 'Note.md': START } });
      await openNote(t.page, 'Note.md');

      await drop(t.page, EDITOR_LINE, { data: replay(capture.image, capture.origin, live) });

      await expect.poll(noteText('Note.md'), { timeout: 20_000 }).toContain('attachments/picture.png');
      expect(fs.readFileSync(path.join(t.vaultDir, 'attachments', 'picture.png')).equals(PNG)).toBe(true);
      await expect(t.page.locator('.wrriter-prosemirror img').first()).toBeVisible();
    });

    test('a picture that cannot be downloaded becomes a link, with a notice and no question', async () => {
      const live = await startWeb();
      t = await launchApp({ notes: { 'Note.md': START } });
      await openNote(t.page, 'Note.md');

      const payload = replay(capture.image, capture.origin, live);
      for (const key of Object.keys(payload)) payload[key] = payload[key]!.replace('/picture.png', '/gone.png');
      await drop(t.page, EDITOR_LINE, { data: payload });

      await expect(t.page.getByText(/A link to the image was inserted instead/)).toBeVisible({ timeout: 20_000 });
      await expect.poll(noteText('Note.md'), { timeout: 15_000 }).toContain(`[A tiny picture](${live}/gone.png)`);
      expect(fs.existsSync(path.join(t.vaultDir, 'attachments', 'gone.png'))).toBe(false);
      await expect(t.page.getByText("Couldn't save this image")).toHaveCount(0);
    });
  });
}

test.describe('Files from File Explorer onto a note', () => {
  function makeFiles(): { png: string; pdf: string; txt: string } {
    const png = path.join(scratch, 'pic.png');
    const pdf = path.join(scratch, 'report.pdf');
    const txt = path.join(scratch, 'notes.txt');
    fs.writeFileSync(png, PNG);
    fs.writeFileSync(pdf, Buffer.alloc(3 * 1024, 65));
    fs.writeFileSync(txt, 'plain words');
    return { png, pdf, txt };
  }

  test('shows an image, draws other files as chips, one per line in the order given, and Ctrl+Z removes the lines but keeps the files', async () => {
    t = await launchApp({ notes: { 'Note.md': START } });
    await openNote(t.page, 'Note.md');
    const { png, pdf, txt } = makeFiles();

    // The drop line shows while the files are over the note
    await t.page.evaluate(() => {
      const target = document.querySelector('.wrriter-prosemirror > p')!;
      const rect = target.getBoundingClientRect();
      const dt = new DataTransfer();
      dt.items.add(new File(['x'], 'x.txt'));
      target.dispatchEvent(
        new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt, clientX: rect.left + 20, clientY: rect.top + 5 })
      );
    });
    await expect(t.page.locator('.wr-drop-indicator')).toHaveCount(1);

    await drop(t.page, EDITOR_LINE, { files: [png, pdf, txt] });

    // Image shown, two chips with their names and sizes, in Explorer's order
    await expect(t.page.locator('.wrriter-prosemirror img')).toHaveCount(1, { timeout: 20_000 });
    await expect(t.page.locator('.fchip')).toHaveCount(2);
    await expect(t.page.locator('.fchip .fname')).toHaveText(['report.pdf', 'notes.txt']);
    const sizes = await t.page.locator('.fchip .fsize').allTextContents();
    expect(sizes.every((s) => /\d/.test(s) && !/NaN|undefined/.test(s))).toBe(true);
    expect(sizes[0]).toMatch(/3(\.0)? ?KB/i);

    // Copied into the vault, and written into the note in the order of the drop, one per line
    for (const name of ['pic.png', 'report.pdf', 'notes.txt']) {
      expect(fs.existsSync(path.join(t.vaultDir, 'attachments', name)), name).toBe(true);
    }
    await expect
      .poll(noteText('Note.md'), { timeout: 15_000 })
      .toMatch(/!\[[^\]]*\]\(attachments\/pic\.png[^)]*\)\s+\[report\.pdf\]\(attachments\/report\.pdf\)\s+\[notes\.txt\]\(attachments\/notes\.txt\)/);

    // One Ctrl+Z takes the lines out; the files stay in attachments
    await t.page.locator(EDITOR_LINE).first().click();
    await t.page.keyboard.press('Control+z');
    await expect(t.page.locator('.fchip')).toHaveCount(0);
    await expect(t.page.locator('.wrriter-prosemirror img')).toHaveCount(0);
    for (const name of ['pic.png', 'report.pdf', 'notes.txt']) {
      expect(fs.existsSync(path.join(t.vaultDir, 'attachments', name)), name).toBe(true);
    }
  });

  test('a chip opens on double-click, has Open, Show in File Explorer, Copy and Remove from note, and Remove keeps the file', async () => {
    t = await launchApp({ notes: { 'Note.md': START } });
    await openNote(t.page, 'Note.md');
    const { pdf } = makeFiles();

    // Stand-ins for the two windows the app would open, so the test opens nothing on the machine
    await t.app.evaluate(({ shell }) => {
      const g = globalThis as unknown as { __opened: string[]; __shown: string[] };
      g.__opened = [];
      g.__shown = [];
      shell.openPath = async (p: string) => {
        g.__opened.push(p);
        return '';
      };
      shell.showItemInFolder = (p: string) => {
        g.__shown.push(p);
      };
    });

    await drop(t.page, EDITOR_LINE, { files: [pdf] });
    const chip = t.page.locator('.fchip').first();
    await expect(chip).toBeVisible({ timeout: 20_000 });

    await chip.dblclick();
    await expect
      .poll(() => t.app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened))
      .toEqual([path.join(t.vaultDir, 'attachments', 'report.pdf')]);

    await chip.click({ button: 'right' });
    for (const label of ['Open', 'Show in File Explorer', 'Copy', 'Remove from note']) {
      await expect(t.page.getByText(label, { exact: true })).toBeVisible();
    }
    await t.page.getByText('Show in File Explorer', { exact: true }).click();
    await expect
      .poll(() => t.app.evaluate(() => (globalThis as unknown as { __shown: string[] }).__shown))
      .toEqual([path.join(t.vaultDir, 'attachments', 'report.pdf')]);

    await chip.click({ button: 'right' });
    await t.page.getByText('Remove from note', { exact: true }).click();
    await expect(t.page.locator('.fchip')).toHaveCount(0);
    expect(fs.existsSync(path.join(t.vaultDir, 'attachments', 'report.pdf'))).toBe(true);
    await expect.poll(noteText('Note.md'), { timeout: 15_000 }).not.toContain('report.pdf');
  });

  test('a link to a file that is not there shows "File not found: name" and the note is not changed', async () => {
    const original = '# Note\n\n[gone.pdf](attachments/gone.pdf)\n';
    t = await launchApp({ notes: { 'Note.md': original } });
    await openNote(t.page, 'Note.md');

    await expect(t.page.locator('.fchip.miss .fname')).toHaveText('File not found: gone.pdf', { timeout: 20_000 });
    await new Promise((r) => setTimeout(r, 2500)); // longer than the autosave wait
    expect(noteText('Note.md')()).toBe(original);
  });

  test('a file over 500 MB asks first, and nothing is copied when the answer is Cancel', async () => {
    t = await launchApp({ notes: { 'Note.md': START } });
    await openNote(t.page, 'Note.md');
    const big = path.join(scratch, 'huge.bin');
    const fd = fs.openSync(big, 'w');
    fs.ftruncateSync(fd, 501 * 1024 * 1024);
    fs.closeSync(fd);

    await drop(t.page, EDITOR_LINE, { files: [big] });

    await expect(t.page.getByText(/is 501 MB \(over 500 MB\)/)).toBeVisible({ timeout: 20_000 });
    await t.page.getByRole('button', { name: 'Cancel' }).click();
    await new Promise((r) => setTimeout(r, 800));
    expect(fs.existsSync(path.join(t.vaultDir, 'attachments', 'huge.bin'))).toBe(false);
    await expect(t.page.locator('.fchip')).toHaveCount(0);
  });
});

test.describe('Files from File Explorer onto the note list', () => {
  test('a .md file is imported as a note, and any other file becomes a note that holds it, titled with its name', async () => {
    t = await launchApp({ notes: { 'Existing.md': '# Existing\n' } });
    await expect(t.page.locator('.row[data-note-path="Existing.md"]')).toBeVisible({ timeout: 30_000 });

    const md = path.join(scratch, 'Imported note.md');
    const other = path.join(scratch, 'budget.xlsx');
    fs.writeFileSync(md, '# Imported note\n\nbody\n');
    fs.writeFileSync(other, Buffer.alloc(2048, 7));

    await drop(t.page, '.notes-scroll', { files: [md, other] });

    await expect(t.page.locator('.row', { hasText: 'Imported note' }).first()).toBeVisible({ timeout: 30_000 });
    // The note is titled with the name of the file (without the extension, as the other notes are)
    await expect(t.page.locator('.row[data-note-path="budget.md"]')).toBeVisible({ timeout: 30_000 });

    const files = fs.readdirSync(t.vaultDir, { recursive: true }).map(String);
    expect(files.some((f) => f.endsWith('Imported note.md'))).toBe(true);
    // The note holds the file: a link to the copy of it that is saved in attachments
    expect(files).toContain('attachments' + path.sep + 'budget.xlsx');
    expect(fs.readFileSync(path.join(t.vaultDir, 'budget.md'), 'utf8')).toContain('attachments/budget.xlsx');
    // And no loose copy of the file next to the notes
    expect(files).not.toContain('budget.xlsx');
  });
});

test.describe('A note dragged out to File Explorer', () => {
  async function stubStartDrag(): Promise<void> {
    await t.app.evaluate(({ BrowserWindow }) => {
      const g = globalThis as unknown as { __drags: Array<{ file?: string }> };
      g.__drags = [];
      for (const win of BrowserWindow.getAllWindows()) {
        win.webContents.startDrag = ((item: { file?: string }) => {
          g.__drags.push(item);
        }) as typeof win.webContents.startDrag;
      }
    });
  }
  const dragstart = (shiftKey: boolean) =>
    t.page.evaluate((shift) => {
      const row = document.querySelector('.row[data-note-path="Out.md"]')!;
      row.dispatchEvent(
        new DragEvent('dragstart', { bubbles: true, cancelable: true, shiftKey: shift, dataTransfer: new DataTransfer() })
      );
    }, shiftKey);

  test('with Shift held, Explorer is given a temporary copy; the note stays in the vault', async () => {
    const text = '# Out\n\nthe words of the note\n';
    t = await launchApp({ notes: { 'Out.md': text } });
    await expect(t.page.locator('.row[data-note-path="Out.md"]')).toBeVisible({ timeout: 30_000 });
    await stubStartDrag();

    await dragstart(true);

    await expect
      .poll(async () => (await t.app.evaluate(() => (globalThis as unknown as { __drags: unknown[] }).__drags)).length, { timeout: 15_000 })
      .toBe(1);
    const [item] = (await t.app.evaluate(() => (globalThis as unknown as { __drags: Array<{ file: string }> }).__drags)) as Array<{ file: string }>;
    expect(path.basename(item!.file)).toBe('Out.md');
    expect(path.resolve(item!.file).startsWith(path.resolve(t.vaultDir) + path.sep)).toBe(false);
    expect(fs.readFileSync(item!.file, 'utf8')).toBe(text);
    // The note itself is still in the vault, unchanged
    expect(fs.readFileSync(path.join(t.vaultDir, 'Out.md'), 'utf8')).toBe(text);
  });

  test('a plain drag stays inside Wrriter: Explorer is not involved', async () => {
    t = await launchApp({ notes: { 'Out.md': '# Out\n' } });
    await expect(t.page.locator('.row[data-note-path="Out.md"]')).toBeVisible({ timeout: 30_000 });
    await stubStartDrag();

    await dragstart(false);
    await new Promise((r) => setTimeout(r, 500));

    expect(await t.app.evaluate(() => (globalThis as unknown as { __drags: unknown[] }).__drags)).toEqual([]);
  });
});
