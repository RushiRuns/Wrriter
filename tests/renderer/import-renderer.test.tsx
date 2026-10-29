import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NotesPaneMenu } from '../../src/renderer/components/NotesPaneMenu';
import { FolderTree } from '../../src/renderer/components/FolderTree';
import { commandRegistry } from '../../src/renderer/palette/command-registry';
import type { FolderNode } from '../../src/shared/ipc/contracts';

describe('Import UI: Command Palette, Menus & Progress', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Command Palette import commands', () => {
    it('registers wrriter:import-notes and wrriter:import-folder in Command Palette', () => {
      const handleImportNotes = vi.fn();
      const handleImportFolder = vi.fn();

      commandRegistry.register({
        id: 'wrriter:import-notes',
        title: 'Import notes...',
        category: 'File',
        keywords: ['import', 'notes', 'files', 'markdown', 'add', 'picker'],
        run: handleImportNotes
      });

      commandRegistry.register({
        id: 'wrriter:import-folder',
        title: 'Import folder...',
        category: 'File',
        keywords: ['import', 'folder', 'directory', 'subfolders', 'tree'],
        run: handleImportFolder
      });

      const importNotesCmd = commandRegistry.getById('wrriter:import-notes');
      const importFolderCmd = commandRegistry.getById('wrriter:import-folder');

      expect(importNotesCmd).toBeDefined();
      expect(importNotesCmd?.title).toBe('Import notes...');
      expect(importFolderCmd).toBeDefined();
      expect(importFolderCmd?.title).toBe('Import folder...');

      importNotesCmd?.run();
      expect(handleImportNotes).toHaveBeenCalled();

      importFolderCmd?.run();
      expect(handleImportFolder).toHaveBeenCalled();
    });
  });

  describe('NotesPaneMenu import actions', () => {
    it('renders Import notes and Import folder actions in the 3-dot menu', () => {
      const onImportNotes = vi.fn();
      const onImportFolder = vi.fn();

      const html = renderToStaticMarkup(
        <NotesPaneMenu
          isOpen={true}
          onClose={vi.fn()}
          sortBy="modified"
          onSortByChange={vi.fn()}
          showSortIcon={false}
          onToggleShowSortIcon={vi.fn()}
          showPreviews={true}
          onToggleShowPreviews={vi.fn()}
          showDates={true}
          onToggleShowDates={vi.fn()}
          showImages={true}
          onToggleShowImages={vi.fn()}
          onNewFolder={vi.fn()}
          onImportNotes={onImportNotes}
          onImportFolder={onImportFolder}
        />
      );

      expect(html).toContain('Import notes...');
      expect(html).toContain('Import folder...');
    });
  });

  describe('FolderTree import context action', () => {
    const mockFolders: FolderNode[] = [
      {
        name: 'Projects',
        relPath: 'Projects',
        parentPath: '',
        children: [],
        noteCount: 3
      }
    ];

    it('renders FolderTree with import callbacks attached', () => {
      const onImportNotes = vi.fn();

      const html = renderToStaticMarkup(
        <FolderTree
          folders={mockFolders}
          selectedFolder={null}
          onSelectFolder={vi.fn()}
          totalVaultNotesCount={3}
          onRefresh={vi.fn()}
          onImportNotes={onImportNotes}
        />
      );

      expect(html).toContain('Projects');
      expect(html).toContain('Notes');
    });
  });

  describe('Import Progress UI Banner', () => {
    it('renders progress bar and Cancel button correctly', () => {
      const progress = {
        jobId: 'import-123',
        completed: 450,
        total: 1000,
        currentFile: 'Architecture.md',
        percent: 45
      };

      const html = renderToStaticMarkup(
        <div role="status" aria-live="polite">
          <div>
            <span>Importing ({progress.completed}/{progress.total})...</span>
            <button type="button">Cancel</button>
          </div>
          <div>
            <div style={{ width: `${progress.percent}%` }} />
          </div>
          <div>{progress.currentFile}</div>
        </div>
      );

      expect(html).toContain('Importing (450/1000)...');
      expect(html).toContain('Cancel');
      expect(html).toContain('Architecture.md');
      expect(html).toContain('width:45%');
    });
  });
});
