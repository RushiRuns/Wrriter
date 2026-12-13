import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * Motion that only a real browser can show: a tab fades out when it is closed, and an image glides
 * to its new place when its alignment changes. The Motion setting is Full, so Windows' own
 * "Animation effects" setting on the machine running the test cannot switch the motion off.
 */

let t: TestApp;
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

// A 2 x 2 pixel PNG
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAFklEQVR4nGP8z8Dwn4GBgYGJAQoAHhgCAh6X4CYAAAAASUVORK5CYII=',
  'base64'
);

test('closing a tab fades it out at Fast and then closes it', async () => {
  t = await launchApp({
    settings: { motion: 'full' },
    notes: { 'First.md': '# First\n', 'Second.md': '# Second\n' }
  });
  const { page } = t;
  await page.locator('.row', { hasText: 'First' }).first().click();
  await page.locator('.row', { hasText: 'Second' }).first().click({ modifiers: ['Control'] });
  const tabs = page.locator('.tstr-tab');
  await expect(tabs).toHaveCount(2);

  await page.locator('.tstr-tab').first().locator('.tstr-close').click();

  // At once it is fading, and it is still there
  const closing = page.locator('.tstr-tab.closing');
  await expect(closing).toHaveCount(1);
  const animation = await closing.evaluate((el) =>
    el
      .getAnimations()
      .map((a) => ({ name: (a as CSSAnimation).animationName, duration: a.effect?.getTiming().duration }))
      .find((a) => a.name === 'wr-tab-close')
  );
  expect(animation).toEqual({ name: 'wr-tab-close', duration: 100 });

  // Then it is gone
  await expect(tabs).toHaveCount(1);
});

test('with reduced motion a tab closes at once, without fading', async () => {
  t = await launchApp({
    settings: { motion: 'reduced' },
    notes: { 'First.md': '# First\n', 'Second.md': '# Second\n' }
  });
  const { page } = t;
  await page.locator('.row', { hasText: 'First' }).first().click();
  await page.locator('.row', { hasText: 'Second' }).first().click({ modifiers: ['Control'] });
  await expect(page.locator('.tstr-tab')).toHaveCount(2);

  await page.locator('.tstr-tab').first().locator('.tstr-close').click();

  await expect(page.locator('.tstr-tab')).toHaveCount(1);
  await expect(page.locator('.tstr-tab.closing')).toHaveCount(0);
});

test('changing the alignment of an image glides it to its new place at Base', async () => {
  t = await launchApp({
    settings: { motion: 'full', showNoteInfo: true },
    notes: { 'Pic.md': '# Pic\n\n![pic|200|left](attachments/pic.png)\n\nText below.\n' }
  });
  fs.mkdirSync(path.join(t.vaultDir, 'attachments'), { recursive: true });
  fs.writeFileSync(path.join(t.vaultDir, 'attachments', 'pic.png'), PNG);
  const { page } = t;
  await page.locator('.row').first().click();
  const image = page.locator('.phw').first();
  await expect(image).toBeVisible();

  await image.click(); // selects it, which shows the bar
  await image.locator('[data-align="right"]').click();

  const glide = await page.locator('.phw .pf, .phw > div').first().evaluate((el) => {
    const frame = el as HTMLElement;
    return frame.getAnimations().map((a) => a.effect?.getTiming().duration);
  });
  // The frame of the picture has a transform animation of 180 ms (Base)
  const durations = await page.evaluate(() =>
    [...document.querySelectorAll('.phw *')].flatMap((el) => el.getAnimations().map((a) => a.effect?.getTiming().duration))
  );
  expect([...glide, ...durations]).toContain(180);
  await expect(page.locator('.tstr-saved')).toHaveText('Saved');
});

