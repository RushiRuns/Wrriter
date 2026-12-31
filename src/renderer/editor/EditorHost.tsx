import { COLOUR_PALETTE_COMMANDS } from '../palette/editor-commands';
import { applyColourCommand } from './colour-commands';
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { onMenusClosed } from '../components/menu/menu-manager';
import { flushSync } from 'react-dom';
import { Extension } from '@tiptap/core';
import { Editor, type JSONContent } from '@tiptap/core';
import { EditorState, Plugin as ProseMirrorPlugin, Transaction } from '@tiptap/pm/state';
import { history, undo, redo } from '@tiptap/pm/history';
import { keymap } from '@tiptap/pm/keymap';
import {
  DocNode,
  ParagraphNode,
  TextNode,
  HeadingNode,
  CodeBlockNode,
  BlockquoteNode,
  BulletListNode,
  OrderedListNode,
  ListItemNode,
  TaskListNode,
  TaskItemNode,
  HorizontalRuleNode
} from './extensions/nodes';
import { BoldMark, ItalicMark, StrikeMark, CodeMark, HighlightMark, TextColorMark } from './extensions/marks';
import { PlaceholderExtension } from './extensions/placeholder';
import { CalloutNode } from './extensions/callout';
import { TableNode, TableRowNode, TableHeaderNode, TableCellNode, type TableMenuRequest } from './extensions/table';
import { ImageNode, setPictureNote, showNoteState } from './extensions/image';
import { FileChipNode, fileChipAtSelection, fileChipFromElement, type FileChipTarget } from './extensions/file-chip';
import { WikilinkMark, WebLinkMark } from './extensions/links';
import { AutolinkExtension } from './extensions/autolink';
import { MarkdownShortcutsExtension } from './extensions/markdown-shortcuts';
import { PasteHandlerExtension } from './extensions/paste-handler';
import { CaretSyncExtension } from './extensions/caret-sync';
import { WordSelectionExtension } from './extensions/word-selection';
import { DropHandlerExtension } from './extensions/drop-handler';
import { attachmentNotePath } from './quick-capture';
import { createNoteDropTarget, type DropTargetHost } from './drop-target';
import { FindReplaceExtension, findReplacePluginKey, openCalloutsAt } from './extensions/find-replace-extension';
import { HeadingFoldingExtension, headingFoldingPluginKey } from './extensions/heading-folding';
import { KeyboardMoveExtension, moveBlockUnderCaret } from './extensions/keyboard-move';
import { LineKeysExtension, TabKeyExtension } from './extensions/line-keys';
import { BlockHandlesExtension } from './extensions/block-handles';
import { BlockDragExtension } from './extensions/block-drag';
import {
  PATH_MOVED_EVENT,
  FOLDER_DELETED_EVENT,
  remapMovedPath,
  isInsideDeletedFolder,
  type PathMovedDetail,
  type FolderDeletedDetail,
  LEAVE_VAULT_EVENT,
  STAY_IN_VAULT_EVENT,
  NOTE_DELETING_EVENT,
  NOTE_DELETE_FAILED_EVENT,
  type NoteDeleteDetail,
  type NoteDeletingDetail,
  CARET_BELOW_TITLE_EVENT
} from './path-events';
import { SlashMenuExtension, type SlashMenuState } from './extensions/slash-menu';
import { SLASH_MENU_ITEMS } from './extensions/slash-menu-items';
import { FloatingToolbarExtension, type FloatingToolbarState } from './extensions/floating-toolbar';
import { TypingTouchesExtension, subscribeTypingTouchCutStage, typingTouchCutNotice } from './extensions/typing-touches';
import { FindBar } from '../components/FindBar';
import { SlashMenu } from '../components/SlashMenu';
import { WikilinkSuggest } from '../components/WikilinkSuggest';
import { FloatingToolbar } from '../components/FloatingToolbar';
import { BacklinksList } from '../components/BacklinksList';
import {
  EXTERNAL_CHECK_SAFETY_MS,
  externalCopyNotice,
  saveExternalCopy,
  type ConflictCopy
} from './external-conflict';
import { mergeOutsideProperties, readNoteFields } from './note-fields';
import { backlinkLookup } from './backlinks';
import { ContextMenu } from '../components/menu/ContextMenu';
import { TabStrip } from '../components/TabStrip';
import {
  PopOutIcon,
  XIcon,
  CloseOthersIcon,
  CloseToRightIcon,
  ShowInExplorerIcon,
  OpenFileIcon,
  CopyIcon,
  RemoveIcon,
  ReplaceIcon,
  RenameIcon,
  RowAboveIcon,
  RowBelowIcon,
  ColumnLeftIcon,
  ColumnRightIcon,
  DeleteRowIcon,
  DeleteColumnIcon,
  TrashTileIcon
} from '../components/icons';
import { markdownToTipTapDoc, tipTapDocToMarkdown, type TipTapDocJSON } from './markdown-converter';
import { placeCaretNear } from './click-empty-space';
import { currentLinkAddress, linkChange, linkRefusal } from './link-edit';
import { historyStepOutsideNote } from './find-keys';
import { buildEditorMarkdown, planEditorSave } from './note-save';
import {
  SaveRetryScheduler,
  closeBlockedNotice,
  vaultChangeBlockedNotice,
  describeSaveError,
  flushTabs,
  hasUnsavedText,
  pickSaveIndicator,
  saveFailureNotice,
  type FlushResult
} from './save-coordinator';
import type { AppError } from '../../shared/result';
import { encodeUtf8 } from '../../shared/markdown/save';
import { isExternalNotePath } from '../../shared/domain/external-note';
import { formatCreatedDate } from '../../shared/domain/frontmatter';
import { parseTagsInput, tagEquals } from '../../shared/domain/tags';
import { uniqueTags } from '../../shared/domain/inline-tags';
import { hashString } from './tag-color';
export { hashString };
import { createMissingLinkDecorator } from './link-targets';
import { planTabOpen, moveToIndex } from './tab-navigation';
import { WikilinkSuggestExtension, closeWikilinkSuggest, type WikilinkSuggestState } from './extensions/wikilink-suggest';
import { extractTitleFromDoc } from './note-title';
import { PropertiesLineExtension, propertiesLinePluginKey, typedTagRanges } from './extensions/properties-line';
import { Dialog } from '../components/Dialog';
import type { BacklinkRecord } from '../../shared/ipc/contracts';
import {
  shouldRenameFileOnLeave,
  deriveFileNameFromTitle,
  extractNotePreviewAndImage,
  fileFollowsTitle,
  noteTitle
} from '../../shared/domain/titles';

/** Links that open on a click: to a note, or to the web */
/** The icon of each row of the table options menu */
const TABLE_MENU_ICONS: Record<string, React.ReactNode> = {
  'row-above': <RowAboveIcon />,
  'row-below': <RowBelowIcon />,
  'col-left': <ColumnLeftIcon />,
  'col-right': <ColumnRightIcon />,
  'delete-row': <DeleteRowIcon />,
  'delete-col': <DeleteColumnIcon />,
  'delete-table': <TrashTileIcon />
};

const LINK_SELECTOR = '.wl:not(.web), a.wl.web, a.wl.md-link';

