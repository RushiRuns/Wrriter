import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';
import { ImportService, formatImportSummary } from '../../src/main/services/import-service';
import { parseFrontmatter } from '../../src/shared/domain/frontmatter';

describe('ImportService (M4 Capture and files: Import)', () => {
  let tmpVault: string;
  let tmpSource: string;

  beforeEach(async () => {
    tmpVault = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-import-vault-'));
    tmpSource = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wrriter-import-src-'));
  });

  afterEach(async () => {
    try {
      await fs.promises.rm(tmpVault, { recursive: true, force: true });
      await fs.promises.rm(tmpSource, { recursive: true, force: true });
    } catch {}
  });

  describe('formatImportSummary canonical formatting', () => {
    it('formats summary for notes with clashes', () => {
      const summary = formatImportSummary(1204, 0, 3, false);
      expect(summary).toBe('Imported 1,204 notes, 3 renamed because the name already existed');
    });

    it('formats summary for notes and other files without clashes', () => {
      const summary = formatImportSummary(5, 2, 0, false);
      expect(summary).toBe('Imported 5 notes and 2 other files');
    });

    it('formats single note without plural', () => {
      const summary = formatImportSummary(1, 0, 0, false);
      expect(summary).toBe('Imported 1 note');
    });

    it('formats cancelled import summary', () => {
      const summary = formatImportSummary(250, 5, 2, true);
      expect(summary).toBe('Import cancelled. Imported 250 notes and 5 other files, 2 renamed because the name already existed');
    });
  });

  describe('Copying invariants and text preservation', () => {
    it('copies files and leaves originals completely untouched', async () => {
      const srcFile = path.join(tmpSource, 'Original.md');
      const originalContent = '# My Thoughts\n\nSome text here that must not change.';
      await fs.promises.writeFile(srcFile, originalContent, 'utf8');

      const service = new ImportService();
      const res = await service.importPaths(tmpVault, '', [srcFile]);

      expect(res.ok).toBe(true);
      if (!res.ok) return;

      // Check original is byte-for-byte identical
      const sourceAfter = await fs.promises.readFile(srcFile, 'utf8');
      expect(sourceAfter).toBe(originalContent);

      // Check copy in vault
      const destFile = path.join(tmpVault, 'Original.md');
      expect(fs.existsSync(destFile)).toBe(true);
      const destContent = await fs.promises.readFile(destFile, 'utf8');
      expect(destContent).toContain('# My Thoughts\n\nSome text here that must not change.');
    });

    it('adds created: from original creation date only when note has none, preserving body byte-for-byte', async () => {
      const srcFile = path.join(tmpSource, 'NoCreated.md');
      const body = '# Title\n\nBody paragraph line 1\nLine 2';
      await fs.promises.writeFile(srcFile, body, 'utf8');

      // Set explicit mtime on source
      const testTime = new Date('2025-06-15T10:30:00Z');
      await fs.promises.utimes(srcFile, testTime, testTime);

      const service = new ImportService();
      const res = await service.importPaths(tmpVault, '', [srcFile]);

      expect(res.ok).toBe(true);
      const destFile = path.join(tmpVault, 'NoCreated.md');
      const content = await fs.promises.readFile(destFile, 'utf8');

      const parsed = parseFrontmatter(content);
      expect(parsed.hasFrontmatter).toBe(true);
      expect(parsed.created).toBeTruthy();
      expect(parsed.body).toBe(body);
    });

    it('does NOT overwrite or touch created: when note already has it', async () => {
      const srcFile = path.join(tmpSource, 'ExistingCreated.md');
      const originalWithCreated = '---\ncreated: 2024-01-01T00:00:00\ntags: [research]\n---\n# Existing Note\n\nContent';
      await fs.promises.writeFile(srcFile, originalWithCreated, 'utf8');

      const service = new ImportService();
      const res = await service.importPaths(tmpVault, '', [srcFile]);

      expect(res.ok).toBe(true);
      const destFile = path.join(tmpVault, 'ExistingCreated.md');
      const content = await fs.promises.readFile(destFile, 'utf8');

      const parsed = parseFrontmatter(content);
      expect(parsed.created).toBe('2024-01-01T00:00:00');
      expect(parsed.tags).toEqual(['research']);
    });

    it('preserves the original modified time (mtime) on copies', async () => {
      const srcFile = path.join(tmpSource, 'MtimeCheck.md');
      await fs.promises.writeFile(srcFile, '# Heading', 'utf8');
      const pastTime = new Date('2023-11-20T14:22:00Z');
      await fs.promises.utimes(srcFile, pastTime, pastTime);

      const service = new ImportService();
      await service.importPaths(tmpVault, '', [srcFile]);

      const destFile = path.join(tmpVault, 'MtimeCheck.md');
      const destStat = await fs.promises.stat(destFile);

      // Compare within 2-second resolution (for FAT32 / filesystem rounding)
      expect(Math.abs(destStat.mtime.getTime() - pastTime.getTime())).toBeLessThanOrEqual(2000);
    });
  });

  describe('Clash numbering (Plan 2.md)', () => {
    it('appends number when name already exists and never overwrites', async () => {
      // Existing note in vault
      await fs.promises.writeFile(path.join(tmpVault, 'Plan.md'), '# Existing Plan', 'utf8');

      // Source file with same name
      const srcFile = path.join(tmpSource, 'Plan.md');
      await fs.promises.writeFile(srcFile, '# New Incoming Plan', 'utf8');

      const service = new ImportService();
      const res = await service.importPaths(tmpVault, '', [srcFile]);

      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.value.renamedCount).toBe(1);
      expect(res.value.summary).toContain('1 renamed because the name already existed');

      // Original vault file unchanged
      const originalVaultContent = await fs.promises.readFile(path.join(tmpVault, 'Plan.md'), 'utf8');
      expect(originalVaultContent).toBe('# Existing Plan');

      // Clashing file imported as Plan 2.md
      const clashFile = path.join(tmpVault, 'Plan 2.md');
      expect(fs.existsSync(clashFile)).toBe(true);
      const clashContent = await fs.promises.readFile(clashFile, 'utf8');
      expect(clashContent).toContain('# New Incoming Plan');
    });

    it('handles multiple sequential clashes (Plan 2.md, Plan 3.md)', async () => {
      await fs.promises.writeFile(path.join(tmpVault, 'Plan.md'), '# Plan 1', 'utf8');
      await fs.promises.writeFile(path.join(tmpVault, 'Plan 2.md'), '# Plan 2', 'utf8');

      const srcFile = path.join(tmpSource, 'Plan.md');
      await fs.promises.writeFile(srcFile, '# Incoming Plan', 'utf8');

      const service = new ImportService();
      const res = await service.importPaths(tmpVault, '', [srcFile]);

      expect(res.ok).toBe(true);
      const clashFile = path.join(tmpVault, 'Plan 3.md');
      expect(fs.existsSync(clashFile)).toBe(true);
    });
  });

  describe('Subfolders and other files copied alongside in the same structure', () => {
    it('imports folder recursively keeping subfolders and other files alongside', async () => {
      const projectDir = path.join(tmpSource, 'ProjectFolder');
      const subDir = path.join(projectDir, 'sub');
      await fs.promises.mkdir(subDir, { recursive: true });

      await fs.promises.writeFile(path.join(projectDir, 'README.md'), '# Project Readme', 'utf8');
      await fs.promises.writeFile(path.join(subDir, 'notes.md'), '# Sub Notes', 'utf8');
      await fs.promises.writeFile(path.join(subDir, 'data.json'), '{"key":"value"}', 'utf8');

      const service = new ImportService();
      const res = await service.importPaths(tmpVault, 'Work', [projectDir]);

      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.value.notesCount).toBe(2);
      expect(res.value.otherFilesCount).toBe(1);

      // Verify subfolder structure in vault
      expect(fs.existsSync(path.join(tmpVault, 'Work/ProjectFolder/README.md'))).toBe(true);
      expect(fs.existsSync(path.join(tmpVault, 'Work/ProjectFolder/sub/notes.md'))).toBe(true);
      expect(fs.existsSync(path.join(tmpVault, 'Work/ProjectFolder/sub/data.json'))).toBe(true);

      const jsonContent = await fs.promises.readFile(
        path.join(tmpVault, 'Work/ProjectFolder/sub/data.json'),
        'utf8'
      );
      expect(jsonContent).toBe('{"key":"value"}');
    });
  });

  describe('Job progress and cancellation', () => {
    it('dispatches progress events during import', async () => {
      const progressEvents: any[] = [];
      const service = new ImportService({ concurrency: 2 });
      service.onProgress((p) => progressEvents.push(p));

      const files: string[] = [];
      for (let i = 0; i < 10; i++) {
        const p = path.join(tmpSource, `Note_${i}.md`);
        await fs.promises.writeFile(p, `# Note ${i}`, 'utf8');
        files.push(p);
      }

      await service.importPaths(tmpVault, '', files);

      expect(progressEvents.length).toBeGreaterThan(0);
      const last = progressEvents[progressEvents.length - 1];
      expect(last.total).toBe(10);
      expect(last.completed).toBe(10);
      expect(last.percent).toBe(100);
    });

    it('cancels quickly, keeps what was copied, and leaves no half-copied files', async () => {
      const files: string[] = [];
      for (let i = 0; i < 50; i++) {
        const p = path.join(tmpSource, `Bulk_${i}.md`);
        await fs.promises.writeFile(p, `# Bulk ${i}\n${'x'.repeat(1000)}`, 'utf8');
        files.push(p);
      }

      const service = new ImportService({ concurrency: 1 });
      let cancelled = false;

      service.onProgress((p) => {
        if (p.completed >= 5 && !cancelled) {
          cancelled = true;
          service.cancel(p.jobId);
        }
      });

      const res = await service.importPaths(tmpVault, '', files);

      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.value.cancelled).toBe(true);
      expect(res.value.summary).toContain('Import cancelled');

      // What was already copied is safely kept
      expect(res.value.notesCount).toBeGreaterThanOrEqual(5);
      expect(res.value.notesCount).toBeLessThan(50);

      // Verify no temporary files (._imp_tmp_*) remain on disk
      const vaultFiles = await fs.promises.readdir(tmpVault);
      const tempFiles = vaultFiles.filter((f) => f.startsWith('._imp_tmp_'));
      expect(tempFiles).toEqual([]);
    });
  });

  describe('pickAndImport via native picker', () => {
    it('handles user cancellation of file picker gracefully', async () => {
      const mockShowOpenDialog = vi.fn().mockResolvedValue({ canceled: true, filePaths: [] });
      const service = new ImportService({ dialogShowOpenDialog: mockShowOpenDialog });

      const res = await service.pickAndImport(tmpVault, '');
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value).toBeNull();
      }
    });

    it('imports selected paths when user picks files', async () => {
      const file1 = path.join(tmpSource, 'Picked1.md');
      await fs.promises.writeFile(file1, '# Picked 1', 'utf8');

      const mockShowOpenDialog = vi.fn().mockResolvedValue({ canceled: false, filePaths: [file1] });
      const service = new ImportService({ dialogShowOpenDialog: mockShowOpenDialog });

      const res = await service.pickAndImport(tmpVault, 'Inbox');
      expect(res.ok).toBe(true);
      if (res.ok && res.value) {
        expect(res.value.notesCount).toBe(1);
        expect(fs.existsSync(path.join(tmpVault, 'Inbox/Picked1.md'))).toBe(true);
      }
    });
  });

  describe('Performance Gate: 5,000 notes in under 60 s', () => {
    it('imports 5,000 notes in under 60 s', async () => {
      const count = 5000;
      const bulkSourceDir = path.join(tmpSource, 'Bulk5k');
      await fs.promises.mkdir(bulkSourceDir, { recursive: true });

      // Generate 5,000 small note files
      const writePromises: Promise<void>[] = [];
      for (let i = 0; i < count; i++) {
        const filePath = path.join(bulkSourceDir, `Note_${i.toString().padStart(4, '0')}.md`);
        writePromises.push(fs.promises.writeFile(filePath, `# Note ${i}\nSimple markdown body content.`, 'utf8'));
      }
      await Promise.all(writePromises);

      const service = new ImportService({ concurrency: 16 });

      const startTime = Date.now();
      const res = await service.importPaths(tmpVault, '', [bulkSourceDir]);
      const durationMs = Date.now() - startTime;

      expect(res.ok).toBe(true);
      if (!res.ok) return;

      expect(res.value.notesCount).toBe(count);
      console.log(`\n--- Import Benchmark: 5,000 notes imported in ${(durationMs / 1000).toFixed(2)} s ---`);
      expect(durationMs).toBeLessThan(60000); // Ceiling: 60 s
    }, 60000);
  });
});