test('deleting a note collapses its row at Base and then removes it', async () => {
  t = await launchApp({
    settings: { motion: 'full' },
    notes: { 'Keep.md': '# Keep\n', 'Gone.md': '# Gone\n' }
  });
  const { page } = t;
  const row = page.locator('.row[data-note-path="Gone.md"]');
  await expect(row).toBeVisible({ timeout: 30_000 });

  await row.click({ button: 'right' });
  // Watch for the collapse animation from inside the page, so it cannot be missed between two polls
  await page.evaluate(() => {
    (window as unknown as { __collapse: unknown }).__collapse = null;
    const target = document.querySelector('.row[data-note-path="Gone.md"]') as HTMLElement;
    const timer = setInterval(() => {
      const a = target.getAnimations().find((x) => (x.effect?.getTiming().duration ?? 0) > 0);
      if (a) {
        (window as unknown as { __collapse: unknown }).__collapse = {
          duration: a.effect?.getTiming().duration,
          keyframes: (a.effect as KeyframeEffect).getKeyframes().map((k) => ({ height: k['height'], opacity: k['opacity'] }))
        };
        clearInterval(timer);
      }
    }, 5);
  });
  await page.getByText('Delete note', { exact: true }).click();

  await expect(row).toHaveCount(0);
  const seen = (await page.evaluate(() => (window as unknown as { __collapse: unknown }).__collapse)) as {
    duration: number;
    keyframes: Array<{ height: string; opacity: string }>;
  } | null;
  expect(seen).not.toBeNull();
  expect(seen!.duration).toBe(180);
  expect(seen!.keyframes[1]).toMatchObject({ height: '0px', opacity: '0' });
  await expect(page.locator('.row[data-note-path="Keep.md"]')).toBeVisible();
});

test('with reduced motion a deleted note leaves the list at once', async () => {
  t = await launchApp({
    settings: { motion: 'reduced' },
    notes: { 'Keep.md': '# Keep\n', 'Gone.md': '# Gone\n' }
  });
  const { page } = t;
  await page.locator('.row[data-note-path="Gone.md"]').click({ button: 'right' });
  await page.getByText('Delete note', { exact: true }).click();
  await expect(page.locator('.row[data-note-path="Gone.md"]')).toHaveCount(0);
});

test('pinning a note glides its row from the unpinned list to the pinned list', async () => {
  t = await launchApp({
    settings: { motion: 'full' },
    notes: { 'A.md': '# A\n', 'B.md': '# B\n', 'C.md': '# C\n' }
  });
  const { page } = t;
  await expect(page.locator('.row')).toHaveCount(3, { timeout: 30_000 });
  // The last row is the one that has to travel to the top when it is pinned (the order is by time)
  const target = (await page.locator('.row').last().getAttribute('data-note-path')) as string;

  // Record every animation that lands on the row once the lists change
  await page.evaluate((notePath) => {
    (window as unknown as { __glides: unknown[] }).__glides = [];
    const seen = new Set<Animation>();
    setInterval(() => {
      const row = document.querySelector(`.row[data-note-path="${notePath}"]`);
      for (const a of row?.getAnimations() ?? []) {
        if (seen.has(a)) continue;
        seen.add(a);
        const frames = (a.effect as KeyframeEffect).getKeyframes();
        (window as unknown as { __glides: unknown[] }).__glides.push({
          duration: a.effect?.getTiming().duration,
          from: frames[0]?.['transform']
        });
      }
    }, 5);
  }, target);

  await page.locator(`.row[data-note-path="${target}"]`).click({ button: 'right' });
  await page.getByText('Pin note', { exact: true }).click();

  await expect(page.locator('.grp', { hasText: 'PINNED' })).toBeVisible();
  await expect
    .poll(async () => (await page.evaluate(() => (window as unknown as { __glides: unknown[] }).__glides)).length)
    .toBeGreaterThan(0);
  const glides = (await page.evaluate(() => (window as unknown as { __glides: unknown[] }).__glides)) as Array<{
    duration: number;
    from: string;
  }>;
  const glide = glides.find((g) => typeof g.from === 'string' && g.from.startsWith('translate('));
  expect(glide).toBeDefined();
  expect(glide!.duration).toBe(180);
});

test('opening a folder eases its subfolders in at Base', async () => {
  t = await launchApp({
    settings: { motion: 'full' },
    folders: ['Parent/Child'],
    notes: { 'Parent/Child/Note.md': '# Note\n' }
  });
  const { page } = t;
  await expect(page.locator('.fr', { hasText: 'Parent' }).first()).toBeVisible();

  await page.evaluate(() => {
    (window as unknown as { __open: unknown }).__open = null;
    new MutationObserver(() => {
      const el = document.querySelector('.ftree-children');
      if (!el || (window as unknown as { __open: unknown }).__open) return;
      const a = el.getAnimations().find((x) => (x as CSSAnimation).animationName === 'wr-folder-open');
      if (a) (window as unknown as { __open: unknown }).__open = { duration: a.effect?.getTiming().duration };
    }).observe(document.body, { childList: true, subtree: true });
  });
  await page.locator('.fr', { hasText: 'Parent' }).first().locator('.ftg').click();

  await expect(page.locator('.ftree-children').first()).toBeVisible();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __open: unknown }).__open))
    .toEqual({ duration: 180 });
});