export function formatNoteDate(d: Date | number): string {
  const date = typeof d === 'number' ? new Date(d) : d;
  const months = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  const day = date.getDate();
  const month = months[date.getMonth()];
  const year = date.getFullYear();
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${day} ${month} ${year} at ${hours}:${minutes}`;
}

export interface FindBarState {
  isOpen: boolean;
  isReplaceOpen: boolean;
  searchTerm: string;
  replaceText: string;
  matchCase: boolean;
  wholeWord: boolean;
  activeIndex: number;
}

// Session memory persists last search term and toggles until Wrriter closes
const sessionFindMemory = {
  searchTerm: '',
  replaceText: '',
  matchCase: false,
  wholeWord: false
};

/**
 * Toggles a taskItem's checked attribute without polluting the undo/redo history.
 */
export function toggleTaskItemTransaction(
  tr: Transaction,
  nodePos: number,
  currentAttrs: Record<string, unknown>
): Transaction {
  const nextChecked = !currentAttrs['checked'];
  return tr
    .setNodeMarkup(nodePos, undefined, {
      ...currentAttrs,
      checked: nextChecked,
      stateChar: nextChecked ? 'x' : ' '
    })
    .setMeta('addToHistory', false);
}

/**
 * Toggles a callout's folded attribute without polluting the undo/redo history.
 */
export function toggleCalloutFoldTransaction(
  tr: Transaction,
  nodePos: number,
  currentAttrs: Record<string, unknown>
): Transaction {
  return tr
    .setNodeMarkup(nodePos, undefined, {
      ...currentAttrs,
      folded: !currentAttrs['folded']
    })
    .setMeta('addToHistory', false);
}

/**
 * Runs `onNotesChanged` when the main process reports that notes changed on disk (the preload
 * turns its `note:saved` message into this window event). Returns a function that stops it.
 */
export function subscribeToNoteSaved(target: EventTarget, onNotesChanged: () => void): () => void {
  const listener = (): void => onNotesChanged();
  target.addEventListener('wrriter:note-saved', listener);
  return () => target.removeEventListener('wrriter:note-saved', listener);
}

/**
 * Builds the editor state for a note that is opened for the first time in a tab.
 *
 * It is a brand-new state with the same plugins, so every plugin starts clean, the undo
 * history included. Loading the note with setContent instead would keep the history of the
 * note that was open before, and Ctrl+Z would bring that note's text back into this one.
 */
export function createFreshNoteState(
  current: EditorState,
  docJson: TipTapDocJSON | Record<string, unknown>
): EditorState {
  return EditorState.create({
    schema: current.schema,
    doc: current.schema.nodeFromJSON(docJson),
    plugins: current.plugins
  });
}

/**
 * Determines the next active tab when an active tab is closed (matching Chrome / VS Code behavior):
 * - If there is a tab to the right (now at closedIndex), switch to that tab.
 * - If the closed tab was the last tab on the right, switch to the tab to its left.
 * - If no tabs remain, returns null.
 */
/** The tab map with some keys renamed, every tab keeping its place in the order. */
export function rekeyTabMap<T>(tabs: ReadonlyMap<string, T>, renames: ReadonlyMap<string, string>): Map<string, T> {
  const next = new Map<string, T>();
  for (const [path, tab] of tabs) {
    next.set(renames.get(path) ?? path, tab);
  }
  return next;
}

export function getNextActiveTabAfterClose(
  closedIndex: number,
  remainingTabPaths: readonly string[]
): string | null {
  if (remainingTabPaths.length === 0) {
    return null;
  }
  const nextIndex = Math.min(Math.max(0, closedIndex), remainingTabPaths.length - 1);
  return remainingTabPaths[nextIndex] ?? null;
}

export interface TabSession {
  path: string;
  /** True for a tab restored after a restart whose note has not been opened yet: only its place in the strip exists */
  isStub?: boolean;
  title: string;
  editorState: EditorState | null;
  scrollTop: number;
  isDirty: boolean;
  originalBytes: Uint8Array;
  lastSavedText?: string;
  initialFileName: string;
  initialTitle: string;
  isManualRenamed?: boolean;
  /** Set when the note's file went away with its folder: a save still pending for it must not bring the file back */
  isRemoved?: boolean;
  /** Its note is being deleted: it is not renamed or checked against the disk meanwhile */
  isBeingDeleted?: boolean;
  /** Resolves when that delete has worked or failed; no save writes before it has */
  deletion?: Promise<void> | undefined;
  findBarState?: FindBarState;
  dateLine?: string;
  tags?: readonly string[];
  status?: string | null;
  created?: string | null;
  frontmatterRaw?: string;
  isBrokenFrontmatter?: boolean;
  savedSelection?: { from: number; to: number };
  /** Counts edits, so a save can tell whether text was typed while it was writing. */
  editVersion?: number;
  /** Why the last save failed; set until a save works. The text stays in the tab meanwhile. */
  saveFailure?: string | null;
  /** The outside text whose copy could not be saved, so the user is told of it once */
  _conflictFailedFor?: string | undefined;
  /** Set once the user was told that the note's file went away outside Wrriter */
  _deletedNotified?: boolean;
}

export interface EditorHostProps {
  activeNotePath: string | null;
  noteMargin?: number;
  /** Saved state and word count in the tab strip (Settings) */
  showNoteInfo?: boolean;
  availableNotes?: readonly { path: string; title: string; modified: number }[];
  onTitleChange?: (newTitle: string) => void;
  onNotice?: (message: string) => void;
  onPathChange?: (oldPath: string, newPath: string) => void;
  onSelectTab?: (path: string | null) => void;
  onTabsUpdate?: (tabs: readonly TabSession[], activePath: string | null) => void;
  onNoteSummaryChange?: (summary: { path: string; title: string; preview: string; hasImage: boolean; imageSrc?: string | undefined }) => void;
  onFollowLink?: (target: string, isNewTab: boolean) => void;
  /** Opens a note by its path in the vault (a backlink), which is not a link to be looked up */
  onOpenNote?: ((path: string) => void) | undefined;
  /**
   * Asked when a note that has no tab is opened: true means it takes the place of the current
   * tab (a plain click), false means it gets a new tab (Ctrl+click, middle-click).
   */
  shouldReplaceCurrentTab?: (notePath: string) => boolean;
  /**
   * The tabs that were open when Wrriter last closed. Each one is drawn at once; a note is only
   * read from disk when its tab is opened.
   */
  restoredTabs?: readonly { path: string; title: string }[];
  hideTabStrip?: boolean;
  isQuickCapture?: boolean;
}

export const EditorHost: React.FC<EditorHostProps> = ({
  activeNotePath,
  noteMargin = 24,
  showNoteInfo = false,
  availableNotes,
  onTitleChange,
  onNotice,
  onPathChange,
  onSelectTab,
  onTabsUpdate,
  onNoteSummaryChange,
  onFollowLink,
  onOpenNote,
  shouldReplaceCurrentTab,
  restoredTabs,
  hideTabStrip = false,
  isQuickCapture = false
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<Editor | null>(null);

  // Stable callback refs to isolate effect/useCallback dependencies from parent re-renders
  const availableNotesRef = useRef(availableNotes ?? []);
  availableNotesRef.current = availableNotes ?? [];

  // When the list of notes links can point at changes, mark missing links again right away
  // instead of at the next edit
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || editor.isDestroyed) return;
    editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false));
  }, [availableNotes]);
  const onFollowLinkRef = useRef(onFollowLink);
  onFollowLinkRef.current = onFollowLink;
  const shouldReplaceCurrentTabRef = useRef(shouldReplaceCurrentTab);
  shouldReplaceCurrentTabRef.current = shouldReplaceCurrentTab;
  const onTitleChangeRef = useRef(onTitleChange);
  onTitleChangeRef.current = onTitleChange;
  const onNoteSummaryChangeRef = useRef(onNoteSummaryChange);
  onNoteSummaryChangeRef.current = onNoteSummaryChange;
  const onNoticeRef = useRef(onNotice);
  onNoticeRef.current = onNotice;
  const onPathChangeRef = useRef(onPathChange);
  onPathChangeRef.current = onPathChange;
  const onSelectTabRef = useRef(onSelectTab);
  onSelectTabRef.current = onSelectTab;
  const onTabsUpdateRef = useRef(onTabsUpdate);
  onTabsUpdateRef.current = onTabsUpdate;

  /** Opens the link that was clicked, if the click was on one */
  const followClickedLink = (event: MouseEvent): boolean => {
    const target = event.target as HTMLElement;
    if (event.shiftKey || !target.closest(LINK_SELECTOR)) return false;

    // Wikilink (.wl:not(.web))
    const wlEl = target.closest('.wl:not(.web)') as HTMLElement | null;
    if (wlEl) {
      event.preventDefault();
      const targetNote = wlEl.getAttribute('data-target') || wlEl.textContent || '';
      const isNewTab = Boolean(event.ctrlKey || event.metaKey || event.button === 1);
      if (targetNote && onFollowLinkRef.current) {
        onFollowLinkRef.current(targetNote, isNewTab);
      }
      return true;
    }

    // Web link or vault markdown link click
    const linkEl = target.closest('a.wl.web, a.wl.md-link') as HTMLAnchorElement | null;
    if (linkEl && linkEl.href) {
      event.preventDefault();
      const rawHref = linkEl.getAttribute('href') || linkEl.href;
      const isNewTab = Boolean(event.ctrlKey || event.metaKey || event.button === 1);
      try {
        let urlToOpen = rawHref;
        if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(urlToOpen) && !urlToOpen.endsWith('.md')) {
          urlToOpen = `https://${urlToOpen}`;
        }
        const parsed = new URL(urlToOpen);
        // A web address goes to the browser, an email address to the mail app (window-factory.ts)
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:') {
          window.open(urlToOpen, '_blank', 'noopener,noreferrer');
          return true;
        }
      } catch {
        // Ignore invalid address
      }

      if (onFollowLinkRef.current) {
        onFollowLinkRef.current(rawHref, isNewTab);
      }
      return true;
    }

    return false;
  };


  // Tab sessions kept in memory (active & hidden tabs)
  const tabsRef = useRef<Map<string, TabSession>>(new Map());
  const activePathRef = useRef<string | null>(activeNotePath);
  activePathRef.current = activeNotePath;
  // The note the editor view really shows. It follows activeNotePath only once the switch effect
  // has put the new note into the view, so a key typed while a switch is still saving the old
  // note is stored with the old note.
  const shownPathRef = useRef<string | null>(activeNotePath);

  const [activeTabPath, setActiveTabPath] = useState<string | null>(activeNotePath);
  const [tabsList, setTabsList] = useState<readonly TabSession[]>([]);

  // Find & Replace state for the currently active tab
  const [findBarState, setFindBarState] = useState<FindBarState>({
    isOpen: false,
    isReplaceOpen: false,
    searchTerm: sessionFindMemory.searchTerm,
    replaceText: sessionFindMemory.replaceText,
    matchCase: sessionFindMemory.matchCase,
    wholeWord: sessionFindMemory.wholeWord,
    activeIndex: 0
  });
  const findBarStateRef = useRef<FindBarState>(findBarState);
  findBarStateRef.current = findBarState;

  const [totalMatches, setTotalMatches] = useState(0);
  const [skippedMatches, setSkippedMatches] = useState(0);
  const [currentMatchIndex, setCurrentMatchIndex] = useState(0);

  // Active note date line, tags, and status
  const [activeDateLine, setActiveDateLine] = useState<string>('');
  const [activeTags, setActiveTags] = useState<readonly string[]>([]);
  const [activeStatus, setActiveStatus] = useState<string | null>(null);

  // Properties: the menu of a tag under the title, and the status dialog
  const [tagMenu, setTagMenu] = useState<{ tag: string; x: number; y: number } | null>(null);
  const [isSetStatusOpen, setIsSetStatusOpen] = useState(false);
  const [newStatusInput, setNewStatusInput] = useState('');
  const [suggestedStatuses, setSuggestedStatuses] = useState<readonly string[]>([]);

  // Insert link dialog state
  const [isLinkDialogOpen, setIsLinkDialogOpen] = useState(false);
  const [linkDialogUrl, setLinkDialogUrl] = useState('');

  // UI Slice 4: Slash menu and Floating toolbar state
  const [slashMenuState, setSlashMenuState] = useState<SlashMenuState | null>(null);
  const [floatingToolbarState, setFloatingToolbarState] = useState<FloatingToolbarState | null>(null);
  const [tabContextMenu, setTabContextMenu] = useState<{ x: number; y: number; tabPath: string } | null>(null);
  const [tableMenu, setTableMenu] = useState<TableMenuRequest | null>(null);
  const [fileChipContextMenu, setFileChipContextMenu] = useState<{
    x: number;
    y: number;
    nodePos: number;
    nodeSize: number;
    name: string;
    path: string;
    missing: boolean;
  } | null>(null);
  const [wikilinkSuggestState, setWikilinkSuggestState] = useState<WikilinkSuggestState | null>(null);
  const onSelectWikilinkSuggestRef = useRef<(() => void) | undefined>(undefined);

  // Backlinks State
  const [backlinks, setBacklinks] = useState<readonly BacklinkRecord[]>([]);
  const [backlinksExpanded, setBacklinksExpanded] = useState(true);

  // Stats and saving state for TabStrip
  const [wordCount, setWordCount] = useState(0);
  const [charCount, setCharCount] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);

  // "Drag to move" tooltip setting
  const [dragHintShown, setDragHintShown] = useState(false);
  const dragHintShownRef = useRef(false);

  // Drag and drop states (500 MB confirmation, image failure modal, and background copy progress)
  const [confirmLargeFile, setConfirmLargeFile] = useState<{
    fileName: string;
    sizeMb: number;
    onConfirm: () => void;
    onCancel: () => void;
  } | null>(null);
  const [copyProgress, setCopyProgress] = useState<{
    fileName: string;
    percent: number;
    onCancel: () => void;
  } | null>(null);

  useEffect(() => {
    if (window.wrriter?.app?.getSettings) {
      void window.wrriter.app.getSettings().then((res) => {
        if (res && res.ok && res.value) {
          setDragHintShown(Boolean(res.value.dragHintShown));
          dragHintShownRef.current = Boolean(res.value.dragHintShown);
        }
      });
    }
  }, []);

  // Fetch backlinks for the active note, by its file name and path (links are written with those,
  // not with the first-line title), and again whenever the index changes: a note saved here, a
  // note changed in another app, a link job. A burst of changes is read once.
  useEffect(() => {
    setBacklinks([]);
    const index = window.wrriter?.index;
    if (!activeTabPath || !index?.getBacklinks) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const load = () => {
      void index.getBacklinks(backlinkLookup(activeTabPath)).then((res) => {
        if (!cancelled && res?.ok) setBacklinks(res.value);
      });
    };

    load();
    const unsubscribe = index.onChanged?.(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(load, 300);
    });

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      unsubscribe?.();
    };
  }, [activeTabPath]);

  const handleSetDragHintShown = useCallback(() => {
    setDragHintShown(true);
    dragHintShownRef.current = true;
    if (window.wrriter?.app?.saveSettings) {
      void window.wrriter.app.saveSettings({ dragHintShown: true });
    }
  }, []);

  // Autosave timer
  const autosaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Helper to notify parent about tabs state
  const notifyTabs = useCallback(() => {
    const list = Array.from(tabsRef.current.values());
    setTabsList(list);
    onTabsUpdateRef.current?.(list, activePathRef.current);
  }, []);

  // The saved indicator follows the real state of every open note, never just the last save
  const refreshSaveIndicator = useCallback(() => {
    const state = pickSaveIndicator(tabsRef.current.values(), false);
    setSaveFailed(state === 'failed');
    setIsSaving(state === 'saving');
  }, []);

  // Retries failed saves (1 s, 2 s, 4 s ... up to 30 s) for as long as the text is unsaved
  const saveTabSessionRef = useRef<(tab: TabSession) => Promise<boolean>>(async () => true);

  // How a finished drop reaches the note it was made in (it reads refs only, so it never goes stale)
  const dropTargetHost: DropTargetHost<TabSession> = {
    openNotes: () => tabsRef.current.values(),
    shownNote: () => tabsRef.current.get(shownPathRef.current ?? ''),
    view: () => editorRef.current?.view ?? null,
    stateFromText: (text) => createFreshNoteState(editorRef.current!.state, markdownToTipTapDoc(text)),
    readNote: async (path) => {
      const res = await window.wrriter?.note?.read?.({ path });
      return res?.ok ? res.value.text : null;
    },
    save: (note) => saveTabSessionRef.current(note)
  };
  const retrySchedulerRef = useRef<SaveRetryScheduler<TabSession> | null>(null);
  if (retrySchedulerRef.current === null) {
    retrySchedulerRef.current = new SaveRetryScheduler<TabSession>((tab) => {
      const stillOpen = Array.from(tabsRef.current.values()).includes(tab);
      if (!stillOpen || !hasUnsavedText(tab)) {
        retrySchedulerRef.current?.cancel(tab);
        return;
      }
      void saveTabSessionRef.current(tab);
    });
  }

  // Records that a save did not work. The text stays in the tab and the save is retried.
  const markSaveFailed = useCallback(
    (tab: TabSession, error: AppError | null) => {
      const reason = error ? describeSaveError(error) : 'the note could not be written';
      const isNewReason = tab.saveFailure !== reason;
      tab.saveFailure = reason;
      tab.isDirty = true;
      if (isNewReason) {
        onNoticeRef.current?.(saveFailureNotice(tab.title, reason));
      }
      retrySchedulerRef.current?.failed(tab);
      refreshSaveIndicator();
    },
    [refreshSaveIndicator]
  );

  // Records that the text is on disk. Text typed while the save was writing stays unsaved.
  const markSaved = useCallback(
    (tab: TabSession, versionSaved: number) => {
      const recovered = Boolean(tab.saveFailure);
      tab.saveFailure = null;
      if ((tab.editVersion ?? 0) === versionSaved) {
        tab.isDirty = false;
      }
      retrySchedulerRef.current?.succeeded(tab);
      if (recovered) {
        onNoticeRef.current?.(`Saved "${tab.title}"`);
      }
      refreshSaveIndicator();
    },
    [refreshSaveIndicator]
  );

  // Puts the properties of the note on screen on its properties line
  const showProperties = useCallback((tab: TabSession) => {
    const editor = editorRef.current;
    if (!editor || tabsRef.current.get(shownPathRef.current ?? '') !== tab) return;
    editor.view.dispatch(
      editor.state.tr.setMeta(propertiesLinePluginKey, { tags: tab.tags || [], status: tab.status || null })
    );
    tab.editorState = editor.state;
    setActiveTags(tab.tags || []);
    setActiveStatus(tab.status || null);
  }, []);

  /**
   * A note with unsaved text was changed on disk. Changed properties are taken into the tab when
   * that loses nothing; otherwise the version on disk is kept as a copy next to the note. After it
   * the tab may be saved over the file. The notice says what really happened.
   */
  const settleOutsideChange = useCallback(
    async (tab: TabSession, outsideText: string): Promise<ConflictCopy | { readonly kind: 'merged' }> => {
      const properties = mergeOutsideProperties(tab, outsideText);
      let settled: ConflictCopy | { readonly kind: 'merged' } = { kind: 'merged' };
      if (properties) {
        Object.assign(tab, properties);
        showProperties(tab);
      } else {
        settled = await saveExternalCopy(tab.path, outsideText, {
          read: (path) => window.wrriter!.note.read({ path }),
          save: (path, text) => window.wrriter!.note.save({ path, text })
        });
        if (settled.kind === 'failed') {
          // Left as it is, so the next check tries again; the user is told once per version
          if (tab._conflictFailedFor !== outsideText) {
            tab._conflictFailedFor = outsideText;
            onNoticeRef.current?.(externalCopyNotice(tab.title, settled));
          }
          return settled;
        }
        onNoticeRef.current?.(externalCopyNotice(tab.title, settled));
      }
      tab._conflictFailedFor = undefined;
      tab.originalBytes = encodeUtf8(outsideText);
      tab.lastSavedText = outsideText;
      return settled;
    },
    [showProperties]
  );

  const performSave = useCallback(
    async (tab: TabSession): Promise<boolean> => {
      // Nothing is written while the note is being deleted: a save now would bring the file back
      if (tab.deletion) await tab.deletion;
      if (!tab.editorState || tab.isRemoved) return true;
      const versionSaved = tab.editVersion ?? 0;

      // Quick capture mode: write to Inbox/ on first content; skip write if empty
      if (isQuickCapture) {
        const bodyMarkdown = tipTapDocToMarkdown(tab.editorState.doc.toJSON() as TipTapDocJSON);
        if (!bodyMarkdown.trim() && !tab.path) {
          markSaved(tab, versionSaved);
          return true;
        }

        if (window.wrriter?.capture?.saveQuickNote) {
          setIsSaving(true);
          // Built each time: the properties may have been taken from the file meanwhile
          const build = () =>
            buildEditorMarkdown({
              original: tab.originalBytes,
              lastSavedText: tab.lastSavedText || '',
              doc: tab.editorState!.doc.toJSON() as TipTapDocJSON,
              tags: tab.tags,
              status: tab.status,
              created: tab.created,
              frontmatterRaw: tab.frontmatterRaw,
              hasBrokenFrontmatter: tab.isBrokenFrontmatter
            });
          const send = (text: string) =>
            window.wrriter!.capture!.saveQuickNote({
              text,
              path: tab.path || undefined,
              expected: tab.path ? tab.lastSavedText : undefined
            });
          let currentMarkdown = build();
          let res = await send(currentMarkdown);
          if (res.ok && res.value.outsideText !== undefined) {
            const settled = await settleOutsideChange(tab, res.value.outsideText);
            if (settled.kind !== 'failed') {
              currentMarkdown = build();
              res = await send(currentMarkdown);
            }
          }
          if (res.ok && res.value.written) {
            const oldPath = tab.path;
            const newPath = res.value.path;
            // The tab stays the same object: an autosave set while this was writing holds it, and
            // a copy of it still without a path would be saved as a second note
            tab.path = newPath;
            tab.title = res.value.title;
            tab.originalBytes = encodeUtf8(currentMarkdown);
            tab.lastSavedText = currentMarkdown;
            tab.isDirty = (tab.editVersion ?? 0) !== versionSaved;
            tab.saveFailure = null;
            retrySchedulerRef.current?.succeeded(tab);

            if (oldPath !== newPath) {
              tabsRef.current.delete(oldPath);
              tabsRef.current.set(newPath, tab);
              activePathRef.current = newPath;
              shownPathRef.current = newPath;
              if (editorRef.current) setPictureNote(editorRef.current.view, newPath);
              setActiveTabPath(newPath);
              onPathChangeRef.current?.(oldPath, newPath);
              onTitleChangeRef.current?.(res.value.title);
            }
            refreshSaveIndicator();
            return true;
          }
          markSaveFailed(tab, res.ok ? null : res.error);
          return false;
        }
        markSaveFailed(tab, null);
        return false;
      }

      // Add created timestamp to notes without it the next time note is saved for another reason (M3 Properties, Open Item 14).
      // Broken frontmatter is never rewritten as properties, so it gets none.
      if (!tab.created && !tab.isBrokenFrontmatter) {
        tab.created = formatCreatedDate();
      }

      setIsSaving(true);
      // A second and third try follow a change another program made to the file meanwhile
      for (let attempt = 1; ; attempt++) {
        const plan = planEditorSave({
          original: tab.originalBytes,
          lastSavedText: tab.lastSavedText || '',
          doc: tab.editorState.doc.toJSON() as TipTapDocJSON,
          tags: tab.tags,
          status: tab.status,
          created: tab.created,
          frontmatterRaw: tab.frontmatterRaw,
          hasBrokenFrontmatter: tab.isBrokenFrontmatter
        });

        if (plan.unchanged) {
          markSaved(tab, versionSaved);
          return true;
        }
        if (!window.wrriter?.note?.save) break;

        const res = await window.wrriter.note.save({
          path: tab.path,
          text: plan.text,
          // The file is written only if it still holds this, or what is to be written
          expected: tab.lastSavedText
        });

        if (!res.ok) {
          // The text stays in the tab; say why it failed and keep retrying
          markSaveFailed(tab, res.error);
          return false;
        }

        if (res.value.outsideText !== undefined) {
          const settled = await settleOutsideChange(tab, res.value.outsideText);
          if (settled.kind !== 'failed' && attempt < 3) continue;
          markSaveFailed(tab, {
            kind: 'ruleViolation',
            rule: settled.kind === 'failed' ? settled.reason : 'another program keeps changing the file'
          });
          return false;
        }

        // What is really in the file now, which the next save is checked against
        tab.lastSavedText = res.value.text ?? plan.text;
        tab.originalBytes = encodeUtf8(tab.lastSavedText);
        if (res.value.modified) {
          tab.dateLine = formatNoteDate(res.value.modified);
          // The date on screen belongs to the note on screen, which may be another one
          if (tabsRef.current.get(shownPathRef.current ?? '') === tab) setActiveDateLine(tab.dateLine);
        }
        markSaved(tab, versionSaved);
        const summary = extractNotePreviewAndImage(plan.text);
        onNoteSummaryChangeRef.current?.({
          path: tab.path,
          title: tab.title,
          preview: summary.preview,
          hasImage: summary.hasImage,
          imageSrc: summary.imageSrc
        });
        return true;
      }

      markSaved(tab, versionSaved);
      return true;
    },
    [isQuickCapture, markSaved, markSaveFailed, refreshSaveIndicator, settleOutsideChange]
  );

  // Saves one tab. Saves of the same tab run one after another, so a retry, an autosave and
  // a close never write over each other, and a close can wait for the save in progress.
  const saveInFlightRef = useRef<Map<TabSession, Promise<boolean>>>(new Map());
  const saveTabSession = useCallback(
    (tab: TabSession): Promise<boolean> => {
      const running = saveInFlightRef.current.get(tab);
      const run = (running ?? Promise.resolve(true)).then(
        () => performSave(tab),
        () => performSave(tab)
      );
      const guarded = run.catch((error: unknown) => {
        markSaveFailed(tab, {
          kind: 'unexpected',
          message: error instanceof Error ? error.message : 'unexpected error while saving'
        });
        return false;
      });
      saveInFlightRef.current.set(tab, guarded);
      void guarded.then(() => {
        if (saveInFlightRef.current.get(tab) === guarded) saveInFlightRef.current.delete(tab);
      });
      return guarded;
    },
    [performSave, markSaveFailed]
  );
  saveTabSessionRef.current = saveTabSession;

  // Saves every open note that has unsaved text; resolves with the notes that could not be saved
  const flushOpenTabs = useCallback(async (): Promise<FlushResult<TabSession>> => {
    await Promise.allSettled(Array.from(saveInFlightRef.current.values()));
    return flushTabs(tabsRef.current.values(), saveTabSession);
  }, [saveTabSession]);
  const flushOpenTabsRef = useRef(flushOpenTabs);
  flushOpenTabsRef.current = flushOpenTabs;

  // What the file chip menu does (open, show in File Explorer, copy, remove). The command palette
  // runs the same code on the file chip that is selected in the note.
  const runFileChipAction = (action: 'open' | 'show' | 'copy' | 'remove', chip: FileChipTarget): void => {
    const notePath = attachmentNotePath(shownPathRef.current, isQuickCapture);
    if (action === 'open') {
      void window.wrriter?.attachment?.open?.({ notePath, path: chip.path });
    } else if (action === 'show') {
      void window.wrriter?.attachment?.showInExplorer?.({ notePath, path: chip.path });
    } else if (action === 'copy') {
      // The file itself goes on the clipboard, so it can be pasted into File Explorer
      void window.wrriter?.attachment
        ?.copyToClipboard?.({ notePath, path: chip.path })
        .then((res) => {
          if (res && !res.ok) {
            onNoticeRef.current?.(`Could not copy "${chip.name}". Use Show in File Explorer to copy it from there.`);
          }
        });
    } else if (editorRef.current) {
      const tr = editorRef.current.state.tr.delete(chip.nodePos, chip.nodePos + chip.nodeSize);
      editorRef.current.view.dispatch(tr);
    }
  };
  const runFileChipActionRef = useRef(runFileChipAction);
  runFileChipActionRef.current = runFileChipAction;

  // Command palette: undo, redo, move block, paste as plain text, and the file chip actions
  useEffect(() => {
    const withView = (action: (view: NonNullable<typeof editorRef.current>['view']) => void) => () => {
      const editor = editorRef.current;
      if (editor && !editor.isDestroyed) action(editor.view);
    };
    const onUndo = withView((view) => {
      undo(view.state, view.dispatch);
      view.focus();
    });
    const onRedo = withView((view) => {
      redo(view.state, view.dispatch);
      view.focus();
    });
    const onMoveUp = withView((view) => {
      moveBlockUnderCaret(view, 'up');
      view.focus();
    });
    const onMoveDown = withView((view) => {
      moveBlockUnderCaret(view, 'down');
      view.focus();
    });
    const onPastePlain = withView((view) => {
      void navigator.clipboard
        ?.readText()
        .then((text) => {
          if (text && !view.isDestroyed) {
            view.dispatch(view.state.tr.replaceSelectionWith(view.state.schema.text(text)).scrollIntoView());
            view.focus();
          }
        })
        .catch(() => onNoticeRef.current?.('Could not read the clipboard.'));
    });

    const chipAction = (action: 'open' | 'show' | 'copy' | 'remove') =>
      withView((view) => {
        const chip = fileChipAtSelection(view.state);
        if (!chip) {
          onNoticeRef.current?.('Select a file in the note first.');
        } else if (chip.missing && action !== 'remove') {
          onNoticeRef.current?.(`"${chip.name}" was not found.`);
        } else {
          runFileChipActionRef.current(action, chip);
        }
      });

    const listeners: Array<[string, () => void]> = [
      ['wrriter:edit-undo', onUndo],
      ['wrriter:edit-redo', onRedo],
      ['wrriter:edit-move-block-up', onMoveUp],
      ['wrriter:edit-move-block-down', onMoveDown],
      ['wrriter:edit-paste-plain', onPastePlain],
      ['wrriter:file-chip-open', chipAction('open')],
      ['wrriter:file-chip-show', chipAction('show')],
      ['wrriter:file-chip-copy', chipAction('copy')],
      ['wrriter:file-chip-remove', chipAction('remove')]
    ];
    listeners.forEach(([event, handler]) => window.addEventListener(event, handler));
    return () => listeners.forEach(([event, handler]) => window.removeEventListener(event, handler));
  }, []);

  // A large note cuts the typing touches (the new-letter fade first): say so, once for each stage
  useEffect(() => {
    let shown = 0;
    return subscribeTypingTouchCutStage((stage) => {
      if (stage > shown && stage >= 1) {
        shown = stage;
        onNoticeRef.current?.(typingTouchCutNotice(stage as 1 | 2));
      }
    });
  }, []);

  // Stop retrying when the editor goes away
  useEffect(() => {
    const scheduler = retrySchedulerRef.current;
    return () => scheduler?.cancelAll();
  }, []);

  // The note whose next load puts the cursor below its title (just made by the quick switcher)
  const caretBelowTitleRef = useRef<string | null>(null);
  useEffect(() => {
    const remember = (e: Event) => {
      caretBelowTitleRef.current = (e as CustomEvent<{ path: string }>).detail.path;
    };
    window.addEventListener(CARET_BELOW_TITLE_EVENT, remember);
    return () => window.removeEventListener(CARET_BELOW_TITLE_EVENT, remember);
  }, []);

  // The tabs whose note is being deleted right now, by path
  const heldForDeleteRef = useRef(new Map<string, { tab: TabSession; release: () => void }>());

  // Set while the vault is being changed: the notes are saved, and nothing else is read or typed
  const leavingVaultRef = useRef(false);
  const checkRenameOnLeaveRef = useRef<((tab: TabSession) => Promise<string>) | null>(null);

  // Checks and executes title-based file rename on leaving note
  const checkRenameOnLeave = useCallback(
    // Resolves with the path the tab has afterwards (it changes when the note is renamed)
    async (tab: TabSession): Promise<string> => {
      if (!tab.editorState || tab.isBeingDeleted) return tab.path;
      // A file from outside the vaults keeps the name it has on disk, whatever its first line says
      if (isExternalNotePath(tab.path)) return tab.path;
      // The top of a note with broken frontmatter is the frontmatter, not a title
      if (tab.isBrokenFrontmatter) return tab.path;

      const newTitle = extractTitleFromDoc(tab.editorState.doc);

      if (
        shouldRenameFileOnLeave({
          initialFileName: tab.initialFileName,
          initialTitle: tab.initialTitle,
          currentTitle: newTitle,
          isManualRenamed: tab.isManualRenamed
        })
      ) {
        const folder = tab.path.includes('/') ? tab.path.slice(0, tab.path.lastIndexOf('/')) : '';
        const newFileName = deriveFileNameFromTitle(newTitle);
        const newPath = folder ? `${folder}/${newFileName}` : newFileName;

        if (window.wrriter?.note?.rename) {
          const res = await window.wrriter.note.rename({
            oldPath: tab.path,
            newPath
          });

          if (res.ok) {
            const oldPath = tab.path;
            // The name asked for may have been taken, so the note got a number
            const finalPath = res.value?.path ?? newPath;
            // The same tab object keeps going under its new path, in the same place in the strip:
            // a save timer that still holds it must write to the new path, not bring the old file back.
            tab.path = finalPath;
            tab.title = newTitle;
            tab.initialFileName = finalPath.slice(finalPath.lastIndexOf('/') + 1);
            tab.initialTitle = newTitle;
            if (finalPath !== oldPath) {
              tabsRef.current = rekeyTabMap(tabsRef.current, new Map([[oldPath, finalPath]]));
              if (shownPathRef.current === oldPath) shownPathRef.current = finalPath;
              onPathChangeRef.current?.(oldPath, finalPath);
            }
            // The title belongs to the note on screen; the user may already have clicked another one
            if (activePathRef.current === oldPath) onTitleChangeRef.current?.(newTitle);
            notifyTabs();
            void checkExternalChanges();
            return finalPath;
          }
        }
      }
      return tab.path;
    },
    [notifyTabs]
  );
  checkRenameOnLeaveRef.current = checkRenameOnLeave;

  // Properties Line actions (Add tag, Set status)
  const showAdder = useCallback((adding: { replacing: string | null } | null) => {
    const view = editorRef.current?.view;
    if (view) view.dispatch(view.state.tr.setMeta(propertiesLinePluginKey, { adding }));
  }, []);

  /** The note on screen, when its properties can be changed */
  const tagTab = useCallback(() => {
    const activeTab = tabsRef.current.get(activePathRef.current ?? '');
    if (activeTab?.isBrokenFrontmatter) {
      onNoticeRef.current?.('Fix the broken frontmatter at the top of the note before changing tags');
      return undefined;
    }
    return activeTab;
  }, []);

  const handleOpenAddTag = useCallback(() => {
    if (tagTab()) showAdder({ replacing: null });
  }, [showAdder, tagTab]);

  const handleOpenSetStatus = useCallback(async () => {
    const activeTab = tabsRef.current.get(activePathRef.current ?? '');
    setNewStatusInput(activeTab?.status || '');
    if (window.wrriter?.index?.getStatuses) {
      const res = await window.wrriter.index.getStatuses();
      if (res.ok) {
        setSuggestedStatuses(res.value);
      }
    }
    setIsSetStatusOpen(true);
  }, []);

  /**
   * Changes a note's tags, both those in its properties and those typed in its text.
   * `retype` gets a typed tag and returns how it should now read, or null to leave it.
   */
  const applyTags = useCallback(
    (
      tab: TabSession,
      listed: readonly string[],
      retype: (tag: string) => string | null,
      adding: { replacing: string | null } | null
    ) => {
      const editor = editorRef.current;
      if (!editor) return;
      const tr = editor.state.tr;
      // From the end, so earlier places stay right
      for (const found of typedTagRanges(editor.state.doc).reverse()) {
        const next = retype(found.tag);
        if (next !== null) tr.insertText(next, found.from, found.to);
      }
      const listChanged =
        listed.length !== (tab.tags ?? []).length || listed.some((tag, i) => tag !== tab.tags?.[i]);
      if (listChanged) {
        tab.tags = [...listed];
        setActiveTags(listed);
        if (!tab.created) tab.created = formatCreatedDate();
      }
      editor.view.dispatch(tr.setMeta(propertiesLinePluginKey, { tags: tab.tags ?? [], adding }));
      tab.editorState = editor.state;
      if (listChanged || tr.docChanged) {
        tab.isDirty = true;
        void saveTabSession(tab);
      }
    },
    [saveTabSession]
  );

  const handleAddTag = useCallback(
    (value: string, keepOpen: boolean, replacing: string | null) => {
      const tab = tagTab();
      const editor = editorRef.current;
      if (!tab || !editor) return;
      // A space while adding a tag starts the next one (M3 Tags specification)
      const parts = parseTagsInput(value);
      const adding = keepOpen ? { replacing: null } : null;

      if (replacing) {
        const next = parts[0];
        if (!next || next === replacing) return showAdder(null);
        const listed = uniqueTags((tab.tags ?? []).map((t) => (tagEquals(t, replacing) ? next : t)));
        applyTags(tab, listed, (t) => (tagEquals(t, replacing) ? `#${next}` : null), null);
        return;
      }

      const typed = propertiesLinePluginKey.getState(editor.state)?.typed ?? [];
      const listed = [...(tab.tags ?? [])];
      for (const tag of parts) {
        // Tags are case-insensitive with the first spelling shown (M3 Tags specification)
        if (![...listed, ...typed].some((existing) => tagEquals(existing, tag))) listed.push(tag);
      }
      applyTags(tab, listed, () => null, adding);
    },
    [applyTags, showAdder, tagTab]
  );

  // Takes a tag off the note on screen. A typed one keeps its word, without the "#".
  const handleRemoveTag = useCallback(
    (tag: string) => {
      const tab = tagTab();
      if (!tab) return;
      const listed = (tab.tags ?? []).filter((t) => !tagEquals(t, tag));
      applyTags(tab, listed, (t) => (tagEquals(t, tag) ? t : null), null);
    },
    [applyTags, tagTab]
  );

  // The editor is made once, so it reaches the current handlers through these
  const tagActionsRef = useRef({ add: handleAddTag, remove: handleRemoveTag, open: handleOpenAddTag, close: showAdder });
  tagActionsRef.current = { add: handleAddTag, remove: handleRemoveTag, open: handleOpenAddTag, close: showAdder };

  const handleConfirmSetStatus = useCallback(
    (chosenStatus?: string) => {
      const activeTab = tabsRef.current.get(activePathRef.current ?? '');
      if (!activeTab || activeTab.isBrokenFrontmatter) {
        setIsSetStatusOpen(false);
        if (activeTab) onNoticeRef.current?.('Fix the broken frontmatter at the top of the note before setting a status');
        return;
      }

      const statusVal = (chosenStatus !== undefined ? chosenStatus : newStatusInput).trim() || null;
      activeTab.status = statusVal;
      setActiveStatus(statusVal);
      if (!activeTab.created) {
        activeTab.created = formatCreatedDate();
      }
      activeTab.isDirty = true;

      if (editorRef.current) {
        editorRef.current.view.dispatch(
          editorRef.current.state.tr.setMeta(propertiesLinePluginKey, {
            tags: activeTab.tags || [],
            status: statusVal
          })
        );
      }
      void saveTabSession(activeTab);
      setIsSetStatusOpen(false);
    },
    [newStatusInput, saveTabSession]
  );

  useEffect(() => {
    const onOpenAddTag = () => handleOpenAddTag();
    const onOpenSetStatus = () => {
      void handleOpenSetStatus();
    };

    window.addEventListener('wrriter:open-add-tag', onOpenAddTag);
    window.addEventListener('wrriter:add-tag', onOpenAddTag);
    window.addEventListener('wrriter:open-set-status', onOpenSetStatus);
    window.addEventListener('wrriter:set-status', onOpenSetStatus);

    return () => {
      window.removeEventListener('wrriter:open-add-tag', onOpenAddTag);
      window.removeEventListener('wrriter:add-tag', onOpenAddTag);
      window.removeEventListener('wrriter:open-set-status', onOpenSetStatus);
      window.removeEventListener('wrriter:set-status', onOpenSetStatus);
    };
  }, [handleOpenAddTag, handleOpenSetStatus]);

  const refreshFileChips = useCallback((editorInstance: Editor, noteRelPath: string | null) => {
    const attachment = window.wrriter?.attachment;
    if (!attachment?.getInfo) return;
    const doc = editorInstance.state.doc;
    const chips: Array<{ pos: number; path: string; name: string }> = [];

    doc.descendants((node, pos) => {
      if (node.type.name === 'fileChip') {
        const p = (node.attrs['path'] as string) || '';
        const name = (node.attrs['name'] as string) || '';
        if (p) {
          chips.push({ pos, path: p, name });
        }
      }
    });

    if (chips.length === 0) return;

    void Promise.all(
      chips.map(async (chip) => {
        const infoRes = await attachment.getInfo({
          notePath: noteRelPath || '',
          path: chip.path
        });
        return { chip, infoRes };
      })
    ).then((results) => {
      if (!editorRef.current || editorRef.current.isDestroyed) return;
      let tr = editorRef.current.state.tr;
      let updated = false;

      for (const { chip, infoRes } of results) {
        if (chip.pos < tr.doc.content.size) {
          const nodeAtPos = tr.doc.nodeAt(chip.pos);
          if (nodeAtPos && nodeAtPos.type.name === 'fileChip') {
            if (infoRes?.ok && infoRes.value.exists) {
              const newAttrs = {
                ...nodeAtPos.attrs,
                size: infoRes.value.formattedSize,
                fileType: infoRes.value.fileType,
                missing: false
              };
              tr = tr.setNodeMarkup(chip.pos, undefined, newAttrs);
              updated = true;
            } else if (infoRes?.ok && !infoRes.value.exists) {
              const newAttrs = {
                ...nodeAtPos.attrs,
                missing: true
              };
              tr = tr.setNodeMarkup(chip.pos, undefined, newAttrs);
              updated = true;
            }
          }
        }
      }

      if (updated) {
        tr = tr.setMeta('isMetadataSync', true);
        tr = tr.setMeta('addToHistory', false);
        editorRef.current.view.dispatch(tr);
      }
    });
  }, []);

  const refreshFileChipsRef = useRef(refreshFileChips);
  refreshFileChipsRef.current = refreshFileChips;

  // Initialize the single live TipTap editor on mount
  useEffect(() => {
    if (!containerRef.current) return;

    const editor = new Editor({
      element: containerRef.current,
      extensions: [
        DocNode,
        ParagraphNode,
        TextNode,
        HeadingNode,
        CodeBlockNode,
        BlockquoteNode,
        CalloutNode,
        TableNode.configure({ onOpenMenu: setTableMenu }),
        TableRowNode,
        TableHeaderNode,
        TableCellNode,
        BulletListNode,
        OrderedListNode,
        ListItemNode,
        TaskListNode,
        TaskItemNode,
        HorizontalRuleNode,
        ImageNode,
        FileChipNode,
        BoldMark,
        ItalicMark,
        StrikeMark,
        CodeMark,
        HighlightMark,
        TextColorMark,
        WikilinkMark,
        WebLinkMark,
        AutolinkExtension,
        CaretSyncExtension,
        WordSelectionExtension,
        MarkdownShortcutsExtension,
        LineKeysExtension,
        TabKeyExtension,
        PlaceholderExtension,
        PasteHandlerExtension.configure({
          getActiveNotePath: () => attachmentNotePath(shownPathRef.current, isQuickCapture),
          onNotice: (message) => onNoticeRef.current?.(message)
        }),
        DropHandlerExtension.configure({
          getActiveNotePath: () => attachmentNotePath(shownPathRef.current, isQuickCapture),
          getDropTarget: () => {
            // Quick capture has one note, which is always the one on screen
            if (isQuickCapture) return null;
            const note = tabsRef.current.get(shownPathRef.current ?? '');
            return note ? createNoteDropTarget(dropTargetHost, note) : null;
          },
          getNotePaths: () => availableNotesRef.current.map((n) => n.path),
          onNotice: (msg) => onNoticeRef.current?.(msg),
          onRequestLargeFileConfirm: (fileName, sizeMb, onConfirm, onCancel) => {
            setConfirmLargeFile({
              fileName,
              sizeMb,
              onConfirm: () => {
                setConfirmLargeFile(null);
                onConfirm();
              },
              onCancel: () => {
                setConfirmLargeFile(null);
                onCancel();
              }
            });
          },
          onProgressChange: (progress) => {
            setCopyProgress(progress);
          }
        }),
        FindReplaceExtension,
        HeadingFoldingExtension,
        KeyboardMoveExtension,
        BlockHandlesExtension.configure({
          getDragHintShown: () => dragHintShownRef.current,
          onSetDragHintShown: handleSetDragHintShown
        }),
        BlockDragExtension.configure({
          getDragHintShown: () => dragHintShownRef.current,
          onSetDragHintShown: handleSetDragHintShown
        }),
        SlashMenuExtension.configure({
          getActiveNotePath: () => attachmentNotePath(shownPathRef.current, isQuickCapture),
          onNotice: (message) => onNoticeRef.current?.(message),
          onStateChange: (state) => setSlashMenuState(state)
        }),
        FloatingToolbarExtension.configure({
          onStateChange: (state) => setFloatingToolbarState(state)
        }),
        TypingTouchesExtension,
        WikilinkSuggestExtension.configure({
          onStateChange: (state) => setWikilinkSuggestState(state),
          onSelectCurrent: () => onSelectWikilinkSuggestRef.current?.()
        }),
        Extension.create({
          name: 'wikilinkDecorations',
          addProseMirrorPlugins() {
            // Links are checked against every note in the vault (availableNotes), and the answer
            // is kept until the document, the notes or the note's path change
            const markMissingLinks = createMissingLinkDecorator();
            return [
              new ProseMirrorPlugin({
                props: {
                  decorations: (state) =>
                    markMissingLinks(state, shownPathRef.current ?? '', availableNotesRef.current)
                }
              })
            ];
          }
        }),
        PropertiesLineExtension.configure({
          onStatusClick: () => void handleOpenSetStatus(),
          onAddTagClick: () => tagActionsRef.current.open(),
          onAddTag: (value, keepOpen, replacing) => tagActionsRef.current.add(value, keepOpen, replacing),
          onRemoveTag: (tag) => tagActionsRef.current.remove(tag),
          onCloseAdder: () => tagActionsRef.current.close(null),
          onTagMenu: (tag, x, y) => setTagMenu({ tag, x, y }),
          suggestTags: async () => {
            const res = await window.wrriter?.index?.getTags?.();
            return res?.ok ? res.value : [];
          }
        }),
        Extension.create({
          name: 'history',
          addProseMirrorPlugins() {
            return [
              history({ depth: 100, newGroupDelay: 500 }),
              keymap({
                'Mod-z': undo,
                'Mod-y': redo,
                'Mod-Shift-z': redo
              })
            ];
          }
        })
      ],
      editorProps: {
        attributes: {
          class: 'wrriter-prosemirror',
          spellcheck: 'true',
          lang: 'en'
        },
        handleClick(view, pos, event) {
          const target = event.target as HTMLElement;

          // 1. Task Item Checkbox Toggle
          const chkBtn = target.closest('.chk') || target.closest('[data-task-toggle]');
          if (chkBtn) {
            event.preventDefault();
            const $pos = view.state.doc.resolve(pos);
            for (let d = $pos.depth; d > 0; d--) {
              const node = $pos.node(d);
              if (node.type.name === 'taskItem') {
                const nodePos = $pos.before(d);
                const tr = toggleTaskItemTransaction(view.state.tr, nodePos, node.attrs)
                  .setMeta('addToHistory', false);
                view.dispatch(tr);
                return true;
              }
            }
          }

          // 2. Callout Fold Toggle
          const foldBtn = target.closest('.fold') || target.closest('[data-callout-fold]');
          if (foldBtn) {
            event.preventDefault();
            const $pos = view.state.doc.resolve(pos);
            for (let d = $pos.depth; d > 0; d--) {
              const node = $pos.node(d);
              if (node.type.name === 'callout') {
                const nodePos = $pos.before(d);
                const tr = toggleCalloutFoldTransaction(view.state.tr, nodePos, node.attrs)
                  .setMeta('addToHistory', false);
                view.dispatch(tr);
                return true;
              }
            }
          }

          // 4. Image Toolbar Actions (Align left, center, right, or remove)
          const alignBtn = target.closest('.phbar .fb[data-align]') as HTMLElement | null;
          if (alignBtn) {
            event.preventDefault();
            const align = alignBtn.getAttribute('data-align') as 'left' | 'center' | 'right';
            const $pos = view.state.doc.resolve(pos);
            for (let d = $pos.depth; d > 0; d--) {
              const node = $pos.node(d);
              if (node.type.name === 'image') {
                const nodePos = $pos.before(d);
                const tr = view.state.tr.setNodeMarkup(nodePos, undefined, {
                  ...node.attrs,
                  alignment: align
                });
                view.dispatch(tr);
                return true;
              }
            }
          }

          const removeBtn = target.closest('.phbar .fb[data-action="remove"]') as HTMLElement | null;
          if (removeBtn) {
            event.preventDefault();
            const $pos = view.state.doc.resolve(pos);
            for (let d = $pos.depth; d > 0; d--) {
              const node = $pos.node(d);
              if (node.type.name === 'image') {
                const nodePos = $pos.before(d);
                const tr = view.state.tr.delete(nodePos, nodePos + node.nodeSize);
                view.dispatch(tr);
                return true;
              }
            }
          }

          return false;
        },
        handleDoubleClick(view, pos, event) {
          const target = event.target as HTMLElement;

          // FileChip double-click opens default Windows app
          const chip = fileChipFromElement(view, target);
          if (chip) {
            event.preventDefault();
            const notePath = attachmentNotePath(shownPathRef.current, isQuickCapture);
            if (chip.path && !chip.missing && window.wrriter?.attachment?.open) {
              void window.wrriter.attachment.open({ notePath, path: chip.path });
            }
            return true;
          }

          // Image double-click resets back to natural size
          if (target.tagName === 'IMG' || target.closest('.phw')) {
            event.preventDefault();
            const $pos = view.state.doc.resolve(pos);
            for (let d = $pos.depth; d > 0; d--) {
              const node = $pos.node(d);
              if (node.type.name === 'image') {
                const nodePos = $pos.before(d);
                const tr = view.state.tr.setNodeMarkup(nodePos, undefined, {
                  ...node.attrs,
                  width: null
                });
                view.dispatch(tr);
                return true;
              }
            }
          }
          return false;
        },
        handleDOMEvents: {
          // A press on a link must not put the caret in it: a click beside it and the arrow keys
          // are how to edit one. Stopping the press here also stops handleClick, so links open below.
          mousedown(_view, event) {
            if (event.button !== 0 || event.shiftKey) return false;
            if (!(event.target as HTMLElement).closest(LINK_SELECTOR)) return false;
            event.preventDefault();
            return true;
          },
          click(_view, event) {
            return followClickedLink(event);
          },
          // The middle button, which opens a note in a new tab
          auxclick(_view, event) {
            return event.button === 1 && followClickedLink(event);
          },
          contextmenu(view, event) {
            const chip = fileChipFromElement(view, event.target as HTMLElement);
            if (chip) {
              event.preventDefault();
              setFileChipContextMenu({ x: event.clientX, y: event.clientY, ...chip });
              return true;
            }
            return false;
          }
        }
      },
      onTransaction({ editor: currentEditor }) {
        const frState = findReplacePluginKey.getState(currentEditor.state);
        if (frState) {
          setTotalMatches(frState.matches.length);
          setSkippedMatches(frState.skippedMatches);
          setCurrentMatchIndex(frState.activeIndex);
        }
      },
      onUpdate({ editor: currentEditor, transaction }) {
        if (transaction?.getMeta('isMetadataSync')) {
          return;
        }

        const currentPath = shownPathRef.current;
        if (currentPath === null && !isQuickCapture) return;

        const lookupKey = currentPath ?? '';
        const tab = tabsRef.current.get(lookupKey);
        if (tab) {
          tab.editorState = currentEditor.state;
          tab.isDirty = true;
          tab.editVersion = (tab.editVersion ?? 0) + 1;

          // Live title update
          const firstLine = extractTitleFromDoc(currentEditor.state.doc);
          // A note renamed by hand is shown under its file name, whatever its first line says
          const currentTitle = isQuickCapture
            ? firstLine || 'Quick note'
            : fileFollowsTitle(tab.initialFileName, tab.initialTitle)
              ? firstLine || tab.title
              : noteTitle(firstLine, tab.initialFileName);
          if (currentTitle !== tab.title) {
            tab.title = currentTitle;
            flushSync(() => {
              onTitleChangeRef.current?.(currentTitle);
              setTabsList(Array.from(tabsRef.current.values()));
            });
          }

          // Live word and character count
          const docText = currentEditor.state.doc.textBetween(0, currentEditor.state.doc.content.size, ' ');
          const words = docText.trim() ? docText.trim().split(/\s+/).length : 0;
          setWordCount(words);
          setCharCount(docText.length);
          setIsSaving(true);

          // Debounced typing autosave (1 second pause)
          if (autosaveTimeoutRef.current) {
            clearTimeout(autosaveTimeoutRef.current);
          }
          autosaveTimeoutRef.current = setTimeout(() => {
            void saveTabSession(tab);
          }, 1000);
        }
      }
    });

    editorRef.current = editor;

    if (isQuickCapture) {
      const initialTab: TabSession = {
        path: '',
        title: 'Quick note',
        editorState: editor.state,
        scrollTop: 0,
        isDirty: false,
        originalBytes: new Uint8Array(0),
        initialFileName: '',
        initialTitle: 'Quick note'
      };
      tabsRef.current.set('', initialTab);
      setActiveTabPath('');
      activePathRef.current = '';
      shownPathRef.current = '';
      editor.commands.setContent('');
      editor.commands.focus('start');
    }

    // Window close / quit: never let the window go while text is unsaved. The close is held
    // back, every note is saved, and the close is asked for again once all of it is on disk.
    // If a note cannot be saved, the window stays open and says why.
    let unloadFlush: Promise<void> | null = null;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      const pending =
        saveInFlightRef.current.size > 0 ||
        Array.from(tabsRef.current.values()).some((tab) => hasUnsavedText(tab));
      if (!pending) return;

      event.preventDefault();
      event.returnValue = '';

      if (unloadFlush) return;
      unloadFlush = (async () => {
        const { failed } = await flushOpenTabsRef.current();
        unloadFlush = null;
        if (failed.length === 0) {
          void window.wrriter?.window?.close?.();
        } else {
          // A Quit that asked for this close is off
          void window.wrriter?.window?.closeBlocked?.();
          onNoticeRef.current?.(
            closeBlockedNotice(
              failed.map((tab) => tab.title),
              failed[0]?.saveFailure ?? 'unknown error'
            )
          );
        }
      })();
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    // Flush active or targeted note on demand (e.g. before drag-out to desktop)
    const handleFlushNote = (e: Event) => {
      const customEvent = e as CustomEvent<{ path?: string; pending?: Promise<boolean>[] }>;
      // A caller that must wait (Open in main window) hands over a list; the save is added to it
      const pending = customEvent.detail?.pending;
      if (Array.isArray(pending)) {
        // This save writes everything; the waiting autosave would only write it again
        if (autosaveTimeoutRef.current) {
          clearTimeout(autosaveTimeoutRef.current);
          autosaveTimeoutRef.current = null;
        }
        pending.push(flushOpenTabsRef.current().then(({ failed }) => failed.length === 0));
        return;
      }
      const targetPath = customEvent.detail?.path;
      for (const tab of tabsRef.current.values()) {
        if ((!targetPath || tab.path === targetPath) && tab.isDirty) {
          void saveTabSession(tab);
        }
      }
    };
    window.addEventListener('wrriter:flush-note', handleFlushNote);

    // Another vault is about to be shown. Every note is saved into this one and no more typing is
    // taken: the editor is then either replaced, or told to stay.
    const saveBeforeLeaving = async (): Promise<boolean> => {
      const { failed } = await flushOpenTabsRef.current();
      if (failed.length > 0) {
        onNoticeRef.current?.(
          vaultChangeBlockedNotice(
            failed.map((tab) => tab.title),
            failed[0]?.saveFailure ?? 'unknown error'
          )
        );
        return false;
      }
      const shown = tabsRef.current.get(shownPathRef.current ?? '');
      if (shown) await checkRenameOnLeaveRef.current?.(shown);
      return true;
    };
    const handleLeaveVault = (e: Event) => {
      leavingVaultRef.current = true;
      editor.setEditable(false, false);
      if (autosaveTimeoutRef.current) {
        clearTimeout(autosaveTimeoutRef.current);
        autosaveTimeoutRef.current = null;
      }
      (e as CustomEvent<{ pending: Promise<boolean>[] }>).detail.pending.push(saveBeforeLeaving());
    };
    const handleStayInVault = () => {
      leavingVaultRef.current = false;
      editor.setEditable(true, false);
    };
    window.addEventListener(LEAVE_VAULT_EVENT, handleLeaveVault);
    window.addEventListener(STAY_IN_VAULT_EVENT, handleStayInVault);

    return () => {
      window.removeEventListener(LEAVE_VAULT_EVENT, handleLeaveVault);
      window.removeEventListener(STAY_IN_VAULT_EVENT, handleStayInVault);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      window.removeEventListener('wrriter:flush-note', handleFlushNote);
      if (autosaveTimeoutRef.current) {
        clearTimeout(autosaveTimeoutRef.current);
      }
      editor.destroy();
      editorRef.current = null;
    };
  }, [saveTabSession, notifyTabs, isQuickCapture]);

  // Tabs restored after a restart. Declared before the effect below so the tabs exist when the
  // active note is opened, which keeps it in its saved place in the strip.
  useEffect(() => {
    if (!restoredTabs || restoredTabs.length === 0 || isQuickCapture) return;

    let added = false;
    for (const restored of restoredTabs) {
      if (tabsRef.current.has(restored.path)) continue;
      tabsRef.current.set(restored.path, {
        path: restored.path,
        isStub: true,
        title: restored.title,
        editorState: null,
        scrollTop: 0,
        isDirty: false,
        originalBytes: new Uint8Array(0),
        initialFileName: restored.path.split('/').pop() ?? restored.path,
        initialTitle: restored.title
      });
      added = true;
    }
    if (added) notifyTabs();

    // A saved tab whose note was deleted or moved while Wrriter was closed is dropped quietly.
    // The active note is left to the normal open, which reads it anyway.
    let cancelled = false;
    void (async () => {
      const read = window.wrriter?.note?.read;
      if (!read) return;
      const candidates = restoredTabs.map((t) => t.path).filter((p) => p !== activePathRef.current);
      for (let i = 0; i < candidates.length; i += 8) {
        const results = await Promise.all(
          candidates.slice(i, i + 8).map(async (p) => ({ p, res: await read({ path: p }) }))
        );
        if (cancelled) return;
        let removed = false;
        for (const { p, res } of results) {
          if (!res.ok && res.error.kind === 'notFound' && tabsRef.current.get(p)?.isStub) {
            tabsRef.current.delete(p);
            removed = true;
          }
        }
        if (removed) notifyTabs();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [restoredTabs, isQuickCapture, notifyTabs]);

  // Handle activeNotePath changes (load, switch tabs, save previous)
  useEffect(() => {
    const editor = editorRef.current;
    if (!editor || isQuickCapture) return;
    if (!activeNotePath) {
      setActiveTabPath(null);
      activePathRef.current = null;
      shownPathRef.current = null;
      editor.view.updateState(createFreshNoteState(editor.state, markdownToTipTapDoc('')));
      return;
    }

    const switchNote = async () => {
      const prevPath = activeTabPath;

      // If the target tab is already loaded and active, avoid redundant re-renders or resets
      if (
        prevPath === activeNotePath &&
        tabsRef.current.has(activeNotePath) &&
        !tabsRef.current.get(activeNotePath)?.isStub
      ) {
        return;
      }

      // Asked now, before anything is awaited: did a plain click open this note (it takes the
      // place of the current tab) or Ctrl+click / middle-click (it gets a new tab)?
      const replaceCurrent =
        !tabsRef.current.has(activeNotePath) && Boolean(shouldReplaceCurrentTabRef.current?.(activeNotePath));
      let replaceIndex = -1;

      // 1. Save and remember previous tab state
      if (prevPath && prevPath !== activeNotePath) {
        const prevTab = tabsRef.current.get(prevPath);
        if (prevTab) {
          prevTab.editorState = editor.state;
          prevTab.savedSelection = {
            from: editor.state.selection.from,
            to: editor.state.selection.to
          };
          prevTab.findBarState = { ...findBarStateRef.current };
          if (scrollRef.current) {
            prevTab.scrollTop = scrollRef.current.scrollTop;
          }
          if (hasUnsavedText(prevTab)) {
            await saveTabSession(prevTab);
          }
          // A note whose text is not on disk stays open and keeps retrying; renaming it
          // now would move the file away from the path the retry writes to.
          let prevKey = prevPath;
          if (!hasUnsavedText(prevTab)) {
            prevKey = await checkRenameOnLeave(prevTab);
          }

          // A plain click: the new note takes the place of this tab, which is closed now that
          // it is saved. A tab whose text could not be saved is kept (planTabOpen opens a new one).
          const plan = planTabOpen({
            openPaths: Array.from(tabsRef.current.keys()),
            currentPath: prevKey,
            targetPath: activeNotePath,
            replaceCurrent,
            currentHasUnsavedText: hasUnsavedText(tabsRef.current.get(prevKey) ?? prevTab)
          });
          if (plan.kind === 'replace') {
            replaceIndex = plan.replaceIndex;
            const closing = tabsRef.current.get(prevKey);
            if (closing) retrySchedulerRef.current?.cancel(closing);
            tabsRef.current.delete(prevKey);
          }
        }
      }

      // 2. Check if destination tab already exists in memory
      let targetTab = tabsRef.current.get(activeNotePath);

      // A tab restored after a restart has no text yet: it is read from disk now, in its place
      if (!targetTab || targetTab.isStub) {
        let rawText = '';
        let originalBytes: Uint8Array = new Uint8Array(0);
        const fileName = activeNotePath.split('/').pop() ?? activeNotePath;
        const initialBase = fileName.replace(/\.md$/i, '');
        let title = initialBase;
        let heading = initialBase;
        let tags: readonly string[] = [];
        let status: string | null = null;
        let created: string | null = null;
        let isBrokenFrontmatter = false;
        let frontmatterRaw = '';
        let dateLine = formatNoteDate(Date.now());

        if (window.wrriter?.note?.read) {
          const res = await window.wrriter.note.read({ path: activeNotePath });
          if (res.ok) {
            rawText = res.value.text;
            originalBytes = encodeUtf8(rawText);
            const mtime = res.value.modified || Date.now();
            dateLine = formatNoteDate(mtime);

            ({ title, heading, tags, status, created, isBrokenFrontmatter, frontmatterRaw } = readNoteFields(
              rawText,
              initialBase
            ));
            if (isBrokenFrontmatter) {
              onNoticeRef.current?.('Broken frontmatter: shown as text and kept as it is unless you edit it');
            }
          }
        }

        const docJson = markdownToTipTapDoc(rawText);
        // A note just made from its title: a line to type on below the heading. Nothing is written
        // for it until something is typed.
        const belowTitle = caretBelowTitleRef.current === activeNotePath;
        caretBelowTitleRef.current = null;
        if (belowTitle && docJson.content?.[docJson.content.length - 1]?.type === 'heading') {
          docJson.content.push({ type: 'paragraph' });
        }
        targetTab = {
          path: activeNotePath,
          title,
          editorState: null,
          scrollTop: 0,
          isDirty: false,
          originalBytes,
          lastSavedText: rawText,
          initialFileName: fileName,
          initialTitle: heading,
          tags,
          status,
          created,
          isBrokenFrontmatter,
          frontmatterRaw,
          dateLine,
          findBarState: {
            isOpen: false,
            isReplaceOpen: false,
            searchTerm: sessionFindMemory.searchTerm,
            replaceText: sessionFindMemory.replaceText,
            matchCase: sessionFindMemory.matchCase,
            wholeWord: sessionFindMemory.wholeWord,
            activeIndex: 0
          }
        };
        tabsRef.current.set(activeNotePath, targetTab);
        // It takes the place in the strip of the tab it replaced
        if (replaceIndex >= 0) {
          tabsRef.current = moveToIndex(tabsRef.current, activeNotePath, replaceIndex);
        }

        // Load the note into a fresh state so this tab starts with an empty undo history
        showNoteState(editor.view, createFreshNoteState(editor.state, docJson), targetTab.path);
        refreshFileChipsRef.current(editor, targetTab.path);
        editor.view.dispatch(
          editor.state.tr.setMeta(propertiesLinePluginKey, { tags, status })
        );
        if (belowTitle) editor.commands.focus('end');
        targetTab.editorState = editor.state;
        onTitleChangeRef.current?.(title);
        setActiveTags(tags);
        setActiveStatus(status);
        setActiveDateLine(dateLine);
      } else if (targetTab.editorState) {
        // Swap EditorState in O(1) time without re-mounting editor DOM
        showNoteState(editor.view, targetTab.editorState, targetTab.path);
        refreshFileChipsRef.current(editor, targetTab.path);
        if (targetTab.savedSelection) {
          try {
            const maxPos = editor.state.doc.content.size;
            const from = Math.min(targetTab.savedSelection.from, maxPos);
            const to = Math.min(targetTab.savedSelection.to, maxPos);
            editor.commands.setTextSelection({ from, to });
          } catch {}
        }
        editor.view.dispatch(
          editor.state.tr.setMeta(propertiesLinePluginKey, {
            tags: targetTab.tags || [],
            status: targetTab.status || null
          })
        );
        onTitleChangeRef.current?.(targetTab.title);
        setActiveTags(targetTab.tags || []);
        setActiveStatus(targetTab.status || null);
        setActiveDateLine(targetTab.dateLine || '');
      } else {
        // Target tab in memory but editorState cleared (e.g. quietly reloaded in place while in background)
        const rawText = targetTab.lastSavedText ?? (targetTab.originalBytes.length > 0 ? new TextDecoder().decode(targetTab.originalBytes) : '');
        const docJson = markdownToTipTapDoc(rawText);
        showNoteState(editor.view, createFreshNoteState(editor.state, docJson), targetTab.path);
        refreshFileChipsRef.current(editor, targetTab.path);
        editor.view.dispatch(
          editor.state.tr.setMeta(propertiesLinePluginKey, {
            tags: targetTab.tags || [],
            status: targetTab.status || null
          })
        );
        targetTab.editorState = editor.state;
        if (targetTab.savedSelection) {
          try {
            const maxPos = editor.state.doc.content.size;
            const from = Math.min(targetTab.savedSelection.from, maxPos);
            const to = Math.min(targetTab.savedSelection.to, maxPos);
            editor.commands.setTextSelection({ from, to });
          } catch {}
        }
        onTitleChangeRef.current?.(targetTab.title);
        setActiveTags(targetTab.tags || []);
        setActiveStatus(targetTab.status || null);
        setActiveDateLine(targetTab.dateLine || '');
      }

      // Restore destination tab's findBarState
      if (targetTab.findBarState) {
        setFindBarState(targetTab.findBarState);
        findBarStateRef.current = targetTab.findBarState;
        if (targetTab.findBarState.isOpen) {
          editor.commands.setFindState({
            searchTerm: targetTab.findBarState.searchTerm,
            replaceText: targetTab.findBarState.replaceText,
            options: {
              matchCase: targetTab.findBarState.matchCase,
              wholeWord: targetTab.findBarState.wholeWord
            },
            activeIndex: targetTab.findBarState.activeIndex
          });
        } else {
          editor.commands.clearFind();
        }
      } else {
        const defaultState: FindBarState = {
          isOpen: false,
          isReplaceOpen: false,
          searchTerm: sessionFindMemory.searchTerm,
          replaceText: sessionFindMemory.replaceText,
          matchCase: sessionFindMemory.matchCase,
          wholeWord: sessionFindMemory.wholeWord,
          activeIndex: 0
        };
        targetTab.findBarState = defaultState;
        setFindBarState(defaultState);
        findBarStateRef.current = defaultState;
        editor.commands.clearFind();
      }

      // Restore scroll position
      if (scrollRef.current && targetTab) {
        scrollRef.current.scrollTop = targetTab.scrollTop;
      }

      // Compute word count for active note
      if (editor) {
        const docText = editor.state.doc.textBetween(0, editor.state.doc.content.size, ' ');
        const words = docText.trim() ? docText.trim().split(/\s+/).length : 0;
        setWordCount(words);
        setCharCount(docText.length);
      }

      shownPathRef.current = activeNotePath;
      setActiveTabPath(activeNotePath);
      notifyTabs();
    };

    void switchNote();
  }, [activeNotePath, activeTabPath, saveTabSession, checkRenameOnLeave, notifyTabs]);

  // Outside changes handler (quiet reload if clean; save (External).md if dirty; notify if deleted)
  const checkExternalChanges = useCallback(async () => {
    for (const tab of tabsRef.current.values()) {
      // During a change of vault a read could answer from the other vault
      if (leavingVaultRef.current) return;
      if (!window.wrriter?.note?.read) continue;
      // A restored tab that was never opened has nothing here to compare
      if (tab.isStub) continue;
      // A note being saved is left to the save, which looks at the file itself
      if (saveInFlightRef.current.has(tab) || tab.isBeingDeleted) continue;
      const seen = tab.lastSavedText;
      const res = await window.wrriter.note.read({ path: tab.path });
      // Saved while it was being read: what was read may be the older text
      if (saveInFlightRef.current.has(tab) || tab.lastSavedText !== seen) continue;
      // Deleted while it was being read: that is not news to the user
      if (tab.isBeingDeleted || tab.isRemoved) continue;
      if (!res.ok) {
        if (tab.originalBytes.length > 0 && !tab._deletedNotified) {
          tab._deletedNotified = true;
          onNoticeRef.current?.(`"${tab.title}" was moved or deleted outside Wrriter. Your text is kept in the tab.`);
        }
        continue;
      }

      const diskText = res.value.text;
      const lastSavedText = tab.lastSavedText ?? (tab.originalBytes.length > 0 ? new TextDecoder().decode(tab.originalBytes) : '');
      const isDifferent = diskText !== lastSavedText;

      if (isDifferent) {
        const diskBytes = encodeUtf8(diskText);
        if (!tab.isDirty) {
          tab.originalBytes = diskBytes;
          tab.lastSavedText = diskText;
          // Title, tags, status and the rest follow the file, so a later save keeps them
          const fields = readNoteFields(diskText, tab.path.slice(tab.path.lastIndexOf('/') + 1).replace(/\.md$/i, ''));
          if (fields.isBrokenFrontmatter && !tab.isBrokenFrontmatter) {
            onNoticeRef.current?.('Broken frontmatter: shown as text and kept as it is unless you edit it');
          }
          const { heading, ...read } = fields;
          const retitled = read.title !== tab.title || heading !== tab.initialTitle;
          Object.assign(tab, read);
          if (retitled) {
            // As if the note had just been opened: the new title is not a reason to rename the file
            tab.initialTitle = heading;
            if (tab.path === shownPathRef.current) onTitleChangeRef.current?.(fields.title);
            notifyTabs();
          }
          tab.dateLine = formatNoteDate(res.value.modified || Date.now());
          if (tab.path === shownPathRef.current) setActiveDateLine(tab.dateLine);
          const newText = diskText;
          const docJson = markdownToTipTapDoc(newText);
          if (editorRef.current && tab.path === shownPathRef.current) {
            const currentSelection = editorRef.current.state.selection;
            editorRef.current.commands.setContent(docJson as JSONContent, { emitUpdate: false });
            try {
              const maxPos = editorRef.current.state.doc.content.size;
              const from = Math.min(currentSelection.from, maxPos);
              const to = Math.min(currentSelection.to, maxPos);
              editorRef.current.commands.setTextSelection({ from, to });
            } catch {}
            showProperties(tab);
          } else {
            // Note open in another tab updated in place; preserve its cursor
            if (tab.editorState) {
              tab.savedSelection = {
                from: tab.editorState.selection.from,
                to: tab.editorState.selection.to
              };
            }
            tab.editorState = null;
          }
        } else {
          if (!window.wrriter?.note?.save) continue;
          await settleOutsideChange(tab, diskText);
        }
      }
    }
  }, [notifyTabs, showProperties, settleOutsideChange]);

  useEffect(() => {
    let lastCheckTime = 0;
    let isChecking = false;
    let interval: ReturnType<typeof setInterval> | null = null;

    const performCheck = async () => {
      if (isChecking) return;
      isChecking = true;
      lastCheckTime = Date.now();
      try {
        await checkExternalChanges();
      } finally {
        isChecking = false;
      }
    };

    const resetInterval = () => {
      if (interval) clearInterval(interval);
      // A backup only: outside changes are noticed when main reports them and when the window gets focus
      interval = setInterval(() => {
        void performCheck();
      }, EXTERNAL_CHECK_SAFETY_MS);
    };

    const handleFocus = () => {
      const now = Date.now();
      if (!isChecking && now - lastCheckTime >= 1500) {
        void performCheck();
        resetInterval();
      }
    };

    window.addEventListener('focus', handleFocus);
    // Main says notes were rewritten (a link update job): show them now, not at the next poll
    const unsubscribeNoteSaved = subscribeToNoteSaved(window, () => {
      void performCheck();
      resetInterval();
    });
    resetInterval();

    return () => {
      window.removeEventListener('focus', handleFocus);
      unsubscribeNoteSaved();
      if (interval) clearInterval(interval);
    };
  }, [checkExternalChanges]);

  // Tab switching handler
  const handleSelectTab = (path: string) => {
    // activeTabPath is the note the editor is showing right now. It must not change here: the
    // switch effect compares it with the new activeNotePath to save the old note and load the
    // new one, and it sets it itself once the editor really shows the new note.
    onSelectTabRef.current?.(path);
  };

  // Close tab handler
  const handleCloseTab = async (e: React.MouseEvent | null, path: string) => {
    if (e) e.stopPropagation();
    const tab = tabsRef.current.get(path);
    if (tab) {
      if (hasUnsavedText(tab)) {
        const saved = await saveTabSession(tab);
        if (!saved) {
          // Closing now would throw the text away: keep the tab open
          onNoticeRef.current?.(closeBlockedNotice([tab.title], tab.saveFailure ?? 'unknown error'));
          return;
        }
      }
      // The note may be renamed to its title here: it is then found under its new path
      const finalPath = await checkRenameOnLeave(tab);
      retrySchedulerRef.current?.cancel(tab);
      const allKeys = Array.from(tabsRef.current.keys());
      const closedIndex = allKeys.indexOf(finalPath);
      tabsRef.current.delete(finalPath);

      if (activeTabPath === path) {
        const remaining = Array.from(tabsRef.current.keys());
        const next = getNextActiveTabAfterClose(closedIndex, remaining);
        // Not set here: the switch effect loads the next note and then sets activeTabPath
        onSelectTabRef.current?.(next);
      }
      notifyTabs();
    }
  };

  const handleCloseOtherTabs = useCallback(
    async (keepPath: string) => {
      const unsaved: TabSession[] = [];
      for (const [path, tab] of Array.from(tabsRef.current.entries())) {
        if (path !== keepPath) {
          if (hasUnsavedText(tab) && !(await saveTabSession(tab))) {
            unsaved.push(tab);
            continue;
          }
          await checkRenameOnLeave(tab);
          retrySchedulerRef.current?.cancel(tab);
        }
      }
      // Notes that could not be saved stay open so their text is not lost
      const remaining = new Map<string, TabSession>();
      for (const [path, tab] of tabsRef.current.entries()) {
        if (path === keepPath || unsaved.includes(tab)) remaining.set(path, tab);
      }
      if (unsaved.length > 0) {
        onNoticeRef.current?.(
          closeBlockedNotice(
            unsaved.map((tab) => tab.title),
            unsaved[0]?.saveFailure ?? 'unknown error'
          )
        );
      }
      tabsRef.current = remaining;
      notifyTabs();
      if (activeTabPath !== keepPath) {
        handleSelectTab(keepPath);
      }
    },
    [activeTabPath, handleSelectTab, notifyTabs, saveTabSession, checkRenameOnLeave]
  );

  const handleCloseTabsToRight = useCallback(
    async (targetPath: string) => {
      const keys = Array.from(tabsRef.current.keys());
      const targetIndex = keys.indexOf(targetPath);
      if (targetIndex === -1) return;

      const toClose = keys.slice(targetIndex + 1);
      const unsaved: TabSession[] = [];
      for (const path of toClose) {
        const tab = tabsRef.current.get(path);
        if (tab) {
          if (hasUnsavedText(tab) && !(await saveTabSession(tab))) {
            // Keep this tab open so its text is not lost
            unsaved.push(tab);
            continue;
          }
          const finalPath = await checkRenameOnLeave(tab);
          retrySchedulerRef.current?.cancel(tab);
          tabsRef.current.delete(finalPath);
        }
      }
      if (unsaved.length > 0) {
        onNoticeRef.current?.(
          closeBlockedNotice(
            unsaved.map((tab) => tab.title),
            unsaved[0]?.saveFailure ?? 'unknown error'
          )
        );
      }
      notifyTabs();
      if (activeTabPath && toClose.includes(activeTabPath) && !tabsRef.current.has(activeTabPath)) {
        handleSelectTab(targetPath);
      }
    },
    [activeTabPath, handleSelectTab, notifyTabs, saveTabSession, checkRenameOnLeave]
  );

  // Reorder tabs by drag & drop
  const handleReorderTabs = useCallback(
    (fromIndex: number, toIndex: number) => {
      const list = Array.from(tabsList);
      const [moved] = list.splice(fromIndex, 1);
      if (!moved) return;
      list.splice(toIndex, 0, moved);

      const reorderedMap = new Map<string, TabSession>();
      for (const item of list) {
        reorderedMap.set(item.path, item);
      }
      tabsRef.current = reorderedMap;
      setTabsList(list);
      notifyTabs();
    },
    [tabsList, notifyTabs]
  );

  // Unfolds the heading or callout that hides the active match, then scrolls the match into view
  const scrollToActiveMatch = useCallback(() => {
    setTimeout(() => {
      const editor = editorRef.current;
      if (editor) {
        const frState = findReplacePluginKey.getState(editor.state);
        const activeMatch = frState?.matches[frState.activeIndex];
        if (activeMatch) {
          const matchPos = activeMatch.from;
          window.dispatchEvent(new CustomEvent('wrriter:unfold-at', { detail: { pos: matchPos } }));
          const open = openCalloutsAt(editor.state, matchPos);
          if (open) editor.view.dispatch(open);
        }
      }
      const activeEl = containerRef.current?.querySelector('.wr-find-match-active, .wr-find-title-active');
      if (activeEl) {
        activeEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      }
    }, 0);
  }, []);

  const handleOpenFind = useCallback(
    (openReplace = false) => {
      const editor = editorRef.current;
      if (!editor) return;

      let term = findBarStateRef.current.searchTerm;
      // Pre-fill find input with editor's selected text if non-empty
      const { from, to } = editor.state.selection;
      // The selected word is then the current match, not the first one in the note
      let selectedAt: number | undefined;
      if (from < to) {
        const selected = editor.state.doc.textBetween(from, to, ' ');
        if (selected.trim() && !selected.includes('\n') && selected.length <= 100) {
          term = selected;
          selectedAt = from;
        }
      } else if (!term) {
        term = sessionFindMemory.searchTerm;
      }

      const updated: FindBarState = {
        isOpen: true,
        isReplaceOpen: openReplace ? true : findBarStateRef.current.isReplaceOpen,
        searchTerm: term,
        replaceText: findBarStateRef.current.replaceText || sessionFindMemory.replaceText,
        matchCase: findBarStateRef.current.matchCase || sessionFindMemory.matchCase,
        wholeWord: findBarStateRef.current.wholeWord || sessionFindMemory.wholeWord,
        activeIndex: 0
      };

      sessionFindMemory.searchTerm = updated.searchTerm;
      sessionFindMemory.replaceText = updated.replaceText;
      sessionFindMemory.matchCase = updated.matchCase;
      sessionFindMemory.wholeWord = updated.wholeWord;

      editor.commands.setFindState({
        searchTerm: updated.searchTerm,
        replaceText: updated.replaceText,
        options: {
          matchCase: updated.matchCase,
          wholeWord: updated.wholeWord
        },
        activeIndex: 0,
        ...(selectedAt !== undefined && { activeFrom: selectedAt })
      });
      updated.activeIndex = findReplacePluginKey.getState(editor.state)?.activeIndex ?? 0;

      setFindBarState(updated);
      findBarStateRef.current = updated;

      const activeTab = tabsRef.current.get(activePathRef.current ?? '');
      if (activeTab) {
        activeTab.findBarState = updated;
      }

      scrollToActiveMatch();
    },
    [scrollToActiveMatch]
  );

  const handleCloseFind = useCallback(() => {
    const editor = editorRef.current;
    const updated: FindBarState = {
      ...findBarStateRef.current,
      isOpen: false
    };

    setFindBarState(updated);
    findBarStateRef.current = updated;

    if (editor) {
      editor.commands.clearFind();
      editor.commands.focus();
    }

    const activeTab = tabsRef.current.get(activePathRef.current ?? '');
    if (activeTab) {
      activeTab.findBarState = updated;
    }
  }, []);

  const handleSearchChange = useCallback(
    (term: string) => {
      const editor = editorRef.current;
      sessionFindMemory.searchTerm = term;

      const updated: FindBarState = {
        ...findBarStateRef.current,
        searchTerm: term,
        activeIndex: 0
      };

      setFindBarState(updated);
      findBarStateRef.current = updated;

      if (editor) {
        editor.commands.setFindState({
          searchTerm: term,
          options: {
            matchCase: updated.matchCase,
            wholeWord: updated.wholeWord
          },
          activeIndex: 0
        });
      }

      const activeTab = tabsRef.current.get(activePathRef.current ?? '');
      if (activeTab) {
        activeTab.findBarState = updated;
      }

      scrollToActiveMatch();
    },
    [scrollToActiveMatch]
  );

  const handleReplaceChange = useCallback((replacement: string) => {
    sessionFindMemory.replaceText = replacement;

    const updated: FindBarState = {
      ...findBarStateRef.current,
      replaceText: replacement
    };

    setFindBarState(updated);
    findBarStateRef.current = updated;

    const activeTab = tabsRef.current.get(activePathRef.current ?? '');
    if (activeTab) {
      activeTab.findBarState = updated;
    }
  }, []);

  const handleToggleMatchCase = useCallback(() => {
    const editor = editorRef.current;
    const nextVal = !findBarStateRef.current.matchCase;
    sessionFindMemory.matchCase = nextVal;

    const updated: FindBarState = {
      ...findBarStateRef.current,
      matchCase: nextVal,
      activeIndex: 0
    };

    setFindBarState(updated);
    findBarStateRef.current = updated;

    if (editor) {
      editor.commands.setFindState({
        options: {
          matchCase: nextVal,
          wholeWord: updated.wholeWord
        },
        activeIndex: 0
      });
    }

    const activeTab = tabsRef.current.get(activePathRef.current ?? '');
    if (activeTab) {
      activeTab.findBarState = updated;
    }

    scrollToActiveMatch();
  }, [scrollToActiveMatch]);

  const handleToggleWholeWord = useCallback(() => {
    const editor = editorRef.current;
    const nextVal = !findBarStateRef.current.wholeWord;
    sessionFindMemory.wholeWord = nextVal;

    const updated: FindBarState = {
      ...findBarStateRef.current,
      wholeWord: nextVal,
      activeIndex: 0
    };

    setFindBarState(updated);
    findBarStateRef.current = updated;

    if (editor) {
      editor.commands.setFindState({
        options: {
          matchCase: updated.matchCase,
          wholeWord: nextVal
        },
        activeIndex: 0
      });
    }

    const activeTab = tabsRef.current.get(activePathRef.current ?? '');
    if (activeTab) {
      activeTab.findBarState = updated;
    }

    scrollToActiveMatch();
  }, [scrollToActiveMatch]);

  const handleToggleReplace = useCallback(() => {
    const updated: FindBarState = {
      ...findBarStateRef.current,
      isReplaceOpen: !findBarStateRef.current.isReplaceOpen
    };

    setFindBarState(updated);
    findBarStateRef.current = updated;

    const activeTab = tabsRef.current.get(activePathRef.current ?? '');
    if (activeTab) {
      activeTab.findBarState = updated;
    }
  }, []);

  const handleNextMatch = useCallback(() => {
    const editor = editorRef.current;
    if (editor) {
      editor.commands.findNext();
      scrollToActiveMatch();
    }
  }, [scrollToActiveMatch]);

  const handlePrevMatch = useCallback(() => {
    const editor = editorRef.current;
    if (editor) {
      editor.commands.findPrev();
      scrollToActiveMatch();
    }
  }, [scrollToActiveMatch]);

  const handleReplaceCurrent = useCallback(() => {
    const editor = editorRef.current;
    if (editor) {
      editor.commands.replaceCurrent(findBarStateRef.current.replaceText);
      scrollToActiveMatch();
    }
  }, [scrollToActiveMatch]);

  const handleReplaceAll = useCallback(() => {
    const editor = editorRef.current;
    if (editor) {
      editor.commands.replaceAll(findBarStateRef.current.replaceText);
    }
  }, []);

  // Keyboard shortcut listener (Ctrl+F, Ctrl+H, F3, Shift+F3) & Palette commands
  useEffect(() => {
    const openLinkDialog = () => {
      const editor = editorRef.current;
      if (!editor) return;
      const refusal = linkRefusal(editor.state);
      if (refusal) {
        onNoticeRef.current?.(refusal);
        return;
      }
      setLinkDialogUrl(currentLinkAddress(editor.state));
      setIsLinkDialogOpen(true);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      // After a click on Replace the focus is on the find bar, not in the note, whose keys would undo it
      const historyStep = findBarStateRef.current.isOpen ? historyStepOutsideNote(e) : null;
      if (historyStep) {
        e.preventDefault();
        const view = editorRef.current?.view;
        if (view) (historyStep === 'undo' ? undo : redo)(view.state, view.dispatch);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        handleOpenFind(false);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'h' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        handleOpenFind(true);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        openLinkDialog();
      } else if (e.key === 'F3') {
        e.preventDefault();
        if (e.shiftKey) {
          handlePrevMatch();
        } else {
          handleNextMatch();
        }
      }
    };

    const handleFindPaletteCommand = () => handleOpenFind(false);
    const handleReplacePaletteCommand = () => handleOpenFind(true);

    const handleFoldAll = () => {
      if (editorRef.current) {
        const tr = editorRef.current.state.tr.setMeta(headingFoldingPluginKey, { type: 'foldAll' });
        editorRef.current.view.dispatch(tr);
      }
    };

    const handleUnfoldAll = () => {
      if (editorRef.current) {
        const tr = editorRef.current.state.tr.setMeta(headingFoldingPluginKey, { type: 'unfoldAll' });
        editorRef.current.view.dispatch(tr);
      }
    };

    const handleUnfoldAt = (e: Event) => {
      const customEvent = e as CustomEvent<{ pos: number }>;
      if (editorRef.current && customEvent.detail?.pos !== undefined) {
        const tr = editorRef.current.state.tr.setMeta(headingFoldingPluginKey, {
          type: 'unfoldAt',
          pos: customEvent.detail.pos
        });
        editorRef.current.view.dispatch(tr);
      }
    };

    // Palette commands for Slash Menu items
    const slashListeners: [string, () => void][] = SLASH_MENU_ITEMS.map((item) => [
      item.paletteCommand,
      () => {
        if (editorRef.current) {
          item.action(editorRef.current);
        }
      }
    ]);

    // Palette commands for formatting and block conversions
    const formatListeners: [string, () => void][] = [
      ['wrriter:format-bold', () => editorRef.current?.chain().focus().toggleBold().run()],
      ['wrriter:format-italic', () => editorRef.current?.chain().focus().toggleItalic().run()],
      ['wrriter:format-strikethrough', () => editorRef.current?.chain().focus().toggleStrike().run()],
      ['wrriter:format-code', () => editorRef.current?.chain().focus().toggleCode().run()],
      ['wrriter:format-link', openLinkDialog],
      ['wrriter:format-clear', () => editorRef.current?.chain().focus().unsetAllMarks().clearNodes().run()],
      ...COLOUR_PALETTE_COMMANDS.map(
        ({ id }) => [id, () => editorRef.current && applyColourCommand(editorRef.current, id)] as [string, () => void]
      ),
      ['wrriter:turn-into-paragraph', () => editorRef.current?.chain().focus().setParagraph().run()],
      ['wrriter:turn-into-heading-1', () => editorRef.current?.chain().focus().setHeading({ level: 1 }).run()],
      ['wrriter:turn-into-heading-2', () => editorRef.current?.chain().focus().setHeading({ level: 2 }).run()],
      ['wrriter:turn-into-heading-3', () => editorRef.current?.chain().focus().setHeading({ level: 3 }).run()],
      ['wrriter:turn-into-heading-4', () => editorRef.current?.chain().focus().setHeading({ level: 4 }).run()],
      ['wrriter:turn-into-heading-5', () => editorRef.current?.chain().focus().setHeading({ level: 5 }).run()],
      ['wrriter:turn-into-quote', () => editorRef.current?.chain().focus().toggleBlockquote().run()],
      ['wrriter:turn-into-code-block', () => editorRef.current?.chain().focus().toggleCodeBlock().run()],
      ['wrriter:turn-into-bullet-list', () => editorRef.current?.chain().focus().toggleBulletList().run()],
      ['wrriter:turn-into-numbered-list', () => editorRef.current?.chain().focus().toggleOrderedList().run()],
      ['wrriter:turn-into-task-list', () => editorRef.current?.chain().focus().toggleTaskList().run()]
    ];

    const handleCloseAllMenus = (except?: string) => {
      if (except !== 'slash-menu') setSlashMenuState(null);
      if (except !== 'floating-toolbar') setFloatingToolbarState(null);
      if (except !== 'tab-context-menu') setTabContextMenu(null);
      if (except !== 'file-chip-menu') setFileChipContextMenu(null);
    };

    const handleCloseTabCmd = () => {
      if (activePathRef.current) {
        void handleCloseTab(null, activePathRef.current);
      }
    };
    const handleCloseOthersCmd = () => {
      if (activePathRef.current) {
        void handleCloseOtherTabs(activePathRef.current);
      }
    };
    const handleCloseRightCmd = () => {
      if (activePathRef.current) {
        void handleCloseTabsToRight(activePathRef.current);
      }
    };
    const handleNextTabCmd = () => {
      const list = Array.from(tabsRef.current.keys());
      if (list.length > 1) {
        const curIdx = list.indexOf(activePathRef.current ?? '');
        const nextIdx = (curIdx + 1) % list.length;
        const nextPath = list[nextIdx];
        if (nextPath) handleSelectTab(nextPath);
      }
    };
    const handlePrevTabCmd = () => {
      const list = Array.from(tabsRef.current.keys());
      if (list.length > 1) {
        const curIdx = list.indexOf(activePathRef.current ?? '');
        const prevIdx = (curIdx - 1 + list.length) % list.length;
        const prevPath = list[prevIdx];
        if (prevPath) handleSelectTab(prevPath);
      }
    };
    // A note is about to be deleted. What was typed is saved first, so it goes to the Recycle Bin
    // with the note, and from then on no save runs until the delete has worked or failed.
    const handleNoteDeleting = (e: Event) => {
      const { path, pending } = (e as CustomEvent<NoteDeletingDetail>).detail;
      const tab = tabsRef.current.get(path);
      if (!tab || tab.isStub || tab.isBeingDeleted) return;
      tab.isBeingDeleted = true;
      // No more typing into a note that is going
      if (shownPathRef.current === path) editorRef.current?.setEditable(false, false);
      pending.push(
        (async () => {
          let saved = true;
          if (hasUnsavedText(tab)) saved = await saveTabSessionRef.current(tab);
          else await saveInFlightRef.current.get(tab);
          tab.deletion = new Promise<void>((release) => heldForDeleteRef.current.set(path, { tab, release }));
          return saved;
        })()
      );
    };

    // The delete is over, one way or the other: the saves that waited carry on
    const releaseAfterDelete = (path: string): TabSession | undefined => {
      const held = heldForDeleteRef.current.get(path);
      if (!held) return undefined;
      heldForDeleteRef.current.delete(path);
      held.tab.isBeingDeleted = false;
      held.tab.deletion = undefined;
      held.release();
      if (!leavingVaultRef.current) editorRef.current?.setEditable(true, false);
      return held.tab;
    };

    const handleNoteDeleteFailed = (e: Event) => {
      const tab = releaseAfterDelete((e as CustomEvent<NoteDeleteDetail>).detail.path);
      if (tab && hasUnsavedText(tab)) void saveTabSessionRef.current(tab);
    };

    const handleNoteDeleted = (e: Event) => {
      const customEvent = e as CustomEvent<{ path: string }>;
      const deletedPath = customEvent.detail?.path;
      if (!deletedPath) return;

      const tab = tabsRef.current.get(deletedPath);
      // Marked before the waiting saves are let go, so that none of them writes the file again
      for (const gone of [tab, heldForDeleteRef.current.get(deletedPath)?.tab]) {
        if (!gone) continue;
        gone.isRemoved = true;
        retrySchedulerRef.current?.cancel(gone);
      }
      releaseAfterDelete(deletedPath);
      if (tab) {
        tabsRef.current.delete(deletedPath);
        if (activePathRef.current === deletedPath) {
          setActiveTabPath(null);
          activePathRef.current = null;
        }
        notifyTabs();
      }
    };

    // A note or folder was renamed or moved: the open tabs follow the files, so a later save goes
    // to the new path instead of bringing the old file or folder back.
    const handlePathMoved = (e: Event) => {
      const move = (e as CustomEvent<PathMovedDetail>).detail;
      if (!move) return;
      const renames = new Map<string, string>();
      for (const path of tabsRef.current.keys()) {
        const next = remapMovedPath(path, move);
        if (next !== null && next !== path) renames.set(path, next);
      }
      if (renames.size === 0) return;
      for (const [path, next] of renames) {
        const tab = tabsRef.current.get(path);
        if (!tab) continue;
        tab.path = next;
        // A note renamed by hand keeps the name it was given: it is not renamed back to its title
        if (move.kind === 'note') {
          tab.initialFileName = next.slice(next.lastIndexOf('/') + 1);
          tab.title = noteTitle(tab.initialTitle, next);
          if (path === shownPathRef.current) onTitleChangeRef.current?.(tab.title);
        }
      }
      tabsRef.current = rekeyTabMap(tabsRef.current, renames);
      const shown = shownPathRef.current;
      if (shown !== null && renames.has(shown)) {
        shownPathRef.current = renames.get(shown)!;
        if (editorRef.current) setPictureNote(editorRef.current.view, renames.get(shown)!);
        setActiveTabPath(renames.get(shown)!);
      }
      notifyTabs();
      for (const [path, next] of renames) onPathChangeRef.current?.(path, next);
    };

    // A folder was deleted: its notes' tabs go, and no save may bring the files back
    const handleFolderDeleted = (e: Event) => {
      const folderPath = (e as CustomEvent<FolderDeletedDetail>).detail?.path;
      if (!folderPath) return;
      const keys = Array.from(tabsRef.current.keys());
      const gone = keys.filter((path) => isInsideDeletedFolder(path, folderPath));
      if (gone.length === 0) return;
      const activeIndex = keys.indexOf(activePathRef.current ?? '');
      const activeGone = activePathRef.current !== null && gone.includes(activePathRef.current);
      for (const path of gone) {
        const tab = tabsRef.current.get(path);
        if (tab) {
          tab.isRemoved = true;
          retrySchedulerRef.current?.cancel(tab);
        }
        tabsRef.current.delete(path);
      }
      notifyTabs();
      if (activeGone) {
        const next = getNextActiveTabAfterClose(activeIndex, Array.from(tabsRef.current.keys()));
        onSelectTabRef.current?.(next);
      }
    };

    window.addEventListener(PATH_MOVED_EVENT, handlePathMoved);
    window.addEventListener(FOLDER_DELETED_EVENT, handleFolderDeleted);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('wrriter:find-in-note', handleFindPaletteCommand);
    window.addEventListener('wrriter:replace-in-note', handleReplacePaletteCommand);
    window.addEventListener('wrriter:fold-all', handleFoldAll);
    window.addEventListener('wrriter:unfold-all', handleUnfoldAll);
    window.addEventListener('wrriter:unfold-at', handleUnfoldAt);
    const stopMenusClosed = onMenusClosed(handleCloseAllMenus);
    window.addEventListener('wrriter:close-tab', handleCloseTabCmd);
    window.addEventListener('wrriter:close-other-tabs', handleCloseOthersCmd);
    window.addEventListener('wrriter:close-tabs-to-right', handleCloseRightCmd);
    window.addEventListener('wrriter:next-tab', handleNextTabCmd);
    window.addEventListener('wrriter:prev-tab', handlePrevTabCmd);
    window.addEventListener('wrriter:note-deleted', handleNoteDeleted);
    window.addEventListener(NOTE_DELETING_EVENT, handleNoteDeleting);
    window.addEventListener(NOTE_DELETE_FAILED_EVENT, handleNoteDeleteFailed);
    slashListeners.forEach(([event, handler]) => window.addEventListener(event, handler));
    formatListeners.forEach(([event, handler]) => window.addEventListener(event, handler));

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('wrriter:find-in-note', handleFindPaletteCommand);
      window.removeEventListener('wrriter:replace-in-note', handleReplacePaletteCommand);
      window.removeEventListener('wrriter:fold-all', handleFoldAll);
      window.removeEventListener('wrriter:unfold-all', handleUnfoldAll);
      window.removeEventListener('wrriter:unfold-at', handleUnfoldAt);
      stopMenusClosed();
      window.removeEventListener('wrriter:close-tab', handleCloseTabCmd);
      window.removeEventListener('wrriter:close-other-tabs', handleCloseOthersCmd);
      window.removeEventListener('wrriter:close-tabs-to-right', handleCloseRightCmd);
      window.removeEventListener('wrriter:next-tab', handleNextTabCmd);
      window.removeEventListener('wrriter:prev-tab', handlePrevTabCmd);
      window.removeEventListener('wrriter:note-deleted', handleNoteDeleted);
      window.removeEventListener(NOTE_DELETING_EVENT, handleNoteDeleting);
      window.removeEventListener(NOTE_DELETE_FAILED_EVENT, handleNoteDeleteFailed);
      window.removeEventListener(PATH_MOVED_EVENT, handlePathMoved);
      window.removeEventListener(FOLDER_DELETED_EVENT, handleFolderDeleted);
      slashListeners.forEach(([event, handler]) => window.removeEventListener(event, handler));
      formatListeners.forEach(([event, handler]) => window.removeEventListener(event, handler));
    };
  }, [handleOpenFind, handleNextMatch, handlePrevMatch, handleCloseOtherTabs, handleCloseTabsToRight]);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        width: '100%',
        position: 'relative'
      }}
    >
      {/* Floating Find and Replace Bar (Ctrl+F / Ctrl+H) */}
      <FindBar
        isOpen={findBarState.isOpen}
        isReplaceOpen={findBarState.isReplaceOpen}
        searchTerm={findBarState.searchTerm}
        replaceText={findBarState.replaceText}
        matchCase={findBarState.matchCase}
        wholeWord={findBarState.wholeWord}
        currentIndex={currentMatchIndex}
        totalMatches={totalMatches}
        skippedMatches={skippedMatches}
        onSearchChange={handleSearchChange}
        onReplaceChange={handleReplaceChange}
        onToggleMatchCase={handleToggleMatchCase}
        onToggleWholeWord={handleToggleWholeWord}
        onToggleReplace={handleToggleReplace}
        onNext={handleNextMatch}
        onPrev={handlePrevMatch}
        onReplaceCurrent={handleReplaceCurrent}
        onReplaceAll={handleReplaceAll}
        onClose={handleCloseFind}
      />

      {/* Scrollable Note Content Column */}
      <div
        ref={scrollRef}
        className="edscroll"
        onMouseDownCapture={(e) => {
          const view = editorRef.current?.view;
          const scroller = e.currentTarget;
          if (!view || e.button !== 0 || e.shiftKey) return;
          // A press on the scrollbar scrolls
          if (e.target === scroller && (e.nativeEvent.offsetX >= scroller.clientWidth || e.nativeEvent.offsetY >= scroller.clientHeight)) return;
          if (placeCaretNear(view, scroller, e.nativeEvent)) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        style={{
          flex: 1,
          overflowY: 'auto',
          overflowX: 'auto'
        }}
      >
        <div
          className="col"
          style={{
            '--col-gut': `${noteMargin}px`,
            paddingLeft: noteMargin,
            paddingRight: noteMargin,
            paddingTop: 48,
            paddingBottom: 64,
            minWidth: `calc(360px + ${noteMargin * 2}px)`
          } as React.CSSProperties}
        >
          {/* Centred Date Line: 13px third text, 16px above title */}
          {activeDateLine && (
            <div className="meta">{activeDateLine}</div>
          )}

          {/* TipTap Live Editor DOM Container (Properties line rendered under title by PropertiesLineExtension) */}
          <div ref={containerRef} className="editor-container" />

          {/* Backlinks from the index with containing line snippets */}
          {activeTabPath && backlinks.length > 0 && (
            <div className="note-backlinks">
              <button
                type="button"
                className="note-backlinks-header"
                onClick={() => setBacklinksExpanded((prev) => !prev)}
              >
                <span>Backlinks</span>
                <span className="note-backlinks-count">{backlinks.length}</span>
              </button>
              {backlinksExpanded && (
                <BacklinksList
                  items={backlinks}
                  onOpen={(sourcePath) => onOpenNote?.(sourcePath)}
                />
              )}
            </div>
          )}
        </div>
      </div>

      {/* Slash Menu, Wikilink Suggest, and Floating Toolbar Overlays */}
      <SlashMenu
        editor={editorRef.current}
        menuState={slashMenuState}
        onClose={() => setSlashMenuState(null)}
      />

      <WikilinkSuggest
        editor={editorRef.current}
        suggestState={wikilinkSuggestState}
        availableNotes={availableNotesRef.current}
        onClose={() => {
          setWikilinkSuggestState(null);
          const view = editorRef.current?.view;
          if (view) closeWikilinkSuggest(view);
        }}
        onSelectCurrentRef={onSelectWikilinkSuggestRef}
      />

      <FloatingToolbar
        editor={editorRef.current}
        toolbarState={floatingToolbarState}
        onClose={() => setFloatingToolbarState(null)}
      />

      {/* Tab Context Menu */}
      {tabContextMenu && (
        <ContextMenu
          isOpen={true}
          x={tabContextMenu.x}
          y={tabContextMenu.y}
          onClose={() => setTabContextMenu(null)}
          items={[
            {
              id: 'close-tab',
              label: 'Close tab',
              icon: <XIcon />,
              shortcut: 'Ctrl+W',
              onClick: () => handleCloseTab(null, tabContextMenu.tabPath)
            },
            {
              id: 'close-other-tabs',
              label: 'Close other tabs',
              icon: <CloseOthersIcon />,
              onClick: () => handleCloseOtherTabs(tabContextMenu.tabPath)
            },
            {
              id: 'close-tabs-right',
              label: 'Close tabs to the right',
              icon: <CloseToRightIcon />,
              onClick: () => handleCloseTabsToRight(tabContextMenu.tabPath)
            },
            { id: 'div-1', label: '', isDivider: true },
            {
              id: 'show-in-explorer',
              label: 'Show in File Explorer',
              icon: <ShowInExplorerIcon />,
              onClick: () => {
                if (window.wrriter?.showItemInFolder) {
                  void window.wrriter.showItemInFolder(tabContextMenu.tabPath);
                }
              }
            },
            {
              id: 'pop-out',
              label: 'Pop out',
              icon: <PopOutIcon />,
              onClick: () => {
                void window.wrriter?.capture?.openPopOut({ path: tabContextMenu.tabPath });
              }
            }
          ]}
        />
      )}

      {/* Table options (the three dots above a table) */}
      {tableMenu && (
        <ContextMenu
          isOpen
          menuId="table-menu"
          x={tableMenu.x}
          y={tableMenu.y}
          items={tableMenu.items.map((it) => ({ ...it, icon: TABLE_MENU_ICONS[it.id] }))}
          onClose={() => setTableMenu(null)}
        />
      )}
      {/* FileChip Context Menu */}
      {fileChipContextMenu && (
        <ContextMenu
          isOpen={true}
          x={fileChipContextMenu.x}
          y={fileChipContextMenu.y}
          menuId="file-chip-menu"
          onClose={() => setFileChipContextMenu(null)}
          items={[
            {
              id: 'open',
              label: 'Open',
              icon: <OpenFileIcon />,
              isDisabled: fileChipContextMenu.missing,
              onClick: () => runFileChipAction('open', fileChipContextMenu)
            },
            {
              id: 'show-in-explorer',
              label: 'Show in File Explorer',
              icon: <ShowInExplorerIcon />,
              isDisabled: fileChipContextMenu.missing,
              onClick: () => runFileChipAction('show', fileChipContextMenu)
            },
            {
              id: 'copy',
              label: 'Copy',
              icon: <CopyIcon />,
              isDisabled: fileChipContextMenu.missing,
              onClick: () => runFileChipAction('copy', fileChipContextMenu)
            },
            { id: 'div-1', label: '', isDivider: true },
            {
              id: 'remove',
              label: 'Remove from note',
              icon: <RemoveIcon />,
              isDanger: true,
              onClick: () => runFileChipAction('remove', fileChipContextMenu)
            }
          ]}
        />
      )}

      {/* 32px TabStrip along the bottom of the editor pane */}
      {!hideTabStrip && (
        <TabStrip
          showNoteInfo={showNoteInfo}
          tabs={tabsList.map((t) => ({ path: t.path, title: t.title }))}
          activeTabPath={activeTabPath}
          onSelectTab={handleSelectTab}
          onCloseTab={(path) => void handleCloseTab(null, path)}
          onNewTab={() => window.dispatchEvent(new CustomEvent('wrriter:new-note'))}
          onReorderTabs={handleReorderTabs}
          onContextMenu={(e, tabPath) => setTabContextMenu({ x: e.clientX, y: e.clientY, tabPath })}
          savedState={saveFailed ? 'failed' : isSaving ? 'saving' : 'saved'}
          wordCount={wordCount}
          charCount={charCount}
        />
      )}
      {/* Right-click menu of a tag under the title */}
      {tagMenu && (
        <ContextMenu
          menuId="note-tag-menu"
          isOpen={true}
          x={tagMenu.x}
          y={tagMenu.y}
          items={[
            {
              id: 'tag-change-here',
              label: 'Change in this note',
              icon: <ReplaceIcon />,
              onClick: () => {
                if (tagTab()) showAdder({ replacing: tagMenu.tag });
              }
            },
            {
              id: 'tag-rename-everywhere',
              label: 'Rename everywhere…',
              icon: <RenameIcon />,
              onClick: () =>
                window.dispatchEvent(new CustomEvent('wrriter:rename-tag', { detail: { tag: tagMenu.tag } }))
            },
            {
              id: 'tag-remove-here',
              label: 'Remove from this note',
              icon: <RemoveIcon />,
              onClick: () => handleRemoveTag(tagMenu.tag)
            }
          ]}
          onClose={() => setTagMenu(null)}
        />
      )}

      {/* Set Status Dialog */}
      <Dialog
        isOpen={isSetStatusOpen}
        onClose={() => setIsSetStatusOpen(false)}
        title="Set status"
        width={380}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleConfirmSetStatus();
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' }}
        >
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
            placeholder="Status word (e.g. active, draft, done)"
            value={newStatusInput}
            onChange={(e) => setNewStatusInput(e.target.value)}
          />

          {suggestedStatuses && suggestedStatuses.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-1)' }}>
              <div style={{ fontSize: 'var(--fs-small)', color: 'var(--tx3)' }}>
                Suggestions from vault:
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--s-1)' }}>
                {suggestedStatuses.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="hstatus"
                    style={{ border: 'none' }}
                    onClick={() => handleConfirmSetStatus(s)}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'var(--s-2)' }}>
            <button
              type="button"
              className="fb"
              style={{ color: 'var(--danger, #C15343)' }}
              onClick={() => handleConfirmSetStatus('')}
            >
              Clear status
            </button>
            <div style={{ display: 'flex', gap: 'var(--s-2)' }}>
              <button
                type="button"
                className="fb"
                onClick={() => setIsSetStatusOpen(false)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="fb"
                style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                Save
              </button>
            </div>
          </div>
        </form>
      </Dialog>

      {/* Insert Link Dialog */}
      <Dialog
        isOpen={isLinkDialogOpen}
        onClose={() => setIsLinkDialogOpen(false)}
        title={linkDialogUrl ? 'Edit link' : 'Insert link'}
        width={400}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const editor = editorRef.current;
            if (editor) {
              const tr = linkChange(editor.state, linkDialogUrl);
              if (tr) editor.view.dispatch(tr);
              editor.commands.focus();
            }
            setIsLinkDialogOpen(false);
          }}
          style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' }}
        >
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
            placeholder="Enter URL (e.g. https://example.com)..."
            value={linkDialogUrl}
            onChange={(e) => setLinkDialogUrl(e.target.value)}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--s-2)', marginTop: 'var(--s-2)' }}>
            <button
              type="button"
              className="fb"
              onClick={() => setIsLinkDialogOpen(false)}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="fb"
              style={{ background: 'var(--accent)', color: 'var(--accent-fg)' }}
            >
              {linkDialogUrl ? 'Save link' : 'Insert link'}
            </button>
          </div>
        </form>
      </Dialog>

      {/* 500 MB confirmation dialog */}
      {confirmLargeFile && (
        <Dialog
          isOpen={true}
          onClose={confirmLargeFile.onCancel}
          title="Large file confirmation"
          width={440}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' }}>
            <p style={{ color: 'var(--tx)', fontSize: 'var(--fs-body)', lineHeight: 1.5, margin: 0 }}>
              &ldquo;{confirmLargeFile.fileName}&rdquo; is {confirmLargeFile.sizeMb} MB (over 500 MB). Are you sure you want to copy it into attachments?
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--s-2)', marginTop: 'var(--s-2)' }}>
              <button
                type="button"
                className="fb"
                onClick={confirmLargeFile.onCancel}
              >
                Cancel
              </button>
              <button
                type="button"
                className="fb"
                style={{ background: 'var(--accent)', color: 'var(--accent-fg)', fontWeight: 500 }}
                onClick={confirmLargeFile.onConfirm}
              >
                Copy to attachments
              </button>
            </div>
          </div>
        </Dialog>
      )}

      {/* Large file copy progress */}
      {copyProgress && (
        <div
          className="wr-drag-progress"
          style={{
            position: 'absolute',
            bottom: 24,
            right: 24,
            background: 'var(--bg-pop)',
            border: '1px solid var(--line)',
            borderRadius: 'var(--r-m)',
            padding: 'var(--s-3)',
            boxShadow: 'var(--sh-2)',
            zIndex: 100,
            display: 'flex',
            alignItems: 'center',
            gap: 'var(--s-2)',
            minWidth: 260
          }}
        >
          <div style={{ flex: 1 }}>
            <div style={{ fontSize: 'var(--fs-caption)', color: 'var(--tx)', marginBottom: 4 }}>
              Copying {copyProgress.fileName}...
            </div>
            <div style={{ height: 4, background: 'var(--line)', borderRadius: 2, overflow: 'hidden' }}>
              <div
                style={{
                  height: '100%',
                  width: `${copyProgress.percent}%`,
                  background: 'var(--accent)',
                  transition: 'width var(--t-fast) var(--ease-move)'
                }}
              />
            </div>
          </div>
          <button
            type="button"
            className="fb"
            onClick={copyProgress.onCancel}
            style={{ fontSize: 'var(--fs-caption)', padding: '2px 8px' }}
          >
            Cancel
          </button>
        </div>
      )}
    </div>
  );
};
