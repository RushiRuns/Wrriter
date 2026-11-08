import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'fs';
import { join } from 'path';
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
      expect(html).toContain('pointer-events:none');
    });

    it('standard drag: sets in-app payload and never calls startDrag (prevents OLE crash)', () => {
      const mockDataTransfer = {
        setData: vi.fn(),
        types: []
      };
      const preventDefault = vi.fn();

      handleNoteDragStart(
        { dataTransfer: mockDataTransfer, preventDefault, shiftKey: false } as any,
        mockNote
      );

      // 1. Sets internal HTML5 payload for note list reorder, folder move, wikilink drop
      expect(mockDataTransfer.setData).toHaveBeenCalledWith(
        'application/x-wrriter-note',
        JSON.stringify({ path: mockNote.path, title: mockNote.title })
      );
      expect(mockDataTransfer.setData).toHaveBeenCalledWith('text/plain', mockNote.title);

      // 2. Critical regression check: must NOT call preventDefault or startDrag on regular drag
      expect(preventDefault).not.toHaveBeenCalled();
      expect((window as any).wrriter.note.startDrag).not.toHaveBeenCalled();
    });

    it('Shift+drag (Option A): calls preventDefault, flushes note, and starts OS drag to desktop', () => {
      const dispatchMock = vi.fn();
      (window as any).dispatchEvent = dispatchMock;

      const mockDataTransfer = {
        setData: vi.fn(),
        types: []
      };
      const preventDefault = vi.fn();

      handleNoteDragStart(
        { dataTransfer: mockDataTransfer, preventDefault, shiftKey: true } as any,
        mockNote
      );

      // 1. Critical regression check: must prevent default browser drag when starting OS drag
      expect(preventDefault).toHaveBeenCalled();

      // 2. Dispatches flush-note event so dirty editor session is saved before OS copies
      expect(dispatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'wrriter:flush-note',
          detail: { path: mockNote.path }
        })
      );

      // 3. Initiates OS native drag via startDrag IPC
      expect((window as any).wrriter.note.startDrag).toHaveBeenCalledWith({ path: mockNote.path });

      // 4. In-app dataTransfer is not populated to avoid dual drag conflict
      expect(mockDataTransfer.setData).not.toHaveBeenCalled();
    });

    it('Ctrl+drag (native Windows copy gesture): calls preventDefault, flushes note, and starts OS drag to desktop', () => {
      const dispatchMock = vi.fn();
      (window as any).dispatchEvent = dispatchMock;

      const mockDataTransfer = {
        setData: vi.fn(),
        types: []
      };
      const preventDefault = vi.fn();

      handleNoteDragStart(
        { dataTransfer: mockDataTransfer, preventDefault, ctrlKey: true } as any,
        mockNote
      );

      expect(preventDefault).toHaveBeenCalled();
      expect(dispatchMock).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'wrriter:flush-note',
          detail: { path: mockNote.path }
        })
      );
      expect((window as any).wrriter.note.startDrag).toHaveBeenCalledWith({ path: mockNote.path });
      expect(mockDataTransfer.setData).not.toHaveBeenCalled();
    });

    it('Shift+drag: emits onNotice if startDrag fails with rule violation (e.g. encrypted note)', async () => {
      const onNotice = vi.fn();
      const preventDefault = vi.fn();
      ((window as any).wrriter.note.startDrag as any).mockResolvedValueOnce({
        ok: false,
        error: { kind: 'ruleViolation', rule: 'Encrypted notes cannot be dragged out to the desktop' }
      });

      handleNoteDragStart(
        { dataTransfer: { setData: vi.fn() }, preventDefault, shiftKey: true } as any,
        mockNote,
        onNotice
      );

      // Wait a tick for promise resolution
      await new Promise((r) => setTimeout(r, 10));

      expect(onNotice).toHaveBeenCalledWith('Action not permitted: Encrypted notes cannot be dragged out to the desktop.');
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

    it('ensures rapid dragover/dragleave prevents folders from staying highlighted', () => {
      const source = readFileSync(
        join(__dirname, '../../src/renderer/components/FolderTree.tsx'),
        'utf-8'
      );

      // 1. Window level dragend and drop listeners reset dropTargetFolder to null
      expect(source).toContain("window.addEventListener('dragend', handleWindowDragEnd);");
      expect(source).toContain("window.addEventListener('drop', handleWindowDragEnd);");
      expect(source).toContain("window.removeEventListener('dragend', handleWindowDragEnd);");
      expect(source).toContain("window.removeEventListener('drop', handleWindowDragEnd);");

      // 2. Folder row onDragLeave uses functional updater and ignores internal child nodes
      expect(source).toContain('if (e.currentTarget.contains(e.relatedTarget as Node))');
      expect(source).toContain('setDropTargetFolder((curr) => (curr === folder.relPath ? null : curr));');

      // 3. Root row onDragLeave also uses functional updater and ignores internal children
      expect(source).toContain('setDropTargetFolder((curr) => (curr === \'\' ? null : curr));');

      // 4. Tree container onDragOver resets drop target if dragging over empty container space
      expect(source).toContain('if (e.target === e.currentTarget)');

      // 5. Tree container onDragLeave clears drop target when leaving container
      expect(source).toContain('if (!e.currentTarget.contains(e.relatedTarget as Node))');
    });
  });
});
