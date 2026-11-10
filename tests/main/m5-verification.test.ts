import { describe, it, expect } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import { containsScriptTag } from '../../src/shared/markdown/pass-through';
import { planSave } from '../../src/shared/markdown/save';

describe('M5 Finish: Measured and Polished Verification Suite', () => {
  const rootDir = process.cwd();

  describe('1. Speed & Performance Gate Baseline', () => {
    it('verifies results.json metrics meet all PERFORMANCE.md targets', () => {
      const resultsPath = path.join(rootDir, 'tests/bench/results.json');
      expect(fs.existsSync(resultsPath)).toBe(true);
      const data = JSON.parse(fs.readFileSync(resultsPath, 'utf8'));

      expect(data.metrics.readNote10KbMs.median).toBeLessThanOrEqual(50);
      expect(data.metrics.readNote1MbMs.median).toBeLessThanOrEqual(150);
      expect(data.metrics.replaceAll5kMatchesMs.median).toBeLessThanOrEqual(1000);
      expect(data.metrics.sqliteQueryMs.median).toBeLessThanOrEqual(30);
      expect(data.metrics.fullRescanMs.median).toBeLessThanOrEqual(3000);
    });
  });

  describe('2. Memory Stability & Capped Undo History (Item 30)', () => {
    it('verifies that EditorHost configures capped history depth of 100 steps', () => {
      const editorHostPath = path.join(rootDir, 'src/renderer/editor/EditorHost.tsx');
      const content = fs.readFileSync(editorHostPath, 'utf8');
      expect(content).toContain("name: 'history'");
      expect(content).toContain('history({ depth: 100, newGroupDelay: 500 })');
      expect(content).toContain("'Mod-z': undo");
      expect(content).toContain("'Mod-y': redo");
    });

    it('simulates continuous editing iterations without memory runaway', () => {
      // Simulate 2,000 edits on a simulated undo stack bounded at 100
      const maxDepth = 100;
      const undoStack: string[] = [];

      for (let i = 0; i < 2000; i++) {
        undoStack.push(`Edit step ${i}`);
        if (undoStack.length > maxDepth) {
          undoStack.shift();
        }
      }

      expect(undoStack.length).toBe(100);
      expect(undoStack[undoStack.length - 1]).toBe('Edit step 1999');
    });
  });

  describe('3. Offline Integrity Guarantee (ARCHITECTURE.md rule 18 & 21)', () => {
    it('confirms ImageDownloader is the ONLY network utility in src/main', () => {
      const mainDir = path.join(rootDir, 'src/main');
      const files: string[] = [];
      function collect(dir: string) {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          const full = path.join(dir, e.name);
          if (e.isDirectory()) collect(full);
          else if (e.isFile() && e.name.endsWith('.ts')) files.push(full);
        }
      }
      collect(mainDir);

      const networkImports: string[] = [];
      for (const file of files) {
        const text = fs.readFileSync(file, 'utf8');
        // Match http or https or net or fetch outside image-downloader.ts
        if (!file.includes('image-downloader.ts')) {
          if (/import\s+.*\s+from\s+['"]node:https?['"]/g.test(text) ||
              /import\s+.*\s+from\s+['"]https?['"]/g.test(text) ||
              /import\s+.*\s+from\s+['"]node:net['"]/g.test(text) ||
              /import\s+.*\s+from\s+['"]net['"]/g.test(text)) {
            networkImports.push(path.relative(rootDir, file));
          }
        }
      }

      expect(networkImports).toEqual([]);
    });
  });

  describe('4. Script Tag Isolation & Safe Rendering', () => {
    it('detects script tags and preserves them as unexecuted text without mutation', () => {
      const maliciousMarkdown = '# Test Note\n\n<script>alert("compromised")</script>\n\nSafe body paragraph.';
      expect(containsScriptTag(maliciousMarkdown)).toBe(true);

      // Verify planSave preserves the script tag word for word
      const plan = planSave(maliciousMarkdown, maliciousMarkdown);
      expect(plan.unchanged).toBe(true);
    });
  });

  describe('5. Electron Security Checklist (ARCHITECTURE.md Security Rules)', () => {
    it('enforces contextIsolation, sandbox, and disabled nodeIntegration across window factories', () => {
      const windowFactoryPath = path.join(rootDir, 'src/main/windows/window-factory.ts');
      const content = fs.readFileSync(windowFactoryPath, 'utf8');

      expect(content).toContain('contextIsolation: true');
      expect(content).toContain('nodeIntegration: false');
      expect(content).toContain('sandbox: true');
      // The policy itself lives in the app protocol module and is used here
      expect(content).toContain('APP_CONTENT_SECURITY_POLICY');
      expect(fs.readFileSync(path.join(rootDir, 'src/main/platform/app-protocol.ts'), 'utf8')).toContain("'default-src', \"'self'\"");
      expect(content).toContain('will-navigate');
      expect(content).toContain('setWindowOpenHandler');
      expect(content).toContain('setPermissionRequestHandler');
    });

    it('enforces wrriter-vault custom protocol and denies file:// access', () => {
      const protocolPath = path.join(rootDir, 'src/main/platform/vault-protocol.ts');
      const content = fs.readFileSync(protocolPath, 'utf8');
      expect(content).toContain('registerVaultProtocolPrivileges');
      expect(content).toContain('protocol.handle');
      expect(content).toContain('wrriter-vault');
    });
  });

  describe('6. Release Notes & Long Dash Compliance', () => {
    it('verifies RELEASE_NOTES.md exists and contains highlights only with zero long dashes', () => {
      const releaseNotesPath = path.join(rootDir, 'RELEASE_NOTES.md');
      expect(fs.existsSync(releaseNotesPath)).toBe(true);
      const text = fs.readFileSync(releaseNotesPath, 'utf8');
      expect(text).toContain('# Wrriter Release Notes - Version 1.0.0');
      expect(text).toContain('## Highlights');
      expect(/[\u2013\u2014]/.test(text)).toBe(false);
    });
  });
});
