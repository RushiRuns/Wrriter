// Measures the packaged app against the target table in PERFORMANCE.md, by driving its real window
// through the remote debugging port (the fuses stop the usual test driver).
//
//   npm run perf                      every row, median of 20 runs, on the packaged build
//   npm run perf -- --runs=5          fewer runs
//   npm run perf -- --only=open,typing  some groups: start, open, search, replace, typing, frames, quicknote, capture,
//                                     tray, memory, jobs
//   npm run perf -- --soak=8          hours of use, memory sampled every minute
//   npm run perf -- --quick           the rows the installer build checks, 3 runs, against
//                                     tests/bench/perf-baseline.json (--update-baseline stores new numbers)
//
// It works on a copy of the 50,000 note vault (tests/vault-gen/sample-run) with a data folder of its own,
// so no real note or setting is touched. Results go to docs/perf/. Leave the PC alone while it runs:
// a window behind another one is drawn less often, which spoils the frame times.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const option = (name, fallback) => {
  const found = process.argv.find((a) => a.startsWith(`--${name}=`));
  return found ? found.slice(name.length + 3) : fallback;
};
const QUICK = process.argv.includes('--quick');
const RUNS = Number(option('runs', QUICK ? 3 : 20));
const ONLY = option('only', QUICK ? 'start,open,search,list,replace,jobs' : '').split(',').filter(Boolean);
const SOAK_HOURS = Number(option('soak', 0));
const EXE = path.resolve(option('exe', path.join(root, 'dist', 'win-unpacked', 'Wrriter.exe')));
const SOURCE_VAULT = path.join(root, 'tests', 'vault-gen', 'sample-run');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sorted = (values) => [...values].sort((a, b) => a - b);
const at = (values, share) => sorted(values)[Math.max(0, Math.ceil(share * values.length) - 1)];
const round = (n) => Math.round(n * 10) / 10;

const results = [];
const lagByGroup = {};
/** Records one row of the target table. `target` is the most allowed; none for a row that is only reported */
function row(metric, values, { target, unit = 'ms', note = '', tail = 0.95 } = {}) {
  const list = Array.isArray(values) ? values : [values];
  const median = round(at(list, 0.5));
  const high = round(at(list, tail));
  const verdict = target === undefined ? '' : median <= target ? 'pass' : 'MISS';
  results.push({ metric, median, high, tail, unit, target, runs: list.length, verdict, note });
  console.log(
    `${verdict.padEnd(4)} ${metric}: median ${median} ${unit}, p${tail * 100} ${high} ${unit}` +
      `${target === undefined ? '' : ` (target ${target})`}, ${list.length} runs${note ? `. ${note}` : ''}`
  );
  save();
}
function failed(metric, why) {
  results.push({ metric, verdict: 'not measured', note: why });
  console.log(`---- ${metric}: not measured. ${why}`);
  save();
}

const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const outDir = path.join(root, 'docs', 'perf');
function save() {
  // The build's check keeps nothing: it prints its rows and compares them
  if (QUICK) return;
  fs.mkdirSync(outDir, { recursive: true });
  const about = {
    when: stamp,
    machine: `${os.cpus()[0].model.trim()}, ${Math.round(os.totalmem() / 2 ** 30)} GB, Windows build ${os.release().split('.').pop()}`,
    build: path.relative(root, EXE),
    lagOver50ms: lagLines.length,
    worstLagMs: lagLines.reduce((worst, l) => Math.max(worst, l), 0),
    lagByGroup
  };
  fs.writeFileSync(path.join(outDir, `${stamp}.json`), JSON.stringify({ about, results }, null, 2));
}

// ---- The vault and the data folder ----

const MOVED_FROM = 'Knowledge/Books/Notes';
const MOVED_TO = 'Inbox/Moved notes';
const LINKS_FROM = 'Personal/Journal/2025';
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-perf-'));
const vault = path.join(scratch, 'vault');
const data = path.join(scratch, 'data');

/** A note of about 1 MB made of real paragraphs, with 5,000 places holding the word "target" */
function bigNote() {
  const lines = [];
  for (let i = 0; i < 5000; i++) lines.push(`Paragraph ${i} holds a target word among plain words of a long note that goes on for a while, so that it weighs as much as a real one does when it is read and drawn on screen.`);
  return `# One megabyte\n\n${lines.join('\n\n')}\n`;
}

/** The generated vault links nothing by folder, so a moved folder would have no link to update */
function linkIntoTheFolderToMove() {
  const targets = fs.readdirSync(path.join(vault, MOVED_FROM)).filter((n) => n.endsWith('.md'));
  const linking = path.join(vault, LINKS_FROM);
  fs.readdirSync(linking).filter((n) => n.endsWith('.md')).forEach((name, i) => {
    fs.appendFileSync(path.join(linking, name), `\nSee [[${MOVED_FROM}/${targets[i % targets.length].slice(0, -3)}]].\n`);
  });
}

