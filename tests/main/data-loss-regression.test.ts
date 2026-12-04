import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

const events: Record<string, Array<() => void>> = {};
vi.mock('electron', () => ({
  app: {
    quit: vi.fn(),
    once: vi.fn((name: string, listener: () => void) => {
      (events[name] ??= []).push(listener);
    })
  }
}));

import { app } from 'electron';
import { AppLifecycle } from '../../src/main/app/app-lifecycle';

/**
 * What was left of audit issues 3 and 5. The behaviour of issues 1 to 6 in the real window is checked by
 * tests/e2e/data-loss.e2e.ts.
 */

describe('Quit that a note holds back (issue 5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    for (const key of Object.keys(events)) delete events[key];
  });

  const make = () => {
    const tray = { createTray: vi.fn(), destroyTray: vi.fn() };
    const hotkey = { register: vi.fn(), unregister: vi.fn(), isRegistered: vi.fn(), getCurrentAccelerator: vi.fn() };
    const lifecycle = new AppLifecycle({
      appDataStore: {} as any,
      windowService: {} as any,
      singleInstanceAdapter: {} as any,
      trayAdapter: tray as any,
      hotkeyAdapter: hotkey as any,
      loginItemAdapter: {} as any
    });
    return { lifecycle, tray, hotkey };
  };

  it('keeps the tray icon and the shortcut until the app really quits', () => {
    const { lifecycle, tray, hotkey } = make();
    lifecycle.quit();
    expect(app.quit).toHaveBeenCalled();
    // The window may refuse to close because a note cannot be saved: nothing is taken down yet
    expect(tray.destroyTray).not.toHaveBeenCalled();
    expect(hotkey.unregister).not.toHaveBeenCalled();

    for (const listener of events['will-quit'] ?? []) listener();
    expect(tray.destroyTray).toHaveBeenCalled();
    expect(hotkey.unregister).toHaveBeenCalled();
  });
});

describe('The installer is only built when the checks pass (issue 3)', () => {
  const scripts = JSON.parse(fs.readFileSync(path.join(__dirname, '../../package.json'), 'utf8')).scripts;

  it('build:win runs the full check before anything is built', () => {
    expect(scripts['build:win']).toMatch(/^npm run check && npm run bundle && electron-builder --win/);
  });

  it('and the full check includes the note round-trip check and every test', () => {
    expect(scripts.check).toContain('npm run checks:round-trip');
    expect(scripts.check).toContain('npm run test');
  });
});
