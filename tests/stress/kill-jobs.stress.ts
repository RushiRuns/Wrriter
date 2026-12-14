/**
 * The app is ended in the middle of work that changes thousands of files. After a restart every link
 * must be as an uninterrupted run leaves it, and nothing else may have changed. A kill that lands
 * before the work was saved may leave the vault untouched; anything in between is a failure.
 */
import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import { launchApp, cleanUp, type TestApp } from '../e2e/app';
import { RUNS, difference, kill, pause, savedJobs, snapshot } from './helpers';

const FILES = Number(process.env['STRESS_FILES'] ?? 5000);

interface Scenario {
  name: string;
  notes: Record<string, string>;
  /** Runs in the window. Not awaited: the app is ended while it works */
  start: string;
}

const each = (make: (i: number) => [string, string]) => Object.fromEntries(Array.from({ length: FILES }, (_, i) => make(i)));
const head = '---\r\ncreated: 2026-01-01T09:00:00Z\r\n---\r\n';

const scenarios: Scenario[] = [
  {
    name: `renaming a note with ${FILES} links to it`,
    notes: {
      'Target.md': `${head}# Target\r\n`,
      ...each((i) => [`bulk/n${i}.md`, `${head}# n${i}\r\n\r\nSee [[Target]] and [t](../Target.md) ${i}\r\n`])
    },
    start: `window.wrriter.note.rename({ oldPath: 'Target.md', newPath: 'Renamed.md' })`
  },
  {
    name: `moving one note with ${FILES} links to it`,
    notes: {
      'Target.md': `${head}# Target\r\n\r\n[first](bulk/n0.md)\r\n`,
      'Dst/here.md': `${head}# here\r\n`,
      ...each((i) => [`bulk/n${i}.md`, `${head}# n${i}\r\n\r\nSee [t](../Target.md) ${i}\r\n`])
    },
    start: `window.wrriter.note.move({ oldPath: 'Target.md', newPath: 'Dst/Target.md' })`
  },
  {
    name: `moving a folder of ${FILES} linked notes`,
    notes: {
      'Keep.md': `${head}# Keep\r\n\r\n[[Src/n0]] [one](Src/n1.md)\r\n`,
      'Into/here.md': `${head}# here\r\n`,
      ...each((i) => [`Src/n${i}.md`, `${head}# n${i}\r\n\r\n[[Src/n${(i + 1) % FILES}]] [keep](../Keep.md)\r\n`])
    },
    start: `window.wrriter.folder.rename({ oldPath: 'Src', newPath: 'Into/Src' })`
  },
  {
    name: `renaming a tag on ${FILES} notes`,
    notes: each((i) => [
      `bulk/n${i}.md`,
      `---\r\ncreated: 2026-01-01T09:00:00Z\r\ntags: [work]\r\n---\r\n# n${i}\r\n\r\nand #work typed\r\n`
    ]),
    start: `window.wrriter.tag.rename({ oldTag: 'work', newTag: 'work/old' })`
  },
  {
    name: `moving ${FILES} selected notes`,
    notes: {
      'Keep.md': `${head}# Keep\r\n\r\n[[Src/n0]] [one](Src/n1.md)\r\n`,
      'Dst/here.md': `${head}# here\r\n`,
      ...each((i) => [`Src/n${i}.md`, `${head}# n${i}\r\n\r\n[[Src/n${(i + 1) % FILES}]] [keep](../Keep.md)\r\n`])
    },
    start: `window.wrriter.note.moveMany({ folder: 'Dst', paths: Array.from({ length: ${FILES} }, (_, i) => 'Src/n' + i + '.md') })`
  }
];

async function ready(t: TestApp, count: number) {
  await expect
    .poll(() => t.page.evaluate('window.wrriter.index.getTitleList().then((r) => (r.ok ? r.value.length : 0))'), {
      timeout: 300_000
    })
    .toBe(count);
}

const trigger = (t: TestApp, start: string) =>
  void t.page.evaluate(`void (${start})`).catch(() => undefined);

/** Waits until no job is left to do and the files have stopped changing */
async function settled(t: TestApp) {
  await expect
    .poll(() => savedJobs(t.dataDir).filter((job) => job.status !== 'completed').map((job) => `${job.type} ${job.status}`), {
      timeout: 600_000
    })
    .toEqual([]);
  await pause(2000);
}

/** Resolves at the first change in the vault that is not Wrriter's own bookkeeping */
function firstChange(vaultDir: string): Promise<void> {
  return new Promise((resolve) => {
    const watcher = fs.watch(vaultDir, { recursive: true }, (_event, name) => {
      if (!name || name.startsWith('.wrriter')) return;
      watcher.close();
      resolve();
    });
  });
}

for (const scenario of scenarios) {
  test(`${scenario.name} survives ${RUNS} kills`, async () => {
    const count = Object.keys(scenario.notes).length;

    // One run left alone, for what the vault must hold afterwards and how long the work takes
    const reference = await launchApp({ notes: scenario.notes });
    const original = snapshot(reference.vaultDir);
    await ready(reference, count);
    const startedAt = Date.now();
    // Waited for here, so that a refused request says why
    expect(JSON.stringify(await reference.page.evaluate(scenario.start))).toContain('"ok":true');
    await settled(reference);
    const duration = Date.now() - startedAt - 2000;
    const expected = snapshot(reference.vaultDir);
    await kill(reference);
    cleanUp(reference);
    expect(difference(expected, original), 'the work must change something').not.toBe('');
    console.log(`${scenario.name}: about ${Math.round(duration / 1000)} s without a kill`);

    const tally = { untouched: 0, finished: 0 };
    const failures: string[] = [];
    for (let run = 0; run < RUNS && failures.length === 0; run++) {
      const t = await launchApp({ notes: scenario.notes });
      let restarted: TestApp | undefined;
      try {
        await ready(t, count);
        const main = await t.app.evaluate(() => process.pid);
        const changed = firstChange(t.vaultDir);
        trigger(t, scenario.start);
        // Every other run ends the app at the first change, the narrowest place; the rest at any moment
        if (run % 2 === 0) await changed;
        else await pause(Math.random() * duration);
        process.kill(main);
        await kill(t);
        const atKill = `${savedJobs(t.dataDir).map((job) => `${job.type} ${job.status}`).join(', ') || 'no job saved'}`;

        restarted = await launchApp({ reuse: { vaultDir: t.vaultDir, dataDir: t.dataDir } });
        // Resuming starts once the window is up
        await pause(3000);
        await settled(restarted);

        const actual = snapshot(t.vaultDir);
        if (difference(actual, expected) === '') tally.finished++;
        else if (difference(actual, original) === '') tally.untouched++;
        else {
          failures.push(
            `run ${run} (${run % 2 === 0 ? 'killed at the first change' : 'killed at random'}; at the kill: ${atKill})\n` +
              difference(actual, expected)
          );
        }
      } finally {
        await kill(t);
        if (restarted) await kill(restarted);
        cleanUp(t);
      }
    }
    console.log(`${scenario.name}: ${tally.finished} finished after the restart, ${tally.untouched} had not begun`);
    expect(failures).toEqual([]);
  });
}
