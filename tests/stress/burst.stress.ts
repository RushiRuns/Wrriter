/** 50,000 files appear while the app is watching: all are indexed and the window keeps answering */
import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { launchApp, cleanUp } from '../e2e/app';
import { pause } from './helpers';

const FILES = Number(process.env['STRESS_BURST'] ?? 50_000);

test(`${FILES} new files are all indexed while the window keeps answering`, async () => {
  const t = await launchApp({ notes: { 'first.md': '# first\n' } });
  const count = () =>
    t.page.evaluate<number>('window.wrriter.index.getTitleList().then((r) => (r.ok ? r.value.length : 0))');
  try {
    await expect.poll(count, { timeout: 60_000 }).toBe(1);

    const startedAt = Date.now();
    // Written a thousand at a time, with a gap, as a copy or a sync would
    let slowest = 0;
    let asking = true;
    const ask = async () => {
      while (asking) {
        const before = Date.now();
        await t.page.evaluate('new Promise((done) => requestAnimationFrame(() => done(true)))');
        await t.page.evaluate('window.wrriter.vault.getActive()');
        slowest = Math.max(slowest, Date.now() - before);
        await pause(200);
      }
    };
    const asked = ask();

    for (let folder = 0; folder < FILES / 1000; folder++) {
      const dir = path.join(t.vaultDir, `burst${folder}`);
      await fs.promises.mkdir(dir);
      await Promise.all(
        Array.from({ length: 1000 }, (_, i) =>
          fs.promises.writeFile(path.join(dir, `note ${folder}-${i}.md`), `# note ${folder}-${i}\n\nwords [[first]]\n`)
        )
      );
    }
    const writtenAt = Date.now();

    let indexed = 0;
    await expect.poll(async () => (indexed = await count()), { timeout: 20 * 60_000, intervals: [2000] })
      .toBeGreaterThanOrEqual(FILES + 1)
      .catch(() => undefined);
    asking = false;
    await asked;

    console.log(
      `${indexed - 1} of ${FILES} indexed, ${Math.round((writtenAt - startedAt) / 1000)} s to write, ` +
        `${Math.round((Date.now() - writtenAt) / 1000)} s after the last file; slowest answer from the window ${slowest} ms`
    );
    expect(indexed).toBe(FILES + 1);
    expect(slowest, 'longest wait for the window, in ms').toBeLessThan(2000);
  } finally {
    await t.close();
    cleanUp(t);
  }
});
