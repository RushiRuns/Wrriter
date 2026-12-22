import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/** The buttons that add and remove the rows and columns of a table, checked by the note's file */

let t: TestApp | undefined;

test.afterEach(async () => {
  if (!t) return;
  await t.close().catch(() => {});
  cleanUp(t);
  t = undefined;
});

/** The note's text without the properties block the app adds at the top when it saves */
const read = () =>
  fs
    .readFileSync(path.join(t!.vaultDir, 'n.md'), 'utf8')
    .replace(/\r\n/g, '\n')
    .replace(/^---\n[\s\S]*?\n---\n+/, '')
    .trimEnd();

test('the "+" bars add a row and a column, and the menu takes one away', async () => {
  t = await launchApp({ notes: { 'n.md': '| a | b |\n| --- | --- |\n| 1 | 2 |\n' } });
  const { page } = t;
  await page.locator('.row[data-note-path="n.md"]').click();
  const editor = page.locator('.wrriter-prosemirror');
  await editor.getByText('1', { exact: true }).click();

  await editor.getByRole('button', { name: 'Add row' }).click();
  await expect.poll(() => read().split('\n').length).toBe(4);
  await editor.getByRole('button', { name: 'Add column' }).click();
  await expect.poll(() => read().split('\n')[0]!.split('|').length).toBe(5);

  await editor.getByText('1', { exact: true }).click();
  await editor.getByRole('button', { name: 'Table options' }).click();
  await page.getByText('Delete column', { exact: true }).click();
  await expect.poll(() => read().split('\n')[0]!.split('|').length).toBe(4);
  expect(read()).not.toContain('| 1 |');
});
