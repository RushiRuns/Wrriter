import { test, expect } from '@playwright/test';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * A test copy of the app that was left running showed "EPIPE: broken pipe" boxes one after another:
 * whatever had started it was gone, and the helper that should have ended it did not.
 */

let t: TestApp | undefined;

test.afterEach(async () => {
  if (!t) return;
  await t.close().catch(() => {});
  cleanUp(t);
  t = undefined;
});

test('writing to a console that is gone raises no error', async () => {
  t = await launchApp({ notes: { 'a.md': '# a\n' } });
  // The reading end of what the app writes to goes away, as when its terminal is closed
  t.app.process().stdout?.destroy();
  t.app.process().stderr?.destroy();

  const errors = await t.app.evaluate(async () => {
    const seen: string[] = [];
    // A listener of our own also keeps Electron from showing its box during the test
    const note = (error: Error) => void seen.push(error.message);
    process.on('uncaughtException', note);
    for (let i = 0; i < 5; i++) {
      console.log('to stdout');
      console.warn('to stderr');
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return seen;
  });
  expect(errors).toEqual([]);
});

test('closing a test copy that will not quit still ends it', async () => {
  t = await launchApp({ notes: { 'a.md': '# a\n' } });
  const pid = await t.app.evaluate(({ app }) => {
    app.on('before-quit', (event) => event.preventDefault());
    return process.pid;
  });
  const running = () => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  expect(running()).toBe(true);

  await t.close();
  await expect.poll(running, { timeout: 10_000 }).toBe(false);
});
