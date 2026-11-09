import { test, expect } from '@playwright/test';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * The note column measured in the real layout (checklist: fills the editor pane with the Note margin
 * on each side, no width cap, a 360 px floor with a sideways scroll bar below it, 88 px above the
 * first line and 64 px below the last). The unit tests only did arithmetic on these numbers.
 */

let t: TestApp;
const NOTE = '# Title line\n\nA paragraph of text.\n\n## Second heading\n\nLast paragraph.\n';

async function open(margin?: number) {
  t = await launchApp({ notes: { 'First.md': NOTE }, ...(margin ? { settings: { noteMargin: margin } } : {}) });
  await t.page.locator('.row').first().click();
  await t.page.waitForSelector('.col .wrriter-prosemirror');
}
async function resize(width: number, height: number) {
  await t.app.evaluate(({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows()[0]!;
    win.setMinimumSize(300, 300);
    win.setSize(size.width, size.height);
  }, { width, height });
  await t.page.waitForFunction(([w]) => Math.abs(window.innerWidth - (w as number)) < 40, [width]);
}
const col = () =>
  t.page.locator('.col').evaluate((el) => {
    const c = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const scroller = el.closest('.edscroll') as HTMLElement;
    return {
      pl: parseFloat(c.paddingLeft),
      pr: parseFloat(c.paddingRight),
      pt: parseFloat(c.paddingTop),
      pb: parseFloat(c.paddingBottom),
      width: r.width,
      top: r.top,
      scrollerWidth: scroller.clientWidth,
      scrollerScrollWidth: scroller.scrollWidth,
      scrollerTop: scroller.getBoundingClientRect().top
    };
  });

test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

test('the default Note margin is 24 px on each side, and the column fills the pane', async () => {
  await open();
  const c = await col();
  expect(c.pl).toBe(24);
  expect(c.pr).toBe(24);
  expect(Math.abs(c.width - c.scrollerWidth)).toBeLessThan(1);
});

test('the Note margin setting changes the margin on each side', async () => {
  await open(48);
  await expect.poll(async () => (await col()).pl).toBe(48);
  const c = await col();
  expect(c.pr).toBe(48);
});

test('the first line is 88 px below the window top (40 px bar + 48 px) and 64 px is left below the last', async () => {
  await open();
  const c = await col();
  expect(c.pt).toBe(48);
  expect(c.pb).toBe(64);
  const firstTop = await t.page.locator('.col > *').first().evaluate((el) => el.getBoundingClientRect().top);
  expect(Math.round(firstTop)).toBe(88);
});

test('there is no width cap: a wide window gives a wide column', async () => {
  await open();
  await resize(1800, 900);
  const c = await col();
  expect(c.width).toBeGreaterThan(1000);
  expect(Math.abs(c.width - c.scrollerWidth)).toBeLessThan(1);
});

test('below the floor the text stays 360 px wide and a sideways scroll bar appears', async () => {
  await open();
  await resize(700, 700); // the two panes take 568 px, so the editor pane is far narrower than the floor
  const c = await col();
  expect(c.scrollerWidth).toBeLessThan(360);
  expect(c.width).toBeGreaterThanOrEqual(360 + 24 * 2);
  expect(c.scrollerScrollWidth).toBeGreaterThan(c.scrollerWidth);
});
