import React, { useState, useEffect, useMemo, useRef } from 'react';
import { onMenusClosed } from './menu/menu-manager';
import type { IndexTagCount } from '../../shared/ipc/contracts';
import {
  buildTagTree,
  isValidTag,
  cleanTag,
  normalizeTag,
  type TagNode
} from '../../shared/domain/tags';
import { isUnderTag } from '../../shared/domain/inline-tags';
import { ChevronRightIcon, HashIcon, MoreDotsIcon, PlusIcon, RenameIcon, MergeIcon, TrashTileIcon } from './icons';
import { ContextMenu } from './menu/ContextMenu';
import { Dialog } from './Dialog';
import { tagActionQuestion, tagActionStartedNotice } from './tag-actions';

export interface TagTreeProps {
  tagsWithCounts: readonly IndexTagCount[];
  selectedTag: string | null;
  onSelectTag: (tag: string | null) => void;
  onRefresh: () => Promise<void>;
  onNotice?: (message: string) => void;
  /** The note that is open, which a new tag is added to */
  openNote?: { path: string; title: string } | null;
  /** Only the menu and the dialogs: the list itself is not on screen */
  hidden?: boolean;
}

interface ContextMenuState {
  x: number;
  y: number;
  node: TagNode;
}

interface TagActionModalState {
  type: 'rename' | 'merge' | 'delete';
  node: TagNode;
  targetTag: string;
  isExecuting: boolean;
  error: string | null;
  /** How many notes carry the tag, each counted once; null until the index has answered */
  noteCount: number | null;
}

