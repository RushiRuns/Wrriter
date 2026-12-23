import React, { useState, useEffect, useRef } from 'react';
import { onMenusClosed } from './menu/menu-manager';
import type { FolderNode } from '../../shared/ipc/contracts';
import type { Result } from '../../shared/result';
import {
  FolderClosedIcon,
  FolderOpenIcon,
  ChevronRightIcon,
  PlusIcon,
  MoveToFolderIcon,
  FolderAddIcon,
  ImportIcon,
  RenameIcon,
  ShowInExplorerIcon,
  TrashTileIcon
} from './icons';
import { ContextMenu, type ContextMenuItem } from './menu/ContextMenu';
import { Dialog } from './Dialog';
import { describeSaveError } from '../editor/save-coordinator';
import { getFolderNameValidationError } from '../../shared/domain/names';
import { announceFolderMoved, announceFolderDeleted, announceNoteMoved, numberedNameNotice } from '../editor/path-events';
import { totalNotesOf, deleteFolderQuestion } from '../../shared/domain/folder-counts';

export interface FolderTreeProps {
  onNotice?: ((message: string) => void) | undefined;
  folders: readonly FolderNode[];
  selectedFolder: string | null;
  onSelectFolder: (folderRelPath: string | null) => void;
  totalVaultNotesCount: number;
  onRefresh: () => Promise<void>;
  onImportNotes?: (folderRelPath: string | null) => void;
}

interface ContextMenuState {
  x: number;
  y: number;
  folder: FolderNode | null; // null means vault root
}

interface ConfirmDeleteState {
  folder: FolderNode;
}

interface CreatingFolderState {
  parentRelPath: string | null;
}

