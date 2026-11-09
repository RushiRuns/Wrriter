import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { IPC_VALIDATORS } from '../../src/shared/ipc/contracts';
import { resolveLink, resolveMarkdownLink } from '../../src/shared/domain/links';

describe('Missing Link Note Creation Regression Test', () => {
  it('rejects saveNote IPC payload when using content property instead of text', () => {
    // Demonstrating the bug: passing 'content' fails IPC validation
    const buggyPayload = {
      path: 'New Page.md',
      content: '# New Page\n\n'
    };

    const validationResult = IPC_VALIDATORS['note.save'](buggyPayload);
    expect(validationResult.ok).toBe(false);
    if (!validationResult.ok) {
      expect(validationResult.error.kind).toBe('validation');
      expect((validationResult.error as any).field).toBe('text');
    }
  });

  it('accepts saveNote IPC payload when using text property', () => {
    // Demonstrating the fix: passing 'text' passes IPC validation
    const fixedPayload = {
      path: 'New Page.md',
      text: '# New Page\n\n'
    };

    const validationResult = IPC_VALIDATORS['note.save'](fixedPayload);
    expect(validationResult.ok).toBe(true);
    if (validationResult.ok) {
      expect(validationResult.value.path).toBe('New Page.md');
      expect(validationResult.value.text).toBe('# New Page\n\n');
    }
  });

  it('ensures MainWindow.tsx passes text instead of content to window.wrriter.note.save for missing wikilinks and markdown links', () => {
    const mainWindowPath = join(__dirname, '../../src/renderer/windows/main/MainWindow.tsx');
    const content = readFileSync(mainWindowPath, 'utf-8');

    // Extract the handleFollowLink implementation
    const followLinkMatch = content.match(/handleFollowLink[\s\S]*?\[selectedNotePath, linkLookup, handleSelectNote, refreshFolders, refreshNotes\]/);
    expect(followLinkMatch).toBeTruthy();
    const followLinkCode = followLinkMatch![0];

    // Must NOT pass content: defaultContent
    expect(followLinkCode).not.toContain('content: defaultContent');

    // Must pass text: defaultContent
    expect(followLinkCode).toContain('text: defaultContent');
  });

  it('simulates handleFollowLink flow and verifies the created note preserves initial heading title', async () => {
    const activePath = 'Notes/Current.md';
    const notes: any[] = [];
    const targetLink = 'New Page';

    // 1. Link is missing
    const resolved = resolveLink(targetLink, activePath, notes);
    expect(resolved.isMissing).toBe(true);
    expect(resolved.targetName).toBe('New Page');

    // 2. Prepare default content with initial heading title
    const defaultContent = `# ${resolved.targetName}\n\n`;
    expect(defaultContent).toBe('# New Page\n\n');

    // 3. Mock window.wrriter.note.save with the IPC contract validation
    let savedNoteOnDisk: { path: string; text: string } | null = null;
    const mockSave = vi.fn(async (args: any) => {
      // Validate via real IPC contract validator
      const validation = IPC_VALIDATORS['note.save'](args);
      if (!validation.ok) {
        return validation;
      }
      savedNoteOnDisk = {
        path: validation.value.path,
        text: validation.value.text
      };
      return { ok: true, value: { written: true, bytesWritten: validation.value.text.length } };
    });

    // Extract what MainWindow actually does:
    const mainWindowPath = join(__dirname, '../../src/renderer/windows/main/MainWindow.tsx');
    const mainWindowSource = readFileSync(mainWindowPath, 'utf-8');

    // Check if MainWindow has the fix in place
    const usesTextInSave = /window\.wrriter\.note\.save\(\{\s*path:\s*(?:newPath|targetRelPath),\s*text:\s*defaultContent\s*\}\)/.test(
      mainWindowSource
    );

    // This assertion will FAIL before the fix and PASS after the fix
    expect(usesTextInSave).toBe(true);
  });
});

