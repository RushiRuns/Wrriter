import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { launchApp, type TestApp } from './app';

/** The first start as "Wrriter" opens the vault the trial build had, not what an older app left there */

let t: TestApp;
let appData = '';
let vaultDir = '';

test.afterEach(async () => {
  await t.close();
  for (const dir of [appData, vaultDir]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
});

test('the trial settings come across before the window reads them', async () => {
  appData = fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-e2e-appdata-'));
  vaultDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-e2e-vault-'));
  const dataDir = path.join(appData, 'Wrriter');
  const put = (file: string, value: unknown): void => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value));
  };

  const id = crypto.randomUUID();
  put(path.join(vaultDir, '.wrriter', 'vault.json'), { version: 1, vaultId: id });
  fs.writeFileSync(path.join(vaultDir, 'Kept.md'), '# Kept\n\nfrom the trial\n');
  const now = Date.now();
  put(path.join(appData, 'wrriter123', 'vaults.json'), {
    version: 1,
    vaults: [{ id, name: 'Trial vault', path: vaultDir, createdAt: now, lastOpenedAt: now }]
  });
  put(path.join(appData, 'wrriter123', 'settings.json'), { version: 1, settings: { keepRunningInBackground: false } });
  put(path.join(dataDir, 'vaults.json'), { version: 1, vaults: [] });

  t = await launchApp({ reuse: { vaultDir, dataDir } });

  await expect(t.page.locator('[data-note-path="Kept.md"]')).toBeVisible();
  expect(fs.existsSync(path.join(appData, 'wrriter-old-app-settings', 'vaults.json'))).toBe(true);
});
