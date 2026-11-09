import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Regression tests for "The folder tree reads every folder in the vault every 2.5 seconds".
 *
 * MainWindow and the main-process start-up cannot be run in these tests, so this reads the source,
 * as other tests here do. The behaviour is tested in folder-counts.test.ts and folder-events.test.ts.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src', p), 'utf-8');

describe('The main window no longer polls the folders', () => {
  const source = read('renderer/windows/main/MainWindow.tsx');

  it('has no 2.5 second timer that reads the folders and notes', () => {
    expect(source).not.toMatch(/setInterval\(\s*\(\)\s*=>\s*\{\s*void performRefresh\(\)/);
    expect(source).not.toMatch(/\},\s*2500\)/);
  });

  it('still reads them again when the window gets focus', () => {
    expect(source).toContain("window.addEventListener('focus', handleFocus)");
  });

  it('reads the folders again when the watcher reports a change to them', () => {
    expect(source).toMatch(/window\.wrriter\??\.folder\??\.onChanged\?\.\(/);
  });

  it('puts the counts from the index into the folders when the index changes', () => {
    expect(source).toMatch(/index\??\.onChanged\?\.\(/);
    expect(source).toContain('applyFolderCounts(');
    expect(source).toMatch(/index\??\.getFolderCounts/);
  });

  it('no longer asks for the whole note list just to count the notes', () => {
    const refreshFolders = source.slice(source.indexOf('const refreshFolders = useCallback'), source.indexOf('// Refresh tags from index/disk'));

    expect(refreshFolders).not.toMatch(/note\.list\(\s*\{\s*\}\s*\)/);
    expect(refreshFolders).toContain('totalNoteCount(');
  });
});

describe('The main process tells the windows about folder changes', () => {
  it('the watcher callback sends folders:changed when a folder can have changed', () => {
    const source = read('main/index.ts');

    expect(source).toContain('affectsFolderTree(');
    expect(source).toContain('broadcastFoldersChanged()');
  });

  it('the bridge carries folders:changed to the window', () => {
    expect(read('preload/index.ts')).toContain("'folders:changed'");
  });
});
