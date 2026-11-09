import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { ImportService } from '../../src/main/services/import-service';
import { SafeWriter } from '../../src/main/services/safe-writer';

/**
 * Regression tests for "Dropping a non-markdown file on the list or a folder copies it loose
 * instead of making a note".
 *
 * Drops go to ImportService, which copied every file that was not a note into the folder as a loose
 * file. Wrriter lists only notes, so the file seemed to vanish. A single file that is dropped now
 * becomes a new note that holds it, titled with the file name; the other files inside a folder that
 * is dropped are still copied alongside, in the same structure.
 */

describe('Dropping a file that is not a note', () => {
  let tempDir: string;
  let vault: string;
  let external: string;
  let service: ImportService;

  beforeEach(async () => {
    tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wr-drop-note-'));
    vault = path.join(tempDir, 'vault');
    external = path.join(tempDir, 'external');
    await fs.promises.mkdir(vault, { recursive: true });
    await fs.promises.mkdir(external, { recursive: true });
    service = new ImportService({ safeWriter: new SafeWriter(), concurrency: 4 });
  });

  afterEach(async () => {
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  });

  const makeFile = async (name: string, content: string) => {
    const p = path.join(external, name);
    await fs.promises.writeFile(p, content);
    return p;
  };
  const read = (rel: string) => fs.readFileSync(path.join(vault, rel), 'utf8');
  const exists = (rel: string) => fs.existsSync(path.join(vault, rel));

  it('makes a new note titled with the file name, and keeps the file in attachments', async () => {
    const pdf = await makeFile('Annual Budget.pdf', 'PDF-BINARY-DATA');

    const res = await service.importPaths(vault, 'Finance', [pdf]);

    expect(res.ok).toBe(true);
    expect(exists('Finance/Annual Budget.md')).toBe(true);
    const note = read('Finance/Annual Budget.md');
    expect(note.split('\n')[0]).toBe('# Annual Budget');
    expect(note).toContain('[Annual Budget.pdf](../attachments/Annual%20Budget.pdf)');
    expect(read('attachments/Annual Budget.pdf')).toBe('PDF-BINARY-DATA');
  });

  it('does not leave a loose copy of the file in the folder', async () => {
    const pdf = await makeFile('Annual Budget.pdf', 'PDF-BINARY-DATA');

    await service.importPaths(vault, 'Finance', [pdf]);

    expect(exists('Finance/Annual Budget.pdf')).toBe(false);
  });

  it('shows an image in the new note', async () => {
    const png = await makeFile('Photo.png', 'PNG-DATA');

    await service.importPaths(vault, '', [png]);

    expect(read('Photo.md')).toContain('![Photo.png](attachments/Photo.png)');
    expect(exists('attachments/Photo.png')).toBe(true);
  });

  it('counts it as a note in the summary', async () => {
    const pdf = await makeFile('Report.pdf', 'x');

    const res = await service.importPaths(vault, '', [pdf]);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.notesCount).toBe(1);
      expect(res.value.otherFilesCount).toBe(0);
      expect(res.value.summary).toBe('Imported 1 note');
    }
  });

  it('never touches the original file', async () => {
    const pdf = await makeFile('Original.pdf', 'keep me');

    await service.importPaths(vault, '', [pdf]);

    expect(fs.readFileSync(pdf, 'utf8')).toBe('keep me');
  });

  it('numbers the note when a note with that name exists, and does not overwrite it', async () => {
    await fs.promises.mkdir(path.join(vault, 'Finance'), { recursive: true });
    await fs.promises.writeFile(path.join(vault, 'Finance', 'Annual Budget.md'), '# Mine\n\nMy own note.');
    const pdf = await makeFile('Annual Budget.pdf', 'PDF');

    const res = await service.importPaths(vault, 'Finance', [pdf]);

    expect(read('Finance/Annual Budget.md')).toBe('# Mine\n\nMy own note.');
    expect(exists('Finance/Annual Budget 2.md')).toBe(true);
    if (res.ok) {
      expect(res.value.renamedCount).toBe(1);
      expect(res.value.summary).toBe('Imported 1 note, 1 renamed because the name already existed');
    }
  });

  it('makes separate notes for two dropped files with the same name and different types', async () => {
    const a = await makeFile('Scan.pdf', 'PDF');
    const b = await makeFile('Scan.png', 'PNG');

    const res = await service.importPaths(vault, '', [a, b]);

    expect(exists('Scan.md')).toBe(true);
    expect(exists('Scan 2.md')).toBe(true);
    expect(read('Scan.md')).not.toBe(read('Scan 2.md'));
    if (res.ok) expect(res.value.notesCount).toBe(2);
  });

  it('reuses an identical file already in attachments instead of storing it twice', async () => {
    const first = await makeFile('Contract.pdf', 'SAME-BYTES');
    const second = path.join(external, 'copy of contract.pdf');
    await fs.promises.writeFile(second, 'SAME-BYTES');

    await service.importPaths(vault, '', [first]);
    await service.importPaths(vault, '', [second]);

    const stored = fs.readdirSync(path.join(vault, 'attachments'));
    expect(stored).toHaveLength(1);
    expect(exists('copy of contract.md')).toBe(true);
  });

  it('makes a note for a file and imports a note, in one drop', async () => {
    const md = await makeFile('Plan.md', '# Plan\n\nText.');
    const pdf = await makeFile('Brief.pdf', 'PDF');

    const res = await service.importPaths(vault, '', [md, pdf]);

    // An imported note keeps its text; a created: date is added when it has none
    expect(read('Plan.md')).toContain('# Plan\n\nText.');
    expect(exists('Brief.md')).toBe(true);
    if (res.ok) expect(res.value.summary).toBe('Imported 2 notes');
  });

  it('still copies the other files inside a dropped folder alongside, in the same structure', async () => {
    const folder = path.join(external, 'ClientDocs');
    await fs.promises.mkdir(path.join(folder, 'Plans'), { recursive: true });
    await fs.promises.writeFile(path.join(folder, 'Overview.md'), '# Overview');
    await fs.promises.writeFile(path.join(folder, 'Plans', 'diagram.png'), 'PNG');

    const res = await service.importPaths(vault, 'Clients', [folder]);

    expect(exists('Clients/ClientDocs/Overview.md')).toBe(true);
    expect(read('Clients/ClientDocs/Plans/diagram.png')).toBe('PNG');
    expect(exists('Clients/ClientDocs/Plans/diagram.md')).toBe(false);
    if (res.ok) {
      expect(res.value.notesCount).toBe(1);
      expect(res.value.otherFilesCount).toBe(1);
    }
  });

  it('reports progress for the file like for any other item', async () => {
    const pdf = await makeFile('Report.pdf', 'x');
    const events: Array<{ completed: number; total: number }> = [];
    service.onProgress((p) => events.push({ completed: p.completed, total: p.total }));

    await service.importPaths(vault, '', [pdf]);

    expect(events[0]).toEqual({ completed: 0, total: 1 });
    expect(events[events.length - 1]).toEqual({ completed: 1, total: 1 });
  });
});
