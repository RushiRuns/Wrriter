import React, { useState, useEffect, useLayoutEffect, useRef, useCallback, useMemo, Suspense } from 'react';
import { isExternalNotePath } from '../../../shared/domain/external-note';
import { firstPageViewOf, isSameFirstPageView } from '../../../shared/domain/first-page';
import { SIDEBAR_WIDTH_LIMITS, LIST_WIDTH_LIMITS } from '../../../shared/domain/layout';
import { onMenusClosed } from '../../components/menu/menu-manager';
import { WindowShell } from '../../components/WindowShell';
import {
  TrashTileIcon,
  ChevronUpDownIcon,
  MoreDotsIcon,
  SortIcon,
  PinIcon,
  ArchiveTileIcon,
  SettingsIcon,
  MoveToFolderIcon,
  FolderClosedIcon,
  LinkIcon,
  ShowInExplorerIcon,
  NewNoteIcon,
  DuplicateIcon,
  PopOutIcon,
  ArrowUpIcon,
  ArrowDownIcon,
  HashIcon,
  FolderOpenIcon
} from '../../components/icons';
import { tagColorClass } from '../../editor/tag-color';
import { Dialog } from '../../components/Dialog';
import { FirstRunScreen } from '../../components/FirstRunScreen';
import { VaultMenu } from '../../components/VaultMenu';
import { FolderTree } from '../../components/FolderTree';
import { SidebarTiles, type SidebarTileId } from '../../components/SidebarTiles';
import { TagTree } from '../../components/TagTree';
import { NoteRow } from '../../components/NoteRow';
import { VirtualList } from '../../components/VirtualList';
import { NotesPaneMenu } from '../../components/NotesPaneMenu';
import { Notice } from '../../components/Notice';
import { EditorHost } from '../../editor/EditorHost';
import {
  announceNoteMoved,
  numberedNameNotice,
  LEAVE_VAULT_EVENT,
  STAY_IN_VAULT_EVENT,
  CARET_BELOW_TITLE_EVENT
} from '../../editor/path-events';
import { freeNotePath } from './new-note';
import { deleteOpenNote, deleteFailedNotice, deletedWithoutLastTextNotice } from './delete-note';
import { deleteOpenNotes, moveOpenNotes } from './batch-notes';
import { SelectionBar } from '../../components/SelectionBar';
import { describeSaveError } from '../../editor/save-coordinator';
import {
  createNoteForLink,
  missingNoteFor,
  openOrCreateLinkedFile,
  type LinkNoteFiles,
  type LinkedNote
} from './follow-link';
import { wikilinkTargetFor } from '../../../shared/domain/wikilinks';
import type { Result } from '../../../shared/result';
import { runVaultChange } from './vault-change';
import { openFromCapture } from './open-from-capture';
import { placeOfNote } from './note-place';
import { useOpenFolders } from './use-open-folders';
import { setAssetVault } from '../../editor/asset-vault';
import { EditorMenu } from '../../components/menu/EditorMenu';
import { ContextMenu, type ContextMenuItem } from '../../components/menu/ContextMenu';
import { CommandPalette } from '../../components/CommandPalette';
import { QuickSwitcher } from '../../components/QuickSwitcher';
import { SearchView } from '../../components/SearchView';
import { commandRegistry, type Command } from '../../palette/command-registry';
import { buildEditorPaletteCommands } from '../../palette/editor-commands';
import { applyShortcuts, buildAppEventCommands, shortcutTextFor } from '../../palette/app-commands';
import { afterFirstPaint, createLatestCommands, registerDelegatingCommands } from '../../palette/latest-commands';
import { applyThemeChoice } from '../../theme-change';
import { sanitizeTabHistories, serializeTabHistories } from '../../../shared/domain/tab-history';
import type { IndexProgressEvent, JobNoticeEvent } from '../../../shared/ipc/contracts';
import { BackgroundProgress } from '../../components/BackgroundProgress';
import { afterIndexProgress, afterJobNotice, type BackgroundWork } from './background-progress';
import { applyFolderCounts, totalNoteCount } from '../../../shared/domain/folder-counts';
import { hotkeyStartupNotice } from './hotkey-notice';
import {
  buildRestoredTabs,
  findStepIndex,
  recordOpen,
  recordStep,
  type RestoredTab,
  type TabHistory
} from '../../editor/tab-navigation';
import { matchesShortcut } from '../../../shared/shortcuts';
import { archiveFolderName, isArchived } from '../../../shared/domain/archive';
import { deriveFileNameFromTitle } from '../../../shared';
import { mergeLinkTargets, createLinkLookup, type LinkTarget } from '../../editor/link-targets';
import {
  crossFadeTransition,
  subscribeThemeSync,
  applyMotionSetting,
  collapseElement,
  restoreElement,
  fadeInElement,
  flipGlide
} from '../../motion';
import type {
  FolderNode,
  NoteListItem,
  StartupState,
  SidebarPlace,
  VaultInfo,
  AppSettingsContract,
  IndexTagCount
} from '../../../shared/ipc';

const SettingsWindow = React.lazy(() => import('../../components/SettingsWindow'));

const getNotePathKey = (note: NoteListItem): string => note.path;

/** The shortcut of a menu item for a command, read from SHORTCUTS: `{ shortcut: 'Alt+Shift+Up' }`, or nothing */
const shortcutOf = (commandId: string): { shortcut?: string } => {
  const shortcut = shortcutTextFor(commandId);
  return shortcut ? { shortcut } : {};
};

// Reading and creating notes, for the ways that make a note by its title
const noteFiles: LinkNoteFiles = {
  read: (path) => window.wrriter!.note.read({ path }),
  save: (path, text, expected) => window.wrriter!.note.save({ path, text, expected })
};

function getNoteFolderRelPath(filePath: string): string {
  const norm = filePath.replace(/\\/g, '/');
  const lastSlash = norm.lastIndexOf('/');
  return lastSlash >= 0 ? norm.slice(0, lastSlash) : '';
}

export function noteBelongsToFolder(noteRelPath: string, folderRelPath: string | null): boolean {
  if (folderRelPath === null || folderRelPath === '') {
    return true;
  }
  return getNoteFolderRelPath(noteRelPath) === folderRelPath;
}

export function areNoteListsEqual(
  a: readonly NoteListItem[],
  b: readonly NoteListItem[]
): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const itemA = a[i];
    const itemB = b[i];
    if (!itemA || !itemB) return false;
    if (
      itemA.path !== itemB.path ||
      itemA.title !== itemB.title ||
      itemA.modified !== itemB.modified ||
      itemA.pinned !== itemB.pinned ||
      itemA.preview !== itemB.preview ||
      itemA.hasImage !== itemB.hasImage ||
      itemA.imageSrc !== itemB.imageSrc ||
      itemA.orderKey !== itemB.orderKey
    ) {
      return false;
    }
  }
  return true;
}

function flattenFolderNodes(nodes: readonly FolderNode[]): { name: string; relPath: string }[] {
  const result: { name: string; relPath: string }[] = [];
  const walk = (list: readonly FolderNode[]) => {
    for (const node of list) {
      result.push({ name: node.name, relPath: node.relPath });
      if (node.children?.length) {
        walk(node.children);
      }
    }
  };
  walk(nodes);
  return result;
}