function prepare() {
  console.log(`Copying the 50,000 note vault to ${vault}`);
  fs.cpSync(SOURCE_VAULT, vault, { recursive: true });
  const vaultId = crypto.randomUUID();
  fs.mkdirSync(path.join(vault, '.wrriter'), { recursive: true });
  fs.writeFileSync(path.join(vault, '.wrriter', 'vault.json'), JSON.stringify({ version: 1, vaultId }));
  fs.writeFileSync(path.join(vault, 'Perf one megabyte.md'), bigNote());
  fs.writeFileSync(path.join(vault, 'Perf ten kilobytes.md'), `# Ten kilobytes\n\n${'A line of plain words in a small note.\n\n'.repeat(260)}`);
  linkIntoTheFolderToMove();
  fs.mkdirSync(data, { recursive: true });
  const now = Date.now();
  fs.writeFileSync(path.join(data, 'vaults.json'), JSON.stringify({ version: 1, vaults: [{ id: vaultId, name: 'Perf', path: vault, createdAt: now, lastOpenedAt: now }] }));
  writeSettings({});
}

function writeSettings(extra) {
  fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({ version: 1, settings: { keepRunningInBackground: false, ...extra } }));
}

// ---- Starting and stopping ----

const lagLines = [];
const DRAW_ALWAYS = ['--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'];

