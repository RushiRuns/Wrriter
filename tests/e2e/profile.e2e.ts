import { test } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, cleanUp } from './app';

/**
 * Where the time goes when Replace all runs in a 1 MB note, from a CPU profile of the real window.
 * Not part of the normal run: start it with  PROFILE=1 npx playwright test tests/e2e/profile.e2e.ts
 * and read the list it prints (self time of the busiest functions, in the minified bundle's names).
 */

test.skip(!process.env['PROFILE'], 'run with PROFILE=1');

test('profile Replace all in a 1 MB note', async () => {
  test.setTimeout(300_000);
  let text = '# Big note\n\n';
  for (let i = 0; i < 5000; i++) text += `Block ${i}: testing TARGET_TERM in Wrriter notes.\n\n`;
  while (text.length < 1024 * 1024) text += 'Extra padding line for the one megabyte note.\n\n';
  const t = await launchApp({ notes: { 'Big.md': text } });
  const { page } = t;
  const phase = process.env['PROFILE'] === 'open' ? 'open' : 'replace';
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Profiler.enable');
  try {
    if (phase === 'open') await cdp.send('Profiler.start');
    await page.locator('.row').first().click();
    await page.waitForFunction(
      () => document.querySelector('.wrriter-prosemirror')?.textContent?.includes('TARGET_TERM'),
      null,
      { timeout: 120_000 }
    );
    let profile: any;
    if (phase === 'open') {
      ({ profile } = await cdp.send('Profiler.stop'));
    } else {
      await page.locator('.wrriter-prosemirror').click();
      await page.keyboard.press('Control+h');
      await page.getByPlaceholder('Find').fill('TARGET_TERM');
      await page.waitForTimeout(1500);
      await page.getByPlaceholder('Replace').fill('DONE_TERM');
      await cdp.send('Profiler.start');
      await page.evaluate(() => (document.querySelector('[title^="Replace all"]') as HTMLElement).click());
      await page.waitForFunction(
        () => !document.querySelector('.wrriter-prosemirror')?.textContent?.includes('TARGET_TERM'),
        null,
        { timeout: 120_000, polling: 100 }
      );
      ({ profile } = await cdp.send('Profiler.stop'));
    }

    const nodes = new Map<number, any>(profile.nodes.map((n: any) => [n.id, n]));
    const self = new Map<string, number>();
    let total = 0;
    profile.samples.forEach((id: number, i: number) => {
      const n = nodes.get(id);
      const key = `${n.callFrame.functionName || '(anonymous)'}  ${String(n.callFrame.url).split('/').pop()}:${n.callFrame.lineNumber}`;
      const dt = profile.timeDeltas[i] ?? 0;
      self.set(key, (self.get(key) ?? 0) + dt);
      total += dt;
    });
    const lines = [...self.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .map(([k, v]) => `${String(Math.round(v / 1000)).padStart(6)} ms ${String(Math.round((v / total) * 100)).padStart(3)}%  ${k}`);
    // Who calls the busiest functions: the callers above each, by time
    const parent = new Map<number, number>();
    profile.nodes.forEach((n: any) => (n.children ?? []).forEach((c: number) => parent.set(c, n.id)));
    const label = (n: any) => `${n.callFrame.functionName || '(anonymous)'}:${n.callFrame.lineNumber}`;
    const callers: string[] = [];
    for (const [key] of [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)) {
      const chains = new Map<string, number>();
      profile.samples.forEach((id: number, i: number) => {
        const n = nodes.get(id);
        const k = `${n.callFrame.functionName || '(anonymous)'}  ${String(n.callFrame.url).split('/').pop()}:${n.callFrame.lineNumber}`;
        if (k !== key) return;
        const chain: string[] = [];
        let up = parent.get(id);
        for (let d = 0; d < 5 && up !== undefined; d++) {
          chain.push(label(nodes.get(up)));
          up = parent.get(up);
        }
        const c = chain.join(' < ');
        chains.set(c, (chains.get(c) ?? 0) + (profile.timeDeltas[i] ?? 0));
      });
      const top = [...chains.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2);
      callers.push(`  ${key}\n` + top.map(([c, v]) => `      ${Math.round(v / 1000)} ms  ${c}`).join('\n'));
    }
    const out = `${phase === 'open' ? 'Opening the note' : 'Replace all'}, profile of ${Math.round(total / 1000)} ms\n${lines.join('\n')}\nCallers:\n${callers.join('\n')}\n`;
    console.log(out);
    fs.writeFileSync(path.join(os.tmpdir(), 'wrriter-profile.txt'), out);
  } finally {
    await t.close();
    cleanUp(t);
  }
});
