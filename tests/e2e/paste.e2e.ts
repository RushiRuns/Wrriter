import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * Copy and paste keeps content (bug 7). The editor's own copy and paste events are fired with a
 * private data object, so the computer's clipboard is not touched.
 */

let t: TestApp;
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

/** The note on disk, without the properties the app adds to it */
const saved = (name: string) =>
  fs
    .readFileSync(path.join(t.vaultDir, name), 'utf8')
    .replace(/\r\n/g, '\n')
    .replace(/^---\ncreated: [^\n]*\n---\n+/, '');
const editor = (page: Page) => page.locator('.wrriter-prosemirror');

const copy = (page: Page, type: 'copy' | 'cut' = 'copy') =>
  editor(page).evaluate((dom, kind) => {
    const data = new DataTransfer();
    dom.dispatchEvent(new ClipboardEvent(kind, { clipboardData: data, bubbles: true, cancelable: true }));
    return { 'text/html': data.getData('text/html'), 'text/plain': data.getData('text/plain') };
  }, type);

const paste = (page: Page, content: Record<string, string>) =>
  editor(page).evaluate((dom, entries) => {
    const data = new DataTransfer();
    for (const [type, value] of Object.entries(entries)) data.setData(type, value);
    dom.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, content);

/** Opens "Target" and puts the caret in a new empty line below its title */
async function openTarget(page: Page) {
  await page.locator('[data-note-path="Target.md"]').click();
  await expect(editor(page).locator('h1')).toHaveText('Target');
  await editor(page).locator('h1').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
}

const RICH = [
  'A [[Project Plan|the plan]] and <mark class="wr-m3">marked</mark> and <span class="wr-c2">coloured</span>.',
  '**Bold**, *italic*, ~~struck~~, `code`, [a site](https://example.com) and [titled](https://example.org "My title").',
  '- [x] done\n- [ ] open\n  - [ ] nested',
  '5. five\n6. six',
  '- outer\n  - inner',
  '| Name | Qty |\n| --- | ---: |\n| Apple | 12 |',
  '> [!tip] A title\n> Inside the callout',
  '> [!warning]- Folded\n> Hidden text',
  '> [!quote]\n> A pulled quote',
  '> A plain quote',
  '```python\ndef f():\n    return 1\n```',
  '![A picture|300|center](attachments/pic.png)',
  '[report.pdf](attachments/report.pdf)',
  '---',
  '## 2024',
  'See [[2024]].'
].join('\n\n');

test('7: what is copied from a note and pasted in another is the same', async () => {
  t = await launchApp({ notes: { 'Source.md': `# Source\n\n${RICH}\n`, 'Target.md': '# Target\n' } });
  const page = t.page;
  await page.locator('[data-note-path="Source.md"]').click();
  await expect(editor(page).locator('h1')).toHaveText('Source');
  await editor(page).locator('h1').click();
  await page.keyboard.press('Control+a');
  const clipboard = await copy(page);
  expect(clipboard['text/html']).toContain('data-pm-slice');

  await openTarget(page);
  await paste(page, clipboard);

  await expect.poll(() => saved('Target.md')).toContain('See [[2024]].');
  expect(saved('Target.md').replace(/^# Target\n+/, '').trimEnd()).toBe(`# Source\n\n${RICH}`);
  // The note copied from is as it was
  expect(saved('Source.md')).toBe(`# Source\n\n${RICH}\n`);
});

test('7: cut and paste moves a line with its link and colour', async () => {
  const line = 'Keep [[Project Plan|the plan]] <mark class="wr-m4">here</mark>';
  t = await launchApp({ notes: { 'Source.md': `# Source\n\n${line}\n`, 'Target.md': '# Target\n' } });
  const page = t.page;
  await page.locator('[data-note-path="Source.md"]').click();
  await editor(page).getByText('Keep').click();
  await page.keyboard.press('End');
  await page.keyboard.press('Shift+Home');
  const clipboard = await copy(page, 'cut');
  await expect.poll(() => saved('Source.md')).not.toContain('Keep');

  await openTarget(page);
  await paste(page, clipboard);
  await expect.poll(() => saved('Target.md')).toContain(line);
});

test('7: formatted text from other apps keeps its shape', async () => {
  t = await launchApp({ notes: { 'Target.md': '# Target\n' } });
  const page = t.page;
  await openTarget(page);

  const parts: [html: string, plain: string][] = [
    // Google Docs: a <b> that is not bold around everything, bold and italic as styles
    [
      '<b style="font-weight:normal" id="docs-internal-guid-1"><p dir="ltr"><span style="font-weight:400">From </span><span style="font-weight:700">Docs</span></p><p dir="ltr"><span style="font-style:italic">second</span></p></b>',
      'From Docs\nsecond'
    ],
    ['<div>line one</div><div>line two</div>', 'line one\nline two'],
    ['<p><b>bold </b>word</p>', 'bold word'],
    // Last: the cursor stays in a pasted table
    ['<table><tr><th>Name</th><th>Qty</th></tr><tr><td>Apple</td><td>12</td></tr></table>', 'Name\tQty\nApple\t12']
  ];
  for (const [index, [html, plain]] of parts.entries()) {
    if (index > 0) {
      await page.keyboard.press('Control+End');
      await page.keyboard.press('Enter');
    }
    await paste(page, { 'text/html': html, 'text/plain': plain });
  }

  await expect.poll(() => saved('Target.md')).toContain('Apple');
  const text = saved('Target.md');
  expect(text).toContain('# Target\n\nFrom **Docs**\n\n*second*');
  expect(text).toContain('line one\n\nline two');
  expect(text).toContain('| Name | Qty |\n| --- | --- |\n| Apple | 12 |');
  expect(text).toContain('**bold** word');
  expect(text).not.toContain('**From');
});

test('7: text dragged from another window keeps its link', async () => {
  t = await launchApp({ notes: { 'Target.md': '# Target\n\nhere\n' } });
  const page = t.page;
  await page.locator('[data-note-path="Target.md"]').click();
  await expect(editor(page).getByText('here')).toBeVisible();
  const box = (await editor(page).getByText('here').boundingBox())!;

  await editor(page).evaluate(
    (dom, point) => {
      const data = new DataTransfer();
      data.setData('text/html', '<p data-pm-slice="1 1 []"> <span class="wl" data-target="Plan" data-alias="dragged">dragged</span></p>');
      data.setData('text/plain', ' dragged');
      dom.dispatchEvent(new DragEvent('drop', { dataTransfer: data, clientX: point.x, clientY: point.y, bubbles: true, cancelable: true }));
    },
    { x: box.x + box.width - 1, y: box.y + box.height / 2 }
  );

  await expect.poll(() => saved('Target.md')).toContain('[[Plan|dragged]]');
});

test('7: a list pasted at the end of a line stays a list, and the line stays itself', async () => {
  t = await launchApp({ notes: { 'Target.md': '# Target\n\nStart here\n' } });
  const page = t.page;
  await page.locator('[data-note-path="Target.md"]').click();
  await expect(editor(page).getByText('Start here')).toBeVisible();
  await editor(page).getByText('Start here').click();
  await page.keyboard.press('End');
  await paste(page, { 'text/html': '<ul><li>first item</li><li>second item</li></ul>', 'text/plain': 'first item\nsecond item' });

  await expect.poll(() => saved('Target.md')).toContain('second item');
  expect(saved('Target.md')).toContain('Start here\n\n- first item\n- second item');
});

test('7: tasks selected from first word to last keep their boxes', async () => {
  const tasks = '- [x] first task\n- [ ] last task';
  t = await launchApp({ notes: { 'Source.md': `# Source\n\n${tasks}\n`, 'Target.md': '# Target\n' } });
  const page = t.page;
  await page.locator('[data-note-path="Source.md"]').click();
  await editor(page).getByText('last task').click();
  await page.keyboard.press('End');
  // Up to the start of the first task
  await page.keyboard.press('Shift+ArrowUp');
  await page.keyboard.press('Shift+Home');
  const clipboard = await copy(page);

  await openTarget(page);
  await paste(page, clipboard);

  await expect.poll(() => saved('Target.md')).toContain('last task');
  expect(saved('Target.md')).toContain(tasks);
});

test('a Word document pastes with its lists, whole sentences and table', async () => {
  const sample = (name: string) => fs.readFileSync(path.resolve(__dirname, '../fixtures/word-paste', name), 'utf8');
  t = await launchApp({ notes: { 'Target.md': '# Target\n' } });
  const page = t.page;
  await openTarget(page);
  await paste(page, { 'text/html': sample('document.html'), 'text/plain': sample('document.txt') });

  await expect.poll(() => saved('Target.md')).toContain('Asha');
  const note = saved('Target.md');
  expect(note).toContain('Word wraps in its own markup at about eighty characters');
  expect(note).toContain('- First point\n  - Sub point\n- Second point\n\n1. Numbered one');
  expect(note).toContain('| Name | Age |');
  expect(note).not.toContain('file:');
  await expect(page.getByText('The pictures in that text were not pasted.', { exact: false })).toBeVisible();
});