async function start({ args = [], settings = {} } = {}) {
  // A copy still running would take the request and the new one would quit at once
  await endAll();
  writeSettings(settings);
  const portFile = path.join(data, 'DevToolsActivePort');
  fs.rmSync(portFile, { force: true });
  const startedAt = Date.now();
  const child = spawn(EXE, [`--user-data-dir=${data}`, '--remote-debugging-port=0', ...DRAW_ALWAYS, ...args], {
    env: { ...process.env, FORCE_LAG_MONITOR: '1' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const listen = (chunk) => {
    for (const found of String(chunk).matchAll(/\[LAG-MONITOR\]\[MAIN\] Main process blocked for (\d+) ms/g)) lagLines.push(Number(found[1]));
  };
  child.stdout.on('data', listen);
  child.stderr.on('data', listen);

  let browser;
  const end = Date.now() + 60_000;
  while (!browser) {
    try {
      const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    } catch (error) {
      if (child.exitCode !== null) throw new Error(`The app quit as it started, exit code ${child.exitCode}`);
      if (Date.now() > end) throw error;
      await sleep(50);
    }
  }
  const app = {
    child,
    browser,
    startedAt,
    pages: () => browser.contexts()[0].pages(),
    /** The main window, once it shows the frame of the app */
    async main() {
      const until = Date.now() + 60_000;
      for (;;) {
        for (const page of app.pages()) {
          if (!page.url().includes('mode=') && (await page.locator('.wr').count().catch(() => 0))) {
            await page.bringToFront();
            await drawsAtFullRate(page);
            return page;
          }
        }
        if (Date.now() > until) throw new Error(`No main window: ${app.pages().map((p) => p.url()).join(', ')}`);
        await sleep(100);
      }
    },
    async stop() {
      await browser.close().catch(() => undefined);
      await endAll();
    }
  };
  return app;
}

/** Ends every process working on this run's data folder, and fails if one will not go */
async function endAll() {
  const mine = `Get-CimInstance Win32_Process -Filter "Name='Wrriter.exe'" | Where-Object { $_.CommandLine -like '*${path.basename(scratch)}*' }`;
  const command = `$p = @(${mine}); $p | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; $p.Count`;
  for (let i = 0; i < 40; i++) {
    const found = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8' });
    if (found.stdout.trim() === '0') {
      await sleep(1000);
      return;
    }
    await sleep(500);
  }
  throw new Error('A copy of the app under test could not be ended');
}

/** A window that is not drawn at the screen's rate would spoil every time measured in it */
async function drawsAtFullRate(page) {
  const frame = await page.evaluate(() => new Promise((resolve) => {
    const gaps = [];
    let last = performance.now();
    const tick = (now) => {
      gaps.push(now - last);
      last = now;
      if (gaps.length < 15) requestAnimationFrame(tick);
      else resolve([...gaps].sort((a, b) => a - b)[7]);
    };
    requestAnimationFrame(tick);
  }));
  if (frame > 25) throw new Error(`The window is drawn only every ${Math.round(frame)} ms: is the screen locked or off?`);
}

/** Starts a second copy, which hands its request to the running one and ends */
function handOver(args = []) {
  spawn(EXE, [`--user-data-dir=${data}`, ...args], { stdio: 'ignore' });
}

const api = (page, expression) => page.evaluate(expression);

/** Waits until the index holds the whole vault */
async function indexed(page, timeout = 10 * 60_000) {
  const end = Date.now() + timeout;
  for (;;) {
    const status = await api(page, 'window.wrriter.index.getStatus().then((r) => (r.ok ? r.value : null))');
    if (status && !status.isIndexing && status.totalNotes >= 50_000) return status.totalNotes;
    if (Date.now() > end) throw new Error(`The index did not finish: ${JSON.stringify(status)}`);
    await sleep(500);
  }
}

/**
 * The time from a key press or a click to the screen showing its result: both are read inside the page,
 * from the event itself to the second frame after the condition holds.
 */
async function timed(page, act, condition) {
  await page.evaluate((source) => {
    const holds = new Function(`return (${source})`);
    window.__timed = new Promise((resolve, reject) => {
      let from = 0;
      const begin = (event) => { from ||= event.timeStamp; };
      addEventListener('keydown', begin, { capture: true, once: true });
      addEventListener('pointerdown', begin, { capture: true, once: true });
      addEventListener('input', begin, { capture: true, once: true });
      const giveUp = performance.now() + 60_000;
      const look = () => {
        if (from && holds()) requestAnimationFrame(() => resolve(performance.now() - from));
        else if (performance.now() > giveUp) reject(new Error('never shown'));
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    });
  }, condition);
  await act();
  return page.evaluate(() => window.__timed);
}

/** Memory of every Wrriter process together, in MB, as Task Manager counts it (working set) */
function memory() {
  const out = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command',
    `$p = Get-Process Wrriter -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq '${EXE.replace(/'/g, "''")}' }; $w = Get-CimInstance Win32_PerfRawData_PerfProc_Process | Where-Object { $p.Id -contains $_.IDProcess }; "$(($p | Measure-Object WorkingSet64 -Sum).Sum) $(($p | Measure-Object PrivateMemorySize64 -Sum).Sum) $(($w | Measure-Object WorkingSetPrivate -Sum).Sum)"`
  ], { encoding: 'utf8' }).stdout.trim().split(' ').map((n) => Number(n) / 2 ** 20);
  // None found is a fault of the measurement, never a use of nothing
  if (!(out[0] > 0)) throw new Error('No running Wrriter process was found to measure');
  return { workingSet: out[0], private: out[1] ?? 0, privateWorkingSet: out[2] ?? 0 };
}

/** Waits for a window that was not there before to show a note row, and says when it did */
async function rowsOnScreen(app, known) {
  const until = Date.now() + 60_000;
  for (;;) {
    const page = app.pages().find((p) => !known.has(p) && p.url().startsWith('wrriter-app:') && !p.url().includes('mode='));
    if (page) {
      try {
        const shown = await page.evaluate(() => new Promise((resolve) => {
          const giveUp = Date.now() + 60_000;
          const look = () => {
            if (document.querySelector('.row')) resolve(Date.now());
            else if (Date.now() > giveUp) resolve(0);
            else setTimeout(look, 10);
          };
          look();
        }));
        if (!shown) break;
        return shown;
      } catch {
        // The page was still loading
      }
    }
    if (Date.now() > until) break;
    await sleep(20);
  }
  throw new Error('No window showed a note');
}

const performanceLog = () => {
  const file = path.join(data, 'logs', 'performance.log');
  return fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
};
const readLog = (from, pattern) => performanceLog().slice(from).map((l) => l.match(pattern)).filter(Boolean).map((m) => Number(m[1]));

// ---- Opening things ----

/** The quick switcher: opens it, types a name and waits for that note */
async function openByName(page, name, { newTab = false } = {}) {
  await page.keyboard.press('Control+P');
  await page.locator('input:focus').waitFor();
  await page.keyboard.type(name);
  await page.locator('.quick-switcher-item', { hasText: name }).first().waitFor();
  await page.keyboard.press(newTab ? 'Control+Enter' : 'Enter');
}

const editorHas = (text) => `document.querySelector('.tiptap')?.textContent?.startsWith(${JSON.stringify(text)})`;

// ---- The groups ----

const groups = {
  async start() {
    // The first start of all builds the index from nothing
    fs.rmSync(path.join(data, 'index'), { recursive: true, force: true });
    let app = await start();
    let page = await app.main();
    let indexingFrom = 0;
    const watch = setInterval(() => {
      if (!indexingFrom) void api(page, 'window.wrriter.index.getStatus().then((r) => r.ok && r.value.isIndexing)').then((busy) => { if (busy) indexingFrom ||= Date.now(); }).catch(() => undefined);
    }, 250);
    await indexed(page);
    clearInterval(watch);
    row('First index of 50,000 notes (from app start)', (Date.now() - app.startedAt) / 1000, {
      target: 120, unit: 's',
      note: `Once. Indexing itself began ${indexingFrom ? Math.round((indexingFrom - app.startedAt) / 1000) : '?'} s after the start and took ${indexingFrom ? Math.round((Date.now() - indexingFrom) / 1000) : '?'} s`
    });
    await app.stop();

    const usable = [];
    const relaunch = [];
    for (let i = 0; i < RUNS; i++) {
      app = await start();
      usable.push((await rowsOnScreen(app, new Set())) - app.startedAt);
      page = await app.main();
      await indexed(page);
      relaunch.push((Date.now() - app.startedAt) / 1000);
      await app.stop();
    }
    row('Start to a usable window (warm)', usable, { target: 2000, note: 'To the first notes in the list. Cold and first after install need a reboot and a clean PC' });
    row('Relaunch with nothing changed, index up to date', relaunch, { target: 3, unit: 's', note: 'From app start' });
  },

  async open() {
    const app = await start();
    const page = await app.main();
    await indexed(page);
    for (const [name, label, target] of [['Perf ten kilobytes', '10 KB', 50], ['Perf one megabyte', '1 MB', 150]]) {
      const heading = label === '10 KB' ? 'Ten kilobytes' : 'One megabyte';
      const times = [];
      for (let i = 0; i < RUNS; i++) {
        await openByName(page, 'hub-target-note');
        await page.locator('.tiptap', { hasText: 'Central Hub Note' }).waitFor();
        // The last key press is the one that opens the note
        await page.keyboard.press('Control+P');
        await page.locator('input:focus').waitFor();
        await page.keyboard.type(name);
        await page.locator('.quick-switcher-item', { hasText: name }).first().waitFor();
        times.push(await timed(page, () => page.keyboard.press('Enter'), editorHas(heading)));
        await page.keyboard.press('Control+W');
      }
      row(`Open a ${label} note`, times, { target, note: 'From Enter in the quick switcher, which opens it the way the list does' });
    }

    await openByName(page, 'hub-target-note');
    await openByName(page, 'Perf ten kilobytes', { newTab: true });
    const switching = [];
    for (let i = 0; i < RUNS; i++) {
      const shown = await page.evaluate(() => document.querySelector('.tiptap').textContent.slice(0, 40));
      switching.push(await timed(page, () => page.keyboard.press('Control+Tab'), `(document.querySelector('.tiptap')?.textContent ?? ${JSON.stringify(shown)}).slice(0, 40) !== ${JSON.stringify(shown)}`));
      await sleep(200);
    }
    row('Switch tab', switching, { target: 50 });
    await app.stop();
  },

  async search() {
    const app = await start();
    const page = await app.main();
    await indexed(page);

    const switcher = [];
    for (let i = 0; i < RUNS; i++) {
      await page.keyboard.press('Control+P');
      await page.locator('input:focus').waitFor();
      await page.keyboard.type('note-4999');
      await page.locator('.quick-switcher-item', { hasText: 'note-4999' }).first().waitFor();
      switcher.push(await timed(page, () => page.keyboard.press('7'), `[...document.querySelectorAll('.quick-switcher-item')].some((o) => o.textContent.includes('note-49997'))`));
      await page.keyboard.press('Escape');
    }
    row('Quick switcher, key press to results', switcher, { target: 30 });

    const search = [];
    await page.keyboard.press('Control+Shift+F');
    const field = page.locator('.search-input');
    await field.waitFor();
    for (let i = 0; i < RUNS; i++) {
      await field.fill('');
      await page.locator('.search-result-row').first().waitFor({ state: 'detached' });
      // The words arrive at once, as a paste does, so the wait is the search itself (with its own delay)
      const words = i % 2 === 0 ? 'Central Hub Note' : 'Specifications Backlinks';
      search.push(await timed(page, () => page.keyboard.insertText(words), `document.querySelector('.search-result-row') !== null`));
      await sleep(200);
    }
    row('First search results on 50,000 notes', search, { target: 200 });
    await app.stop();
  },

  async list() {
    const app = await start();
    const page = await app.main();
    await indexed(page);
    const times = [];
    const wholeVault = `[...document.querySelectorAll('div[style*="height"]')].some((e) => parseFloat(e.style.height) >= 40 * 50_000) && document.querySelectorAll('.row').length >= 10`;
    for (let i = 0; i < RUNS; i++) {
      await page.locator('.tile').nth(1).click();
      for (const until = Date.now() + 30_000; await page.evaluate(wholeVault); await sleep(50)) {
        if (Date.now() > until) throw new Error('The Inbox did not replace the list');
      }
      await sleep(500);
      times.push(await timed(page, () => page.locator('.tile').nth(0).click(), wholeVault));
      await sleep(300);
    }
    row('First page of the note list, 50,000 notes', times, { target: 100 });
    await app.stop();
  },

  async replace() {
    const app = await start();
    const page = await app.main();
    await indexed(page);
    const times = [];
    const original = fs.readFileSync(path.join(vault, 'Perf one megabyte.md'));
    await openByName(page, 'Perf one megabyte');
    await page.locator('.tiptap', { hasText: 'Paragraph 4999' }).waitFor();
    await page.locator('.tiptap p').first().click();
    for (let i = 0; i < Math.min(RUNS, 20); i++) {
      await page.keyboard.press('Control+H');
      await page.getByPlaceholder('Find', { exact: true }).fill(i % 2 === 0 ? 'target' : 'marker');
      await page.getByPlaceholder('Replace', { exact: true }).fill(i % 2 === 0 ? 'marker' : 'target');
      await sleep(800);
      times.push(await timed(page, () => page.getByRole('button', { name: 'Replace all', exact: true }).click(),
        `document.querySelector('.tiptap')?.textContent?.includes(${JSON.stringify(i % 2 === 0 ? 'a marker word' : 'a target word')})`));
      await page.keyboard.press('Escape');
      await sleep(500);
    }
    row('Replace all of 5,000 matches in a 1 MB note', times, { target: 1000 });
    await app.stop();
    fs.writeFileSync(path.join(vault, 'Perf one megabyte.md'), original);
  },

  async typing() {
    const app = await start();
    const page = await app.main();
    await indexed(page);
    await page.goto(`${page.url().split('?')[0]}?typingStats=1`);
    await page.locator('.wr').waitFor();
    for (const allOn of [true, false]) {
      await openByName(page, 'Perf one megabyte');
      await page.locator('.tiptap', { hasText: 'Paragraph 4999' }).waitFor();
      await page.locator('.tiptap p').nth(3).click();
      await sleep(1000);
      await page.evaluate((on) => (on ? window.wrriterTypingTouches.allOn() : window.wrriterTypingTouches.normal()), allOn);
      await page.keyboard.type('the quick brown fox jumps over the lazy dog and keeps on typing at an ordinary pace for a while longer', { delay: 120 });
      await sleep(1000);
      const stats = await page.evaluate(() => window.wrriterTypingTouches.stats());
      const label = `Key press to letter, 1 MB note, ${allOn ? 'all animations on' : 'normal'}`;
      results.push({ metric: label, median: round(stats.median), high: round(stats.p99), tail: 0.99, unit: 'ms', target: 8, runs: stats.count, verdict: stats.median <= 8 && stats.p99 <= 16 ? 'pass' : 'MISS', note: 'p99 target 16. Measured to two frames after the change, so it includes that wait for the screen' });
      console.log(`${results.at(-1).verdict} ${label}: median ${round(stats.median)} ms, p99 ${round(stats.p99)} ms, ${stats.count} letters`);
      save();
    }
    await app.stop();
  },

  async frames() {
    const app = await start();
    const page = await app.main();
    await indexed(page);
    await openByName(page, 'Perf ten kilobytes');
    await openByName(page, 'hub-target-note', { newTab: true });
    const animations = {
      'command palette opening': [() => page.keyboard.press('Control+Shift+P'), () => page.keyboard.press('Escape')],
      'quick switcher opening': [() => page.keyboard.press('Control+P'), () => page.keyboard.press('Escape')],
      'panes hiding and showing': [() => page.keyboard.press('Control+\\'), () => page.keyboard.press('Control+\\')],
      'find bar opening': [() => page.keyboard.press('Control+F'), () => page.keyboard.press('Escape')],
      'switching tabs': [() => page.keyboard.press('Control+Tab'), () => page.keyboard.press('Control+Tab')]
    };
    for (const [name, [there, back]] of Object.entries(animations)) {
      await drawsAtFullRate(page);
      await page.evaluate(() => {
        window.__frames = [];
        const mine = (window.__recorder = (window.__recorder ?? 0) + 1);
        let last = performance.now();
        const tick = (now) => {
          if (window.__recorder !== mine) return;
          window.__frames.push(now - last);
          last = now;
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      for (let i = 0; i < 5; i++) {
        await there();
        await sleep(450);
        await back();
        await sleep(450);
      }
      const frames = await page.evaluate(() => window.__frames.slice(2));
      const dropped = frames.reduce((n, ms) => n + Math.max(0, Math.round(ms / (1000 / 60)) - 1), 0);
      row(`Dropped frames: ${name}`, dropped, { unit: 'frames', note: `of ${frames.length} drawn over 10 runs of it, longest gap ${round(Math.max(...frames))} ms` });
    }
    await app.stop();
  },

  async quicknote() {
    const times = [];
    for (let i = 0; i < RUNS; i++) {
      const app = await start({ args: ['--quick-note'] });
      const until = Date.now() + 30_000;
      let popup;
      while (!popup && Date.now() < until) {
        popup = app.pages().find((p) => p.url().includes('mode=quick-capture'));
        if (!popup) await sleep(20);
      }
      if (!popup) throw new Error('No Quick Note window');
      const ready = await popup.evaluate(() => new Promise((resolve) => {
        const tick = () => {
          if (document.activeElement?.matches('[contenteditable="true"], textarea, input')) resolve(Date.now());
          else requestAnimationFrame(tick);
        };
        tick();
      }));
      times.push(ready - app.startedAt);
      await app.stop();
    }
    row('Quick Note start, from a closed app to the typing cursor', times, { note: 'The --quick-note shortcut. The table sets no target for it' });
  },

  async capture() {
    for (const captureMode of ['on-demand', 'ready']) {
      const app = await start({ settings: { captureMode, keepRunningInBackground: true } });
      await indexed(await app.main());
      const before = performanceLog().length;
      for (let i = 0; i < RUNS; i++) {
        const known = new Set(app.pages());
        handOver(['--quick-note']);
        const until = Date.now() + 15_000;
        let popup;
        while (!popup && Date.now() < until) {
          popup = app.pages().find((p) => p.url().includes('mode=quick-capture') && (captureMode === 'ready' || !known.has(p)));
          await sleep(50);
        }
        await sleep(900);
        await popup?.evaluate('window.wrriter.window.close()').catch(() => undefined);
        await sleep(1200);
      }
      const label = captureMode === 'ready' ? 'kept ready' : 'made at the shortcut';
      const visible = readLog(before, /quick capture visible in (\d+) ms/);
      if (visible.length) row(`Quick capture visible, window ${label}`, visible, { target: 300, note: 'From the request reaching the app; the 120 ms entrance is on top when made at the shortcut' });
      else failed(`Quick capture visible, window ${label}`, 'The log holds no line for it');
      await app.stop();
    }
  },

  async tray() {
    for (const [captureMode, releaseIndexWhenIdle] of [['on-demand', false], ['on-demand', true], ['ready', false], ['ready', true]]) {
      const app = await start({ settings: { keepRunningInBackground: true, captureMode, shutdownIndexWorkerOnIdle: releaseIndexWhenIdle } });
      let page = await app.main();
      await indexed(page);
      await page.locator('.tile').nth(0).click();
      await page.locator('.row').first().waitFor();
      const idle = [];
      const idlePrivate = [];
      const reopen = [];
      const fromRequest = [];
      const before = performanceLog().length;
      for (let i = 0; i < Math.min(RUNS, 10); i++) {
        await api(page, 'window.wrriter.window.close()').catch(() => undefined);
        await sleep(6000);
        const used = memory();
        idle.push(used.workingSet);
        idlePrivate.push(used.privateWorkingSet);
        const lines = performanceLog().length;
        const known = new Set(app.pages());
        const from = Date.now();
        handOver();
        const rowsAt = await rowsOnScreen(app, known);
        reopen.push(rowsAt - from);
        await sleep(2000);
        page = await app.main();
        // The app logs when its window was ready and how long that took: together they say when it was asked
        const line = performanceLog().slice(lines).find((l) => l.includes('main window ready in'));
        const logged = line?.match(/^(\S+) main window ready in (\d+) ms/);
        if (logged) fromRequest.push(rowsAt - (Date.parse(logged[1]) - Number(logged[2])));
      }
      const label = `index worker ${releaseIndexWhenIdle ? 'shut down' : 'kept'}, capture window ${captureMode === 'ready' ? 'kept ready' : 'made at the shortcut'}`;
      if (releaseIndexWhenIdle && !performanceLog().slice(before).some((l) => l.includes('index worker shut down while idle'))) {
        failed(`Memory idle in the tray, ${label}`, 'The app did not log that it shut the index worker down');
        await app.stop();
        continue;
      }
      row(`Memory idle in the tray, ${label}`, idle, { target: 200, unit: 'MB', note: `Working set of all processes, added up. Private working set, as Task Manager shows it: median ${Math.round(at(idlePrivate, 0.5))} MB` });
      console.log(`     each reopen, ms: ${fromRequest.map(Math.round).join(' ')}`);
      if (fromRequest.length) row(`Opening from the tray, request to notes on screen, ${label}`, fromRequest, { target: 500, note: 'As a click on the tray icon' });
      row(`Opening from the tray by starting Wrriter again, ${label}`, reopen, { target: 500, note: 'As the desktop shortcut: includes starting the second copy' });
      const ready = readLog(before, /main window ready in (\d+) ms/);
      if (ready.length) row(`Opening from the tray, window ready as the app logs it, ${label}`, ready, { target: 500 });
      const worker = readLog(before, /index worker started in (\d+) ms \(after/);
      if (worker.length) row('Index worker start after an idle shutdown', worker);
      await app.stop();
    }
  },

  async memory() {
    const app = await start();
    const page = await app.main();
    await indexed(page);
    await openByName(page, 'Perf one megabyte');
    await openByName(page, 'hub-target-note');
    await sleep(45_000);
    const used = memory();
    row('Memory, main window open on 50,000 notes', used.workingSet, { target: 600, unit: 'MB', note: `Working set of all processes, added up. Private working set, as Task Manager shows it: ${Math.round(used.privateWorkingSet)} MB` });
    await app.stop();
  },

  async jobs() {
    const app = await start();
    const page = await app.main();
    await indexed(page);
    const jobsFolder = path.join(data, 'jobs');
    const waiting = (type) => {
      for (const file of fs.existsSync(jobsFolder) ? fs.readdirSync(jobsFolder) : []) {
        if (!file.endsWith('.json')) continue;
        const jobs = JSON.parse(fs.readFileSync(path.join(jobsFolder, file), 'utf8')).jobs ?? [];
        if (jobs.some((j) => j.type === type && (j.status === 'pending' || j.status === 'running'))) return true;
      }
      return false;
    };
    const finished = async (type, from) => {
      for (;;) {
        try {
          if (!waiting(type)) return;
        } catch {
          // Being written
        }
        if (Date.now() - from > 5 * 60_000) throw new Error(`${type} did not finish`);
        await sleep(100);
      }
    };
    const job = async (label, type, call, more = '') => {
      const from = Date.now();
      const answer = await api(page, call);
      const control = Date.now() - from;
      if (!answer.ok) {
        failed(label, JSON.stringify(answer.error));
        return false;
      }
      await finished(type, from);
      row(label, (Date.now() - from) / 1000, { target: 30, unit: 's', note: `Once. Control back after ${control} ms${more}` });
      return true;
    };
    /** How many notes of a folder still hold this text */
    const still = (folder, text) =>
      fs.readdirSync(path.join(vault, folder)).filter((n) => n.endsWith('.md') && fs.readFileSync(path.join(vault, folder, n), 'utf8').includes(text)).length;
    await job('Rename a note with 5,000 links', 'note.rename',
      `window.wrriter.note.rename({ oldPath: 'Knowledge/Engineering/Architecture/hub-target-note.md', newPath: 'Knowledge/Engineering/Architecture/hub-renamed.md' })`);
    // Asked for at once: the index is still re-reading the notes the rename rewrote
    const moved = await job('Move a folder of 5,000 notes', 'folder.rename',
      `window.wrriter.folder.rename({ oldPath: '${MOVED_FROM}', newPath: '${MOVED_TO}' })`,
      '. Asked as soon as the rename had ended');
    if (moved) {
      const left = still(LINKS_FROM, `[[${MOVED_FROM}/`);
      row('Links left pointing at the old folder', left, { target: 0, unit: 'notes', note: `${still(LINKS_FROM, `[[${MOVED_TO}/`)} now point at the new one` });
    }

    const source = path.join(scratch, 'import-source');
    fs.mkdirSync(source);
    for (let i = 0; i < 5000; i++) fs.writeFileSync(path.join(source, `imported-${i}.md`), `# Imported ${i}\n\nSome words.\n`);
    const from = Date.now();
    const imported = await api(page, `window.wrriter.import.start({ paths: [${JSON.stringify(source)}] })`);
    if (imported.ok) row('Import 5,000 notes', (Date.now() - from) / 1000, { target: 60, unit: 's', note: 'Once' });
    else failed('Import 5,000 notes', JSON.stringify(imported.error));
    await app.stop();
  }
};

/** Use over many hours: notes opened and typed in, searches, the window closed and opened again */
async function soak(hours) {
  const app = await start({ settings: { keepRunningInBackground: true } });
  let page = await app.main();
  await indexed(page);
  const samples = [];
  const file = path.join(outDir, `${stamp}-soak.csv`);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(file, 'minute,working set MB,private MB,rounds\n');
  const began = Date.now();
  let nextSample = began;
  let rounds = 0;
  let trouble = 0;
  while (Date.now() - began < hours * 3_600_000) {
    try {
      const n = Math.floor(Math.random() * 5000);
      await openByName(page, `note-${10_000 + n}`);
      await page.locator('.tiptap p').first().click();
      await page.keyboard.press('End');
      await page.keyboard.type(' and a few more words', { delay: 60 });
      await page.keyboard.press('Control+Shift+F');
      await page.locator('input:focus').waitFor();
      await page.keyboard.type('architecture', { delay: 80 });
      await sleep(1500);
      await page.keyboard.press('Escape');
      await page.keyboard.press('Control+W');
      if (rounds % 20 === 19) {
        await api(page, 'window.wrriter.window.close()').catch(() => undefined);
        await sleep(3000);
        handOver();
        page = await app.main();
      }
      rounds++;
    } catch (error) {
      trouble++;
      console.log(`Round ${rounds}: ${error.message.split('\n')[0]}`);
      if (trouble > 50) throw error;
      await page.keyboard.press('Escape').catch(() => undefined);
    }
    if (Date.now() >= nextSample) {
      const used = memory();
      samples.push(used.private);
      fs.appendFileSync(file, `${Math.round((Date.now() - began) / 60_000)},${Math.round(used.workingSet)},${Math.round(used.private)},${rounds}\n`);
      nextSample += 60_000;
    }
  }
  await app.stop();
  // Growth is read from the middle of the run on, after the caches have filled
  const quarter = Math.floor(samples.length / 4);
  const early = at(samples.slice(quarter, quarter * 2), 0.5);
  const late = at(samples.slice(-quarter), 0.5);
  row(`Memory growth over ${hours} hours of use`, late - early, { unit: 'MB', note: `Private memory, ${Math.round(early)} MB in the second quarter, ${Math.round(late)} MB in the last; ${rounds} rounds, ${trouble} failed steps` });
}

/**
 * Keeps the screen on while this runs, without changing any setting: an off screen is drawn once a second.
 * The helper ends by itself when this process does.
 */
function holdScreenOn() {
  const command = [
    `Add-Type -Namespace Wrriter -Name Power -MemberDefinition '[System.Runtime.InteropServices.DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'`,
    // ES_CONTINUOUS, ES_SYSTEM_REQUIRED and ES_DISPLAY_REQUIRED together
    '[void][Wrriter.Power]::SetThreadExecutionState([uint32]2147483651)',
    `Wait-Process -Id ${process.pid} -ErrorAction SilentlyContinue`
  ].join('; ');
  spawn('powershell', ['-NoProfile', '-NonInteractive', '-Command', command], { stdio: 'ignore', windowsHide: true }).unref();
}

/** The build stops on a row that got clearly slower than the stored numbers, or was not measured */
function gate() {
  const file = path.join(root, 'tests', 'bench', 'perf-baseline.json');
  // A difference smaller than this is the machine, not the app
  const noise = { ms: 20, s: 2, MB: 30, notes: 0 };
  const now = new Map(results.filter((r) => r.median !== undefined && r.unit in noise).map((r) => [r.metric, r]));
  const unmeasured = results.filter((r) => r.verdict === 'not measured').map((r) => `${r.metric}: not measured`);
  if (process.argv.includes('--update-baseline')) {
    if (unmeasured.length) throw new Error(`Not stored. ${unmeasured.join('; ')}`);
    const stored = Object.fromEntries([...now].map(([metric, r]) => [metric, { median: r.median, unit: r.unit }]));
    fs.writeFileSync(file, `${JSON.stringify(stored, null, 2)}\n`);
    return;
  }
  if (!fs.existsSync(file)) throw new Error('No stored numbers. Make them: npm run perf -- --quick --update-baseline');
  const worse = [...unmeasured];
  for (const [metric, base] of Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')))) {
    const row = now.get(metric);
    if (!row) worse.push(`${metric}: not measured`);
    else if (row.median > base.median * 1.2 && row.median - base.median > noise[base.unit]) {
      worse.push(`${metric}: ${row.median} ${base.unit}, stored ${base.median}`);
    }
  }
  if (worse.length) {
    console.error(`\nSlower than the stored numbers:\n  ${worse.join('\n  ')}`);
    process.exitCode = 1;
  } else console.log('\nNo row is more than 20% slower than the stored numbers.');
}

async function main() {
  if (!fs.existsSync(EXE)) throw new Error(`No packaged app at ${EXE}. Build it: npm run bundle && npx electron-builder --win --dir`);
  holdScreenOn();
  prepare();
  try {
    if (SOAK_HOURS) await soak(SOAK_HOURS);
    else {
      for (const [name, run] of Object.entries(groups)) {
        if (ONLY.length && !ONLY.includes(name)) continue;
        console.log(`\n--- ${name}`);
        const lagBefore = lagLines.length;
        try {
          let timer;
          const tooLong = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('The group took over 20 minutes')), 20 * 60_000);
          });
          await Promise.race([run(), tooLong]).finally(() => clearTimeout(timer));
        } catch (error) {
          failed(`Group ${name}`, error.message.split('\n')[0]);
          await endAll();
        }
        const blocks = lagLines.slice(lagBefore);
        if (blocks.length) console.log(`     main process blocked over 50 ms ${blocks.length} times in this group, longest ${Math.max(...blocks)} ms`);
        lagByGroup[name] = { times: blocks.length, longestMs: Math.max(0, ...blocks) };
        save();
      }
    }
    row('Main process blocked over 50 ms, times during these runs', lagLines.length, { target: 0, unit: 'times', note: `Longest ${lagLines.reduce((a, b) => Math.max(a, b), 0)} ms` });
    if (QUICK) gate();
  } finally {
    try {
      fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
    } catch {
      console.log(`Left behind: ${scratch}`);
    }
    if (!QUICK) console.log(`\nSaved to ${path.relative(root, outDir)}`);
  }
}

await main();
