import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
// @ts-expect-error a build script without types
import { EXPECTED_FUSES, fuseProblems } from '../../scripts/check-fuses.mjs';

/**
 * Regression tests for "Installer details" (issue 59). What the installer really does on a PC is checked by
 * `npm run test:installer` (scripts/test-installer.mjs), which installs, starts and uninstalls it.
 */

const root = path.join(__dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
// The script without its comment lines: what it does
const script = read('build/installer.nsh')
  .split(/\r?\n/)
  .filter((line) => !line.trim().startsWith(';'))
  .join('\n');
const macro = (name: string) => {
  const from = script.indexOf(`!macro ${name}\n`);
  expect(from, name).toBeGreaterThanOrEqual(0);
  return script.slice(from, script.indexOf('!macroend', from));
};

describe('Current user only', () => {
  it('skips the "only me / all users" page', () => {
    expect(macro('customInstallMode')).toContain('StrCpy $isForceCurrentInstall "1"');
  });
});

describe('The desktop shortcut is a choice', () => {
  it('has a page with a checkbox that is ticked to begin with, and is not asked on an update', () => {
    const page = macro('customPageAfterChangeDir');
    expect(page).toContain('"Create a desktop shortcut"');
    expect(page).toContain('NSD_Check');
    expect(page).toMatch(/\$\{if\} \$\{isUpdated\}\s+Abort/);
  });

  it('is made only when ticked, and not when --no-desktop-shortcut is given', () => {
    const install = macro('customInstall');
    expect(install).toContain('${andIfNot} ${isNoDesktopShortcut}');
    expect(install).toMatch(/\$\{if\} \$WrriterDesktopShortcutChoice != "0"\s+CreateShortCut "\$newDesktopLink"/);
  });

  it('is removed on uninstall only when this installer made it', () => {
    expect(macro('customInstall')).toContain('WriteRegStr HKCU "${WRRITER_INSTALLER_KEY}" "DesktopShortcut" "1"');
    expect(macro('customUnInstall')).toMatch(/\$\{if\} \$0 == "1"\s+WinShell::UninstShortcut "\$newDesktopLink"\s+Delete "\$newDesktopLink"/);
  });
});

describe('Removing the settings touches only what Wrriter wrote', () => {
  const uninstall = macro('customUnInstall');
  const removed = [...uninstall.matchAll(/^\s*(?:Delete|RMDir(?: \/r)?) "(\$(?:APPDATA|LOCALAPPDATA)[^"]*)"/gm)].map((m) => m[1]!);

  it('never touches %LOCALAPPDATA%, where another program of the same name may be installed', () => {
    expect(script).not.toContain('$LOCALAPPDATA');
  });

  it('never deletes the whole settings folder, only removes it when it is empty', () => {
    expect(uninstall).not.toMatch(/RMDir \/r "\$APPDATA\\\$\{PRODUCT_NAME\}"/i);
    expect(uninstall).toMatch(/^\s*RMDir "\$APPDATA\\\$\{PRODUCT_NAME\}"$/m);
  });

  it('removes every file and folder the app writes there, and nothing else', () => {
    const store = read('src/main/store/app-data-store.ts');
    const files = [...new Set([...store.matchAll(/path\.join\(this\.appDataDir, '([a-z-]+\.json)'\)/g)].map((m) => m[1]!))];
    expect(files.sort()).toEqual(['capture-window-state.json', 'settings.json', 'vaults.json', 'window-state.json']);
    expect(read('src/main/store/jobs-store.ts')).toContain("'jobs'");
    expect(read('src/workers/index/index.ts')).toContain("'index'");

    const expected = [...files.map((f) => `${f}*`), 'first-paint', 'index', 'jobs', 'logs'].map((n) => `$APPDATA\\\${PRODUCT_NAME}\\${n}`);
    expect(removed.filter((r) => r !== '$APPDATA\\${PRODUCT_NAME}').sort()).toEqual(expected.sort());
  });

  it('keeps them when the uninstaller runs silently and cannot ask', () => {
    expect(uninstall).toContain('/SD IDNO IDNO skip_appdata_cleanup');
  });
});

describe('Fuses', () => {
  const config = read('electron-builder.yml');

  it('@electron/fuses is a dependency of the project itself, at a fixed version', () => {
    expect(JSON.parse(read('package.json')).devDependencies['@electron/fuses']).toMatch(/^\d+\.\d+\.\d+$/);
  });

  it('the built app is read back after every installer build', () => {
    expect(JSON.parse(read('package.json')).scripts['build:win']).toContain('scripts/check-fuses.mjs');
  });

  it('every fuse the config names is expected in the same state', () => {
    const named = [...config.slice(config.indexOf('electronFuses:'), config.indexOf('directories:')).matchAll(/^ {2}(\w+): (true|false)$/gm)];
    expect(named.length).toBeGreaterThanOrEqual(7);
    for (const [, name, value] of named) {
      const fuse = (EXPECTED_FUSES as Array<{ name: string; state: number }>).find((f) => f.name.toLowerCase() === name!.toLowerCase());
      expect(fuse, name).toBeDefined();
      expect(fuse!.state, name).toBe(value === 'true' ? 49 : 48);
    }
  });

  it('reports a fuse in the wrong state, a missing one and one nobody decided on', () => {
    const good = Object.fromEntries((EXPECTED_FUSES as Array<{ index: number; state: number }>).map((f) => [f.index, f.state]));
    expect(fuseProblems(good)).toEqual([]);
    expect(fuseProblems({ ...good, 7: 49 })).toEqual(['GrantFileProtocolExtraPrivileges is on, it should be off']);
    const { 8: _gone, ...missing } = good;
    expect(fuseProblems(missing)).toEqual(['WasmTrapHandlers is missing, it should be on']);
    expect(fuseProblems({ ...good, 9: 49 })[0]).toContain('position 9');
  });
});

describe('The install test is safe to run', () => {
  const test = read('scripts/test-installer.mjs');

  it('stops when a program called wrriter is running, as the installer would close it', () => {
    expect(test).toContain('Get-Process -Name wrriter, ${name}');
  });

  it('backs up the settings and a desktop icon, and puts the icon back whatever happens', () => {
    expect(test).toContain("path.join(backup, 'settings')");
    expect(test).toMatch(/finally \{[\s\S]*writeFileSync\(desktopLink, iconBefore\)/);
  });
});