export const MainWindow: React.FC = () => {
  // Window & pane dimensions
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarWidth, setSidebarWidth] = useState(248);
  const [listWidth, setListWidth] = useState(320);

  // Vault state
  const [activeVault, setActiveVault] = useState<VaultInfo | null>(null);
  // Set while rendering, so it is in place before the editor and the list draw their pictures
  setAssetVault(activeVault?.vaultId);
  const [vaultMenuOpen, setVaultMenuOpen] = useState(false);
  const [showFirstRun, setShowFirstRun] = useState(false);
  // A new number replaces the editor, with none of the notes of the vault before
  const [editorKey, setEditorKey] = useState(0);
  // Set while the vault changes: the tabs on screen are then of no vault that could save them
  const changingVaultRef = useRef(false);

  // Tile navigation state
  const [activeTile, setActiveTile] = useState<SidebarTileId>('notes');

  // Folder & notes state
  const [folders, setFolders] = useState<readonly FolderNode[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<string | null>(null);
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [tagsWithCounts, setTagsWithCounts] = useState<readonly IndexTagCount[]>([]);
  const [notes, setNotes] = useState<readonly NoteListItem[]>([]);
  // True while the list on screen is the first page saved last time, not yet the real one
  const savedPageRef = useRef(false);
  // Until a list has come, an empty pane says nothing: it is not known to be empty
  const [listLoaded, setListLoaded] = useState(false);
  const [totalVaultNotesCount, setTotalVaultNotesCount] = useState<number>(0);
  const [selectedNotePath, setSelectedNotePath] = useState<string | null>(null);
  // The note whose row is to be scrolled into view, after its tab was chosen
  const [revealPath, setRevealPath] = useState<string | null>(null);
  const handleRevealed = useCallback(() => setRevealPath(null), []);
  // The tabs that were open when Wrriter last closed, given to the editor once at startup
  const [restoredTabs, setRestoredTabs] = useState<readonly RestoredTab[]>([]);
  const [noteTitle, setNoteTitle] = useState('Welcome to Wrriter');
  const [noteContent, setNoteContent] = useState('');
  const [noteDate, setNoteDate] = useState<number>(Date.now());
  const selectedNotePathRef = useRef<string | null>(selectedNotePath);
  selectedNotePathRef.current = selectedNotePath;
  const noteTitleRef = useRef<string>(noteTitle);
  noteTitleRef.current = noteTitle;
  const selectedTagRef = useRef<string | null>(selectedTag);
  selectedTagRef.current = selectedTag;
  // The new note made while a tag's notes were listed
  const newInTagRef = useRef<{ path: string; tag: string } | null>(null);
  const prevSelectedNotePathRef = useRef<string | null>(null);

  // Notes pane 3-dot menu, editor menu, and context menu state
  const [notesMenuOpen, setNotesMenuOpen] = useState(false);
  const [editorMenuOpen, setEditorMenuOpen] = useState(false);
  const [noteContextMenu, setNoteContextMenu] = useState<{ x: number; y: number; note: NoteListItem } | null>(null);
  const [showNewFolderModal, setShowNewFolderModal] = useState(false);
  const [moveNoteModalTarget, setMoveNoteModalTarget] = useState<NoteListItem | null>(null);
  // Select notes: the ticked paths, and the list they were ticked in. Showing another list leaves it
  const [selection, setSelection] = useState<{ view: string; paths: ReadonlySet<string> } | null>(null);
  const selectionAnchorRef = useRef<string | null>(null);
  const [batchDialog, setBatchDialog] = useState<'move' | 'delete' | null>(null);
  const batchDialogRef = useRef(batchDialog);
  batchDialogRef.current = batchDialog;
  const [batchBusy, setBatchBusy] = useState(false);
  const [moveNoteSearch, setMoveNoteSearch] = useState('');
  const [importProgress, setImportProgress] = useState<{
    jobId: string;
    completed: number;
    total: number;
    currentFile: string;
    percent: number;
  } | null>(null);
  const [newFolderNameInput, setNewFolderNameInput] = useState('');
  const [newFolderInputError, setNewFolderInputError] = useState<string | null>(null);
  const [backgroundWork, setBackgroundWork] = useState<BackgroundWork | null>(null);
  const [noticeMessage, setNoticeMessage] = useState<string | null>(null);
  const handleDismissNotice = useCallback(() => {
    setNoticeMessage(null);
  }, []);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [quickSwitcherOpen, setQuickSwitcherOpen] = useState(false);

  // Per-tab navigation history and panes state
  const tabHistoriesRef = useRef<Map<string, TabHistory>>(new Map());
  // The notes that have a tab now, from the editor, so a click or a step to one only switches to it
  const openTabPathsRef = useRef<readonly string[]>([]);
  const prevPaneWidthsRef = useRef<{ sidebarOpen: boolean; listWidth: number }>({
    sidebarOpen: true,
    listWidth: 320
  });
  const lastSavedTabsRef = useRef<string>('');

  // Settings state (defaults per SCHEMA.md)
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [currentSettings, setCurrentSettings] = useState<AppSettingsContract>({
    theme: 'follow-windows',
    accent: 'yellow',
    motion: 'follow-windows',
    noteMargin: 24,
    tableOverflow: 'scroll',
    showNoteInfo: false,
    keepRunningInBackground: true,
    startWithWindows: false,
    captureHotkey: 'Ctrl+Alt+N',
    captureVault: 'last-active',
    captureMode: 'on-demand',
    shutdownIndexWorkerOnIdle: false,
    noteList: {
      sortBy: 'manual',
      showSortIcon: false,
      showPreviews: true,
      showDates: true,
      showImages: true
    },
    dragHintShown: false
  });
  const currentSettingsRef = useRef(currentSettings);
  currentSettingsRef.current = currentSettings;

  const [sortBy, setSortBy] = useState<'manual' | 'modified' | 'title'>('manual');
  const [showSortIcon, setShowSortIcon] = useState(false);
  const [showPreviews, setShowPreviews] = useState(true);
  const [showDates, setShowDates] = useState(true);
  const [showImages, setShowImages] = useState(true);
  const [noteMargin, setNoteMargin] = useState(24);

  const resizeCleanupRef = useRef<(() => void) | null>(null);

  // Save pane widths to main process (debounced)
  const savePaneWidths = useCallback((newSide: number, newList: number) => {
    void window.wrriter?.window?.setPaneWidths({
      sidebarWidth: newSide,
      listWidth: newList
    });
  }, []);

  // Save settings helper
  const updateSettings = useCallback(async (patch: Partial<AppSettingsContract>) => {
    if (window.wrriter?.app?.saveSettings) {
      await window.wrriter.app.saveSettings(patch);
    }
  }, []);

  const handleSaveSettings = useCallback(async (patch: Partial<AppSettingsContract>) => {
    setCurrentSettings((prev) => ({ ...prev, ...patch }));
    if (patch.noteMargin !== undefined) {
      setNoteMargin(patch.noteMargin);
    }
    await updateSettings(patch);
  }, [updateSettings]);


  // Refresh folders from disk
  const refreshFolders = useCallback(async () => {
    if (window.wrriter?.folder?.list) {
      const res = await window.wrriter.folder.list();
      if (res.ok) {
        setFolders(res.value);
      }
    }
    // The total number of notes is the sum of the index's counts per folder, not a list of every note
    const countsRes = await window.wrriter?.index?.getFolderCounts?.();
    if (countsRes?.ok && countsRes.value.length > 0) {
      setTotalVaultNotesCount(totalNoteCount(countsRes.value));
    }
  }, []);

  // Refresh tags from index/disk
  const refreshTags = useCallback(async () => {
    if (window.wrriter?.index?.getTagCounts) {
      const res = await window.wrriter.index.getTagCounts();
      if (res.ok) {
        setTagsWithCounts(res.value);
      }
    }
  }, []);

  // Refresh notes from disk/index
  const refreshNotes = useCallback(async (
    folderPath: string | null = selectedFolder,
    currentSort: 'manual' | 'modified' | 'title' = sortBy,
    tagFilter: string | null = selectedTagRef.current
  ) => {
    if (window.wrriter?.note?.list) {
      const res = await window.wrriter.note.list({
        ...(folderPath !== null && { folder: folderPath }),
        ...(tagFilter !== null && { tag: tagFilter }),
        sortBy: currentSort
      });
      // The real list replaces all of the saved page: a note in it may be gone, and is not to be kept
      const replacingSavedPage = savedPageRef.current;
      savedPageRef.current = false;
      setListLoaded(true);
      if (!res.ok && replacingSavedPage) setNotes([]);
      if (res.ok) {
        if ((folderPath === null || folderPath === '') && !tagFilter) {
          setTotalVaultNotesCount(res.value.length);
        }
        setNotes((prevNotes) => {
          const currentSelected = selectedNotePathRef.current;
          const currentTitle = noteTitleRef.current;

          let updated: NoteListItem[] = res.value.map((diskNote: NoteListItem): NoteListItem => {
            // The open note may have a title that is typed and not saved yet
            if (diskNote.path === currentSelected && currentTitle) {
              return { ...diskNote, title: currentTitle };
            }
            return diskNote;
          });

          // Preserve unsaved active note that is not yet on disk only if it belongs to current folder view.
          // A tag's list holds the notes that have the tag, and the new note being written there
          const isNewInTag =
            newInTagRef.current?.path === currentSelected && newInTagRef.current?.tag === tagFilter;
          if (
            !replacingSavedPage &&
            currentSelected &&
            (tagFilter === null || isNewInTag) &&
            noteBelongsToFolder(currentSelected, folderPath) &&
            !updated.some((n: NoteListItem) => n.path === currentSelected)
          ) {
            const unsaved = prevNotes.find((n) => n.path === currentSelected);
            if (unsaved && noteBelongsToFolder(unsaved.path, folderPath)) {
              updated = [{ ...unsaved, title: currentTitle || unsaved.title }, ...updated];
            }
          }

          // If notes content hasn't changed, retain previous reference to avoid unnecessary re-renders
          if (!replacingSavedPage && areNoteListsEqual(prevNotes, updated)) {
            return prevNotes;
          }

          return updated;
        });

        // If current selected note no longer exists, select first available
        if (res.value.length > 0) {
          const currentExists = res.value.some((n: NoteListItem) => n.path === selectedNotePathRef.current);
          if (!currentExists && !selectedNotePathRef.current) {
            setSelectedNotePath(res.value[0]?.path ?? null);
            setNoteTitle(res.value[0]?.title ?? 'Untitled');
          }
        }
      }
    }
  }, [selectedFolder, sortBy, selectedTag]);

  // Load note text from disk
  const loadNoteContent = useCallback(async (relPath: string) => {
    if (window.wrriter?.note?.read) {
      const res = await window.wrriter.note.read({ path: relPath });
      if (res.ok) {
        setNoteContent(res.value.text);
      }
    }
  }, []);

  // Cycle sort when clicking sort icon
  const handleCycleSort = () => {
    const nextSort: 'manual' | 'modified' | 'title' =
      sortBy === 'manual' ? 'modified' : sortBy === 'modified' ? 'title' : 'manual';
    setSortBy(nextSort);
    void updateSettings({ noteList: { sortBy: nextSort, showSortIcon, showPreviews, showDates, showImages } });
    void refreshNotes(selectedFolder, nextSort);
  };

  // Close context menu and floating menus on outside click, escape, or close-all event
  useEffect(() => {
    // The menus close themselves on a click outside (useMenuBehaviour). The editor menu is not closed
    // here: its button opens it in the same click, and this listener would close it again at once.
    const handleOutside = () => {
      setNoteContextMenu(null);
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNoteContextMenu(null);
        setEditorMenuOpen(false);
        setNotesMenuOpen(false);
        setVaultMenuOpen(false);
        setShowNewFolderModal(false);
        setMoveNoteModalTarget(null);
        if (batchDialogRef.current) setBatchDialog(null);
        else setSelection(null);
      }
    };
    const handleCloseAllMenus = (except?: string) => {
      if (except !== 'editor-menu') setEditorMenuOpen(false);
      if (except !== 'note-context-menu' && except !== 'context-menu') setNoteContextMenu(null);
      if (except !== 'notes-pane-menu') setNotesMenuOpen(false);
      if (except !== 'vault-menu') setVaultMenuOpen(false);
    };

    window.addEventListener('click', handleOutside);
    window.addEventListener('contextmenu', handleOutside);
    window.addEventListener('keydown', handleKey);
    const stopMenusClosed = onMenusClosed(handleCloseAllMenus);
    return () => {
      window.removeEventListener('click', handleOutside);
      window.removeEventListener('contextmenu', handleOutside);
      window.removeEventListener('keydown', handleKey);
      stopMenusClosed();
    };
  }, []);

  // Puts back the tabs a vault had open, every one of them and not only the active one
  const restoreTabs = useCallback((state: StartupState): readonly RestoredTab[] => {
    const restored = buildRestoredTabs({
      openTabs: state.openTabs,
      activeTabPath: state.activeTabPath,
      knownTitles: state.firstPaintNotes
    });
    setRestoredTabs(restored);
    // Each restored tab gets back its Back and Forward history; one with none saved starts
    // at its own note
    const restoredPaths = restored.map((t) => t.path);
    const savedHistories = sanitizeTabHistories(state.tabHistories, restoredPaths);
    for (const path of restoredPaths) {
      tabHistoriesRef.current.set(path, savedHistories.get(path) ?? { stack: [path], index: 0 });
    }
    openTabPathsRef.current = restoredPaths;
    if (state.activeTabPath) {
      setSelectedNotePath(state.activeTabPath);
    }
    return restored;
  }, []);

  const { openFolders, setOpenFolders, restoreOpenFolders } = useOpenFolders(selectedFolder);

  // Puts the sidebar back where this vault had it: the tile, the folder or tag chosen, and the folders
  // open. Nothing is saved before this, so the place a window starts with is never written over the
  // saved one
  const placeReadyRef = useRef(false);
  const restorePlace = useCallback((saved: SidebarPlace | undefined): SidebarPlace => {
    const place: SidebarPlace = saved ?? { tile: 'notes', folder: null, tag: null };
    setActiveTile(place.tile);
    setSelectedFolder(place.folder);
    setSelectedTag(place.tag);
    selectedTagRef.current = place.tag;
    restoreOpenFolders(place);
    placeReadyRef.current = true;
    return place;
  }, [restoreOpenFolders]);

  // Saved at each change, not at closing: the app may be ended from the background at any moment
  const keptTileRef = useRef<SidebarPlace['tile']>('notes');
  useEffect(() => {
    if (!placeReadyRef.current || changingVaultRef.current || !activeVault) return;
    // Search only moves the cursor to the search field: the list under it is still the one to keep
    if (activeTile !== 'search') keptTileRef.current = activeTile;
    void window.wrriter?.window?.setPlace?.({
      tile: keptTileRef.current,
      folder: selectedFolder,
      tag: selectedTag,
      openFolders: [...openFolders]
    });
  }, [activeVault, activeTile, selectedFolder, selectedTag, openFolders]);

  // Startup initialization: load window state, active vault, settings, and first paint notes
  useEffect(() => {
    let isMounted = true;

    async function loadStartup() {
      // 1. Initial query params fallback
      try {
        const params = new URLSearchParams(window.location.search);
        const qSide = parseInt(params.get('sidebarWidth') || '', 10);
        const qList = parseInt(params.get('listWidth') || '', 10);
        if (!isNaN(qSide) && qSide >= 180 && qSide <= 400) setSidebarWidth(qSide);
        if (!isNaN(qList) && qList >= 240 && qList <= 500) setListWidth(qList);
      } catch (_) {}

      let savedPlace: SidebarPlace | undefined;
      let savedStart: StartupState | undefined;
      let startSort: 'manual' | 'modified' | 'title' = 'manual';

      // 2. Read full startup state via typed IPC
      if (window.wrriter?.app?.getStartupState) {
        const res = await window.wrriter.app.getStartupState();
        if (res.ok && isMounted) {
          const state: StartupState = res.value;
          if (state.windowState.sidebarWidth) setSidebarWidth(state.windowState.sidebarWidth);
          if (state.windowState.listWidth) setListWidth(state.windowState.listWidth);

          if (state.activeVault) {
            setActiveVault(state.activeVault);
            setShowFirstRun(false);
            // A vault whose folder is missing opens no notes: they would show as empty and be
            // dropped from the saved tabs. Locating the folder brings them back.
            const found = await window.wrriter.vault?.getActive?.();
            const folderMissing = found?.ok === true && found.value === null;
            if (isMounted && !folderMissing) {
              restoreTabs(state);
              savedPlace = state.place;
              savedStart = state;
            }
          } else {
            setActiveVault(null);
            setShowFirstRun(true);
          }
        }
      }

      // 3. Load user settings
      if (window.wrriter?.app?.getSettings) {
        const sRes = await window.wrriter.app.getSettings();
        if (sRes.ok && isMounted) {
          const s = sRes.value;
          setCurrentSettings(s);
          if (s.noteList) {
            const mappedSort = s.noteList.sortBy === 'created' ? 'modified' : s.noteList.sortBy;
            setSortBy(mappedSort);
            startSort = mappedSort;
            setShowSortIcon(Boolean(s.noteList.showSortIcon));
            setShowPreviews(s.noteList.showPreviews ?? true);
            setShowDates(s.noteList.showDates ?? true);
            setShowImages(s.noteList.showImages ?? true);
          }
          if (s.noteMargin) setNoteMargin(s.noteMargin);
          document.documentElement.setAttribute('data-table-mode', s.tableOverflow === 'narrow' ? 'narrow' : 'scroll');
          if (s.motion) {
            applyMotionSetting(s.motion);
          }
          if (s.theme) {
            let effectiveTheme = s.theme;
            if (s.theme === 'follow-windows' && typeof window !== 'undefined' && window.matchMedia) {
              effectiveTheme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
            }
            document.documentElement.setAttribute('data-theme', effectiveTheme);
          }
          if (s.accent) {
            document.documentElement.setAttribute('data-accent', s.accent);
          }
        }
      }


      // 4. The sidebar goes back where it was, and the first page saved for that list is drawn at once
      const place = restorePlace(savedPlace);
      const opening = firstPageViewOf({ folder: place.folder, tag: place.tag, sortBy: startSort });
      if (savedStart && isSameFirstPageView(savedStart.firstPageView, opening) && savedStart.firstPaintNotes.length > 0) {
        savedPageRef.current = true;
        setNotes(savedStart.firstPaintNotes.map((n) => ({ ...n, pinned: n.pinned ?? false })));
      }

      // 5. The saved state is on screen: the index and the watcher start now. The lists are read from the
      // index, and reading every file of a large vault first would hold the index back for as long
      await window.wrriter?.window?.startBackgroundWork?.();

      // 6. Load initial folders and notes
      if (place.tile === 'tags') void refreshTags();
      await refreshFolders();
      await refreshNotes(place.folder, startSort, place.tag);

      // 7. Notify main process that first paint is complete
      if (window.wrriter?.window?.firstPaintComplete) {
        void window.wrriter.window.firstPaintComplete();
      }
    }

    void loadStartup();

    return () => {
      isMounted = false;
      if (resizeCleanupRef.current) {
        resizeCleanupRef.current();
        resizeCleanupRef.current = null;
      }
    };
  }, []);

  // Listen for Windows system theme changes and cross-window theme broadcasts
  useEffect(() => {
    if (typeof window === 'undefined') return;

    // 1. Windows system theme change
    let mediaQuery: MediaQueryList | null = null;
    let handleSystemThemeChange: ((e: MediaQueryListEvent) => void) | null = null;

    if (window.matchMedia) {
      mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      handleSystemThemeChange = (e: MediaQueryListEvent) => {
        if (currentSettingsRef.current.theme === 'follow-windows') {
          const newTheme = e.matches ? 'dark' : 'light';
          void crossFadeTransition(() => {
            document.documentElement.setAttribute('data-theme', newTheme);
          });
        }
      };

      if (mediaQuery.addEventListener) {
        mediaQuery.addEventListener('change', handleSystemThemeChange);
      } else {
        mediaQuery.addListener(handleSystemThemeChange);
      }
    }

    // 2. Cross-window theme broadcast
    const unsubscribe = subscribeThemeSync((msg) => {
      if (msg.type === 'theme') {
        let effectiveTheme = msg.value;
        if (msg.value === 'follow-windows' && window.matchMedia) {
          effectiveTheme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
        }
        void crossFadeTransition(() => {
          document.documentElement.setAttribute('data-theme', effectiveTheme);
        });
      } else if (msg.type === 'accent') {
        void crossFadeTransition(() => {
          document.documentElement.setAttribute('data-accent', msg.value);
        });
      } else if (msg.type === 'motion') {
        applyMotionSetting(msg.value as 'follow-windows' | 'reduced' | 'full');
      }
    });

    return () => {
      if (mediaQuery && handleSystemThemeChange) {
        if (mediaQuery.removeEventListener) {
          mediaQuery.removeEventListener('change', handleSystemThemeChange);
        } else {
          mediaQuery.removeListener(handleSystemThemeChange);
        }
      }
      unsubscribe();
    };
  }, []);


  // Refresh when the window regains focus (with a cooldown to prevent back-to-back refreshes). This
  // is a safety net: changes made outside Wrriter reach the window as events (next effect), so
  // there is no timer reading every folder of the vault.
  useEffect(() => {
    let lastRefreshTime = 0;
    let isRefreshing = false;

    const performRefresh = async () => {
      if (isRefreshing) return;
      isRefreshing = true;
      lastRefreshTime = Date.now();
      try {
        await Promise.all([refreshFolders(), refreshNotes()]);
      } finally {
        isRefreshing = false;
      }
    };

    const handleFocus = () => {
      const now = Date.now();
      if (!isRefreshing && now - lastRefreshTime >= 1500) {
        void performRefresh();
      }
    };

    window.addEventListener('focus', handleFocus);

    return () => {
      window.removeEventListener('focus', handleFocus);
    };
  }, [refreshFolders, refreshNotes]);

  // Changes made outside Wrriter arrive as events:
  // - folders:changed (the watcher saw a folder made, removed or renamed): read the folders again.
  // - index:changed (notes saved, changed or removed): put the counts from the index into the
  //   folders on screen and read the note list again. It waits for a pause, so typing in a note
  //   is not followed by a read at every autosave, and it never scans the folders on disk.
  useEffect(() => {
    let foldersTimer: ReturnType<typeof setTimeout> | null = null;
    let indexTimer: ReturnType<typeof setTimeout> | null = null;

    const unsubFolders = window.wrriter?.folder?.onChanged?.(() => {
      if (foldersTimer) clearTimeout(foldersTimer);
      foldersTimer = setTimeout(() => void refreshFolders(), 300);
    });

    const unsubIndex = window.wrriter?.index?.onChanged?.(() => {
      if (indexTimer) clearTimeout(indexTimer);
      indexTimer = setTimeout(async () => {
        const countsRes = await window.wrriter?.index?.getFolderCounts?.();
        if (countsRes?.ok && countsRes.value.length > 0) {
          setFolders((prev) => applyFolderCounts(prev, countsRes.value));
          setTotalVaultNotesCount(totalNoteCount(countsRes.value));
        }
        void refreshNotes();
      }, 1000);
    });

    return () => {
      if (foldersTimer) clearTimeout(foldersTimer);
      if (indexTimer) clearTimeout(indexTimer);
      unsubFolders?.();
      unsubIndex?.();
    };
  }, [refreshFolders, refreshNotes]);

  // Listen for background import progress and completion events
  useEffect(() => {
    if (!window.wrriter?.import) return;

    const unsubProgress = window.wrriter.import.onProgress?.((data) => {
      setImportProgress(data);
    });

    const unsubCompleted = window.wrriter.import.onCompleted?.((summary) => {
      setImportProgress(null);
      void refreshFolders();
      void refreshNotes();
      if (summary?.summary) {
        setNoticeMessage(summary.summary);
      }
    });

    return () => {
      unsubProgress?.();
      unsubCompleted?.();
    };
  }, [refreshFolders, refreshNotes]);

  // The tag counts in the sidebar come from the index, so they are read again when it changes: a
  // tag renamed or merged in the background, notes saved here or changed in another app. A tag
  // that is selected also reads its list of notes again. A burst of changes is read once.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const unsubscribe = window.wrriter?.index?.onChanged?.(() => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        void refreshTags();
        if (selectedTagRef.current) void refreshNotes(null, sortBy, selectedTagRef.current);
      }, 500);
    });
    return () => {
      if (timer) clearTimeout(timer);
      unsubscribe?.();
    };
  }, [refreshTags, refreshNotes, sortBy]);

  // Progress of indexing and of background jobs (link and tag updates) shows in a small pill.
  // The last message of a job shows as the usual pop-up notice.
  useEffect(() => {
    const unsubIndex = window.wrriter?.index?.onProgress?.((progress: IndexProgressEvent) => {
      setBackgroundWork((current) => afterIndexProgress(current, progress));
    });

    const unsubJob = window.wrriter?.job?.onNotice?.((notice: JobNoticeEvent) => {
      setBackgroundWork((current) => afterJobNotice(current, notice).work);
      const popUp = afterJobNotice(null, notice).notice;
      if (popUp) setNoticeMessage(popUp);
    });

    return () => {
      unsubIndex?.();
      unsubJob?.();
    };
  }, []);

  // A quick capture shortcut that another app already uses is said when the window opens, not only in Settings
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const res = await window.wrriter?.app?.getHotkeyStatus?.({});
        const notice = res && res.ok ? hotkeyStartupNotice(res.value) : null;
        if (notice && !cancelled) setNoticeMessage(notice);
      } catch {
        // No answer: nothing to say
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Import notes or folders action (ImportService)
  const handleImportNotes = useCallback(
    async (pickerType: 'files' | 'folder' = 'files', targetFolder?: string | null) => {
      const folder = targetFolder ?? selectedFolder ?? '';
      if (window.wrriter?.import?.start) {
        const res = await window.wrriter.import.start({
          targetFolder: folder,
          pickerType
        });
        if (res?.ok && res.value?.summary) {
          await refreshFolders();
          await refreshNotes();
          setNoticeMessage(res.value.summary);
        }
      }
    },
    [selectedFolder, refreshFolders, refreshNotes]
  );

  // When selected note changes, load note body
  useEffect(() => {
    if (selectedNotePath) {
      const isSwitchingNote = selectedNotePath !== prevSelectedNotePathRef.current;
      prevSelectedNotePathRef.current = selectedNotePath;

      if (isSwitchingNote) {
        void loadNoteContent(selectedNotePath);
        const matched = notes.find((n) => n.path === selectedNotePath);
        if (matched) {
          setNoteTitle(matched.title);
          setNoteDate(matched.modified);
        }
      }
    } else {
      prevSelectedNotePathRef.current = null;
    }
  }, [selectedNotePath, notes, loadNoteContent]);

  // Divider resize handlers (with limits: sidebar 180-400px, list 240-500px)
  const handleSidebarResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = sidebarWidth;
    let currentW = startW;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - startX;
      const clamped = Math.max(SIDEBAR_WIDTH_LIMITS.min, Math.min(SIDEBAR_WIDTH_LIMITS.max, startW + delta));
      currentW = clamped;
      setSidebarWidth(clamped);
      document.documentElement.style.setProperty('--sidew', `${clamped}px`);
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      savePaneWidths(currentW, listWidth);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };

  const handleListResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = listWidth;
    let currentW = startW;

    const onMouseMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientX - startX;
      const clamped = Math.max(LIST_WIDTH_LIMITS.min, Math.min(LIST_WIDTH_LIMITS.max, startW + delta));
      currentW = clamped;
      setListWidth(clamped);
      document.documentElement.style.setProperty('--listw', `${clamped}px`);
    };

    const onMouseUp = () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      savePaneWidths(sidebarWidth, currentW);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
  };


  // The list being swapped for another (tile or vault): the new list fades in once it arrives
  const listSwapPendingRef = useRef(false);
  const markListSwap = useCallback(() => {
    listSwapPendingRef.current = true;
    window.setTimeout(() => {
      listSwapPendingRef.current = false;
    }, 1500);
  }, []);

  // A pinned or unpinned note moves between two lists: it glides from where it was to where it lands
  const pinGlideRef = useRef<{ path: string; rect: DOMRect } | null>(null);

  // Runs after the list has changed and before it is drawn
  useLayoutEffect(() => {
    // Only once the row sits in its new place (the refreshed list), not for an unrelated change
    const tryPinGlide = (): boolean => {
      const pinGlide = pinGlideRef.current;
      if (!pinGlide) return true;
      const row = document.querySelector<HTMLElement>(`[data-note-path="${CSS.escape(pinGlide.path)}"]`);
      if (row && Math.abs(row.getBoundingClientRect().top - pinGlide.rect.top) >= 1) {
        pinGlideRef.current = null;
        flipGlide(row, pinGlide.rect);
        return true;
      }
      return false;
    };
    // The lists draw their rows a moment after the data changes, so look again for a few frames
    let frame = 0;
    let attempts = 0;
    const retry = () => {
      if (tryPinGlide() || ++attempts > 20) return;
      frame = requestAnimationFrame(retry);
    };
    if (!tryPinGlide()) frame = requestAnimationFrame(retry);

    if (listSwapPendingRef.current) {
      const list = document.querySelector<HTMLElement>('.notes-scroll');
      if (list) {
        listSwapPendingRef.current = false;
        fadeInElement(list);
      }
    }
    return () => cancelAnimationFrame(frame);
  }, [notes, activeTile]);

  // Pin/Unpin note action
  const handleTogglePinNote = async (note: NoteListItem) => {
    setNoteContextMenu(null);
    if (window.wrriter?.note?.setPinned) {
      const row = document.querySelector<HTMLElement>(`[data-note-path="${CSS.escape(note.path)}"]`);
      pinGlideRef.current = row ? { path: note.path, rect: row.getBoundingClientRect() } : null;
      const res = await window.wrriter.note.setPinned({
        path: note.path,
        pinned: !note.pinned
      });
      if (res.ok) {
        await refreshNotes();
        // A glide that did not happen by now (the row did not move) is not kept for a later change
        window.setTimeout(() => {
          pinGlideRef.current = null;
        }, 1000);
      } else {
        pinGlideRef.current = null;
      }
    }
  };

  // Delete note action (sends to Recycle Bin)
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const deletingRef = useRef(new Set<string>());
  const handleDeleteNote = async (note: NoteListItem) => {
    setNoteContextMenu(null);
    const remove = window.wrriter?.note?.delete;
    // Asked twice (menu, then command palette): the one already running does it
    if (!remove || deletingRef.current.has(note.path)) return;
    deletingRef.current.add(note.path);

    const noteIdx = notes.findIndex((n) => n.path === note.path);
    // The row collapses first, then it leaves the list
    const row = document.querySelector<HTMLElement>(`[data-note-path="${CSS.escape(note.path)}"]`);
    const collapsed = collapseElement(row);

    const outcome = await deleteOpenNote(note.path, (path) => remove({ path }));
    await collapsed;
    deletingRef.current.delete(note.path);

    // The row, the tab and the pin all stay
    if (!outcome.deleted) {
      restoreElement(row);
      setNoticeMessage(deleteFailedNotice(note.title, describeSaveError(outcome.error)));
      return;
    }

    const remaining = notesRef.current.filter((n) => n.path !== note.path);
    setNotes(remaining);

    if (selectedNotePathRef.current === note.path) {
      const nextNote = remaining[noteIdx] ?? remaining[noteIdx - 1] ?? null;
      setSelectedNotePath(nextNote?.path ?? null);
      selectedNotePathRef.current = nextNote?.path ?? null;
      setNoteTitle(nextNote?.title ?? (remaining.length === 0 ? 'Welcome to Wrriter' : 'Untitled'));
      if (!nextNote) {
        setNoteContent('');
      }
    }

    // Drop open tab in EditorHost without saving
    window.dispatchEvent(
      new CustomEvent('wrriter:note-deleted', { detail: { path: note.path } })
    );

    setTotalVaultNotesCount((prev) => Math.max(0, prev - 1));
    if (!outcome.textSaved) setNoticeMessage(deletedWithoutLastTextNotice(note.title));

    await refreshNotes();
    await refreshFolders();
  };

  const listView = `${activeVault?.vaultId ?? ''}|${activeTile}|${selectedFolder ?? ''}|${selectedTag ?? ''}`;
  const ticked = selection && selection.view === listView ? selection.paths : null;

  const startSelecting = () => {
    setNoteContextMenu(null);
    selectionAnchorRef.current = null;
    // The search view has no rows to tick, so the list of all notes is shown
    if (activeTile === 'search') {
      handleSelectTile('notes');
      setSelection({ view: `${activeVault?.vaultId ?? ''}|notes||`, paths: new Set() });
    } else {
      setSelection({ view: listView, paths: new Set() });
    }
  };

  const stopSelecting = () => {
    setSelection(null);
    setBatchDialog(null);
  };

  const toggleTick = (notePath: string, range: boolean) => {
    if (!ticked || batchBusy) return;
    const next = new Set(ticked);
    const order = [...notes.filter((n) => n.pinned), ...notes.filter((n) => !n.pinned)].map((n) => n.path);
    const from = order.indexOf(selectionAnchorRef.current ?? '');
    const to = order.indexOf(notePath);
    if (range && from >= 0 && to >= 0) {
      for (const p of order.slice(Math.min(from, to), Math.max(from, to) + 1)) next.add(p);
    } else if (!next.delete(notePath)) {
      next.add(notePath);
    }
    selectionAnchorRef.current = notePath;
    setSelection({ view: listView, paths: next });
  };

  // Only notes still in the list count: one removed by another program is not acted on
  const tickedPaths = ticked ? notes.filter((n) => ticked.has(n.path)).map((n) => n.path) : [];
  const countOfNotes = (count: number) => `${count} note${count === 1 ? '' : 's'}`;

  const moveTicked = async (paths: string[], folder: string) => {
    const move = window.wrriter?.note?.moveMany;
    setBatchDialog(null);
    if (!move || paths.length === 0) return stopSelecting();
    setBatchBusy(true);
    const res = await moveOpenNotes(paths, (list) => move({ paths: list, folder }));
    setBatchBusy(false);
    if (!res.ok) {
      setNoticeMessage('Could not move the notes. They are still where they were.');
      return;
    }
    const { moved, failed } = res.value;
    for (const { from, to } of moved) {
      if (selectedNotePathRef.current === from) {
        selectedNotePathRef.current = to;
        setSelectedNotePath(to);
      }
      const hist = tabHistoriesRef.current.get(from);
      if (hist) {
        tabHistoriesRef.current.delete(from);
        tabHistoriesRef.current.set(to, { stack: hist.stack.map((p) => (p === from ? to : p)), index: hist.index });
      }
    }
    stopSelecting();
    await refreshNotes();
    await refreshFolders();
    const left = failed.length > 0 ? `. ${countOfNotes(failed.length)} could not be moved: ${failed[0]!.reason}` : '';
    setNoticeMessage(`Moved ${countOfNotes(moved.length)} to ${folder || 'Notes'}${left}`);
  };

  const archiveTicked = () => {
    const folder = archiveFolderName(folders.map((f) => f.name));
    void moveTicked(tickedPaths.filter((p) => !isArchived(p)), folder);
  };

  const deleteTicked = async () => {
    const remove = window.wrriter?.note?.deleteMany;
    const paths = tickedPaths;
    setBatchDialog(null);
    if (!remove || paths.length === 0) return;
    setBatchBusy(true);
    const res = await deleteOpenNotes(paths, (list) => remove({ paths: list }));
    setBatchBusy(false);
    if (!res.ok) {
      setNoticeMessage('Could not delete the notes. They are still here.');
      return;
    }
    const gone = new Set(res.value.deleted);
    const remaining = notesRef.current.filter((n) => !gone.has(n.path));
    setNotes(remaining);
    if (selectedNotePathRef.current && gone.has(selectedNotePathRef.current)) {
      const next = remaining[0] ?? null;
      selectedNotePathRef.current = next?.path ?? null;
      setSelectedNotePath(next?.path ?? null);
      setNoteTitle(next?.title ?? 'Welcome to Wrriter');
      if (!next) setNoteContent('');
    }
    setTotalVaultNotesCount((prev) => Math.max(0, prev - gone.size));
    stopSelecting();
    await refreshNotes();
    await refreshFolders();
    const failed = res.value.failed.length;
    setNoticeMessage(
      `${countOfNotes(gone.size)} moved to the Recycle Bin${failed > 0 ? `. ${countOfNotes(failed)} could not be deleted and ${failed === 1 ? 'is' : 'are'} still here` : ''}`
    );
  };

  const startSelectingRef = useRef(startSelecting);
  startSelectingRef.current = startSelecting;

  // Copy wikilink action
  const handleCopyWikilink = (note: NoteListItem) => {
    setNoteContextMenu(null);
    // The file name, not the title: that is what a link is looked up by
    const target = wikilinkTargetFor(note.path, linkTargets.map((t) => t.path));
    if (target === null) {
      setNoticeMessage(`A [[link]] cannot point at "${note.title}" because of # or [ ] in its name. Rename it to link to it.`);
      return;
    }
    const wikilink = `[[${target}]]`;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(wikilink)
        .then(() => setNoticeMessage('Wikilink copied'))
        .catch(() => setNoticeMessage('Wikilink copied'));
    } else {
      setNoticeMessage('Wikilink copied');
    }
  };

  // Show in Explorer action
  const handleShowInExplorer = (notePath: string) => {
    setNoteContextMenu(null);
    if (window.wrriter?.vault?.showInExplorer) {
      void window.wrriter.vault.showInExplorer({ path: notePath, vaultId: activeVault?.vaultId });
    } else if (window.wrriter?.showItemInFolder) {
      void window.wrriter.showItemInFolder(notePath);
    }
  };

  // Archiving is a move into the archive folder, so links are kept working the same way
  const handleArchiveNote = (note: NoteListItem) =>
    handleMoveNoteToFolder(note, archiveFolderName(folders.map((f) => f.name)));

  // Move note to folder action
  const handleMoveNoteToFolder = async (note: NoteListItem, targetFolderRelPath: string) => {
    setNoteContextMenu(null);
    const normalizedPath = note.path.replace(/\\/g, '/');
    const fileName = normalizedPath.includes('/') ? normalizedPath.slice(normalizedPath.lastIndexOf('/') + 1) : normalizedPath;
    const newPath = targetFolderRelPath ? `${targetFolderRelPath}/${fileName}` : fileName;

    if (newPath === note.path) return;

    const moveFn = window.wrriter?.note?.move ?? window.wrriter?.folder?.rename;
    if (moveFn) {
      const res = await moveFn({
        oldPath: note.path,
        newPath
      });
      if (res.ok) {
        // A note with the same name may already be there: this one then got a number
        const finalPath: string = (res.value as { path?: string } | undefined)?.path ?? newPath;
        announceNoteMoved(note.path, finalPath);
        if (selectedNotePath === note.path) {
          setSelectedNotePath(finalPath);
        }
        if (tabHistoriesRef.current.has(note.path)) {
          const hist = tabHistoriesRef.current.get(note.path)!;
          tabHistoriesRef.current.delete(note.path);
          tabHistoriesRef.current.set(finalPath, {
            stack: hist.stack.map((p) => (p === note.path ? finalPath : p)),
            index: hist.index
          });
        }
        await refreshNotes();
        await refreshFolders();
        const numbered = numberedNameNotice(newPath, finalPath);
        setNoticeMessage(`Moved to ${targetFolderRelPath || 'Notes'}${numbered ? `. ${numbered}` : ''}`);
      } else {
        setNoticeMessage((res.error as { readonly rule?: string } | undefined)?.rule || 'Failed to move note');
      }
    }
  };

  // In-place rename from toolbar or F2
  const handleRenameNote = useCallback(async (newName: string) => {
    if (!selectedNotePath) return;
    const folder = selectedNotePath.includes('/') ? selectedNotePath.slice(0, selectedNotePath.lastIndexOf('/')) : '';
    const newFileName = deriveFileNameFromTitle(newName);
    const newPath = folder ? `${folder}/${newFileName}` : newFileName;

    if (newPath === selectedNotePath) {
      setNoteTitle(newName);
      return;
    }

    const renameFn = window.wrriter?.note?.rename ?? window.wrriter?.folder?.rename;
    if (renameFn) {
      const res = await renameFn({
        oldPath: selectedNotePath,
        newPath
      });
      if (res.ok) {
        const finalPath: string = (res.value as { path?: string } | undefined)?.path ?? newPath;
        if (finalPath !== selectedNotePath) {
          announceNoteMoved(selectedNotePath, finalPath);
          setSelectedNotePath(finalPath);
        }
        const numbered = numberedNameNotice(newPath, finalPath);
        if (numbered) setNoticeMessage(numbered);
        setNoteTitle(newName);
        await refreshNotes();
      }
    }
  }, [selectedNotePath, refreshNotes]);

  // Pop-out note action (M4 Quick capture & pop-out)
  const handlePopOutNote = useCallback((noteRelPath: string) => {
    setNoteContextMenu(null);
    if (window.wrriter?.capture?.openPopOut) {
      void window.wrriter.capture.openPopOut({ path: noteRelPath });
    }
  }, []);

  // Create new note action (Ctrl+N, Compose button, tab plus). One at a time, so that two quick
  // presses do not both take the same name.
  const newNoteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const handleCreateNewNote = useCallback(() => {
    const folder = selectedFolder;
    newNoteQueueRef.current = newNoteQueueRef.current
      .then(async () => {
        const free = await freeNotePath(
          folder ?? '',
          'Untitled',
          async (path) => (await window.wrriter?.note?.read?.({ path })) ?? { ok: false, error: { kind: 'notFound' } },
          [...openTabPathsRef.current, selectedNotePathRef.current ?? '']
        );
        if (!free.ok) {
          setNoticeMessage(`Could not make a new note: ${describeSaveError(free.error)}.`);
          return;
        }

        const newNoteItem: NoteListItem = {
          path: free.path,
          title: free.title,
          preview: '',
          modified: Date.now(),
          pinned: false,
          hasImage: false
        };

        const tag = selectedTagRef.current;
        newInTagRef.current = tag ? { path: free.path, tag } : null;
        setNotes((prev) => [newNoteItem, ...prev.filter((n) => n.path !== free.path)]);
        setTotalVaultNotesCount((prev) => prev + 1);
        setSelectedNotePath(free.path);
        selectedNotePathRef.current = free.path;
        setNoteTitle(free.title);
        tabHistoriesRef.current.set(free.path, { stack: [free.path], index: 0 });

        setTimeout(() => {
          if (typeof document !== 'undefined') {
            document.querySelector<HTMLElement>('.wrriter-prosemirror')?.focus();
          }
        }, 0);
      })
      .catch((error: unknown) => console.error('Could not make a new note:', error));
  }, [selectedFolder]);

  // What each icon tile does when it is chosen
  const handleSelectTile = useCallback(
    (id: SidebarTileId) => {
      markListSwap();
      setActiveTile(id);
      if (id === 'notes') {
        setSelectedFolder(null);
        setSelectedTag(null);
        selectedTagRef.current = null;
        void refreshNotes(null, sortBy, null);
      } else if (id === 'inbox') {
        setSelectedFolder('Inbox');
        setSelectedTag(null);
        selectedTagRef.current = null;
        void refreshNotes('Inbox', sortBy, null);
      } else if (id === 'archive') {
        const archive = archiveFolderName(folders.map((f) => f.name));
        setSelectedFolder(archive);
        setSelectedTag(null);
        selectedTagRef.current = null;
        void refreshNotes(archive, sortBy, null);
      } else if (id === 'tags') {
        setSelectedFolder(null);
        void refreshTags();
        void refreshNotes(null, sortBy, selectedTagRef.current);
      } else {
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('wrriter:focus-search'));
        }, 0);
      }
    },
    [refreshNotes, refreshTags, sortBy, markListSwap, folders]
  );

  // A tag under a note's title shows the notes that have it, as choosing it in the tag list does.
  // The note stays open, and a pane that was hidden is shown.
  const showTagRef = useRef<(tag: string) => void>(() => {});
  showTagRef.current = (tag) => {
    markListSwap();
    setSidebarOpen(true);
    setListWidth((width) => (width > 0 ? width : 320));
    setActiveTile('tags');
    setSelectedFolder(null);
    setSelectedTag(tag);
    selectedTagRef.current = tag;
    void refreshTags();
    void refreshNotes(null, sortBy, tag);
  };
  useEffect(() => {
    const onTagClicked = (e: Event) => showTagRef.current((e as CustomEvent<{ tag: string }>).detail.tag);
    window.addEventListener('wrriter:tag-clicked', onTagClicked);
    return () => window.removeEventListener('wrriter:tag-clicked', onTagClicked);
  }, []);

  const handleToggleBothPanes = useCallback(() => {
    if (sidebarOpen || listWidth > 0) {
      prevPaneWidthsRef.current = {
        sidebarOpen,
        listWidth: listWidth > 0 ? listWidth : 320
      };
      setSidebarOpen(false);
      setListWidth(0);
    } else {
      setSidebarOpen(prevPaneWidthsRef.current.sidebarOpen);
      setListWidth(prevPaneWidthsRef.current.listWidth);
    }
  }, [sidebarOpen, listWidth]);

  // The note a plain click is opening. A plain click opens in the current tab, so the editor
  // lets this note take the place of that tab; Ctrl+click and middle-click leave it unset and
  // get a new tab. The editor asks while it switches, and it is cleared after the render.
  const replaceTargetRef = useRef<string | null>(null);
  const shouldReplaceCurrentTab = useCallback((notePath: string) => replaceTargetRef.current === notePath, []);
  useEffect(() => {
    replaceTargetRef.current = null;
  }, [selectedNotePath]);

  const handleSelectNote = useCallback(
    (e: React.MouseEvent | undefined, notePath: string) => {
      const isNewTab = e && (e.ctrlKey || e.metaKey || e.button === 1);
      replaceTargetRef.current = isNewTab ? null : notePath;
      if (isNewTab) {
        setSelectedNotePath(notePath);
        const match = notes.find((n) => n.path === notePath);
        if (match) setNoteTitle(match.title);
        if (!tabHistoriesRef.current.has(notePath)) {
          tabHistoriesRef.current.set(notePath, { stack: [notePath], index: 0 });
        }
      } else {
        recordOpen(tabHistoriesRef.current, selectedNotePath, notePath, openTabPathsRef.current);
        setSelectedNotePath(notePath);
        const match = notes.find((n) => n.path === notePath);
        if (match) setNoteTitle(match.title);
      }
    },
    [selectedNotePath, notes]
  );

  // Every note in the vault, from the index, so a link to a note in another folder (or beyond
  // the first rows of the list) is found. The list on screen only shows one folder or tag.
  const [vaultTitles, setVaultTitles] = useState<readonly LinkTarget[]>([]);
  const refreshVaultTitles = useCallback(async () => {
    if (!window.wrriter?.index?.getTitleList) return;
    const res = await window.wrriter.index.getTitleList();
    if (res.ok) {
      setVaultTitles(
        res.value.map((n: { path: string; title: string; mtime_ms: number }) => ({
          path: n.path,
          title: n.title,
          modified: n.mtime_ms
        }))
      );
    }
  }, []);

  // Shows the vault that is open now from the start: its lists, and the tabs it had open
  const showActiveVault = useCallback(async () => {
    const found = await window.wrriter?.vault?.getActive?.();
    const vault = found?.ok ? found.value : null;
    const startup = vault ? await window.wrriter?.app?.getStartupState?.() : undefined;

    markListSwap();
    tabHistoriesRef.current.clear();
    openTabPathsRef.current = [];
    lastSavedTabsRef.current = '';
    prevSelectedNotePathRef.current = null;
    selectedTagRef.current = null;
    setSelectedFolder(null);
    setSelectedTag(null);
    setActiveTile('notes');
    setNotes([]);
    setFolders([]);
    setTagsWithCounts([]);
    setTotalVaultNotesCount(0);
    setVaultTitles([]);
    setRestoredTabs([]);
    setSelectedNotePath(null);

    const restored = startup?.ok ? restoreTabs(startup.value) : [];
    const place = restorePlace(startup?.ok ? startup.value.place : undefined);
    const activePath = (startup?.ok ? startup.value.activeTabPath : null) ?? null;
    const title = restored.find((t) => t.path === activePath)?.title;
    selectedNotePathRef.current = activePath;
    noteTitleRef.current = title ?? '';
    setNoteTitle(title ?? 'Welcome to Wrriter');
    setActiveVault(vault);
    setEditorKey((key) => key + 1);
    changingVaultRef.current = false;

    // Not waited for: the vault menu closes now and the lists fill as they arrive
    void refreshFolders();
    void refreshTags();
    void refreshNotes(place.folder, sortBy, place.tag);
  }, [markListSwap, restoreTabs, restorePlace, refreshFolders, refreshTags, refreshNotes, sortBy]);

  // Every change of vault runs through here (see vault-change.ts)
  const changeVault = useCallback(
    <T,>(change: () => Promise<Result<T>>, sameVault = false) =>
      runVaultChange(
        {
          leave: async () => {
            const pending: Promise<boolean>[] = [];
            window.dispatchEvent(new CustomEvent(LEAVE_VAULT_EVENT, { detail: { pending } }));
            const saved = (await Promise.all(pending)).every(Boolean);
            changingVaultRef.current = true;
            return saved;
          },
          stay: () => {
            changingVaultRef.current = false;
            window.dispatchEvent(new CustomEvent(STAY_IN_VAULT_EVENT));
          },
          reload: showActiveVault,
          keepEditing: async () => {
            // The open notes are compared with the files in the folder that was found, so a
            // waiting save keeps a copy of any file it is about to write over
            window.dispatchEvent(new CustomEvent('wrriter:note-saved', { detail: { paths: [] } }));
            await refreshFolders();
            await refreshNotes();
          }
        },
        change,
        sameVault
      ),
    [showActiveVault, refreshFolders, refreshNotes]
  );

  // Load when the vault or the number of notes changes, and now and then for moves and renames
  useEffect(() => {
    void refreshVaultTitles();
  }, [refreshVaultTitles, activeVault?.vaultId, totalVaultNotesCount]);
  useEffect(() => {
    const timer = setInterval(() => void refreshVaultTitles(), 30000);
    return () => clearInterval(timer);
  }, [refreshVaultTitles]);

  // What links can point at: the whole vault, with the list on screen laid over it
  const linkTargets = useMemo(
    () =>
      mergeLinkTargets(
        vaultTitles,
        notes.map((n) => ({ path: n.path, title: n.title, modified: n.modified }))
      ),
    [vaultTitles, notes]
  );
  const linkLookup = useMemo(() => createLinkLookup(linkTargets), [linkTargets]);

  // Moves the folder pane and the note list to where a note is, for one opened from anywhere but
  // the list: a tab, Back and Forward, a link or the quick switcher
  const showNoteInPanes = async (notePath: string): Promise<void> => {
    // A file from outside the vaults is in no folder or list: the panes stay where they are
    if (isExternalNotePath(notePath)) {
      selectedNotePathRef.current = notePath;
      setRevealPath(null);
      return;
    }
    // The note may be in another folder than the one listed
    const known = linkTargets.find((t) => t.path === notePath);
    if (known) setNoteTitle(known.title);
    selectedNotePathRef.current = notePath;
    const place = placeOfNote(notePath, activeTile);
    // A row asked for before is not wanted now
    setRevealPath(null);
    if (place.tile !== activeTile || place.folder !== selectedFolder) {
      markListSwap();
      setActiveTile(place.tile);
      setSelectedFolder(place.folder);
      setSelectedTag(null);
      selectedTagRef.current = null;
      // Waited for: the row is scrolled to in the new list, not in the one being replaced
      await refreshNotes(place.folder, sortBy, null);
      // Another note was opened meanwhile
      if (selectedNotePathRef.current !== notePath) return;
    }
    setRevealPath(notePath);
  };
  const showNoteInPanesRef = useRef(showNoteInPanes);
  showNoteInPanesRef.current = showNoteInPanes;

  const openAndShowNote = useCallback(
    (e: React.MouseEvent | undefined, notePath: string) => {
      handleSelectNote(e, notePath);
      void showNoteInPanesRef.current(notePath);
    },
    [handleSelectNote]
  );

  // Per-tab navigation: canGoBack and canGoForward. A note in the history still exists if it is
  // anywhere in the vault, not only in the folder on screen, so history that came back after a
  // restart is not skipped as deleted.
  const currentHistory = tabHistoriesRef.current.get(selectedNotePath ?? '');
  const noteStillExists = useMemo(() => {
    const known = new Set(linkTargets.map((t) => t.path));
    return (p: string) => known.has(p);
  }, [linkTargets]);
  const canGoBack = findStepIndex(currentHistory, -1, noteStillExists) !== -1;
  const canGoForward = findStepIndex(currentHistory, 1, noteStillExists) !== -1;

  // Back and forward show the note in the current tab. The history moves to the new note's path
  // with the tab (recordStep), so the next Back, or a Forward, finds it.
  const stepHistory = useCallback(
    (direction: -1 | 1) => {
      if (!selectedNotePath) return;
      const history = tabHistoriesRef.current.get(selectedNotePath);
      const index = findStepIndex(history, direction, noteStillExists);
      if (index === -1) return;
      const target = recordStep(tabHistoriesRef.current, selectedNotePath, index, openTabPathsRef.current);
      if (target === null) return;
      replaceTargetRef.current = target;
      setSelectedNotePath(target);
      void showNoteInPanesRef.current(target);
    },
    [selectedNotePath, noteStillExists]
  );

  const handleGoBack = useCallback(() => stepHistory(-1), [stepHistory]);
  const handleGoForward = useCallback(() => stepHistory(1), [stepHistory]);

  // Handle external open in main window & note saved cross-window sync
  useEffect(() => {
    const handleOpenedInMain = (e: Event) => {
      const detail = (e as CustomEvent<{ path: string; vaultId?: string; newTab?: boolean }>).detail;
      if (!detail?.path) return;
      void openFromCapture(
        { path: detail.path, vaultId: detail.vaultId },
        {
          activeVaultId: async () => {
            const found = await window.wrriter?.vault?.getActive?.();
            return found?.ok ? (found.value?.vaultId ?? null) : null;
          },
          // The tabs shown for the other vault include the note (CaptureService put it there)
          switchVault: (vaultId) => changeVault(() => window.wrriter!.vault.switch({ vaultId })),
          canRead: async (path) => (await window.wrriter?.note?.read?.({ path }))?.ok === true,
          // A file opened from outside takes no open tab's place
          open: (path) => handleSelectNote(detail.newTab ? ({ ctrlKey: true } as React.MouseEvent) : undefined, path),
          onNotice: (message) => setNoticeMessage(message)
        }
      );
    };
    const handleNoteSaved = () => {
      void refreshNotes();
      void refreshVaultTitles();
    };
    const handleMainNotice = (e: Event) => {
      const message = (e as CustomEvent<{ message?: string }>).detail?.message;
      if (message) setNoticeMessage(message);
    };

    window.addEventListener('wrriter:note-opened-in-main', handleOpenedInMain);
    window.addEventListener('wrriter:note-saved', handleNoteSaved);
    window.addEventListener('wrriter:notice', handleMainNotice);
    return () => {
      window.removeEventListener('wrriter:notice', handleMainNotice);
      window.removeEventListener('wrriter:note-opened-in-main', handleOpenedInMain);
      window.removeEventListener('wrriter:note-saved', handleNoteSaved);
    };
  }, [handleSelectNote, changeVault, refreshNotes, refreshVaultTitles]);

  // Duplicate note action
  const handleDuplicateNote = useCallback(
    async (notePath: string) => {
      setNoteContextMenu(null);
      if (!window.wrriter?.note?.duplicate) return;
      const res = await window.wrriter.note.duplicate({ path: notePath });
      if (res.ok) {
        await refreshFolders();
        await refreshNotes();
        handleSelectNote(undefined, res.value.path);
      } else {
        setNoticeMessage('Failed to duplicate note');
      }
    },
    [refreshFolders, refreshNotes, handleSelectNote]
  );

  // Quick switcher "Create X": the note starts with X as its heading, with the cursor below it
  const handleCreateTitledNote = useCallback(
    async (title: string, isNewTab: boolean) => {
      const made = await createNoteForLink(selectedFolder ?? '', title, noteFiles);
      if (!made.ok) {
        setNoticeMessage(`Could not create "${title}": ${describeSaveError(made.error)}.`);
        return;
      }
      await refreshFolders();
      await refreshNotes();
      window.dispatchEvent(new CustomEvent(CARET_BELOW_TITLE_EVENT, { detail: { path: made.path } }));
      openAndShowNote(isNewTab ? ({ ctrlKey: true } as React.MouseEvent) : undefined, made.path);
    },
    [selectedFolder, openAndShowNote, refreshFolders, refreshNotes]
  );

  const handleFollowLink = useCallback(
    async (targetOrHref: string, isNewTab: boolean) => {
      const activePath = selectedNotePath ?? '';

      // While the index is still being built the list of notes is incomplete, and a link that
      // looks missing may point at a note that is not listed yet. Never create a note then.
      const indexIsStillBuilding = async (): Promise<boolean> => {
        const status = await window.wrriter?.index?.getStatus?.();
        if (status?.ok && status.value.isIndexing) {
          setNoticeMessage('Still indexing your notes. Try the link again in a moment.');
          return true;
        }
        return false;
      };

      const open = (path: string) =>
        openAndShowNote(isNewTab ? ({ ctrlKey: true } as React.MouseEvent) : undefined, path);
      const openMade = async (made: LinkedNote) => {
        if (!made.ok) {
          setNoticeMessage(`Could not open that link: ${describeSaveError(made.error)}.`);
          return;
        }
        await refreshFolders();
        await refreshNotes();
        open(made.path);
      };

      // 1. Check if it's a vault markdown link [text](path.md), against every note in the vault
      const mdResolved = linkLookup.resolveMarkdownLink(targetOrHref, activePath);
      if (mdResolved) {
        if (mdResolved.resolved && mdResolved.path) {
          open(mdResolved.path);
          return;
        }
        if (mdResolved.isMissing && mdResolved.path) {
          if (await indexIsStillBuilding()) return;
          const path = mdResolved.path.endsWith('.md') ? mdResolved.path : `${mdResolved.path}.md`;
          await openMade(await openOrCreateLinkedFile(path, mdResolved.targetName, noteFiles));
          return;
        }
      }

      // 2. Resolve as wikilink [[target]]
      const resolved = linkLookup.resolveLink(targetOrHref, activePath);
      if (resolved.resolved && resolved.path) {
        open(resolved.path);
        return;
      }

      // 3. Link to a missing note: make it
      if (resolved.isMissing) {
        if (await indexIsStillBuilding()) return;
        const { folder, title } = missingNoteFor(resolved.targetName, activePath);
        await openMade(await createNoteForLink(folder, title, noteFiles));
      }
    },
    [selectedNotePath, linkLookup, openAndShowNote, refreshFolders, refreshNotes]
  );

  // Saves a pinned or unpinned list as it should now show, and switches the sort to manual
  const saveNoteOrder = useCallback(async (movedPath: string, order: readonly NoteListItem[]) => {
    if (!window.wrriter?.note?.setOrder) return;
    await window.wrriter.note.setOrder({
      path: movedPath,
      ...(selectedFolder !== null && { folder: selectedFolder }),
      order: order.map((n) => ({ path: n.path, modified: n.modified }))
    });
    setSortBy('manual');
    void updateSettings({ noteList: { sortBy: 'manual', showSortIcon, showPreviews, showDates, showImages } });
    await refreshNotes(selectedFolder, 'manual');
  }, [selectedFolder, showSortIcon, showPreviews, showDates, showImages, updateSettings, refreshNotes]);

  // Moves a note one place up or down within its own list (pinned or not)
  const stepNote = useCallback(async (step: -1 | 1, noteToMove?: NoteListItem) => {
    const target = noteToMove ?? notes.find((n) => n.path === selectedNotePath);
    if (!target) return;

    const group = notes.filter((n) => n.pinned === target.pinned);
    const idx = group.findIndex((n) => n.path === target.path);
    if (idx === -1 || idx + step < 0 || idx + step >= group.length) return; // Already at the end

    const order = [...group];
    [order[idx], order[idx + step]] = [order[idx + step]!, order[idx]!];
    await saveNoteOrder(target.path, order);
  }, [notes, selectedNotePath, saveNoteOrder]);

  // Manual reorder notes without dragging (Alt+Shift+Up / Move note up)
  const handleMoveNoteUp = useCallback((noteToMove?: NoteListItem) => stepNote(-1, noteToMove), [stepNote]);

  // Manual reorder notes without dragging (Alt+Shift+Down / Move note down)
  const handleMoveNoteDown = useCallback((noteToMove?: NoteListItem) => stepNote(1, noteToMove), [stepNote]);

  // Global Keyboard Shortcuts handler
  // The open note's pin, for the shortcut and the palette: the latest list and folder are used
  const togglePinOpenNoteRef = useRef(() => {});
  togglePinOpenNoteRef.current = () => {
    const open = notes.find((n) => n.path === selectedNotePath);
    if (open) void handleTogglePinNote(open);
  };

  useEffect(() => {
    const isTypingInNote = (e: KeyboardEvent) =>
      (e.target as Element | null)?.closest?.('.wrriter-prosemirror') != null;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (matchesShortcut(e, 'Ctrl+\\')) {
        e.preventDefault();
        handleToggleBothPanes();
        return;
      }
      if (matchesShortcut(e, 'Ctrl+Shift+P')) {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
        return;
      }
      if (matchesShortcut(e, 'Ctrl+P')) {
        e.preventDefault();
        setQuickSwitcherOpen((prev) => !prev);
        return;
      }
      if (matchesShortcut(e, 'Ctrl+Shift+F')) {
        e.preventDefault();
        setActiveTile('search');
        setSidebarOpen(true);
        setTimeout(() => {
          window.dispatchEvent(new CustomEvent('wrriter:focus-search'));
        }, 0);
        return;
      }
      if (matchesShortcut(e, 'Ctrl+D')) {
        e.preventDefault();
        // A held key does not flip the pin again and again
        if (!e.repeat) togglePinOpenNoteRef.current();
        return;
      }
      if (matchesShortcut(e, 'Ctrl+N')) {
        e.preventDefault();
        handleCreateNewNote();
        return;
      }
      if (matchesShortcut(e, 'Ctrl+W')) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('wrriter:close-tab'));
        return;
      }
      if (matchesShortcut(e, 'Ctrl+Tab')) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('wrriter:next-tab'));
        return;
      }
      if (matchesShortcut(e, 'Ctrl+Shift+Tab')) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('wrriter:prev-tab'));
        return;
      }
      if (matchesShortcut(e, 'Alt+Left')) {
        if (canGoBack) {
          e.preventDefault();
          handleGoBack();
        }
        return;
      }
      if (matchesShortcut(e, 'Alt+Right')) {
        if (canGoForward) {
          e.preventDefault();
          handleGoForward();
        }
        return;
      }
      if (matchesShortcut(e, 'Ctrl+B')) {
        // In the note, Ctrl+B is Bold (the editor handles it); elsewhere it hides or shows the sidebar
        if (isTypingInNote(e)) return;
        e.preventDefault();
        setSidebarOpen((open) => !open);
        return;
      }
      if (matchesShortcut(e, 'Ctrl+,')) {
        e.preventDefault();
        setSettingsOpen((open) => !open);
        return;
      }
      if (matchesShortcut(e, 'Alt+Shift+Up')) {
        e.preventDefault();
        void handleMoveNoteUp();
        return;
      }
      if (matchesShortcut(e, 'Alt+Shift+Down')) {
        e.preventDefault();
        void handleMoveNoteDown();
        return;
      }
    };

    const handleNewNoteEvent = () => {
      handleCreateNewNote();
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('wrriter:new-note', handleNewNoteEvent);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('wrriter:new-note', handleNewNoteEvent);
    };
  }, [
    handleToggleBothPanes,
    handleCreateNewNote,
    canGoBack,
    canGoForward,
    handleGoBack,
    handleGoForward,
    handleMoveNoteUp,
    handleMoveNoteDown
  ]);

  // Group notes into pinned and unpinned
  const pinnedNotes = notes.filter((n) => n.pinned);
  const unpinnedNotes = notes.filter((n) => !n.pinned);

  // Some palette commands act on a part of the sidebar that is only on screen for one tile (the folder
  // tree, the tag list). The sidebar and that tile are shown first, then the part is told.
  const dispatchWithReveal = (event: string) => {
    const folderEvents = ['wrriter:rename-folder', 'wrriter:delete-folder', 'wrriter:show-folder-in-explorer'];
    const tagEvents = ['wrriter:rename-tag', 'wrriter:merge-tag'];
    let revealed = false;
    if (folderEvents.includes(event)) {
      setSidebarOpen(true);
      if (activeTile === 'tags') setActiveTile('notes');
      revealed = activeTile === 'tags';
    } else if (tagEvents.includes(event)) {
      setSidebarOpen(true);
      revealed = activeTile !== 'tags';
      setActiveTile('tags');
    }
    // The part that listens is built when its tile appears, so it gets a moment to be there
    if (revealed) setTimeout(() => window.dispatchEvent(new CustomEvent(event)), 80);
    else window.dispatchEvent(new CustomEvent(event));
  };

  // The palette commands. The builder is replaced at every render (nothing is built until it is
  // needed) and the commands are registered once, after the first paint. Each one runs, and says
  // whether it is offered, from the latest version, so nothing is registered again as the app changes.
  const [latestCommands] = useState(createLatestCommands);
  latestCommands.setBuilder(() => {
    const commands: Command[] = [
      {
        id: 'wrriter:new-note',
        title: 'New note',
        category: 'File',
        keywords: ['create', 'note'],
        run: () => handleCreateNewNote()
      },
      {
        id: 'wrriter:close-tab',
        title: 'Close tab',
        category: 'File',
        keywords: ['tab', 'dismiss'],
        run: () => {
          window.dispatchEvent(new CustomEvent('wrriter:close-tab'));
        }
      },
      {
        id: 'wrriter:close-other-tabs',
        title: 'Close other tabs',
        category: 'File',
        keywords: ['tab', 'others'],
        run: () => {
          window.dispatchEvent(new CustomEvent('wrriter:close-other-tabs'));
        }
      },
      {
        id: 'wrriter:close-tabs-to-right',
        title: 'Close tabs to right',
        category: 'File',
        keywords: ['tab', 'right'],
        run: () => {
          window.dispatchEvent(new CustomEvent('wrriter:close-tabs-to-right'));
        }
      },
      {
        id: 'wrriter:pin-note',
        title: 'Pin or unpin note',
        category: 'File',
        keywords: ['pin', 'star', 'favorite'],
        run: () => togglePinOpenNoteRef.current()
      },
      {
        id: 'wrriter:copy-wikilink',
        title: 'Copy wikilink',
        category: 'File',
        keywords: ['link', 'wikilink', 'copy', 'reference', 'brackets'],
        run: () => {
          const sel = notes.find((n) => n.path === selectedNotePath);
          if (sel) handleCopyWikilink(sel);
        },
        isEnabled: () => Boolean(selectedNotePath)
      },
      {
        id: 'wrriter:duplicate-note',
        title: 'Duplicate note',
        category: 'File',
        keywords: ['copy', 'clone'],
        run: () => {
          if (selectedNotePath) {
            void handleDuplicateNote(selectedNotePath);
          }
        }
      },
      {
        id: 'wrriter:pop-out-note',
        title: 'Pop out note',
        category: 'File',
        keywords: ['popout', 'detach', 'window', 'separate', 'float'],
        run: () => {
          if (selectedNotePathRef.current) {
            handlePopOutNote(selectedNotePathRef.current);
          }
        }
      },
      {
        id: 'wrriter:add-tag',
        title: 'Add tag',
        category: 'Properties',
        keywords: ['tag', 'properties', 'label', 'pill'],
        run: () => {
          window.dispatchEvent(new CustomEvent('wrriter:open-add-tag'));
        }
      },
      {
        id: 'wrriter:set-status',
        title: 'Set status',
        category: 'Properties',
        keywords: ['status', 'properties', 'state'],
        run: () => {
          window.dispatchEvent(new CustomEvent('wrriter:open-set-status'));
        }
      },
      {
        id: 'wrriter:show-in-explorer',
        title: 'Show in File Explorer',
        category: 'File',
        keywords: ['explorer', 'reveal', 'folder'],
        run: () => {
          if (selectedNotePath && window.wrriter?.showItemInFolder) {
            void window.wrriter.showItemInFolder(selectedNotePath);
          }
        }
      },
      {
        id: 'wrriter:delete-note',
        title: 'Delete note',
        category: 'File',
        keywords: ['trash', 'remove'],
        run: () => {
          const sel = notes.find((n) => n.path === selectedNotePath);
          if (sel) void handleDeleteNote(sel);
        }
      },
      {
        id: 'wrriter:new-folder',
        title: 'New folder',
        category: 'File',
        keywords: ['create', 'directory'],
        run: () => setShowNewFolderModal(true)
      },
      {
        id: 'wrriter:toggle-both-panes',
        title: 'Toggle both panes',
        category: 'View',
        keywords: ['sidebar', 'navigation', 'hide', 'show'],
        run: () => handleToggleBothPanes()
      },
      {
        id: 'wrriter:toggle-sidebar',
        title: 'Toggle sidebar',
        category: 'View',
        keywords: ['folder', 'tree'],
        run: () => setSidebarOpen((open) => !open)
      },
      {
        id: 'wrriter:toggle-theme',
        title: 'Toggle light / dark theme',
        category: 'View',
        keywords: ['dark', 'light', 'mode'],
        run: () => {
          // The same path as Settings: cross-fade, tell the other windows, save the setting
          const cur = document.documentElement.getAttribute('data-theme');
          void applyThemeChoice(cur === 'dark' ? 'light' : 'dark', handleSaveSettings);
        }
      },
      {
        id: 'wrriter:next-tab',
        title: 'Next tab',
        category: 'Navigation',
        run: () => {
          window.dispatchEvent(new CustomEvent('wrriter:next-tab'));
        }
      },
      {
        id: 'wrriter:prev-tab',
        title: 'Previous tab',
        category: 'Navigation',
        run: () => {
          window.dispatchEvent(new CustomEvent('wrriter:prev-tab'));
        }
      },
      {
        id: 'wrriter:go-back',
        title: 'Go back',
        category: 'Navigation',
        run: () => {
          handleGoBack();
        },
        isEnabled: () => canGoBack
      },
      {
        id: 'wrriter:go-forward',
        title: 'Go forward',
        category: 'Navigation',
        run: () => {
          handleGoForward();
        },
        isEnabled: () => canGoForward
      },
      {
        id: 'wrriter:quick-switcher',
        title: 'Quick switcher: Open note',
        category: 'Navigation',
        keywords: ['switch', 'open', 'find', 'quick', 'goto'],
        run: () => setQuickSwitcherOpen(true)
      },
      {
        id: 'wrriter:search-in-vault',
        title: 'Search in vault',
        category: 'Search',
        keywords: ['search', 'find', 'vault', 'filter', 'locate'],
        run: () => {
          setActiveTile('search');
          setSidebarOpen(true);
          setTimeout(() => {
            window.dispatchEvent(new CustomEvent('wrriter:focus-search'));
          }, 0);
        }
      },
      {
        id: 'wrriter:find-in-note',
        title: 'Find in note',
        category: 'Search',
        keywords: ['search', 'locate'],
        run: () => {
          window.dispatchEvent(new CustomEvent('wrriter:find-in-note'));
        }
      },
      {
        id: 'wrriter:replace-in-note',
        title: 'Replace in note',
        category: 'Search',
        keywords: ['substitute'],
        run: () => {
          window.dispatchEvent(new CustomEvent('wrriter:replace-in-note'));
        }
      },
      {
        id: 'wrriter:fold-all',
        title: 'Fold all headings',
        category: 'View',
        keywords: ['collapse'],
        run: () => {
          window.dispatchEvent(new CustomEvent('wrriter:fold-all'));
        }
      },
      {
        id: 'wrriter:unfold-all',
        title: 'Unfold all headings',
        category: 'View',
        keywords: ['expand'],
        run: () => {
          window.dispatchEvent(new CustomEvent('wrriter:unfold-all'));
        }
      },
      {
        id: 'wrriter:open-log-folder',
        title: 'Open log folder',
        category: 'Help',
        keywords: ['logs', 'debug', 'troubleshoot'],
        run: () => {
          if (window.wrriter?.app?.openLogFolder) {
            void window.wrriter.app.openLogFolder();
          }
        }
      },
      {
        id: 'settings:open',
        title: 'Open settings',
        category: 'Settings',
        keywords: ['preferences', 'options'],
        run: () => setSettingsOpen(true)
      },
      {
        id: 'wrriter:move-note-up',
        title: 'Move note up in manual order',
        category: 'Navigation',
        keywords: ['reorder', 'order', 'up', 'manual'],
        run: () => void handleMoveNoteUp(),
        isEnabled: () => {
          const note = notes.find((n) => n.path === selectedNotePath);
          if (!note) return false;
          const group = note.pinned ? pinnedNotes : unpinnedNotes;
          return group.findIndex((n) => n.path === note.path) > 0;
        }
      },
      {
        id: 'wrriter:move-note-down',
        title: 'Move note down in manual order',
        category: 'Navigation',
        keywords: ['reorder', 'order', 'down', 'manual'],
        run: () => void handleMoveNoteDown(),
        isEnabled: () => {
          const note = notes.find((n) => n.path === selectedNotePath);
          if (!note) return false;
          const group = note.pinned ? pinnedNotes : unpinnedNotes;
          const idx = group.findIndex((n) => n.path === note.path);
          return idx !== -1 && idx < group.length - 1;
        }
      },
      {
        id: 'wrriter:select-notes',
        title: 'Select notes',
        category: 'File',
        keywords: ['select', 'multiple', 'several', 'bulk'],
        run: () => startSelectingRef.current()
      },
      {
        id: 'wrriter:archive-note',
        title: 'Archive note',
        category: 'File',
        keywords: ['archive', 'put away', 'done'],
        run: () => {
          const note = notes.find((n) => n.path === selectedNotePath);
          if (note && !isArchived(note.path)) void handleArchiveNote(note);
          else setNoticeMessage(note ? 'This note is already archived' : 'No note selected to archive');
        }
      },
      {
        id: 'wrriter:move-note-to-folder',
        title: 'Move note to folder...',
        category: 'File',
        keywords: ['move note', 'relocate note', 'folder', 'organize'],
        run: () => {
          const note = notes.find((n) => n.path === selectedNotePath);
          if (note) {
            setMoveNoteModalTarget(note);
            setMoveNoteSearch('');
          } else {
            setNoticeMessage('No note selected to move');
          }
        }
      },
      {
        id: 'wrriter:move-selected-folder',
        title: 'Move folder to another folder...',
        category: 'File',
        keywords: ['move folder', 'relocate folder', 'nest folder', 'reorder folder'],
        run: () => {
          window.dispatchEvent(new CustomEvent('wrriter:move-folder-dialog'));
        }
      },
      {
        id: 'wrriter:import-notes',
        title: 'Import notes...',
        category: 'File',
        keywords: ['import', 'notes', 'files', 'markdown', 'add', 'picker'],
        run: () => void handleImportNotes('files')
      },
      {
        id: 'wrriter:import-folder',
        title: 'Import folder...',
        category: 'File',
        keywords: ['import', 'folder', 'directory', 'subfolders', 'tree'],
        run: () => void handleImportNotes('folder')
      },
      {
        id: 'wrriter:format-link',
        title: 'Insert link',
        category: 'Format',
        keywords: ['link', 'url', 'hyperlink', 'web link'],
        run: () => {
          window.dispatchEvent(new CustomEvent('wrriter:format-link'));
        }
      }
    ];

    // Every slash menu item and toolbar action, and the keyboard and right-click actions, are palette
    // commands too. The shortcut text of all of them is read from SHORTCUTS.
    return applyShortcuts([
      ...commands,
      ...buildEditorPaletteCommands({ isEnabled: () => Boolean(selectedNotePathRef.current) }),
      ...buildAppEventCommands({
        dispatch: dispatchWithReveal,
        hasNote: () => Boolean(selectedNotePathRef.current),
        hasFolder: () => selectedFolder !== null,
        hasTag: () => Boolean(selectedTagRef.current)
      })
    ]);
  });

  useEffect(
    () => afterFirstPaint(() => registerDelegatingCommands(commandRegistry, latestCommands)),
    [latestCommands]
  );

  // "Rename vault", "Remove vault" and "Locate vault" in the palette open the vault menu first
  useEffect(() => {
    const openVaultMenu = () => {
      setSidebarOpen(true);
      setVaultMenuOpen(true);
    };
    window.addEventListener('wrriter:open-vault-menu', openVaultMenu);
    return () => window.removeEventListener('wrriter:open-vault-menu', openVaultMenu);
  }, []);

  // Drag and drop: manual reorder notes in note list
  const handleReorderNotes = async (
    draggedPath: string,
    targetPath: string,
    position: 'before' | 'after'
  ) => {
    // The saved page is not the whole list, so no order is made from it
    if (savedPageRef.current) return;
    const dragged = notes.find((n) => n.path === draggedPath);
    if (!dragged || draggedPath === targetPath || !notes.some((n) => n.path === targetPath)) return;

    const order = notes.filter((n) => n.pinned === dragged.pinned && n.path !== draggedPath);
    const targetIdx = order.findIndex((n) => n.path === targetPath);
    // Dropped in the other list: as near to it as the note's own list goes
    const at = targetIdx !== -1 ? targetIdx + (position === 'after' ? 1 : 0) : dragged.pinned ? order.length : 0;
    order.splice(at, 0, dragged);
    await saveNoteOrder(draggedPath, order);
  };

  // Drag and drop: external files dropped on note list pane (ImportService)
  const handleNotesPaneDrop = async (e: React.DragEvent) => {
    const files = Array.from(e.dataTransfer.files || []);
    if (files.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      const sourcePaths: string[] = [];
      for (const file of files) {
        const sourcePath = window.wrriter?.getPathForFile
          ? window.wrriter.getPathForFile(file)
          : (file as File & { path?: string }).path || '';
        if (sourcePath) sourcePaths.push(sourcePath);
      }
      if (sourcePaths.length > 0) {
        if (window.wrriter?.import?.start) {
          const res = await window.wrriter.import.start({
            targetFolder: selectedFolder ?? '',
            paths: sourcePaths
          });
          if (res?.ok && res.value?.summary) {
            setNoticeMessage(res.value.summary);
          }
        } else if (window.wrriter?.attachment?.importDroppedPath) {
          for (const sp of sourcePaths) {
            await window.wrriter.attachment.importDroppedPath({
              targetFolder: selectedFolder ?? '',
              sourcePath: sp
            });
          }
        }
        await refreshFolders();
        await refreshNotes(selectedFolder, sortBy);
      }
    }
  };

  // Compute folder title in notes pane header
  const getFolderHeaderName = () => {
    if (activeTile === 'tags') {
      return 'All Tags';
    }
    if (activeTile === 'search') {
      return 'Search';
    }
    if (activeTile === 'inbox' || selectedFolder === 'Inbox') {
      return 'Inbox';
    }
    if (activeTile === 'archive') return 'Archive';
    if (!selectedFolder) return 'Notes';
    const parts = selectedFolder.split('/');
    return parts[parts.length - 1] || 'Notes';
  };

  // First-Run Screen if no vault exists
  if (showFirstRun) {
    return (
      <WindowShell
        sidebarOpen={false}
        onToggleSidebar={() => {}}
        noteName="Wrriter"
      >
        <FirstRunScreen
          onVaultOpened={async () => {
            setShowFirstRun(false);
            await showActiveVault();
          }}
        />
      </WindowShell>
    );
  }

  return (
    <WindowShell
      sidebarOpen={sidebarOpen}
      onToggleSidebar={() => setSidebarOpen((open) => !open)}
      noteName={noteTitle}
      onRenameNote={handleRenameNote}
      onNewNote={handleCreateNewNote}
      canGoBack={canGoBack}
      canGoForward={canGoForward}
      onGoBack={handleGoBack}
      onGoForward={handleGoForward}
    >
      {/* 1. First Pane: Sidebar (Tiles, Folders, Vault & Settings) */}
      <aside
        className={`side ${!sidebarOpen ? 'shut' : ''}`}
        style={{
          width: sidebarOpen ? sidebarWidth : 0,
          position: 'relative'
        }}
        aria-hidden={!sidebarOpen}
      >
        <div className="sin">
          {/* Icon tiles, from one list, with one highlight that slides to the active tile */}
          <SidebarTiles activeId={activeTile} onSelect={handleSelectTile} />

          {/* 1px divider */}
          <div className="sep" />

          {/* Lower Pane: Tag Tree or Folder Tree based on active tile */}
          {activeTile !== 'tags' && (
            <FolderTree
              onNotice={(msg) => setNoticeMessage(msg)}
              folders={folders}
              selectedFolder={selectedFolder}
              onSelectFolder={(path) => {
                setSelectedFolder(path);
                setSelectedTag(null);
                selectedTagRef.current = null;
                void refreshNotes(path, sortBy, null);
              }}
              totalVaultNotesCount={totalVaultNotesCount}
              onRefresh={async () => {
                await refreshFolders();
                await refreshNotes(selectedFolder, sortBy, null);
              }}
              onImportNotes={(folder) => void handleImportNotes('files', folder)}
              openFolders={openFolders}
              onOpenFoldersChange={setOpenFolders}
            />
          )}

          {/* Always here, so that renaming from a note's tag works from any view */}
          <TagTree
            hidden={activeTile !== 'tags'}
            openNote={
              selectedNotePath
                ? {
                    path: selectedNotePath,
                    title:
                      notes.find((n) => n.path === selectedNotePath)?.title ??
                      selectedNotePath.slice(selectedNotePath.lastIndexOf('/') + 1).replace(/\.md$/i, '')
                  }
                : null
            }
            tagsWithCounts={tagsWithCounts}
            selectedTag={selectedTag}
            onSelectTag={(tag) => {
              setSelectedTag(tag);
              selectedTagRef.current = tag;
              if (activeTile === 'tags') void refreshNotes(null, sortBy, tag);
            }}
            onRefresh={async () => {
              await refreshTags();
              if (activeTile === 'tags') await refreshNotes(null, sortBy, selectedTagRef.current);
            }}
            onNotice={(msg) => setNoticeMessage(msg)}
          />

          {/* Bottom Vault Button, Settings Gear and Popup Menu */}
          <div className="vaults" style={{ position: 'relative' }}>
            <button
              type="button"
              className="vtrig"
              aria-expanded={vaultMenuOpen}
              onClick={() => setVaultMenuOpen((open) => !open)}
              title="Vault menu"
              style={{ background: 'none', border: 'none', cursor: 'pointer' }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 16, height: 16, flexShrink: 0, marginRight: 'var(--s-2)' }}>
                <ChevronUpDownIcon style={{ width: 14, height: 14, color: 'var(--tx3)' }} />
              </span>
              <span className="vn">{activeVault?.name || 'Personal Vault'}</span>
            </button>

            <button
              type="button"
              className="ib"
              onClick={() => setSettingsOpen(true)}
              title="Settings (Ctrl+,)"
              aria-label="Settings"
            >
              <SettingsIcon />
            </button>


            {/* Floating Vault Menu */}
            <VaultMenu
              isOpen={vaultMenuOpen}
              onClose={() => setVaultMenuOpen(false)}
              activeVaultId={activeVault?.vaultId ?? null}
              onChangeVault={changeVault}
              onVaultListChanged={async () => {
                if (window.wrriter?.vault?.getActive) {
                  const res = await window.wrriter.vault.getActive();
                  if (res.ok && res.value) {
                    setActiveVault(res.value);
                  }
                }
              }}
              onShowFirstRun={() => {
                setActiveVault(null);
                setShowFirstRun(true);
              }}
            />
          </div>
        </div>

        {/* Resizer Handle for Sidebar */}
        {sidebarOpen && (
          <div
            onMouseDown={handleSidebarResizeStart}
            style={{
              position: 'absolute',
              top: 0,
              right: -3,
              width: 6,
              height: '100%',
              cursor: 'col-resize',
              zIndex: 10
            }}
          />
        )}
      </aside>

      {/* 2. Notes Pane */}
      <section
        className={`list ${!showImages ? 'noim' : ''}`}
        style={{
          width: listWidth,
          position: 'relative',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        {/* Header (48px tall) with pane toggle, folder title, sort icon, and 3-dot menu */}
        <div
          className="lh"
          style={{
            // Two rows while notes are being selected
            height: ticked ? 'auto' : 48,
            minHeight: 48,
            display: 'flex',
            alignItems: 'center',
            padding: '0 8px 0 16px',
            gap: 8,
            borderBottom: '1px solid var(--div)'
          }}
        >
          {ticked ? (
            <SelectionBar
              count={tickedPaths.length}
              busy={batchBusy}
              onMove={() => {
                setMoveNoteSearch('');
                setBatchDialog('move');
              }}
              onArchive={archiveTicked}
              onDelete={() => setBatchDialog('delete')}
              onDone={stopSelecting}
            />
          ) : (
          <>
          {/* Folder Name */}
          {activeTile === 'tags' && selectedTag ? (
            <>
              <span className={`lname tagname ${tagColorClass(selectedTag)}`} style={{ flex: 1, minWidth: 0 }}>
                <HashIcon />
                <span>{selectedTag}</span>
              </span>
              <button
                type="button"
                className="show-all"
                onClick={() => {
                  setSelectedTag(null);
                  selectedTagRef.current = null;
                  void refreshNotes(null, sortBy, null);
                }}
              >
                Show all
              </button>
            </>
          ) : (
            <span className="lname" style={{ flex: 1 }}>
              {getFolderHeaderName()}
            </span>
          )}

          {/* Sort Icon (shown only if Show sort icon is toggled on) */}
          {showSortIcon && (
            <button
              type="button"
              className="ib"
              onClick={handleCycleSort}
              title={`Sort: ${sortBy}`}
              style={{ width: 28, height: 28, cursor: 'pointer', background: 'none', border: 'none' }}
            >
              <SortIcon />
            </button>
          )}

          {/* New Note Button (resides on the left of 3-dot icon) */}
          <button
            type="button"
            className="ib"
            onClick={handleCreateNewNote}
            title="New note"
            aria-label="New note"
            style={{ width: 28, height: 28, cursor: 'pointer', background: 'none', border: 'none' }}
          >
            <NewNoteIcon />
          </button>

          {/* 3-Dot Menu Button */}
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              className="ib"
              onClick={() => setNotesMenuOpen((o) => !o)}
              title="More options"
              style={{ width: 28, height: 28, cursor: 'pointer', background: 'none', border: 'none' }}
            >
              <MoreDotsIcon />
            </button>

            {/* Notes Pane Menu */}
            <NotesPaneMenu
              isOpen={notesMenuOpen}
              onClose={() => setNotesMenuOpen(false)}
              sortBy={sortBy}
              onSortByChange={(newSort) => {
                setSortBy(newSort);
                void updateSettings({ noteList: { sortBy: newSort, showSortIcon, showPreviews, showDates, showImages } });
                void refreshNotes(selectedFolder, newSort);
              }}
              showSortIcon={showSortIcon}
              onToggleShowSortIcon={() => {
                const next = !showSortIcon;
                setShowSortIcon(next);
                void updateSettings({ noteList: { sortBy, showSortIcon: next, showPreviews, showDates, showImages } });
              }}
              showPreviews={showPreviews}
              onToggleShowPreviews={() => {
                const next = !showPreviews;
                setShowPreviews(next);
                void updateSettings({ noteList: { sortBy, showSortIcon, showPreviews: next, showDates, showImages } });
              }}
              showDates={showDates}
              onToggleShowDates={() => {
                const next = !showDates;
                setShowDates(next);
                void updateSettings({ noteList: { sortBy, showSortIcon, showPreviews, showDates: next, showImages } });
              }}
              showImages={showImages}
              onToggleShowImages={() => {
                const next = !showImages;
                setShowImages(next);
                void updateSettings({ noteList: { sortBy, showSortIcon, showPreviews, showDates, showImages: next } });
              }}
              onNewFolder={() => setShowNewFolderModal(true)}
              onImportNotes={() => void handleImportNotes('files')}
              onImportFolder={() => void handleImportNotes('folder')}
              onSelectNotes={startSelecting}
            />
          </div>
          </>
          )}
        </div>

        {/* Note List / Virtualized Note Rows / Search View */}
        {activeTile === 'search' ? (
          <SearchView
            selectedNotePath={selectedNotePath}
            onSelectNote={(relPath, isNewTab) => {
              handleSelectNote(isNewTab ? ({ ctrlKey: true } as React.MouseEvent) : undefined, relPath);
            }}
            onContextMenu={(e, itemPath, itemTitle) => {
              const matched = notes.find((n) => n.path === itemPath);
              const item: NoteListItem = matched ?? {
                path: itemPath,
                title: itemTitle,
                modified: Date.now(),
                preview: '',
                pinned: false
              };
              setNoteContextMenu({ x: e.clientX, y: e.clientY, note: item });
            }}
          />
        ) : (
          // Files dropped anywhere here are imported, in an empty list as in a full one
          <div
            className="notes-pane"
            style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) {
                e.preventDefault();
              }
            }}
            onDrop={handleNotesPaneDrop}
          >
            {notes.length === 0 ? (
              listLoaded && (
                <div style={{ padding: '32px 16px', textAlign: 'center', color: 'var(--tx3)', fontSize: 'var(--fs-small)' }}>
                  No notes yet. Click new note to begin writing.
                </div>
              )
            ) : (
              <div
                className="notes-scroll"
                style={{ flex: 1, overflowY: 'auto' }}
              >
                {/* Pinned Group */}
                {pinnedNotes.length > 0 && (
                  <>
                    <div className="grp first">
                      <PinIcon style={{ width: 12, height: 12, marginRight: 4 }} />
                      PINNED
                    </div>
                    <VirtualList
                      items={pinnedNotes}
                      getKey={getNotePathKey}
                      revealKey={revealPath}
                      onRevealed={handleRevealed}
                      renderItem={(note) => (
                        <NoteRow
                          note={note}
                          isSelected={ticked ? ticked.has(note.path) : selectedNotePath === note.path}
                          ticked={ticked ? ticked.has(note.path) : undefined}
                          showDates={showDates}
                          showPreviews={showPreviews}
                          showImages={showImages}
                          onSelect={(e) => (ticked ? toggleTick(note.path, Boolean(e?.shiftKey)) : handleSelectNote(e, note.path))}
                          onReorder={handleReorderNotes}
                          onNotice={(msg) => setNoticeMessage(msg)}
                          onContextMenu={(e, item) => {
                            e.preventDefault();
                            e.stopPropagation();
                            // The menu acts on one note, so it is not offered while several are being chosen
                            if (ticked) return;
                            if (selectedNotePath !== item.path) {
                              handleSelectNote(undefined, item.path);
                            }
                            setNoteContextMenu({ x: e.clientX, y: e.clientY, note: item });
                          }}
                        />
                      )}
                    />
                  </>
                )}

                {/* Unpinned Notes Group */}
                <div className={`grp ${pinnedNotes.length === 0 ? 'first' : ''}`}>
                  NOTES
                </div>
                <VirtualList
                  items={unpinnedNotes}
                  getKey={getNotePathKey}
                  revealKey={revealPath}
                  onRevealed={handleRevealed}
                  renderItem={(note) => (
                    <NoteRow
                      note={note}
                      isSelected={ticked ? ticked.has(note.path) : selectedNotePath === note.path}
                      ticked={ticked ? ticked.has(note.path) : undefined}
                      showDates={showDates}
                      showPreviews={showPreviews}
                      showImages={showImages}
                      onSelect={(e) => (ticked ? toggleTick(note.path, Boolean(e?.shiftKey)) : handleSelectNote(e, note.path))}
                      onReorder={handleReorderNotes}
                      onNotice={(msg) => setNoticeMessage(msg)}
                      onContextMenu={(e, item) => {
                        e.preventDefault();
                        e.stopPropagation();
                        // The menu acts on one note, so it is not offered while several are being chosen
                        if (ticked) return;
                        if (selectedNotePath !== item.path) {
                          handleSelectNote(undefined, item.path);
                        }
                        setNoteContextMenu({ x: e.clientX, y: e.clientY, note: item });
                      }}
                    />
                  )}
                />
              </div>
            )}
          </div>
        )}

        {/* Note Context Menu (Right Click on Note Row) */}
        {noteContextMenu && (() => {
          const currentFolder = getNoteFolderRelPath(noteContextMenu.note.path);
          const allFolders = flattenFolderNodes(folders);
          const moveSubmenuItems: ContextMenuItem[] = [];

          if (currentFolder !== '') {
            moveSubmenuItems.push({
              id: 'move-root',
              label: 'Notes (Root)',
              icon: <FolderClosedIcon style={{ width: 14, height: 14 }} />,
              onClick: () => void handleMoveNoteToFolder(noteContextMenu.note, '')
            });
          }

          for (const f of allFolders) {
            if (f.relPath !== currentFolder) {
              moveSubmenuItems.push({
                id: `move-folder-${f.relPath}`,
                label: f.relPath.includes('/') ? f.relPath : f.name,
                icon: <FolderClosedIcon style={{ width: 14, height: 14 }} />,
                onClick: () => void handleMoveNoteToFolder(noteContextMenu.note, f.relPath)
              });
            }
          }

          if (moveSubmenuItems.length === 0) {
            moveSubmenuItems.push({
              id: 'no-folders',
              label: 'No folders available',
              icon: <FolderClosedIcon />,
              isDisabled: true
            });
          } else {
            moveSubmenuItems.push({ id: 'div-choose-folder', label: '', isDivider: true });
            moveSubmenuItems.push({
              id: 'choose-destination-dialog',
              label: 'Choose destination...',
              icon: <FolderOpenIcon />,
              onClick: () => {
                setMoveNoteModalTarget(noteContextMenu.note);
                setMoveNoteSearch('');
              }
            });
          }

          return (
            <ContextMenu
              isOpen={true}
              menuId="note-context-menu"
              x={noteContextMenu.x}
              y={noteContextMenu.y}
              onClose={() => setNoteContextMenu(null)}
              items={[
                {
                  id: 'pin',
                  label: noteContextMenu.note.pinned ? 'Unpin note' : 'Pin note',
                  icon: <PinIcon style={{ width: 14, height: 14 }} />,
                  ...shortcutOf('wrriter:pin-note'),
                  onClick: () => void handleTogglePinNote(noteContextMenu.note)
                },
                {
                  id: 'move-note-up',
                  label: 'Move note up',
                  icon: <ArrowUpIcon style={{ width: 14, height: 14 }} />,
                  ...shortcutOf('wrriter:move-note-up'),
                  isDisabled: (() => {
                    const group = noteContextMenu.note.pinned ? pinnedNotes : unpinnedNotes;
                    return group.findIndex((n) => n.path === noteContextMenu.note.path) <= 0;
                  })(),
                  onClick: () => void handleMoveNoteUp(noteContextMenu.note)
                },
                {
                  id: 'move-note-down',
                  label: 'Move note down',
                  icon: <ArrowDownIcon style={{ width: 14, height: 14 }} />,
                  ...shortcutOf('wrriter:move-note-down'),
                  isDisabled: (() => {
                    const group = noteContextMenu.note.pinned ? pinnedNotes : unpinnedNotes;
                    const idx = group.findIndex((n) => n.path === noteContextMenu.note.path);
                    return idx === -1 || idx >= group.length - 1;
                  })(),
                  onClick: () => void handleMoveNoteDown(noteContextMenu.note)
                },
                ...(isArchived(noteContextMenu.note.path)
                  ? []
                  : [
                      {
                        id: 'archive',
                        label: 'Archive',
                        icon: <ArchiveTileIcon style={{ width: 14, height: 14 }} />,
                        onClick: () => {
                          setNoteContextMenu(null);
                          void handleArchiveNote(noteContextMenu.note);
                        }
                      }
                    ]),
                {
                  id: 'duplicate',
                  label: 'Duplicate note',
                  icon: <DuplicateIcon style={{ width: 14, height: 14 }} />,
                  onClick: () => void handleDuplicateNote(noteContextMenu.note.path)
                },
                {
                  id: 'move-to-folder',
                  label: 'Move to folder',
                  icon: <MoveToFolderIcon style={{ width: 14, height: 14 }} />,
                  children: moveSubmenuItems
                },
                {
                  id: 'copy-wikilink',
                  label: 'Copy wikilink',
                  icon: <LinkIcon style={{ width: 14, height: 14 }} />,
                  onClick: () => handleCopyWikilink(noteContextMenu.note)
                },
                {
                  id: 'explorer',
                  label: 'Show in File Explorer',
                  icon: <ShowInExplorerIcon style={{ width: 14, height: 14 }} />,
                  onClick: () => handleShowInExplorer(noteContextMenu.note.path)
                },
                {
                  id: 'pop-out',
                  label: 'Pop out',
                  icon: <PopOutIcon style={{ width: 14, height: 14 }} />,
                  onClick: () => handlePopOutNote(noteContextMenu.note.path)
                },
                { id: 'div-danger', label: '', isDivider: true },
                {
                  id: 'del',
                  label: 'Delete note',
                  icon: <TrashTileIcon style={{ width: 14, height: 14 }} />,
                  isDanger: true,
                  onClick: () => void handleDeleteNote(noteContextMenu.note)
                }
              ]}
            />
          );
        })()}

        {/* Resizer Handle for Notes List */}
        <div
          onMouseDown={handleListResizeStart}
          style={{
            position: 'absolute',
            top: 0,
            right: -3,
            width: 6,
            height: '100%',
            cursor: 'col-resize',
            zIndex: 10
          }}
        />
      </section>

      {/* 3. Editor Pane and Tabs Strip */}
      <main
        className="ed"
        style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          position: 'relative'
        }}
      >
        {/* Editor 3-dot button in top right corner (pinned, hidden when no note is open) */}
        {(() => {
          if (!selectedNotePath) return null;
          const selectedNote = notes.find((n) => n.path === selectedNotePath);
          if (!selectedNote) return null;
          return (
            <div className="nmore">
              <button
                type="button"
                className="ib"
                title="Note options"
                aria-label="Note options"
                onClick={() => setEditorMenuOpen((prev) => !prev)}
                style={{ width: 28, height: 28, cursor: 'pointer', background: 'none', border: 'none' }}
              >
                <MoreDotsIcon />
              </button>
              <EditorMenu
                isOpen={editorMenuOpen}
                onClose={() => setEditorMenuOpen(false)}
                isPinned={selectedNote.pinned ?? false}
                onTogglePin={() => void handleTogglePinNote(selectedNote)}
                onMoveToFolder={() => {
                  setEditorMenuOpen(false);
                  setMoveNoteModalTarget(selectedNote);
                  setMoveNoteSearch('');
                }}
                onArchive={isArchived(selectedNote.path) ? undefined : () => void handleArchiveNote(selectedNote)}
                onFindInNote={() => window.dispatchEvent(new CustomEvent('wrriter:find-in-note'))}
                onPopOut={() => handlePopOutNote(selectedNote.path)}
                onShowInExplorer={() => {
                  if (selectedNotePath && window.wrriter?.showItemInFolder) {
                    void window.wrriter.showItemInFolder(selectedNotePath);
                  }
                }}
                onDuplicateNote={() => {
                  if (selectedNotePath) {
                    void handleDuplicateNote(selectedNotePath);
                  }
                }}
                onDeleteNote={() => void handleDeleteNote(selectedNote)}
              />
            </div>
          );
        })()}

        {/* Live TipTap Editor Host */}
        <EditorHost
          key={editorKey}
          activeNotePath={selectedNotePath}
          noteMargin={noteMargin}
          showNoteInfo={currentSettings.showNoteInfo === true}
          availableNotes={linkTargets}
          onFollowLink={handleFollowLink}
          onOpenNote={(path) => openAndShowNote(undefined, path)}
          shouldReplaceCurrentTab={shouldReplaceCurrentTab}
          restoredTabs={restoredTabs}
          onTitleChange={(title) => {
            setNoteTitle(title);
            setNotes((prev) => prev.map((n) => (n.path === selectedNotePath ? { ...n, title } : n)));
          }}
          onNoteSummaryChange={(summary) => {
            setNotes((prev) =>
              prev.map((n) =>
                n.path === summary.path
                  ? { ...n, preview: summary.preview, hasImage: summary.hasImage, imageSrc: summary.imageSrc }
                  : n
              )
            );
          }}
          onSelectTab={(path) => {
            setSelectedNotePath(path);
            if (path) void showNoteInPanes(path);
          }}
          onTabsUpdate={(tabsList, activePath) => {
            if (changingVaultRef.current) return;
            const paths = tabsList.map((t) => t.path);
            openTabPathsRef.current = paths;
            // Every move in a tab's history moves the tab to another note, so it comes through
            // here with the new tab list; the histories are saved with the tabs
            const tabHistories = serializeTabHistories(tabHistoriesRef.current, paths);
            const signature = `${activePath ?? ''}::${paths.join(',')}::${JSON.stringify(tabHistories)}`;
            if (lastSavedTabsRef.current === signature) return;
            lastSavedTabsRef.current = signature;
            if (window.wrriter?.window?.setOpenTabs) {
              void window.wrriter.window.setOpenTabs({
                openTabs: paths,
                activeTabPath: activePath,
                tabHistories
              });
            }
          }}
          onPathChange={(_oldPath, newPath) => {
            // Only the selected note follows its file: the renamed note may be one the user already left
            if (selectedNotePath === _oldPath) setSelectedNotePath(newPath);
            // A tag's list has no other way to find the new note again under its new name
            if (newInTagRef.current?.path === _oldPath) {
              newInTagRef.current = { ...newInTagRef.current, path: newPath };
              setNotes((prev) => prev.map((n) => (n.path === _oldPath ? { ...n, path: newPath } : n)));
            }
            for (const [key, hist] of tabHistoriesRef.current.entries()) {
              hist.stack = hist.stack.map((p) => (p === _oldPath ? newPath : p));
              if (key === _oldPath) {
                tabHistoriesRef.current.delete(_oldPath);
                tabHistoriesRef.current.set(newPath, hist);
              }
            }
            void refreshNotes();
          }}
          onNotice={(msg) => setNoticeMessage(msg)}
        />
      </main>

      {/* New Folder Modal (triggered from 3-dot menu) */}
      {showNewFolderModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            backgroundColor: 'rgba(0,0,0,0.45)',
            zIndex: 200,
            display: 'grid',
            placeItems: 'center'
          }}
          onClick={() => setShowNewFolderModal(false)}
        >
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const trimmed = newFolderNameInput.trim();
              if (!trimmed) {
                setNewFolderInputError('Folder name cannot be empty');
                return;
              }
              const folderPath = selectedFolder ? `${selectedFolder}/${trimmed}` : trimmed;
              if (window.wrriter?.folder?.create) {
                const res = await window.wrriter.folder.create({ path: folderPath });
                if (res.ok) {
                  setShowNewFolderModal(false);
                  setNewFolderNameInput('');
                  setNewFolderInputError(null);
                  await refreshFolders();
                } else {
                  setNewFolderInputError(res.error.kind === 'ruleViolation' ? res.error.rule : 'Failed to create folder');
                }
              }
            }}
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
              New folder
            </h3>
            <div style={{ marginBottom: 16 }}>
              <input
                type="text"
                autoFocus
                placeholder="Folder name"
                value={newFolderNameInput}
                onChange={(e) => {
                  setNewFolderNameInput(e.target.value);
                  setNewFolderInputError(null);
                }}
                style={{
                  width: '100%',
                  height: 36,
                  padding: '0 10px',
                  fontSize: 'var(--fs-ui)',
                  fontFamily: 'inherit',
                  backgroundColor: 'var(--pop)',
                  border: newFolderInputError ? '1px solid var(--dgr)' : '1px solid var(--div)',
                  borderRadius: 8,
                  color: 'var(--tx)',
                  outline: 'none'
                }}
              />
              {newFolderInputError && (
                <div style={{ marginTop: 6, fontSize: 12, color: 'var(--dgr)' }}>
                  {newFolderInputError}
                </div>
              )}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="fb"
                onClick={() => setShowNewFolderModal(false)}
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
                type="submit"
                style={{
                  height: 32,
                  padding: '0 16px',
                  borderRadius: 8,
                  border: 'none',
                  backgroundColor: 'var(--accent)',
                  color: 'var(--onacc)',
                  cursor: 'pointer',
                  fontWeight: 600
                }}
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Move Note to Folder Dialog (no-drag) */}
      {moveNoteModalTarget && (() => {
        const currentFolder = getNoteFolderRelPath(moveNoteModalTarget.path);
        const allFolders = flattenFolderNodes(folders);
        const filterLower = moveNoteSearch.trim().toLowerCase();
        const eligible = allFolders.filter(
          (f) =>
            f.relPath !== currentFolder &&
            (!filterLower || f.relPath.toLowerCase().includes(filterLower) || f.name.toLowerCase().includes(filterLower))
        );
        const showRoot = currentFolder !== '' && (!filterLower || 'notes root'.includes(filterLower));

        return (
          <Dialog
            isOpen={true}
            onClose={() => setMoveNoteModalTarget(null)}
            title={`Move "${moveNoteModalTarget.title || 'note'}" to folder`}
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
                value={moveNoteSearch}
                onChange={(e) => setMoveNoteSearch(e.target.value)}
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
                    onClick={() => {
                      const target = moveNoteModalTarget;
                      setMoveNoteModalTarget(null);
                      void handleMoveNoteToFolder(target, '');
                    }}
                  >
                    <FolderClosedIcon style={{ width: 14, height: 14, flexShrink: 0 }} />
                    <span style={{ fontWeight: 600 }}>Notes (Root)</span>
                  </button>
                )}

                {eligible.map((dest) => (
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
                    onClick={() => {
                      const target = moveNoteModalTarget;
                      setMoveNoteModalTarget(null);
                      void handleMoveNoteToFolder(target, dest.relPath);
                    }}
                  >
                    <FolderClosedIcon style={{ width: 14, height: 14, flexShrink: 0 }} />
                    <span>{dest.relPath}</span>
                  </button>
                ))}

                {!showRoot && eligible.length === 0 && (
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
                  onClick={() => setMoveNoteModalTarget(null)}
                >
                  Cancel
                </button>
              </div>
            </div>
          </Dialog>
        );
      })()}

      {ticked && batchDialog === 'move' && (
        <Dialog isOpen={true} onClose={() => setBatchDialog(null)} title={`Move ${countOfNotes(tickedPaths.length)} to folder`} width={420}>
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
                color: 'var(--tx)'
              }}
              placeholder="Filter destination folders..."
              value={moveNoteSearch}
              onChange={(e) => setMoveNoteSearch(e.target.value)}
            />
            <div className="folder-choices">
              {[{ relPath: '', label: 'Notes (Root)' }, ...flattenFolderNodes(folders).map((f) => ({ relPath: f.relPath, label: f.relPath }))]
                .filter((f) => f.label.toLowerCase().includes(moveNoteSearch.trim().toLowerCase()))
                .map((f) => (
                  <button key={f.relPath} type="button" className="fr" onClick={() => void moveTicked(tickedPaths, f.relPath)}>
                    <FolderClosedIcon style={{ width: 14, height: 14, flexShrink: 0 }} />
                    <span>{f.label}</span>
                  </button>
                ))}
            </div>
            <div className="dialog-buttons">
              <button type="button" className="fb" onClick={() => setBatchDialog(null)}>
                Cancel
              </button>
            </div>
          </div>
        </Dialog>
      )}

      {ticked && batchDialog === 'delete' && (
        <Dialog isOpen={true} onClose={() => setBatchDialog(null)} title={`Delete ${countOfNotes(tickedPaths.length)}?`} width={420}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--s-3)' }}>
            <p style={{ margin: 0, color: 'var(--tx2)' }}>
              They go to the Windows Recycle Bin, where you can get them back.
            </p>
            <div className="dialog-buttons">
              <button type="button" className="fb" onClick={() => setBatchDialog(null)}>
                Cancel
              </button>
              <button type="button" className="destructive" onClick={() => void deleteTicked()}>
                Delete {countOfNotes(tickedPaths.length)}
              </button>
            </div>
          </div>
        </Dialog>
      )}

      {/* Command Palette Overlay */}
      <CommandPalette
        isOpen={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
      />

      {/* Quick Switcher Overlay (Ctrl+P) */}
      <QuickSwitcher
        isOpen={quickSwitcherOpen}
        onClose={() => setQuickSwitcherOpen(false)}
        onOpenNote={(path, isNewTab) => {
          openAndShowNote(isNewTab ? ({ ctrlKey: true } as React.MouseEvent) : undefined, path);
        }}
        onCreateNote={(title, isNewTab) => void handleCreateTitledNote(title, Boolean(isNewTab))}
      />

      {/* Settings Window Overlay (Loaded on first use) */}
      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsWindow
            isOpen={settingsOpen}
            onClose={() => setSettingsOpen(false)}
            currentSettings={currentSettings}
            onSaveSettings={handleSaveSettings}
            onMarginChangeLive={(val) => setNoteMargin(val)}
          />
        </Suspense>
      )}


      {/* Import Job Progress Banner with Cancel Button */}
      {importProgress && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'fixed',
            bottom: 'calc(var(--tabs-h) + var(--s-4))',
            right: 'var(--s-4)',
            zIndex: 95,
            width: 320,
            padding: 'var(--s-3) var(--s-4)',
            borderRadius: 'var(--r-s)',
            border: '1px solid var(--line)',
            background: 'var(--pop)',
            boxShadow: 'var(--sh-card)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 'var(--fs-caption)', fontWeight: 600, color: 'var(--tx)' }}>
              Importing ({importProgress.completed}/{importProgress.total})...
            </span>
            <button
              type="button"
              className="fb"
              onClick={() => void window.wrriter?.import?.cancel?.({ jobId: importProgress.jobId })}
              style={{ fontSize: 'var(--fs-caption)', padding: '2px 8px' }}
            >
              Cancel
            </button>
          </div>
          <div style={{ height: 4, background: 'var(--line)', borderRadius: 2, overflow: 'hidden' }}>
            <div
              style={{
                height: '100%',
                width: `${importProgress.percent}%`,
                background: 'var(--accent)',
                transition: 'width var(--t-fast) var(--ease-move)'
              }}
            />
          </div>
          <div
            style={{
              fontSize: 'var(--fs-caption)',
              color: 'var(--tx3)',
              whiteSpace: 'nowrap',
              overflow: 'hidden',
              textOverflow: 'ellipsis'
            }}
          >
            {importProgress.currentFile}
          </div>
        </div>
      )}

      {/* Progress of indexing and background jobs */}
      <BackgroundProgress message={backgroundWork?.message ?? null} />

      {/* Temporary Notice Banner */}
      {noticeMessage && (
        <Notice message={noticeMessage} onDismiss={handleDismissNotice} />
      )}
    </WindowShell>
  );
};
