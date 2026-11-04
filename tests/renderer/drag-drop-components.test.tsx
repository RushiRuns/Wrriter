import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NoteRow, handleNoteDragStart } from '../../src/renderer/components/NoteRow';
import { FolderTree } from '../../src/renderer/components/FolderTree';
import type { NoteListItem, FolderNode } from '../../src/shared/ipc/contracts';

describe('Drag and Drop Components: NoteRow and FolderTree', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    (globalThis as any).window = {
      wrriter: {
        note: {
          startDrag: vi.fn().mockResolvedValue({ ok: true, value: undefined }),
          move: vi.fn().mockResolvedValue({ ok: true, value: { affectedCount: 1 } }),
          setOrder: vi.fn().mockResolvedValue({ ok: true, value: undefined })
        },
        folder: {
          rename: vi.fn().mockResolvedValue({ ok: true, value: undefined })
        },
        attachment: {
          importDroppedPath: vi.fn().mockResolvedValue({ ok: true, value: { importedCount: 1, rootName: 'file' } })
        }
      }
    };
  });

  describe('NoteRow', () => {
    const mockNote: NoteListItem = {
      path: 'Ideas.md',
      title: 'Ideas Note',
      preview: 'Some preview text',
      modified: Date.now(),
      pinned: false
    };

    it('renders as draggable', () => {
      const html = renderToStaticMarkup(
        <NoteRow
          note={mockNote}
          isSelected={false}
          showDates={true}
          showPreviews={true}
          showImages={false}
          onSelect={vi.fn()}
          onContextMenu={vi.fn()}
        />
      );

      expect(html).toContain('draggable="true"');
      expect(html).toContain('Ideas Note');
    });

    it('dispatches flush event and arms both internal and OS drag on dragstart', () => {
      const dispatchMock = vi.fn();
      (window as any).dispatchEvent = dispatchMock;

      const mockDataTransfer = {
        setData: vi.fn(),
        types: []
      };

      handleNoteDragStart(
        { dataTransfer: mockDataTransfer } as any,
        mockNote
      );

      // 1. Dispatches flush-note event for dirty note flushing
      expect(dispatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'wrriter:flush-note',
          detail: { path: mockNote.path }
        })
      );

      // 2. Dual drag intent: sets in-app payload
      expect(mockDataTransfer.setData).toHaveBeenCalledWith(
        'application/x-wrriter-note',
        JSON.stringify({ path: mockNote.path, title: mockNote.title })
      );
      expect(mockDataTransfer.setData).toHaveBeenCalledWith('text/plain', mockNote.title);

      // 3. Dual drag intent: starts OS native drag
      expect((window as any).wrriter.note.startDrag).toHaveBeenCalledWith({ path: mockNote.path });
    });

    it('emits onNotice if startDrag fails with rule violation (e.g. encrypted)', async () => {
      const onNotice = vi.fn();
      ((window as any).wrriter.note.startDrag as any).mockResolvedValueOnce({
        ok: false,
        error: { kind: 'ruleViolation', rule: 'Encrypted notes cannot be dragged out' }
      });

      handleNoteDragStart(
        { dataTransfer: { setData: vi.fn() } } as any,
        mockNote,
        onNotice
      );

      // Wait a tick for promise resolution
      await new Promise((r) => setTimeout(r, 10));

      expect(onNotice).toHaveBeenCalledWith('Action not permitted: Encrypted notes cannot be dragged out.');
    });
  });

  describe('FolderTree', () => {
    const mockFolders: FolderNode[] = [
      {
        name: 'Projects',
        relPath: 'Projects',
        parentPath: '',
        children: [],
        noteCount: 3
      }
    ];

    it('renders folder rows as draggable', () => {
      const html = renderToStaticMarkup(
        <FolderTree
          folders={mockFolders}
          selectedFolder={null}
          onSelectFolder={vi.fn()}
          totalVaultNotesCount={10}
          onRefresh={vi.fn()}
        />
      );

      expect(html).toContain('draggable="true"');
      expect(html).toContain('Projects');
      expect(html).toContain('Notes');
    });
  });
});
