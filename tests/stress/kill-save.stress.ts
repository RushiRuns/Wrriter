/**
 * The app is ended while it is saving a 1 MB note, over and over. Each time the file must be the old
 * version or the new one, byte for byte.
 */
import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
import { launchApp, cleanUp } from '../e2e/app';
import { RUNS, kill, pause } from './helpers';

const BODY = Array.from({ length: 9000 }, (_, i) => `Paragraph ${i} ${'of plain words '.repeat(7)}`.trim());

/** Where a file that is neither version differs from the two */
function describe(bytes: Buffer, before: Buffer, after: Buffer): string {
  const firstDifference = (other: Buffer) => {
    let at = 0;
    while (at < bytes.length && at < other.length && bytes[at] === other[at]) at++;
    return at;
  };
  const at = Math.max(firstDifference(before), firstDifference(after));
  return (
    `${bytes.length} bytes (old ${before.length}, new ${after.length}), first differs at ${at}: ` +
    `${JSON.stringify(bytes.subarray(Math.max(0, at - 80), at + 80).toString('utf8'))} ; ` +
    `ends ${JSON.stringify(bytes.subarray(-80).toString('utf8'))}`
  );
}

const variants = [
  { name: 'LF', eol: '\n', bom: '' },
  { name: 'CRLF with a BOM', eol: '\r\n', bom: '﻿' }
];

for (const { name, eol, bom } of variants) {
  test(`a 1 MB note (${name}) survives ${RUNS} kills in the middle of a save`, async () => {
    const note = (paragraphs: string[]) =>
      `${bom}---${eol}created: 2026-01-01T09:00:00Z${eol}---${eol}# Big${eol}${eol}${paragraphs.join(eol + eol)}${eol}`;
    const before = Buffer.from(note(BODY), 'utf8');
    const after = Buffer.from(note([...BODY.slice(0, -1), `${BODY[BODY.length - 1]} X`]), 'utf8');
    expect(before.length).toBeGreaterThan(1_000_000);

    let old = 0;
    let saved = 0;
    let midWrite = 0;
    for (let run = 0; run < RUNS; run++) {
      // There before the app starts: a file written later is read again under the cursor
      const t = await launchApp({ notes: { 'Big.md': before.toString('utf8') } });
      const file = path.join(t.vaultDir, 'Big.md');
      try {
        await t.page.locator('.row', { hasText: 'Big' }).click();
        await t.page.locator('.tiptap p', { hasText: 'Paragraph 0 ' }).click({ timeout: 60_000 });
        // Keys pressed within milliseconds of a click in a note this size can be lost
        await pause(600);
        await t.page.keyboard.press('Control+End');
        // A note this size can take a moment to move the cursor: nothing is typed until it is there
        await expect
          .poll(() => t.page.evaluate(() => window.getSelection()?.anchorNode?.textContent?.slice(0, 15)))
          .toBe('Paragraph 8999 ');

        // Ended from here directly: starting taskkill takes longer than the whole save
        const main = await t.app.evaluate(() => process.pid);
        await t.page.keyboard.type(' X');

        // The save writes a temporary file beside the note and renames it over the note. Looked for
        // without a break, so that the kill falls while that file is being written
        const isTemp = (entry: string) => entry.startsWith('.Big.md.');
        const limit = Date.now() + 60_000;
        const changedAt = fs.statSync(file).mtimeMs;
        while (!fs.readdirSync(t.vaultDir).some(isTemp) && fs.statSync(file).mtimeMs === changedAt) {
          if (Date.now() > limit) throw new Error('The note was never saved');
        }
        // Half the time at once, otherwise a moment into the write
        const until = performance.now() + (run % 2 === 1 ? Math.random() * 12 : 0);
        while (performance.now() < until);
        process.kill(main);
        await kill(t);
        if (fs.readdirSync(t.vaultDir).some(isTemp)) midWrite++;

        const bytes = fs.readFileSync(file);
        if (bytes.equals(before)) old++;
        else if (bytes.equals(after)) saved++;
        else expect(`run ${run}: ${describe(bytes, before, after)}`, 'the old version or the new one').toBe('');
      } finally {
        await kill(t);
        cleanUp(t);
      }
    }
    console.log(`${name}: ${RUNS} kills, ${old} left the old version, ${saved} the new one, ${midWrite} fell before the rename`);
    // Without this the test would pass while never ending the app during a save
    expect(midWrite).toBeGreaterThan(0);
  });
}
