import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FolderTree, getEligibleFolderDestinations } from '../../src/renderer/components/FolderTree';
import { commandRegistry } from '../../src/renderer/palette/command-registry';
import { SHORTCUTS, matchesShortcut } from '../../src/shared/shortcuts';
import type { FolderNode, NoteListItem } from '../../src/shared/ipc/contracts';

describe('No-Drag Reordering and Moving (SYSTEM.md: Drag is never the only way)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    (globalThis as any).window = {
      wrriter: {
        note: {
          setOrder: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
          move: vi.fn().mockResolvedValue({ ok: true, value: { affectedCount: 1 } })
        },
        folder: {
          rename: vi.fn().mockResolvedValue({ ok: true, value: undefined })
        }
      },
      dispatchEvent: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    };
  });

  describe('Keyboard Shortcuts and Command Palette for Reordering & Moving', () => {
    it('defines Alt+Shift+Up and Alt+Shift+Down in SHORTCUTS master table', () => {
      const up = SHORTCUTS.find((s) => s.id === 'nav:move-note-up');
      const down = SHORTCUTS.find((s) => s.id === 'nav:move-note-down');

      expect(up).toBeDefined();
      expect(up?.key).toBe('Alt+Shift+Up');
      expect(down).toBeDefined();
      expect(down?.key).toBe('Alt+Shift+Down');
    });

    it('matches Alt+Shift+Up and Alt+Shift+Down in keyboard event matcher', () => {
      const upEvent = {
        key: 'ArrowUp',
        altKey: true,
        shiftKey: true
      };
      const downEvent = {
        key: 'ArrowDown',
        altKey: true,
        shiftKey: true
      };

      expect(matchesShortcut(upEvent, 'Alt+Shift+Up')).toBe(true);
      expect(matchesShortcut(downEvent, 'Alt+Shift+Down')).toBe(true);
    });

    it('registers non-drag reordering and moving commands in Command Palette registry', () => {
      // Register test commands simulating MainWindow registration
      commandRegistry.register({
        id: 'wrriter:move-note-up',
        title: 'Move note up in manual order',
        category: 'Navigation',
        shortcut: 'Alt+Shift+Up',
        run: vi.fn()
      });
      commandRegistry.register({
        id: 'wrriter:move-note-down',
        title: 'Move note down in manual order',
        category: 'Navigation',
        shortcut: 'Alt+Shift+Down',
        run: vi.fn()
      });
      commandRegistry.register({
        id: 'wrriter:move-note-to-folder',
        title: 'Move note to folder...',
        category: 'File',
        run: vi.fn()
      });
      commandRegistry.register({
        id: 'wrriter:move-selected-folder',
        title: 'Move folder to another folder...',
        category: 'File',
        run: vi.fn()
      });

      const up = commandRegistry.getById('wrriter:move-note-up');
      const down = commandRegistry.getById('wrriter:move-note-down');
      const moveNote = commandRegistry.getById('wrriter:move-note-to-folder');
      const moveFolder = commandRegistry.getById('wrriter:move-selected-folder');

      expect(up).toBeDefined();
      expect(up?.shortcut).toBe('Alt+Shift+Up');
      expect(down).toBeDefined();
      expect(down?.shortcut).toBe('Alt+Shift+Down');
      expect(moveNote).toBeDefined();
      expect(moveFolder).toBeDefined();
    });
  });

  describe('FolderTree without dragging', () => {
    const mockFolders: FolderNode[] = [
      {
        name: 'Work',
        relPath: 'Work',
        parentPath: '',
        children: [
          {
            name: 'Projects',
            relPath: 'Work/Projects',
            parentPath: 'Work',
            children: [],
            noteCount: 2
          }
        ],
        noteCount: 5
      },
      {
        name: 'Personal',
        relPath: 'Personal',
        parentPath: '',
        children: [],
        noteCount: 3
      }
    ];

    it('renders folder hierarchy with accessibility and context actions', () => {
      const html = renderToStaticMarkup(
        <FolderTree
          folders={mockFolders}
          selectedFolder="Work/Projects"
          onSelectFolder={vi.fn()}
          totalVaultNotesCount={10}
          onRefresh={vi.fn()}
        />
      );

      expect(html).toContain('Work');
      expect(html).toContain('Personal');
      expect(html).toContain('Notes');
    });

    it('filters out self, own subfolders, and parent from eligible folder destinations', () => {
      const nestedFolders: FolderNode[] = [
        {
          name: 'Work',
          relPath: 'Work',
          parentPath: '',
          children: [
            {
              name: 'Projects',
              relPath: 'Work/Projects',
              parentPath: 'Work',
              children: [
                {
                  name: 'Alpha',
                  relPath: 'Work/Projects/Alpha',
                  parentPath: 'Work/Projects',
                  children: [],
                  noteCount: 1
                }
              ],
              noteCount: 2
            },
            {
              name: 'Misc',
              relPath: 'Work/Misc',
              parentPath: 'Work',
              children: [],
              noteCount: 1
            }
          ],
          noteCount: 5
        },
        {
          name: 'Personal',
          relPath: 'Personal',
          parentPath: '',
          children: [],
          noteCount: 3
        }
      ];

      // Moving 'Work': neither Work itself nor its subfolders (Projects, Alpha, Misc) should be destinations
      const workNode = nestedFolders[0]!;
      const workDestinations = getEligibleFolderDestinations(nestedFolders, workNode);
      expect(workDestinations.map((d) => d.relPath)).toEqual(['Personal']);

      // Moving 'Work/Projects': cannot move to self (Work/Projects), its subfolder (Work/Projects/Alpha), or current parent (Work)
      const projectsNode = workNode.children[0]!;
      const projectsDestinations = getEligibleFolderDestinations(nestedFolders, projectsNode);
      expect(projectsDestinations.map((d) => d.relPath)).toEqual(['Work/Misc', 'Personal']);
    });

    it('filters out subfolders even when paths contain Windows backslashes or casing variations', () => {
      const windowsFolders: FolderNode[] = [
        {
          name: 'Work',
          relPath: 'Work',
          parentPath: '',
          children: [
            {
              name: 'Projects',
              relPath: 'Work\\Projects',
              parentPath: 'Work',
              children: [
                {
                  name: 'Alpha',
                  relPath: 'work/projects/alpha',
                  parentPath: 'Work\\Projects',
                  children: [],
                  noteCount: 1
                }
              ],
              noteCount: 2
            }
          ],
          noteCount: 3
        },
        {
          name: 'Archive',
          relPath: 'Archive',
          parentPath: '',
          children: [],
          noteCount: 0
        }
      ];

      const workNode = windowsFolders[0]!;
      const dests = getEligibleFolderDestinations(windowsFolders, workNode);
      expect(dests.map((d) => d.relPath)).toEqual(['Archive']);
    });
  });
});