export const TagTree: React.FC<TagTreeProps> = ({
  tagsWithCounts,
  selectedTag,
  onSelectTag,
  onRefresh,
  onNotice,
  openNote = null,
  hidden = false
}) => {
  const [expandedTags, setExpandedTags] = useState<Set<string>>(new Set());
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [actionModal, setActionModal] = useState<TagActionModalState | null>(null);
  const [newTag, setNewTag] = useState<{ value: string; error: string | null } | null>(null);
  const [dropTag, setDropTag] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Build hierarchical tag tree
  const tree = useMemo(() => {
    return buildTagTree(tagsWithCounts);
  }, [tagsWithCounts]);

  // Expand parent nodes on initial tree build or load
  useEffect(() => {
    if (selectedTag) {
      const norm = normalizeTag(selectedTag);
      const segments = norm.split('/');
      if (segments.length > 1) {
        setExpandedTags((prev) => {
          const next = new Set(prev);
          let acc = '';
          for (let i = 0; i < segments.length - 1; i++) {
            acc = acc ? `${acc}/${segments[i]}` : segments[i]!;
            next.add(acc);
          }
          return next;
        });
      }
    }
  }, [selectedTag]);

  // Focus modal input on open
  useEffect(() => {
    if (actionModal && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [actionModal?.type]);

  // Close context menu on outside click or Escape
  useEffect(() => {
    const handleOutside = () => setContextMenu(null);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setContextMenu(null);
        if (!actionModal?.isExecuting) {
          setActionModal(null);
        }
      }
    };
    // Opening this menu closes all the others, and must not close itself
    const handleCloseAll = (except?: string) => {
      if (except !== 'tag-context-menu') setContextMenu(null);
    };

    window.addEventListener('click', handleOutside);
    window.addEventListener('keydown', handleKeyDown);
    const stopMenusClosed = onMenusClosed(handleCloseAll);
    return () => {
      window.removeEventListener('click', handleOutside);
      window.removeEventListener('keydown', handleKeyDown);
      stopMenusClosed();
    };
  }, [actionModal]);

  const toggleExpanded = (normalizedTag: string) => {
    setExpandedTags((prev) => {
      const next = new Set(prev);
      if (next.has(normalizedTag)) {
        next.delete(normalizedTag);
      } else {
        next.add(normalizedTag);
      }
      return next;
    });
  };

  // The exact number of notes, each counted once, from the index. The tree only has a count per tag,
  // and adding them counts a note with a tag and a child of it twice.
  const loadNoteCount = (tag: string) => {
    void window.wrriter?.tag?.countNotes?.({ tag })?.then((res) => {
      if (!res?.ok) return;
      setActionModal((prev) => (prev && prev.node.tag === tag ? { ...prev, noteCount: res.value.count } : prev));
    });
  };

  const handleStartRename = (node: TagNode) => {
    setContextMenu(null);
    setActionModal({
      type: 'rename',
      node,
      targetTag: node.tag,
      isExecuting: false,
      error: null,
      noteCount: null
    });
    loadNoteCount(node.tag);
  };

  const handleStartMerge = (node: TagNode) => {
    setContextMenu(null);
    setActionModal({
      type: 'merge',
      node,
      targetTag: '',
      isExecuting: false,
      error: null,
      noteCount: null
    });
    loadNoteCount(node.tag);
  };

  const handleStartDelete = (node: TagNode) => {
    setContextMenu(null);
    setActionModal({ type: 'delete', node, targetTag: '', isExecuting: false, error: null, noteCount: null });
    loadNoteCount(node.tag);
  };

  // Open notes are saved first, so a change to the files works on what has been typed
  const saveOpenNotes = async () => {
    const pending: Promise<boolean>[] = [];
    window.dispatchEvent(new CustomEvent('wrriter:flush-note', { detail: { pending } }));
    await Promise.all(pending);
  };

  const addToNote = async (path: string, tag: string) => {
    await saveOpenNotes();
    const res = await window.wrriter?.tag?.addToNote?.({ path, tag });
    if (res && !res.ok) {
      onNotice?.(res.error.kind === 'validation' ? res.error.reason : 'The tag could not be added');
      return;
    }
    await onRefresh();
  };

  const handleCreateTag = async () => {
    if (!newTag || !openNote) return;
    const tag = cleanTag(newTag.value);
    if (!isValidTag(tag)) {
      setNewTag({ value: newTag.value, error: 'Invalid tag. Use letters, numbers, hyphens, underscores and slashes.' });
      return;
    }
    setNewTag(null);
    await addToNote(openNote.path, tag);
  };

  const handleDrop = (e: React.DragEvent, tag: string) => {
    e.preventDefault();
    setDropTag(null);
    try {
      const data: unknown = JSON.parse(e.dataTransfer.getData('application/x-wrriter-note'));
      if (data && typeof data === 'object' && 'path' in data && typeof data.path === 'string') {
        void addToNote(data.path, tag);
      }
    } catch {
      // Something else was dropped here
    }
  };

  // Rename and merge for the selected tag, from the command palette (the same as the right-click menu)
  useEffect(() => {
    const findTagNode = (list: readonly TagNode[], tag: string): TagNode | null => {
      for (const n of list) {
        if (n.normalizedTag === tag) return n;
        const sub = findTagNode(n.children, tag);
        if (sub) return sub;
      }
      return null;
    };
    // The tag named by the event (the menu on a note), or else the chosen one (the command palette)
    const target = (event: Event): TagNode | null => {
      const named = (event as CustomEvent<{ tag?: string } | null>).detail?.tag;
      const tag = named ?? selectedTag;
      if (!tag) return null;
      const found = findTagNode(tree, normalizeTag(tag));
      // A tag just typed may not be in the list yet
      return (
        found ?? { name: tag, tag, normalizedTag: normalizeTag(tag), count: 0, totalCount: 0, children: [] }
      );
    };

    const onRename = (event: Event) => {
      const node = target(event);
      if (node) handleStartRename(node);
    };
    const onMerge = (event: Event) => {
      const node = target(event);
      if (node) handleStartMerge(node);
    };
    window.addEventListener('wrriter:rename-tag', onRename);
    window.addEventListener('wrriter:merge-tag', onMerge);
    return () => {
      window.removeEventListener('wrriter:rename-tag', onRename);
      window.removeEventListener('wrriter:merge-tag', onMerge);
    };
  }, [tree, selectedTag]);

  const handleExecuteAction = async () => {
    if (!actionModal || actionModal.isExecuting) return;

    if (actionModal.type === 'delete') {
      const tag = actionModal.node.tag;
      setActionModal({ ...actionModal, isExecuting: true, error: null });
      await saveOpenNotes();
      const res = await window.wrriter?.tag?.delete?.({ tag });
      if (res && !res.ok) {
        setActionModal((prev) => (prev ? { ...prev, isExecuting: false, error: 'The tag could not be removed' } : null));
        return;
      }
      if (res?.ok) onNotice?.(tagActionStartedNotice('delete', tag, res.value.affectedCount));
      if (selectedTag && isUnderTag(selectedTag, tag)) onSelectTag(null);
      setActionModal(null);
      await onRefresh();
      return;
    }

    const trimmed = cleanTag(actionModal.targetTag);
    if (!trimmed) {
      setActionModal((prev) => prev ? { ...prev, error: 'Tag name cannot be empty' } : null);
      return;
    }

    if (!isValidTag(trimmed)) {
      setActionModal((prev) =>
        prev
          ? {
              ...prev,
              error: 'Invalid tag. Use letters, numbers, hyphens, underscores and slashes.'
            }
          : null
      );
      return;
    }

    const isSame = normalizeTag(trimmed) === normalizeTag(actionModal.node.tag);
    if (isSame) {
      setActionModal((prev) =>
        prev ? { ...prev, error: 'Target tag cannot be identical to current tag.' } : null
      );
      return;
    }

    setActionModal((prev) => prev ? { ...prev, isExecuting: true, error: null } : null);

    try {
      if (window.wrriter?.tag?.rename) {
        await saveOpenNotes();
        const res = await window.wrriter.tag.rename({
          oldTag: actionModal.node.tag,
          newTag: trimmed
        });

        if (res.ok) {
          // The job runs in the background, so this says it has started. Progress shows in the pill
          // and the finish notice follows.
          onNotice?.(tagActionStartedNotice(actionModal.type, actionModal.node.tag, res.value.affectedCount));

          // If current selection was renamed, update selection
          if (selectedTag && normalizeTag(selectedTag) === normalizeTag(actionModal.node.tag)) {
            onSelectTag(trimmed);
          }

          setActionModal(null);
          await onRefresh();
        } else {
          setActionModal((prev) =>
            prev ? { ...prev, isExecuting: false, error: 'Failed to execute tag job' } : null
          );
        }
      }
    } catch {
      setActionModal((prev) =>
        prev ? { ...prev, isExecuting: false, error: 'An unexpected error occurred' } : null
      );
    }
  };

  // Room for the arrow is left only when some tag has tags inside it
  const anyNested = tree.some((node) => node.children.length > 0);

  const renderTagItem = (node: TagNode, depth = 0) => {
    const hasChildren = node.children.length > 0;
    const isExpanded = expandedTags.has(node.normalizedTag);
    const isSelected = selectedTag !== null && normalizeTag(selectedTag) === node.normalizedTag;
    // The different notes under the tag, children included, whether or not it has notes of its own
    // (it is what clicking the tag lists)
    const displayCount = node.totalCount;

    return (
      <React.Fragment key={node.normalizedTag}>
        <div
          className={`fr tag-row ${isSelected ? 'sel' : ''} ${isExpanded ? 'open' : ''} ${dropTag === node.tag ? 'drop' : ''}`}
          style={{
            marginLeft: depth * 24,
            cursor: 'pointer',
            position: 'relative'
          }}
          onClick={() => onSelectTag(node.tag)}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('application/x-wrriter-note')) return;
            e.preventDefault();
            setDropTag(node.tag);
          }}
          onDragLeave={() => setDropTag((tag) => (tag === node.tag ? null : tag))}
          onDrop={(e) => handleDrop(e, node.tag)}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            setContextMenu({ x: e.clientX, y: e.clientY, node });
          }}
          tabIndex={0}
        >
          {/* Chevron slot */}
          {hasChildren ? (
            <button
              type="button"
              className="ftg fslot"
              aria-expanded={isExpanded}
              aria-label={isExpanded ? 'Collapse tag' : 'Expand tag'}
              onClick={(e) => {
                e.stopPropagation();
                toggleExpanded(node.normalizedTag);
              }}
              style={{ background: 'none', border: 'none', padding: 0 }}
            >
              <ChevronRightIcon className="ic cv" />
            </button>
          ) : (
            anyNested && <div className="fslot" />
          )}

          {/* Tag Name */}
          <HashIcon />
          <span className="nm">{node.name}</span>

          {/* Count */}
          <span className="ct">{displayCount}</span>

          <button
            type="button"
            className="tag-more"
            title="Rename, merge or delete"
            aria-label={`Options for #${node.tag}`}
            onClick={(e) => {
              e.stopPropagation();
              setContextMenu({ x: e.clientX, y: e.clientY, node });
            }}
          >
            <MoreDotsIcon />
          </button>
        </div>

        {/* Child tags */}
        {hasChildren && isExpanded && (
          <div>
            {node.children.map((child) => renderTagItem(child, depth + 1))}
          </div>
        )}
      </React.Fragment>
    );
  };

  return (
    <>
      {/* TAGS Header */}
      {!hidden && (
      <div className="lbl lbl-header">
        <span>TAGS</span>
        <button
          type="button"
          className="tag-new"
          title="New tag"
          aria-label="New tag"
          onClick={() => {
            if (openNote) setNewTag({ value: '', error: null });
            else onNotice?.('Open a note first: a new tag is added to it');
          }}
        >
          <PlusIcon />
        </button>
      </div>
      )}

      {!hidden && (
      <div
        className="tree"
        style={{
          flex: 1,
          minHeight: 0,
          overflowY: 'auto',
          paddingBottom: 'var(--s-4)',
          userSelect: 'none'
        }}
      >
        {tree.length === 0 ? (
          <div
            style={{
              padding: 'var(--s-4) var(--s-3)',
              fontSize: 'var(--fs-ui)',
              color: 'var(--tx-sub)',
              textAlign: 'center'
            }}
          >
            No tags in vault
          </div>
        ) : (
          tree.map((node) => renderTagItem(node, 0))
        )}
      </div>
      )}

      {newTag && openNote && (
        <Dialog isOpen={true} title="New tag" width={360} onClose={() => setNewTag(null)}>
          <p style={{ margin: '0 0 var(--s-3) 0', fontSize: 'var(--fs-ui)', color: 'var(--tx2)' }}>
            It will be added to “{openNote.title}”, the open note.
          </p>
          <input
            autoFocus
            type="text"
            className="tag-adder-input"
            style={{ width: '100%' }}
            placeholder="Tag name"
            aria-label="New tag name"
            value={newTag.value}
            onChange={(e) => setNewTag({ value: e.target.value, error: null })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleCreateTag();
            }}
          />
          {newTag.error && <div className="tag-problem">{newTag.error}</div>}
          <div style={{ display: 'flex', gap: 'var(--s-2)', justifyContent: 'flex-end', marginTop: 'var(--s-4)' }}>
            <button type="button" className="btn" onClick={() => setNewTag(null)}>
              Cancel
            </button>
            <button type="button" className="btn btn-primary" onClick={() => void handleCreateTag()}>
              Add
            </button>
          </div>
        </Dialog>
      )}

      {/* Context Menu on Right Click */}
      {contextMenu && (
        <ContextMenu
          menuId="tag-context-menu"
          isOpen={true}
          x={contextMenu.x}
          y={contextMenu.y}
          items={[
            {
              id: 'rename-tag',
              label: 'Rename tag',
              icon: <RenameIcon />,
              onClick: () => handleStartRename(contextMenu.node)
            },
            {
              id: 'merge-tag',
              label: 'Merge tag into...',
              icon: <MergeIcon />,
              onClick: () => handleStartMerge(contextMenu.node)
            },
            {
              id: 'delete-tag',
              label: 'Delete tag…',
              icon: <TrashTileIcon />,
              isDanger: true,
              onClick: () => handleStartDelete(contextMenu.node)
            }
          ]}
          onClose={() => setContextMenu(null)}
        />
      )}

      {/* Confirmation & Rename/Merge Modal */}
      {actionModal && (
        <Dialog
          isOpen={true}
          title={{ rename: 'Rename Tag', merge: 'Merge Tag', delete: 'Delete Tag' }[actionModal.type]}
          onClose={() => {
            if (!actionModal.isExecuting) setActionModal(null);
          }}
        >
          {actionModal.isExecuting ? (
            <div style={{ padding: 'var(--s-3) 0', textAlign: 'center' }}>
              <div style={{ fontSize: 'var(--fs-base)', color: 'var(--tx)', marginBottom: 'var(--s-2)' }}>
                {{ rename: 'Renaming', merge: 'Merging', delete: 'Removing' }[actionModal.type]} tag #{actionModal.node.tag}...
              </div>
              <div style={{ fontSize: 'var(--fs-ui)', color: 'var(--tx-sub)' }}>
                Starting the update. It runs in the background, so you can keep working.
              </div>
            </div>
          ) : (
            <div>
              <p style={{ margin: '0 0 var(--s-3) 0', fontSize: 'var(--fs-ui)', color: 'var(--tx-dim)' }}>
                {tagActionQuestion(actionModal.type, actionModal.node.tag, actionModal.noteCount)}
              </p>

              {actionModal.type !== 'delete' && (
              <>
              <label
                style={{
                  display: 'block',
                  fontSize: 'var(--fs-ui)',
                  fontWeight: 'var(--fw-bold)',
                  color: 'var(--tx)',
                  marginBottom: 'var(--s-1)'
                }}
              >
                {actionModal.type === 'rename' ? 'New tag name' : 'Target tag name'}
              </label>

              <input
                ref={inputRef}
                type="text"
                value={actionModal.targetTag}
                onChange={(e) =>
                  setActionModal((prev) =>
                    prev ? { ...prev, targetTag: e.target.value, error: null } : null
                  )
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleExecuteAction();
                }}
                placeholder={actionModal.type === 'rename' ? 'e.g. Work/V2' : 'e.g. ExistingTag'}
                style={{
                  width: '100%',
                  height: 32,
                  padding: '0 var(--s-2)',
                  fontSize: 'var(--fs-ui)',
                  fontFamily: 'inherit',
                  backgroundColor: 'var(--bg)',
                  border: actionModal.error ? '1px solid var(--dgr)' : '1px solid var(--b)',
                  borderRadius: 'var(--r-s)',
                  color: 'var(--tx)',
                  outline: 'none',
                  boxSizing: 'border-box'
                }}
              />
              </>
              )}

              {actionModal.error && (
                <div
                  style={{
                    color: 'var(--dgr)',
                    fontSize: 'var(--fs-ui)',
                    marginTop: 'var(--s-1)'
                  }}
                >
                  {actionModal.error}
                </div>
              )}

              <div style={{ display: 'flex', gap: 'var(--s-2)', justifyContent: 'flex-end', marginTop: 'var(--s-4)' }}>
                <button
                  type="button"
                  className="btn"
                  onClick={() => setActionModal(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void handleExecuteAction()}
                  style={{
                    backgroundColor: 'var(--accent)',
                    color: 'var(--tx-on-accent)',
                    fontWeight: 'var(--fw-bold)'
                  }}
                >
                  {{ rename: 'Rename', merge: 'Merge', delete: 'Delete' }[actionModal.type]}
                </button>
              </div>
            </div>
          )}
        </Dialog>
      )}
    </>
  );
};
