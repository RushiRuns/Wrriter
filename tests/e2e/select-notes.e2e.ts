/** Select notes: move, archive and delete several at once, with links kept working */
import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { launchApp, cleanUp } from './app';

const read = (vault: string, rel: string) => fs.readFileSync(path.join(vault, rel), 'utf8');
const there = (vault: string, rel: string) => fs.existsSync(path.join(vault, rel));

/** The state of every saved job */
const jobStates = (dataDir: string): string[] => {
  const dir = path.join(dataDir, 'jobs');
  return fs.readdirSync(dir).flatMap((file) =>
    (JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as { jobs: { type: string; status: string }[] }).jobs.map(
      (job) => `${job.type} ${job.status}`
    )
  );
};

const notes = {
  'One.md': '# One\r\n\r\nSee [[Two]] and [three](Sub/Three.md)\r\n',
  'Two.md': '# Two\r\n\r\nBack to [[One]]\r\n',
  'Sub/Three.md': '# Three\r\n\r\n[one](../One.md)\r\n',
  'Keep.md': '# Keep\r\n\r\n[[One]] [two](Two.md)\r\n'
};

test('moving the ticked notes together keeps every link and changes nothing else', async () => {
  const t = await launchApp({ notes, folders: ['Done'] });
  const { page, vaultDir: vault } = t;
  try {
    await page.getByTitle('More options').click();
    await page.getByRole('menuitem', { name: 'Select notes' }).click();
    await page.getByRole('checkbox', { name: /^One/ }).click();
    await page.getByRole('checkbox', { name: /^Two/ }).click();
    await expect(page.locator('.selbar-count')).toHaveText('2 selected');
    await page.getByRole('button', { name: 'Move', exact: true }).click();
    await page.locator('.folder-choices').getByRole('button', { name: 'Done' }).click();

    await expect.poll(() => there(vault, 'Done/One.md') && there(vault, 'Done/Two.md')).toBe(true);
    expect(there(vault, 'One.md')).toBe(false);
    await expect.poll(() => read(vault, 'Keep.md')).toContain('[two](Done/Two.md)');
    await expect.poll(() => read(vault, 'Keep.md')).toContain('[[Done/One]]');
    await expect.poll(() => read(vault, 'Done/One.md')).toContain('[three](../Sub/Three.md)');
    await expect.poll(() => read(vault, 'Sub/Three.md')).toContain('[one](../Done/One.md)');
    expect(read(vault, 'Done/Two.md')).toContain('Back to [[Done/One]]');
    await expect(page.locator('.selbar')).toHaveCount(0);
    // The move went through the list of jobs, and is finished
    await expect.poll(() => jobStates(t.dataDir)).toContain('notes.move completed');
  } finally {
    await t.close();
    cleanUp(t);
  }
});

test('a range is ticked with Shift, Escape leaves, and Archive takes the typing with it', async () => {
  const t = await launchApp({ notes });
  const { page, vaultDir: vault } = t;
  try {
    await page.locator('.row', { hasText: 'Keep' }).click();
    await page.locator('.tiptap p').last().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' typed');

    await page.getByTitle('More options').click();
    await page.getByRole('menuitem', { name: 'Select notes' }).click();
    const rows = page.getByRole('checkbox');
    await rows.first().click();
    await rows.last().click({ modifiers: ['Shift'] });
    await expect(page.locator('.selbar-count')).toHaveText(`${await rows.count()} selected`);
    await page.keyboard.press('Escape');
    await expect(page.locator('.selbar')).toHaveCount(0);

    await page.getByTitle('More options').click();
    await page.getByRole('menuitem', { name: 'Select notes' }).click();
    await page.getByRole('checkbox', { name: /^Keep/ }).click();
    await page.getByRole('button', { name: 'Archive', exact: true }).last().click();
    await expect.poll(() => there(vault, 'Archive/Keep.md')).toBe(true);
    await expect.poll(() => read(vault, 'Archive/Keep.md')).toContain('typed');
    expect(there(vault, 'Keep.md')).toBe(false);
  } finally {
    await t.close();
    cleanUp(t);
  }
});

test('deleting the ticked notes asks first, with the count', async () => {
  const t = await launchApp({ notes });
  const { page, vaultDir: vault } = t;
  try {
    await page.getByTitle('More options').click();
    await page.getByRole('menuitem', { name: 'Select notes' }).click();
    await page.getByRole('checkbox', { name: /^One/ }).press(' ');
    await page.getByRole('checkbox', { name: /^Two/ }).press(' ');
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByText('Delete 2 notes?')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).click();
    expect(there(vault, 'One.md')).toBe(true);

    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await page.getByRole('button', { name: 'Delete 2 notes' }).click();
    await expect.poll(() => there(vault, 'One.md') || there(vault, 'Two.md')).toBe(false);
    expect(there(vault, 'Keep.md')).toBe(true);
    await expect(page.locator('.row', { hasText: 'Keep' })).toBeVisible();
  } finally {
    await t.close();
    cleanUp(t);
  }
});
