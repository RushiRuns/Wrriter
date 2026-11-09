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
    settings: { motion: 'full' },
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
