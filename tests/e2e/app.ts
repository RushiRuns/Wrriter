import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';

/**
 * Starts the real app (the built bundle in out/) on a throwaway vault and a throwaway data folder, so
 * a test never touches the real notes or settings. Build first: npm run bundle.
 */

export interface TestApp {
  app: ElectronApplication;
  page: Page;
  vaultDir: string;
  dataDir: string;
  close: () => Promise<void>;
}

export interface LaunchOptions {
  /** Files to create in the vault: path relative to the vault, and its text */
  notes?: Record<string, string>;
  /** Folders to create in the vault */
  folders?: string[];
  /** Settings to start with (settings.json in the data folder) */
  settings?: Record<string, unknown>;
  /** Arguments for the app, as a command line gives them (a file opened with Wrriter) */
  args?: string[];
  /** Scripts Electron loads before the app, to reach what a test otherwise cannot */
  preload?: string[];
  /** Reuse a data and vault folder from an earlier launch (for a restart) */
  reuse?: { vaultDir: string; dataDir: string };
}

export async function launchApp(options: LaunchOptions = {}): Promise<TestApp> {
  const root = path.resolve(__dirname, '../..');
  const dataDir = options.reuse?.dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-e2e-data-'));
  const vaultDir = options.reuse?.vaultDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-e2e-vault-'));

  if (!options.reuse) {
    const vaultId = crypto.randomUUID();
    fs.mkdirSync(path.join(vaultDir, '.wrriter'), { recursive: true });
    fs.writeFileSync(path.join(vaultDir, '.wrriter', 'vault.json'), JSON.stringify({ version: 1, vaultId }));
    for (const folder of options.folders ?? []) fs.mkdirSync(path.join(vaultDir, folder), { recursive: true });
    for (const [rel, text] of Object.entries(options.notes ?? {})) {
      const file = path.join(vaultDir, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text, 'utf8');
    }
    const now = Date.now();
    fs.writeFileSync(
      path.join(dataDir, 'vaults.json'),
      JSON.stringify({ version: 1, vaults: [{ id: vaultId, name: 'Test vault', path: vaultDir, createdAt: now, lastOpenedAt: now }] })
    );
    // Not kept running in the tray: the window closing then ends the app, so a test can quit it. (Quit from the
    // tray ends the app in either case; with the setting on, closing the window only hides it.)
    const settings = { keepRunningInBackground: false, ...(options.settings ?? {}) };
    fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ version: 1, settings }));
  }

  const app = await electron.launch({
    args: [...(options.preload ?? []).flatMap((file) => ['-r', file]), root, ...(options.args ?? []), `--user-data-dir=${dataDir}`],
    cwd: root,
    env: { ...process.env, NODE_ENV: 'production' }
  });
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  await page.waitForSelector('.wr', { timeout: 30_000 });

  return {
    app,
    page,
    vaultDir,
    dataDir,
    close: async () => {
      // Wrriter keeps running in the tray when its window closes, and a quit right after an edit can
      // wait on the save: give it a moment, then end this test's own process
      // On Windows this is the command shell Playwright starts Electron with, not Electron itself, so
      // killing it alone leaves the app running with nothing to talk to
      const child = app.process();
      await Promise.race([app.close().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 15_000))]);
      if (child.exitCode === null) {
        // The whole tree: a window's helper processes do not end with the main process on Windows
        if (process.platform === 'win32' && child.pid) {
          try {
            execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore' });
          } catch {
            child.kill();
          }
        } else {
          child.kill();
        }
      }
    }
  };
}

/** Removes the throwaway folders of a launch */
export function cleanUp(t: Pick<TestApp, 'vaultDir' | 'dataDir'>): void {
  // The app may still be letting go of its files for a moment after it quits; leftovers are only temp files
  const options = { recursive: true, force: true, maxRetries: 10, retryDelay: 300 } as const;
  for (const dir of [t.vaultDir, t.dataDir]) {
    try {
      fs.rmSync(dir, options);
    } catch {
      // left behind in the temp folder
    }
  }
}