export function getEligibleFolderDestinations(
  allFolders: readonly FolderNode[],
  folderToMove: FolderNode
): { relPath: string; name: string }[] {
  const result: { relPath: string; name: string }[] = [];
  const targetNorm = folderToMove.relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const targetLower = targetNorm.toLowerCase();
  const parentNorm = (folderToMove.parentPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const parentLower = parentNorm.toLowerCase();

  const traverse = (list: readonly FolderNode[]) => {
    for (const f of list) {
      const fNorm = f.relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
      const fLower = fNorm.toLowerCase();

      const isSelf = fLower === targetLower;
      const isDescendant = fLower.startsWith(targetLower + '/');
      const isCurrentParent = fLower === parentLower;

      if (!isSelf && !isDescendant && !isCurrentParent) {
        result.push({ relPath: f.relPath, name: f.name });
      }

      // Do not traverse into the folder being moved or any of its subfolders
      if (!isSelf && !isDescendant && f.children && f.children.length > 0) {
        traverse(f.children);
      }
    }
  };

  traverse(allFolders);
  return result;
}

export const FolderTree: React.FC<FolderTreeProps> = ({
  onNotice,
  folders,
  selectedFolder,
  onSelectFolder,
  totalVaultNotesCount,
  onRefresh,
  onImportNotes
}) => {
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(new Set());
  const [renamingPath, setRenamingPath] = useState<string | null>(null);

  // The folders above the chosen one are opened, so it can be seen: it may be chosen from elsewhere,
  // as it is when the app starts where it was left
  useEffect(() => {
    if (!selectedFolder) return;
    const parts = selectedFolder.split('/');
    const above = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'));
    if (above.length === 0) return;
    setExpandedPaths((prev) => (above.every((p) => prev.has(p)) ? prev : new Set([...prev, ...above])));
  }, [selectedFolder]);
  const [renameValue, setRenameValue] = useState('');
  const [renameError, setRenameError] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<ConfirmDeleteState | null>(null);
  const [creatingFolder, setCreatingFolder] = useState<CreatingFolderState | null>(null);
  const [createFolderName, setCreateFolderName] = useState('');
  const [createFolderError, setCreateFolderError] = useState<string | null>(null);
  const [dropTargetFolder, setDropTargetFolder] = useState<string | null>(null);
  const [moveFolderTarget, setMoveFolderTarget] = useState<FolderNode | null>(null);
  const [moveFolderSearch, setMoveFolderSearch] = useState('');

  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const createInputRef = useRef<HTMLInputElement | null>(null);

  // Close context menu and inputs on window click, Escape, or close-all event
  useEffect(() => {
    const handleOutside = () => setContextMenu(null);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
        setRenamingPath(null);
        setRenameError(null);
        setDeleteConfirm(null);
        setCreatingFolder(null);
        setCreateFolderName('');
        setCreateFolderError(null);
      }
    };
    const handleCloseAll = (except?: string) => {
      if (except !== 'folder-context-menu' && except !== 'context-menu') {
        setContextMenu(null);
      }
    };

    window.addEventListener('click', handleOutside);
    window.addEventListener('keydown', handleKeyDown);
    const stopMenusClosed = onMenusClosed(handleCloseAll);

    const handleWindowDragEnd = () => {
      setDropTargetFolder(null);
    };
    window.addEventListener('dragend', handleWindowDragEnd);
    window.addEventListener('drop', handleWindowDragEnd);

    const handleMoveFolderDialogEvent = () => {
      if (selectedFolder) {
        const findFolder = (list: readonly FolderNode[]): FolderNode | null => {
          for (const f of list) {
            if (f.relPath === selectedFolder) return f;
            if (f.children) {
              const sub = findFolder(f.children);
              if (sub) return sub;
            }
          }
          return null;
        };
        const target = findFolder(folders);
        if (target) {
          setMoveFolderTarget(target);
          setMoveFolderSearch('');
        }
      }
    };
    window.addEventListener('wrriter:move-folder-dialog', handleMoveFolderDialogEvent);

    return () => {
      window.removeEventListener('click', handleOutside);
      window.removeEventListener('keydown', handleKeyDown);
      stopMenusClosed();
      window.removeEventListener('wrriter:move-folder-dialog', handleMoveFolderDialogEvent);
      window.removeEventListener('dragend', handleWindowDragEnd);
      window.removeEventListener('drop', handleWindowDragEnd);
    };
  }, [folders, selectedFolder]);

  const handleMoveFolderToDestination = async (folder: FolderNode, destRelPath: string) => {
    setContextMenu(null);
    setMoveFolderTarget(null);

    const normFolder = folder.relPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
    const normDest = destRelPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();

    // Prevent moving folder into itself or its own subfolder
    if (normDest === normFolder || normDest.startsWith(normFolder + '/')) {
      return;
    }

    const targetPath = destRelPath ? `${destRelPath}/${folder.name}` : folder.name;
    if (targetPath === folder.relPath) return;

    if (window.wrriter?.folder?.rename) {
      const res = await window.wrriter.folder.rename({
        oldPath: folder.relPath,
        newPath: targetPath
      });
      if (res.ok) {
        announceFolderMoved(folder.relPath, targetPath);
        if (selectedFolder === folder.relPath) {
          onSelectFolder(targetPath);
        }
        await onRefresh();
      } else {
        reportFailedMove(folder.relPath, res.error);
      }
    }
  };

  /** A move that did not happen is said, with its reason */
  const reportFailedMove = (movedPath: string, error: Parameters<typeof describeSaveError>[0]) => {
    const name = movedPath.slice(movedPath.lastIndexOf('/') + 1).replace(/\.md$/i, '');
    onNotice?.(`Could not move "${name}": ${describeSaveError(error)}.`);
  };

  // Focus rename input on rename start
  useEffect(() => {
    if (renamingPath && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [renamingPath]);

  // Focus create folder input on creation start
  useEffect(() => {
    if (creatingFolder && createInputRef.current) {
      createInputRef.current.focus();
    }
  }, [creatingFolder]);

  const toggleExpanded = (relPath: string) => {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(relPath)) {
        next.delete(relPath);
      } else {
        next.add(relPath);
      }
      return next;
    });
  };

  const handleStartRename = (folder: FolderNode) => {
    setContextMenu(null);
    cancelCreateFolder();
    setRenamingPath(folder.relPath);
    setRenameValue(folder.name);
    setRenameError(null);
  };

  // Rename, delete and show in File Explorer for the selected folder, from the command palette.
  // They run the same code as the right-click menu items.
  useEffect(() => {
    const findFolderNode = (list: readonly FolderNode[], relPath: string): FolderNode | null => {
      for (const f of list) {
        if (f.relPath === relPath) return f;
        const sub = f.children ? findFolderNode(f.children, relPath) : null;
        if (sub) return sub;
      }
      return null;
    };
    const target = (): FolderNode | null => (selectedFolder ? findFolderNode(folders, selectedFolder) : null);

    const onRename = () => {
      const f = target();
      if (f) handleStartRename(f);
    };
    const onDelete = () => {
      const f = target();
      if (f) setDeleteConfirm({ folder: f });
    };
    const onShow = () => {
      const f = target();
      if (f?.relPath && window.wrriter?.showItemInFolder) void window.wrriter.showItemInFolder(f.relPath);
    };
    window.addEventListener('wrriter:rename-folder', onRename);
    window.addEventListener('wrriter:delete-folder', onDelete);
    window.addEventListener('wrriter:show-folder-in-explorer', onShow);
    return () => {
      window.removeEventListener('wrriter:rename-folder', onRename);
      window.removeEventListener('wrriter:delete-folder', onDelete);
      window.removeEventListener('wrriter:show-folder-in-explorer', onShow);
    };
  }, [folders, selectedFolder]);

  // The counts in the tree leave out subfolders, so the delete question counts them afresh
  const [counted, setCounted] = useState<{ path: string; notes: number | undefined } | null>(null);
  const askedPath = deleteConfirm?.folder.relPath;
  useEffect(() => {
    if (!askedPath) return;
    let closed = false;
    void window.wrriter?.folder?.list?.().then((res: Result<readonly FolderNode[]>) => {
      if (!closed && res.ok) setCounted({ path: askedPath, notes: totalNotesOf(res.value, askedPath) });
    });
    return () => {
      closed = true;
      setCounted(null);
    };
  }, [askedPath]);

  const commitRename = async (folder: FolderNode) => {
    const trimmed = renameValue.trim();
    if (trimmed === folder.name) {
      setRenamingPath(null);
      setRenameError(null);
      return;
    }

    const validationErr = getFolderNameValidationError(trimmed);
    if (validationErr) {
      setRenameError(validationErr);
      return;
    }

    const parentDir = folder.parentPath;
    const newRelPath = parentDir ? `${parentDir}/${trimmed}` : trimmed;

    if (window.wrriter?.folder?.rename) {
      const res = await window.wrriter.folder.rename({
        oldPath: folder.relPath,
        newPath: newRelPath
      });
      if (res.ok) {
        announceFolderMoved(folder.relPath, newRelPath);
        setRenamingPath(null);
        setRenameError(null);
        await onRefresh();
        if (selectedFolder === folder.relPath) {
          onSelectFolder(newRelPath);
        }
      } else {
        setRenameError(res.error.kind === 'ruleViolation' ? res.error.rule : 'Failed to rename folder');
      }
    }
  };

  const startCreateFolder = (parentRelPath: string | null) => {
    setContextMenu(null);
    setRenamingPath(null);
    setRenameError(null);
    setCreatingFolder({ parentRelPath });
    setCreateFolderName('');
    setCreateFolderError(null);
    if (parentRelPath) {
      setExpandedPaths((prev) => new Set(prev).add(parentRelPath));
    }
  };

  const cancelCreateFolder = () => {
    setCreatingFolder(null);
    setCreateFolderName('');
    setCreateFolderError(null);
  };

  const commitCreateFolder = async () => {
    if (!creatingFolder) return;
    const trimmed = createFolderName.trim();
    if (!trimmed) {
      cancelCreateFolder();
      return;
    }

    const validationErr = getFolderNameValidationError(trimmed);
    if (validationErr) {
      setCreateFolderError(validationErr);
      return;
    }

    const parent = creatingFolder.parentRelPath;
    const folderPath = parent ? `${parent}/${trimmed}` : trimmed;

    if (window.wrriter?.folder?.create) {
      const res = await window.wrriter.folder.create({ path: folderPath });
      if (res.ok) {
        cancelCreateFolder();
        if (parent) {
          setExpandedPaths((prev) => new Set(prev).add(parent));
        }
        await onRefresh();
        onSelectFolder(folderPath);
      } else {
        setCreateFolderError(res.error.kind === 'ruleViolation' ? res.error.rule : 'Failed to create folder');
      }
    }
  };

  const handleDeleteFolderSubmit = async () => {
    if (!deleteConfirm) return;
    const folder = deleteConfirm.folder;

    if (window.wrriter?.folder?.delete) {
      const res = await window.wrriter.folder.delete({ path: folder.relPath });
      if (res.ok) {
        announceFolderDeleted(folder.relPath);
        setDeleteConfirm(null);
        setExpandedPaths((prev) => {
          const next = new Set(prev);
          next.delete(folder.relPath);
          return next;
        });
        await onRefresh();
        if (selectedFolder === folder.relPath) {
          onSelectFolder(null);
        }
      }
    }
  };

  const renderInlineCreateRow = (depth: number) => {
    return (
      <div
        key="__new_folder_input__"
        className="fr"
        style={{
          marginLeft: depth * 24,
          position: 'relative'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="fslot">
          <FolderClosedIcon />
        </div>
        <div style={{ flex: 1, minWidth: 0, position: 'relative' }}>
          <input
            ref={createInputRef}
            type="text"
            placeholder="Folder name"
            value={createFolderName}
            onChange={(e) => {
              setCreateFolderName(e.target.value);
              setCreateFolderError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void commitCreateFolder();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                cancelCreateFolder();
              }
            }}
            onBlur={() => void commitCreateFolder()}
            onClick={(e) => e.stopPropagation()}
            style={{
              width: '100%',
              height: 24,
              padding: '0 6px',
              fontSize: 'var(--fs-ui)',
              fontFamily: 'inherit',
              backgroundColor: 'var(--pop)',
              border: createFolderError ? '1px solid var(--dgr)' : '1px solid var(--accent)',
              borderRadius: 'var(--r-s)',
              color: 'var(--tx)',
              outline: 'none'
            }}
          />
          {createFolderError && (
            <div
              style={{
                position: 'absolute',
                top: '100%',
                left: 0,
                zIndex: 60,
                fontSize: 11,
                color: 'var(--dgr)',
                backgroundColor: 'var(--pop)',
                padding: '2px 6px',
                borderRadius: 'var(--r-s)',
                boxShadow: 'var(--shadow)',
                whiteSpace: 'nowrap'
              }}
            >
              {createFolderError}
            </div>
          )}
        </div>
      </div>
    );
  };

  const handleDropOnFolder = async (e: React.DragEvent, targetFolderRel: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDropTargetFolder(null);

    // 1. Internal folder drop -> folder.rename (move folder into target folder)
    const draggedFolderRel = e.dataTransfer.getData('application/x-wrriter-folder');
    if (draggedFolderRel) {
      if (draggedFolderRel === targetFolderRel) return;
      if (targetFolderRel && targetFolderRel.startsWith(draggedFolderRel + '/')) return;

      const folderBaseName = draggedFolderRel.includes('/')
        ? draggedFolderRel.slice(draggedFolderRel.lastIndexOf('/') + 1)
        : draggedFolderRel;
      const newRelPath = targetFolderRel ? `${targetFolderRel}/${folderBaseName}` : folderBaseName;

      if (newRelPath !== draggedFolderRel && window.wrriter?.folder?.rename) {
        const moveRes = await window.wrriter.folder.rename({ oldPath: draggedFolderRel, newPath: newRelPath });
        if (moveRes?.ok) announceFolderMoved(draggedFolderRel, newRelPath);
        else if (moveRes) reportFailedMove(draggedFolderRel, moveRes.error);
        await onRefresh();
      }
      return;
    }

    // 2. Internal note drop -> note.move (move note into target folder)
    const noteDataStr = e.dataTransfer.getData('application/x-wrriter-note');
    if (noteDataStr) {
      try {
        const noteData = JSON.parse(noteDataStr);
        const noteOldPath = noteData.path as string;
        if (noteOldPath) {
          const noteFileName = noteOldPath.includes('/')
            ? noteOldPath.slice(noteOldPath.lastIndexOf('/') + 1)
            : noteOldPath;
          const noteNewPath = targetFolderRel ? `${targetFolderRel}/${noteFileName}` : noteFileName;

          if (noteNewPath !== noteOldPath && window.wrriter?.note?.move) {
            const moveRes = await window.wrriter.note.move({ oldPath: noteOldPath, newPath: noteNewPath });
            if (moveRes?.ok) {
              const finalPath: string = moveRes.value?.path ?? noteNewPath;
              announceNoteMoved(noteOldPath, finalPath);
              const numbered = numberedNameNotice(noteNewPath, finalPath);
              if (numbered) onNotice?.(numbered);
            } else if (moveRes) {
              reportFailedMove(noteOldPath, moveRes.error);
            }
            await onRefresh();
          }
        }
      } catch {
        // Ignore invalid note data
      }
      return;
    }

    // 3. External files/folders from File Explorer
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length > 0) {
      const sourcePaths: string[] = [];
      for (const file of files) {
        const sourcePath = window.wrriter?.getPathForFile
          ? window.wrriter.getPathForFile(file)
          : (file as File & { path?: string }).path || '';
        if (sourcePath) sourcePaths.push(sourcePath);
      }
      if (sourcePaths.length > 0) {
        if (window.wrriter?.import?.start) {
          await window.wrriter.import.start({
            targetFolder: targetFolderRel,
            paths: sourcePaths
          });
        } else if (window.wrriter?.attachment?.importDroppedPath) {
          for (const sp of sourcePaths) {
            await window.wrriter.attachment.importDroppedPath({
              targetFolder: targetFolderRel,
              sourcePath: sp
            });
          }
        }
        await onRefresh();
      }
    }
  };

  const renderFolderItem = (folder: FolderNode, depth: number = 0) => {
    const isSelected = selectedFolder === folder.relPath;
    const hasChildren = Boolean(folder.children && folder.children.length > 0);
    const isCreatingHere = creatingFolder?.parentRelPath === folder.relPath;
    const isExpanded = (hasChildren || isCreatingHere) && expandedPaths.has(folder.relPath);
    const isRenaming = renamingPath === folder.relPath;

    const isDropTarget = dropTargetFolder === folder.relPath;

    return (
      <React.Fragment key={folder.relPath}>
        <div
          className={`fr ${isSelected ? 'sel' : ''} ${isExpanded ? 'open' : ''}`}
          draggable={!isRenaming}
          onDragStart={(e) => {
            e.dataTransfer.setData('application/x-wrriter-folder', folder.relPath);
            e.dataTransfer.setData('text/plain', folder.name);
          }}
          onDragOver={(e) => {
            if (
              e.dataTransfer.types.includes('application/x-wrriter-folder') ||
              e.dataTransfer.types.includes('application/x-wrriter-note') ||
              e.dataTransfer.types.includes('Files')
            ) {
              e.preventDefault();
              setDropTargetFolder(folder.relPath);
            }
          }}
          onDragLeave={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node)) {
              return;
            }
            setDropTargetFolder((curr) => (curr === folder.relPath ? null : curr));
          }}
          onDrop={(e) => handleDropOnFolder(e, folder.relPath)}
          style={{
            marginLeft: depth * 24,
            cursor: 'pointer',
            position: 'relative',
            outline: isDropTarget ? '1px dashed var(--accent)' : undefined,
            backgroundColor: isDropTarget ? 'color-mix(in srgb, var(--accent) 15%, transparent)' : undefined
          }}
          onClick={() => onSelectFolder(folder.relPath)}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setContextMenu({ x: e.clientX, y: e.clientY, folder });
          }}
          onKeyDown={(e) => {
            if (e.key === 'F2') {
              e.preventDefault();
              handleStartRename(folder);
            }
          }}
          tabIndex={0}
        >
          {/* Folder Icon Toggle */}
          {hasChildren || isCreatingHere ? (
            <button
              type="button"
              className="ftg fslot"
              aria-expanded={isExpanded}
              aria-label={isExpanded ? 'Collapse folder' : 'Expand folder'}
              onClick={(e) => {
                e.stopPropagation();
                toggleExpanded(folder.relPath);
              }}
              style={{ background: 'none', border: 'none', padding: 0 }}
            >
              <FolderClosedIcon />
              <FolderOpenIcon />
              <ChevronRightIcon className="ic cv" />
            </button>
          ) : (
            <div className="fslot">
              <FolderClosedIcon />
            </div>
          )}

          {/* Folder Name or Inline Rename */}
          {isRenaming ? (
            <div style={{ flex: 1, minWidth: 0, position: 'relative' }}>
              <input
                ref={renameInputRef}
                type="text"
                value={renameValue}
                onChange={(e) => {
                  setRenameValue(e.target.value);
                  setRenameError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void commitRename(folder);
                  if (e.key === 'Escape') {
                    setRenamingPath(null);
                    setRenameError(null);
                  }
                }}
                onBlur={() => void commitRename(folder)}
                onClick={(e) => e.stopPropagation()}
                style={{
                  width: '100%',
                  height: 24,
                  padding: '0 6px',
                  fontSize: 'var(--fs-ui)',
                  fontFamily: 'inherit',
                  backgroundColor: 'var(--pop)',
                  border: renameError ? '1px solid var(--dgr)' : '1px solid var(--accent)',
                  borderRadius: 'var(--r-s)',
                  color: 'var(--tx)',
                  outline: 'none'
                }}
              />
              {renameError && (
                <div
                  style={{
                    position: 'absolute',
                    top: '100%',
                    left: 0,
                    zIndex: 60,
                    fontSize: 11,
                    color: 'var(--dgr)',
                    backgroundColor: 'var(--pop)',
                    padding: '2px 6px',
                    borderRadius: 'var(--r-s)',
                    boxShadow: 'var(--shadow)',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {renameError}
                </div>
              )}
            </div>
          ) : (
            <span className="nm">{folder.name}</span>
          )}

          {/* Note Count */}
          <span className="ct">{folder.noteCount}</span>
        </div>

        {/* Subfolders or inline creation row */}
        {(hasChildren || isCreatingHere) && isExpanded && (
          <div className="ftree-children">
            {isCreatingHere && renderInlineCreateRow(depth + 1)}
            {hasChildren && folder.children.map((child) => renderFolderItem(child as FolderNode, depth + 1))}
          </div>
        )}
      </React.Fragment>
    );
  };

  return (
    <>
      {/* FOLDERS Header with hover + button */}
      <div className="lbl lbl-header">
        <span>FOLDERS</span>
        <button
          type="button"
          className="lbl-btn"
          title="New folder"
          aria-label="New folder"
          onClick={(e) => {
            e.stopPropagation();
            startCreateFolder(null);
          }}
        >
          <PlusIcon />
        </button>
      </div>

      <div
        className="tree"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          display: 'flex',
          flexDirection: 'column'
        }}
        onDragOver={(e) => {
          if (
            e.dataTransfer.types.includes('application/x-wrriter-folder') ||
            e.dataTransfer.types.includes('application/x-wrriter-note') ||
            e.dataTransfer.types.includes('Files')
          ) {
            e.preventDefault();
            if (e.target === e.currentTarget) {
              setDropTargetFolder(null);
            }
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) {
            setDropTargetFolder(null);
          }
        }}
        onDrop={(e) => handleDropOnFolder(e, '')}
        onContextMenu={(e) => {
          // Right-clicking empty space in tree opens root context menu
          e.preventDefault();
          setContextMenu({ x: e.clientX, y: e.clientY, folder: null });
        }}
      >
        {/* 1. All Notes root item */}
        <div
          className={`fr ${selectedFolder === null ? 'sel' : ''}`}
          style={{
            cursor: 'pointer',
            outline: dropTargetFolder === '' ? '1px dashed var(--accent)' : undefined,
            backgroundColor: dropTargetFolder === '' ? 'color-mix(in srgb, var(--accent) 15%, transparent)' : undefined
          }}
          onDragOver={(e) => {
            if (
              e.dataTransfer.types.includes('application/x-wrriter-folder') ||
              e.dataTransfer.types.includes('application/x-wrriter-note') ||
              e.dataTransfer.types.includes('Files')
            ) {
              e.preventDefault();
              setDropTargetFolder('');
            }
          }}
          onDragLeave={(e) => {
            if (e.currentTarget.contains(e.relatedTarget as Node)) {
              return;
            }
            setDropTargetFolder((curr) => (curr === '' ? null : curr));
          }}
          onDrop={(e) => handleDropOnFolder(e, '')}
          onClick={() => onSelectFolder(null)}
          tabIndex={0}
        >
          <div className="fslot">
            <FolderClosedIcon />
          </div>
          <span className="nm">Notes</span>
          <span className="ct">{totalVaultNotesCount}</span>
        </div>

        {/* Root-level inline folder creation row */}
        {creatingFolder?.parentRelPath === null && renderInlineCreateRow(0)}

        {/* 2. Folders hierarchy */}
        {folders.map((folder) => renderFolderItem(folder, 0))}

        {/* Context Menu */}
        {contextMenu && (() => {
          const eligibleDestinations = contextMenu.folder
            ? getEligibleFolderDestinations(folders, contextMenu.folder)
            : [];
          const moveFolderSubmenuItems: ContextMenuItem[] = [];

          if (contextMenu.folder && contextMenu.folder.parentPath !== '') {
            moveFolderSubmenuItems.push({
              id: 'move-folder-root',
              label: 'Notes (Root)',
              icon: <FolderClosedIcon style={{ width: 14, height: 14 }} />,
              onClick: () => void handleMoveFolderToDestination(contextMenu.folder!, '')
            });
          }

          for (const dest of eligibleDestinations) {
            moveFolderSubmenuItems.push({
              id: `move-dest-${dest.relPath}`,
              label: dest.relPath.includes('/') ? dest.relPath : dest.name,
              icon: <FolderClosedIcon style={{ width: 14, height: 14 }} />,
              onClick: () => void handleMoveFolderToDestination(contextMenu.folder!, dest.relPath)
            });
          }

          if (moveFolderSubmenuItems.length === 0) {
            moveFolderSubmenuItems.push({
              id: 'no-dest-available',
              label: 'No other destinations',
              icon: <FolderClosedIcon />,
              isDisabled: true
            });
          } else {
            moveFolderSubmenuItems.push({ id: 'div-choose', label: '', isDivider: true });
            moveFolderSubmenuItems.push({
              id: 'choose-destination-dialog',
              label: 'Choose destination...',
              icon: <FolderOpenIcon />,
              onClick: () => {
                setMoveFolderTarget(contextMenu.folder);
                setMoveFolderSearch('');
              }
            });
          }

          return (
            <ContextMenu
              isOpen={true}
              menuId="folder-context-menu"
              x={contextMenu.x}
              y={contextMenu.y}
              onClose={() => setContextMenu(null)}
              items={[
                {
                  id: 'new-folder',
                  label: 'New folder',
                  icon: <FolderAddIcon />,
                  onClick: () => {
                    const parentPath = contextMenu.folder?.relPath ?? null;
                    startCreateFolder(parentPath);
                  }
                },
                {
                  id: 'import-notes',
                  label: 'Import notes...',
                  icon: <ImportIcon />,
                  onClick: () => {
                    const targetPath = contextMenu.folder?.relPath ?? null;
                    onImportNotes?.(targetPath);
                  }
                },
                ...(contextMenu.folder
                  ? [
                      {
                        id: 'rename',
                        label: 'Rename',
                        icon: <RenameIcon />,
                        shortcut: 'F2',
                        onClick: () => handleStartRename(contextMenu.folder!)
                      },
                      {
                        id: 'move-folder',
                        label: 'Move folder',
                        icon: <MoveToFolderIcon style={{ width: 14, height: 14 }} />,
                        children: moveFolderSubmenuItems
                      },
                      {
                        id: 'explorer',
                        label: 'Show in File Explorer',
                        icon: <ShowInExplorerIcon />,
                        onClick: () => {
                          if (contextMenu.folder?.relPath && window.wrriter?.showItemInFolder) {
                            void window.wrriter.showItemInFolder(contextMenu.folder.relPath);
                          }
                        }
                      },
                      { id: 'div-1', label: '', isDivider: true },
                      {
                        id: 'delete',
                        label: 'Delete folder',
                        icon: <TrashTileIcon />,
                        isDanger: true,
                        onClick: () => {
                          setDeleteConfirm({ folder: contextMenu.folder! });
                        }
                      }
                    ]
                  : [])
              ]}
            />
          );
        })()}

        {/* Confirmation Dialog for Delete Folder */}
        {deleteConfirm && (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              backgroundColor: 'rgba(0,0,0,0.45)',
              zIndex: 200,
              display: 'grid',
              placeItems: 'center'
            }}
            onClick={() => setDeleteConfirm(null)}
          >
            <div
              style={{
                width: 380,
                backgroundColor: 'var(--pop)',
                borderRadius: 'var(--r-l)',
                boxShadow: 'var(--shadow)',
                border: '1px solid var(--line)',
                padding: 24,
                animation: 'lin var(--t-fast) var(--ease-arrive) both'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <h3 style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700, color: 'var(--tx)' }}>
                Delete folder
              </h3>
              <p style={{ margin: '0 0 20px', fontSize: 'var(--fs-ui)', color: 'var(--tx2)', lineHeight: 1.4 }}>
                {deleteFolderQuestion(
                  deleteConfirm.folder.name,
                  counted?.path === deleteConfirm.folder.relPath ? counted.notes : undefined
                )}
              </p>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button
                  type="button"
                  className="fb"
                  onClick={() => setDeleteConfirm(null)}
                  style={{
                    height: 32,
                    padding: '0 16px',
                    borderRadius: 8,
                    border: '1px solid var(--div)',
                    background: 'none',
                    color: 'var(--tx)',
                    cursor: 'pointer'
                  }}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteFolderSubmit()}
                  style={{
                    height: 32,
                    padding: '0 16px',
                    borderRadius: 8,
                    border: 'none',
                    backgroundColor: 'var(--dgr)',
                    color: '#fff',
                    cursor: 'pointer',
                    fontWeight: 600
                  }}
                >
                  Delete
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Modal Dialog for Move Folder without dragging */}
        {moveFolderTarget && (() => {
          const destinations = getEligibleFolderDestinations(folders, moveFolderTarget);
          const filterLower = moveFolderSearch.trim().toLowerCase();
          const filtered = destinations.filter(
            (d) =>
              !filterLower ||
              d.name.toLowerCase().includes(filterLower) ||
              d.relPath.toLowerCase().includes(filterLower)
          );
          const showRoot =
            moveFolderTarget.parentPath !== '' && (!filterLower || 'notes root'.includes(filterLower));

          return (
            <Dialog
              isOpen={true}
              onClose={() => setMoveFolderTarget(null)}
              title={`Move folder "${moveFolderTarget.name}"`}
              width={420}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' }}>
                <input
                  autoFocus
                  type="text"
                  className="find-input"
                  style={{
                    width: '100%',
                    height: 'var(--wc-d)',
                    padding: '0 var(--s-2)',
                    borderRadius: 'var(--r-s)',
                    border: '1px solid var(--line)',
                    background: 'var(--bg)',
                    color: 'var(--tx)'
                  }}
                  placeholder="Filter destination folders..."
                  value={moveFolderSearch}
                  onChange={(e) => setMoveFolderSearch(e.target.value)}
                />

                <div
                  style={{
                    maxHeight: 240,
                    overflowY: 'auto',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                    border: '1px solid var(--div)',
                    borderRadius: 'var(--r-s)',
                    padding: 4
                  }}
                >
                  {showRoot && (
                    <button
                      type="button"
                      className="fr"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '6px 10px',
                        borderRadius: 'var(--r-s)',
                        border: 'none',
                        background: 'none',
                        color: 'var(--tx)',
                        cursor: 'pointer',
                        textAlign: 'left',
                        width: '100%'
                      }}
                      onClick={() => void handleMoveFolderToDestination(moveFolderTarget, '')}
                    >
                      <FolderClosedIcon style={{ width: 14, height: 14, flexShrink: 0 }} />
                      <span style={{ fontWeight: 600 }}>Notes (Root)</span>
                    </button>
                  )}

                  {filtered.map((dest) => (
                    <button
                      key={dest.relPath}
                      type="button"
                      className="fr"
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '6px 10px',
                        borderRadius: 'var(--r-s)',
                        border: 'none',
                        background: 'none',
                        color: 'var(--tx)',
                        cursor: 'pointer',
                        textAlign: 'left',
                        width: '100%'
                      }}
                      onClick={() => void handleMoveFolderToDestination(moveFolderTarget, dest.relPath)}
                    >
                      <FolderClosedIcon style={{ width: 14, height: 14, flexShrink: 0 }} />
                      <span>{dest.relPath}</span>
                    </button>
                  ))}

                  {!showRoot && filtered.length === 0 && (
                    <div
                      style={{
                        padding: '12px 8px',
                        color: 'var(--tx3)',
                        fontSize: 'var(--fs-caption)',
                        textAlign: 'center'
                      }}
                    >
                      No eligible destination folders found
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
                  <button
                    type="button"
                    className="fb"
                    onClick={() => setMoveFolderTarget(null)}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            </Dialog>
          );
        })()}
      </div>
    </>
  );
};
