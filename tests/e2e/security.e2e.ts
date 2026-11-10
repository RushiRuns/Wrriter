import { test, expect } from '@playwright/test';
import { launchApp, cleanUp, type TestApp } from './app';

/**
 * The security baseline in the real window: the page comes from the app address, the policy is a real
 * response header, scripts that are not from the app and pictures from the web are refused, and the page
 * has no Node.
 */

let t: TestApp;
test.afterEach(async () => {
  await t.close();
  cleanUp(t);
});

test('the window is served from the app address with the policy as a response header', async () => {
  t = await launchApp({ notes: { 'One.md': '# One\n' } });
  const { page } = t;

  expect(page.url().startsWith('wrriter-app://app/')).toBe(true);

  const policy = await page.evaluate(async () => (await fetch(location.href)).headers.get('content-security-policy'));
  // One policy, not two stacked
  expect(policy).toMatch(/^default-src 'self'; script-src 'self'; style-src /);
  expect(policy!.match(/default-src/g)).toHaveLength(1);
  expect(policy).not.toMatch(/script-src[^;]*unsafe/);
  expect(policy).toContain("frame-ancestors 'none'");
  expect(policy).toContain("object-src 'none'");
  expect(policy).not.toMatch(/https?:/);
});

test('an inline script and a picture from the web are refused by the policy', async () => {
  t = await launchApp({ notes: { 'One.md': '# One\n' } });
  const { page } = t;

  const result = await page.evaluate(async () => {
    const violations: string[] = [];
    document.addEventListener('securitypolicyviolation', (e) => violations.push(e.violatedDirective));

    (window as unknown as { __ran: boolean }).__ran = false;
    const script = document.createElement('script');
    script.textContent = 'window.__ran = true;';
    document.head.appendChild(script);

    const loaded = await new Promise<boolean>((resolve) => {
      const img = new Image();
      img.onload = () => resolve(true);
      img.onerror = () => resolve(false);
      img.src = 'https://example.com/tracker.png';
    });
    await new Promise((r) => setTimeout(r, 50));
    return { ran: (window as unknown as { __ran: boolean }).__ran, loaded, violations };
  });

  expect(result.ran).toBe(false);
  expect(result.loaded).toBe(false);
  expect(result.violations.some((v) => v.startsWith('script-src'))).toBe(true);
  expect(result.violations.some((v) => v.startsWith('img-src'))).toBe(true);
});

test('the page has no Node, and cannot send a request on a channel that is not on the fixed list', async () => {
  t = await launchApp({ notes: { 'One.md': '# One\n' } });
  const { page } = t;

  const probe = await page.evaluate(async () => {
    const w = window as unknown as { require?: unknown; process?: unknown; wrriter: { invoke: (c: string, a: unknown) => Promise<unknown> } };
    let rejected = false;
    try {
      await w.wrriter.invoke('shell.runAnything', {});
    } catch {
      rejected = true;
    }
    return { require: typeof w.require, process: typeof w.process, rejected, ipcRenderer: 'ipcRenderer' in window };
  });

  expect(probe).toEqual({ require: 'undefined', process: 'undefined', rejected: true, ipcRenderer: false });
});

test('a request from the window itself still gets through the sender check', async () => {
  t = await launchApp({ notes: { 'One.md': '# One\n' } });
  const { page } = t;
  const res = await page.evaluate(async () => (window as unknown as { wrriter: any }).wrriter.vault.getActive());
  expect(res.ok).toBe(true);
});
