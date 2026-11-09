import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SHORTCUTS } from '../../src/shared/shortcuts';

/**
 * Regression tests for the parts of "Dragging a note out to File Explorer needs a modifier key and
 * drags the original file" about the key and the leftover debug messages. The key stays (a plain
 * drag is how notes are reordered, moved to folders and linked), so it is written down, and the
 * debug messages are gone.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src', p), 'utf-8');

describe('NoteRow has no leftover debug messages', () => {
  const source = read('renderer/components/NoteRow.tsx');

  it('has no [DEBUG-RENDERER] messages', () => {
    expect(source).not.toContain('DEBUG-RENDERER');
  });

  it('writes nothing to the console while a note is dragged', () => {
    expect(source).not.toMatch(/console\.(log|warn|error)\(/);
  });

  it('still starts the file drag only with Shift, Ctrl or Alt held, and keeps the plain drag inside Wrriter', () => {
    expect(source).toMatch(/e\.shiftKey \|\| e\.ctrlKey \|\| e\.altKey/);
    expect(source).toContain("'application/x-wrriter-note'");
  });
});

describe('The key for dragging a note out is written down', () => {
  it('is in the shortcut list in Settings', () => {
    const entry = SHORTCUTS.find((s) => s.id === 'file:drag-note-out');

    expect(entry).toBeDefined();
    expect(entry?.key).toBe('Shift+Drag');
    expect(entry?.title).toBe('Drag a note out');
    expect(entry?.description).toMatch(/Explorer|desktop/i);
    expect(entry?.description).toMatch(/copy/i);
  });
});

describe('Main hands Explorer a copy, not the vault file (wiring)', () => {
  it('note.startDrag drags the copy made by createDragExportCopy', () => {
    const source = read('main/services/window-service.ts');
    const start = source.indexOf("register('note.startDrag'");
    const block = source.slice(start, start + 3000);

    expect(block).toContain('createDragExportCopy(');
    expect(block).not.toMatch(/startDrag\(\{\s*file:\s*fullPath/);
  });
});
