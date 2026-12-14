/** The main flows work, and nothing tries to reach the network */
import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { launchApp, cleanUp } from '../e2e/app';
import { pause } from './helpers';

test('the main flows make no network request', async () => {
  const log = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-net-')), 'network.log');
  process.env['WRRITER_NETWORK_LOG'] = log;
  const t = await launchApp({
    preload: [path.join(__dirname, 'offline-guard.cjs')],
    notes: {
      'One.md': '# One\n\n[[Two]] and a link to [a site](https://example.com) and ![p](https://example.com/p.png)\n',
      'Two.md': '# Two\n\nsecond\n'
    }
  });
  const { page } = t;
  try {
    await page.locator('.row', { hasText: 'One' }).click();
    await expect(page.locator('.tiptap')).toContainText('a link');
    await page.locator('.tiptap p').last().click();
    await page.keyboard.press('End');
    await page.keyboard.type(' typed');
    await page.getByLabel('New note').click();
    await page.keyboard.type('Third');
    await page.keyboard.press('Control+Shift+F');
    await expect(page.locator('input:focus')).toBeVisible();
    await page.keyboard.type('second');
    await page.keyboard.press('Control+P');
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+Comma');
    await pause(1500);
    await page.keyboard.press('Escape');
    await pause(3000);

    expect(fs.readFileSync(log, 'utf8').trim().split('\n')).toEqual(['guard loaded']);

    // The guard itself works: a request made on purpose is seen and refused
    const refused = await t.app.evaluate(({ net }) =>
      net.fetch('https://example.invalid/').then(() => false, () => true)
    );
    expect(refused).toBe(true);
    expect(fs.readFileSync(log, 'utf8')).toContain('request https://example.invalid/');
  } finally {
    await t.close();
    cleanUp(t);
    fs.rmSync(path.dirname(log), { recursive: true, force: true });
  }
});
