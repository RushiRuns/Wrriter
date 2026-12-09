import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * A key that arrives just after a click must act where the click put the caret. The editor is told
 * about a moved caret by a notice that comes a moment later, so here the caret is moved and the key
 * is pressed in the same instant, before that notice.
 */

let t: TestApp;
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

test('Enter in the same instant as the caret moves splits the line the caret is on', async () => {
  t = await launchApp({ notes: { 'Note.md': '# Note\n\nstart\n' } });
  const page = t.page;
  const editor = page.locator('.wrriter-prosemirror');
  await page.locator('[data-note-path="Note.md"]').click();
  await expect(editor.getByText('start')).toBeVisible();
  // The editor's caret is at the very start of the title
  await editor.locator('h1').click();
  await page.keyboard.press('Home');

  await editor.evaluate((dom) => {
    const line = [...dom.querySelectorAll('p')].find((p) => p.textContent?.includes('start'))!;
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    let text = walker.nextNode();
    while (text && text.textContent !== 'start') text = walker.nextNode();
    getSelection()!.collapse(text!, 'start'.length);
    dom.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));
  });
  await page.keyboard.type('next');

  const saved = () => fs.readFileSync(path.join(t.vaultDir, 'Note.md'), 'utf8').replace(/\r\n/g, '\n');
  await expect.poll(saved).toContain('next');
  expect(saved()).toContain('# Note\n\nstart\n\nnext');
});

test('copy in the same instant as the selection changes copies what is selected', async () => {
  t = await launchApp({ notes: { 'Note.md': '# Note\n\nstart\n' } });
  const page = t.page;
  const editor = page.locator('.wrriter-prosemirror');
  await page.locator('[data-note-path="Note.md"]').click();
  await expect(editor.getByText('start')).toBeVisible();
  await editor.locator('h1').click();
  await page.keyboard.press('Home');

  // A private data object, so the computer's clipboard is not touched
  const copied = await editor.evaluate((dom) => {
    const line = [...dom.querySelectorAll('p')].find((p) => p.textContent?.includes('start'))!;
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    let text = walker.nextNode();
    while (text && text.textContent !== 'start') text = walker.nextNode();
    getSelection()!.setBaseAndExtent(text!, 0, text!, 'start'.length);
    const data = new DataTransfer();
    dom.dispatchEvent(new ClipboardEvent('copy', { clipboardData: data, bubbles: true, cancelable: true }));
    return data.getData('text/plain');
  });

  expect(copied).toBe('start');
});
