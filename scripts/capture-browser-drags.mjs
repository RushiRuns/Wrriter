// Records what real browsers hand over when text, a link and a picture are dragged out of a web page.
//
//   node scripts/capture-browser-drags.mjs            (Chrome and Edge, both installed with Windows or by the user)
//
// For each browser a small local page is opened, the text, the link and the picture are dragged with the
// real mouse onto a drop zone, and every type the browser put in the drag is written to
// tests/fixtures/browser-drags/<browser>.json. The tests then replay exactly those payloads, so what the
// code is tested with is what Chrome and Edge really send, not a string typed by hand.
// Run it again when a browser is updated and look at the diff.
import { chromium } from '@playwright/test';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'tests', 'fixtures', 'browser-drags');

// A 2 x 2 pixel PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP8z8Dwn4GBgYGJAQoAHhgCAh6X4CYAAAAASUVORK5CYII=',
  'base64'
);

const PAGE = (origin) => `<!doctype html>
<html><head><meta charset="utf-8"><title>Drag source</title>
<style>
  body { font: 16px sans-serif; margin: 20px; }
  #zone { margin-top: 30px; height: 120px; border: 2px dashed #888; }
  img { display: block; margin: 12px 0; }
</style></head>
<body>
  <h2 id="head">A heading</h2>
  <p id="rich">Some <strong>bold</strong> and <em>italic</em> words with a <a href="${origin}/inside">link inside</a> them.</p>
  <ul id="list"><li>first item</li><li>second item</li></ul>
  <p><a id="lnk" href="${origin}/article" title="The article">Example Article Title</a></p>
  <img id="img" src="${origin}/picture.png" alt="A tiny picture" width="64" height="64">
  <div id="zone">drop here</div>
  <script>
    window.__drops = [];
    const zone = document.getElementById('zone');
    zone.addEventListener('dragover', (e) => e.preventDefault());
    zone.addEventListener('drop', (e) => {
      e.preventDefault();
      const data = {};
      for (const type of e.dataTransfer.types) data[type] = e.dataTransfer.getData(type);
      window.__drops.push({ types: [...e.dataTransfer.types], data, files: e.dataTransfer.files.length });
    });
  </script>
</body></html>`;

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      if (req.url === '/picture.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        res.end(PNG);
        return;
      }
      const origin = `http://127.0.0.1:${server.address().port}`;
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(PAGE(origin));
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function centreOf(page, selector) {
  const box = await page.locator(selector).boundingBox();
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

/** Drags from a point to the drop zone with the real mouse and returns what the zone received */
async function dragTo(page, from) {
  const zone = await centreOf(page, '#zone');
  const before = await page.evaluate(() => window.__drops.length);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 8, from.y + 8, { steps: 4 });
  await page.mouse.move(zone.x, zone.y, { steps: 12 });
  await page.mouse.up();
  await page.waitForFunction((n) => window.__drops.length > n, before, { timeout: 5000 });
  return page.evaluate(() => window.__drops[window.__drops.length - 1]);
}

async function selectNode(page, selector) {
  await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
  }, selector);
}

/** Drags the selected text from just inside the first line of the element */
async function dragSelection(page, selector) {
  const box = await page.locator(selector).boundingBox();
  return dragTo(page, { x: box.x + 30, y: box.y + Math.min(box.height / 2, 14) });
}

const browsers = [
  { name: 'chrome', channel: 'chrome' },
  { name: 'edge', channel: 'msedge' }
];

fs.mkdirSync(outDir, { recursive: true });
const server = await serve();
const origin = `http://127.0.0.1:${server.address().port}`;
let failed = false;

for (const { name, channel } of browsers) {
  let browser;
  try {
    browser = await chromium.launch({ channel, headless: true });
  } catch (error) {
    console.error(`${name}: could not start (${error.message.split('\n')[0]})`);
    failed = true;
    continue;
  }
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    await page.goto(origin + '/');

    const result = { browser: name, version: browser.version(), origin, capturedAt: new Date().toISOString() };

    await selectNode(page, '#rich');
    result.richText = await dragSelection(page, '#rich');

    await selectNode(page, '#list');
    result.listText = await dragSelection(page, '#list');

    await page.evaluate(() => getSelection().removeAllRanges());
    result.link = await dragTo(page, await centreOf(page, '#lnk'));

    await page.evaluate(() => getSelection().removeAllRanges());
    result.image = await dragTo(page, await centreOf(page, '#img'));

    fs.writeFileSync(path.join(outDir, `${name}.json`), JSON.stringify(result, null, 2) + '\n');
    console.log(`${name} ${result.version}: text types [${result.richText.types.join(', ')}]`);
    console.log(`${name}: link types [${result.link.types.join(', ')}]`);
    console.log(`${name}: image types [${result.image.types.join(', ')}]`);
  } catch (error) {
    console.error(`${name}: ${error.message.split('\n')[0]}`);
    failed = true;
  } finally {
    await browser.close();
  }
}

server.close();
process.exit(failed ? 1 : 0);
