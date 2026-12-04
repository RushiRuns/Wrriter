import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { SHORTCUTS } from '../../src/shared/shortcuts';

describe('M5 Finish: Installer and Repository Configuration', () => {
  const rootDir = process.cwd();

  describe('electron-builder.yml configuration', () => {
    const configPath = path.join(rootDir, 'electron-builder.yml');
    const content = fs.readFileSync(configPath, 'utf8');

    it('defines the appId, and takes the name from package.json (Open Item 18)', () => {
      expect(content).toMatch(/^appId: app\.wrriter123$/m);
      expect(content).not.toMatch(/^productName:/m);
    });

    it('enforces current user installation without administrator elevation', () => {
      expect(content).toMatch(/perMachine:\s*false/);
      expect(content).toMatch(/allowElevation:\s*false/);
      expect(content).toMatch(/oneClick:\s*false/);
    });

    it('configures the Start menu entry, and leaves the desktop shortcut to the script, which asks', () => {
      expect(content).toMatch(/createStartMenuShortcut:\s*true/);
      expect(content).toMatch(/createDesktopShortcut:\s*false/);
    });

    it('preserves AppData on uninstall to allow prompt in custom uninstaller', () => {
      expect(content).toMatch(/deleteAppDataOnUninstall:\s*false/);
    });

    it('includes custom NSIS script build/installer.nsh', () => {
      expect(content).toMatch(/include:\s*build\/installer\.nsh/);
      expect(fs.existsSync(path.join(rootDir, 'build/installer.nsh'))).toBe(true);
    });

    it('restricts packaged engine locales to English only', () => {
      expect(content).toMatch(/electronLanguages:/);
      expect(content).toMatch(/-\s*en-US/);
      expect(content).toMatch(/-\s*en/);
    });

    it('configures Electron fuses to disable unused features and enforce ASAR security', () => {
      expect(content).toMatch(/electronFuses:/);
      expect(content).toMatch(/runAsNode:\s*false/);
      expect(content).toMatch(/enableCookieEncryption:\s*true/);
      expect(content).toMatch(/enableNodeOptionsEnvironmentVariable:\s*false/);
      expect(content).toMatch(/enableNodeCliInspectArguments:\s*false/);
      expect(content).toMatch(/enableEmbeddedAsarIntegrityValidation:\s*true/);
      expect(content).toMatch(/onlyLoadAppFromAsar:\s*true/);
    });
  });

  describe('build/installer.nsh NSIS Custom Script', () => {
    const nshPath = path.join(rootDir, 'build/installer.nsh');
    const content = fs.readFileSync(nshPath, 'utf8');

    it('defines customInstall and customUnInstall macros', () => {
      expect(content).toContain('!macro customInstall');
      expect(content).toContain('!macro customUnInstall');
    });

    it('creates Wrriter Quick Note shortcut with --quick-note flag', () => {
      expect(content).toMatch(/CreateShortCut\s+"\$SMPROGRAMS\\\${PRODUCT_NAME} Quick Note\.lnk"\s+"\$INSTDIR\\\${APP_EXECUTABLE_FILENAME}"\s+"--quick-note"/);
    });

    it('registers Open with Wrriter context menu without becoming default app for .md files', () => {
      // SystemFileAssociations registers right-click item without modifying default progid
      expect(content).toContain('Software\\Classes\\SystemFileAssociations\\.md\\shell\\OpenWith${PRODUCT_NAME}');
      expect(content).toContain('"Open with ${PRODUCT_NAME}"');
      expect(content).toContain('Software\\Classes\\Applications\\${APP_EXECUTABLE_FILENAME}');
      expect(content).toContain('Software\\Classes\\.md\\OpenWithProgids');
      // Must NOT set default file association
      expect(content).not.toContain('Software\\Classes\\.md""');
    });

    it('cleans up registry keys and shortcuts on uninstallation', () => {
      expect(content).toContain('Delete "$SMPROGRAMS\\${PRODUCT_NAME} Quick Note.lnk"');
      expect(content).toContain('DeleteRegKey HKCU "Software\\Classes\\SystemFileAssociations\\.md\\shell\\OpenWith${PRODUCT_NAME}"');
      expect(content).toContain('DeleteRegKey HKCU "Software\\Classes\\Applications\\${APP_EXECUTABLE_FILENAME}"');
      expect(content).toContain('DeleteRegValue HKCU "Software\\Classes\\.md\\OpenWithProgids" "${APP_EXECUTABLE_FILENAME}"');
    });

    it('prompts user before removing settings and search index, and leaves vaults untouched', () => {
      expect(content).toContain('MessageBox MB_YESNO|MB_ICONQUESTION');
      expect(content).toContain('Do you want to remove ${PRODUCT_NAME}\'s settings and search index?');
      expect(content).toContain('Your note vaults and markdown files will never be touched.');
      expect(content).toContain('Delete "$APPDATA\\${PRODUCT_NAME}\\settings.json*"');
      expect(content).toContain('RMDir /r "$APPDATA\\${PRODUCT_NAME}\\index"');
    });
  });

  describe('LICENSE File', () => {
    const licensePath = path.join(rootDir, 'LICENSE');

    it('exists and is MIT License with copyright Rushi', () => {
      expect(fs.existsSync(licensePath)).toBe(true);
      const text = fs.readFileSync(licensePath, 'utf8');
      expect(text).toContain('MIT License');
      expect(text).toContain('Copyright (c) 2026 Rushi');
    });

    it('contains zero typographical long dashes', () => {
      const text = fs.readFileSync(licensePath, 'utf8');
      expect(/[\u2013\u2014]/.test(text)).toBe(false);
    });
  });

  describe('README.md File', () => {
    const readmePath = path.join(rootDir, 'README.md');

    it('exists and describes what Wrriter is', () => {
      expect(fs.existsSync(readmePath)).toBe(true);
      const text = fs.readFileSync(readmePath, 'utf8');
      expect(text).toContain('# Wrriter');
      expect(text).toContain('daily driver');
      expect(text).toContain('offline markdown note-taking');
    });

    it('provides clear instructions on how to build from source', () => {
      const text = fs.readFileSync(readmePath, 'utf8');
      expect(text).toContain('npm install');
      expect(text).toContain('npm run bundle');
      expect(text).toContain('npm run build:win');
    });

    it('explains the Windows SmartScreen unsigned warning and how to proceed', () => {
      const text = fs.readFileSync(readmePath, 'utf8');
      expect(text).toContain('Windows SmartScreen Warning');
      expect(text).toContain('commercial certificate');
      expect(text).toContain('More info');
      expect(text).toContain('Run anyway');
    });

    it('contains zero typographical long dashes', () => {
      const text = fs.readFileSync(readmePath, 'utf8');
      expect(/[\u2013\u2014]/.test(text)).toBe(false);
    });
  });

  describe('Inter Font Bundling for Clean PCs', () => {
    it('bundles Inter Variable font via CSS @import in tokens.css', () => {
      const tokensPath = path.join(rootDir, 'src/renderer/styles/tokens.css');
      const text = fs.readFileSync(tokensPath, 'utf8');
      expect(text).toContain("@import '@fontsource-variable/inter';");
    });
  });

  describe('Read-Only Shortcut List in Settings', () => {
    it('contains all 25 master shortcut definitions in src/shared/shortcuts.ts', () => {
      expect(SHORTCUTS.length).toBeGreaterThanOrEqual(25);
      const ids = SHORTCUTS.map((s) => s.id);
      expect(ids).toContain('file:new-note');
      expect(ids).toContain('file:rename');
      expect(ids).toContain('nav:quick-switcher');
      expect(ids).toContain('search:find-in-note');
      expect(ids).toContain('settings:quick-capture');
    });
  });
});

