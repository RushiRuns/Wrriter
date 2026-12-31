import { err, ok, type Result } from '../result';
import { sanitizeTabHistories, type TabHistory } from '../domain/tab-history';
import type { FirstPageView } from '../domain/first-page';
import {
  isObject,
  validateBoolean,
  validateEmptyArgs,
  validateNonEmptyString,
  validateString,
  validateUint8Array,
  type Validator
} from './validators';

/** The notes chosen for an action on several at once */
function validatePathList(value: unknown): Result<string[]> {
  if (!Array.isArray(value) || value.length === 0 || !value.every((p) => typeof p === 'string' && p.trim() !== '')) {
    return err({ kind: 'validation', field: 'paths', reason: 'expected a list of note paths' });
  }
  return ok(value as string[]);
}

export type ThemeName = 'light' | 'dark' | 'system';
export type AccentName = 'sky' | 'yellow' | 'coral' | 'mint' | 'lilac';

export interface VaultInfo {
  readonly vaultId: string;
  readonly name: string;
  readonly path: string;
}

export interface NoteContent {
  readonly path: string;
  readonly text: string;
  readonly modified?: number | undefined;
}

export interface SaveOutcome {
  readonly written: boolean;
  readonly modified?: number | undefined;
  /** What the file holds after the save */
  readonly text?: string | undefined;
  /** Nothing was written: the file held this, which is not what the window expected */
  readonly outsideText?: string | undefined;
}

export interface FirstPaintNoteSummary {
  readonly path: string;
  readonly title: string;
  readonly preview: string;
  readonly modified: number;
  readonly pinned?: boolean;
  readonly hasImage?: boolean;
  readonly imageSrc?: string;
}

export interface StartupState {
  readonly theme: 'light' | 'dark';
  readonly accent: AccentName;
  readonly windowState: {
    readonly width: number;
    readonly height: number;
    readonly isMaximized: boolean;
    readonly sidebarWidth: number;
    readonly listWidth: number;
  };
  readonly activeVault: VaultInfo | null;
  readonly firstPaintNotes: readonly FirstPaintNoteSummary[];
  /** The list that first page belongs to */
  readonly firstPageView?: FirstPageView;
  readonly openTabs?: readonly string[];
  readonly activeTabPath?: string | null;
  /** Back and forward history of each open tab, by the path of the note the tab shows */
  readonly tabHistories?: Readonly<Record<string, TabHistory>>;
  /** Where the sidebar was left */
  readonly place?: SidebarPlace;
}

/** What the sidebar shows. Kept for each vault, so it opens where it was left */
export interface SidebarPlace {
  readonly tile: 'notes' | 'inbox' | 'tags' | 'archive';
  /** The folder chosen, from the vault's top folder; null for every note */
  readonly folder: string | null;
  readonly tag: string | null;
  /** The folders open in the tree. Missing in files saved by older versions. */
  readonly openFolders?: readonly string[];
}

// 1. window.*
export type WindowMinimizeArgs = Record<string, never>;
export type WindowMaximizeArgs = Record<string, never>;
export type WindowCloseArgs = Record<string, never>;
/** Sent by a window that held its close back because a note could not be saved */
export type WindowCloseBlockedArgs = Record<string, never>;
export type FirstPaintCompleteArgs = Record<string, never>;
export type StartBackgroundWorkArgs = Record<string, never>;
export interface SetPaneWidthsArgs {
  readonly sidebarWidth: number;
  readonly listWidth: number;
}
export interface SetOpenTabsArgs {
  readonly openTabs: readonly string[];
  readonly activeTabPath: string | null;
  /** Back and forward history of each open tab; left out by older callers */
  readonly tabHistories?: Readonly<Record<string, TabHistory>>;
}
export type GetStartupStateArgs = Record<string, never>;
export type OpenLogFolderArgs = Record<string, never>;


// 2. vault.*
export interface VaultListItem {
  readonly id: string;
  readonly name: string;
  readonly path: string;
  readonly isAvailable: boolean;
  readonly isActive: boolean;
}

export interface OpenVaultArgs {
  readonly path: string;
}

export interface CreateVaultArgs {
  readonly path?: string;
}

export type CloseVaultArgs = Record<string, never>;
export type GetActiveVaultArgs = Record<string, never>;
export type ListVaultsArgs = Record<string, never>;

export interface SwitchVaultArgs {
  readonly vaultId: string;
}

export interface RenameVaultArgs {
  readonly vaultId: string;
  readonly newName: string;
}

export interface RemoveVaultArgs {
  readonly vaultId: string;
}

export interface LocateVaultArgs {
  readonly vaultId: string;
  readonly newPath: string;
}

export interface ShowInExplorerArgs {
  readonly vaultId?: string | undefined;
  readonly path?: string | undefined;
}

export interface SelectFolderDialogArgs {
  readonly defaultPath?: string;
}

// 3. note.*
export interface ReadNoteArgs {
  readonly path: string;
}

export interface SaveNoteArgs {
  readonly path: string;
  readonly text: string;
  /** What the window last saw in the file. A file that holds something else is not written over. */
  readonly expected?: string | undefined;
}

export interface SetPinnedArgs {
  readonly path: string;
  readonly pinned: boolean;
}

export interface DeleteNoteArgs {
  readonly path: string;
}

export interface ListNotesArgs {
  readonly folder?: string;
  readonly tag?: string;
  readonly sortBy?: 'manual' | 'modified' | 'created' | 'title';
}

export interface NoteListItem {
  readonly path: string;
  readonly title: string;
  readonly preview: string;
  readonly modified: number;
  readonly pinned: boolean;
  readonly hasImage?: boolean | undefined;
  readonly imageSrc?: string | undefined;
  readonly orderKey?: string | undefined;
}

export interface SetNoteOrderArgs {
  /** The note that was moved */
  readonly path: string;
  readonly folder?: string;
  /** Its list (pinned or not) as it should now show */
  readonly order: readonly { readonly path: string; readonly modified: number }[];
}

export interface RenameNoteArgs {
  readonly oldPath: string;
  readonly newPath: string;
}

export interface MoveNoteArgs {
  readonly oldPath: string;
  readonly newPath: string;
}

export interface MoveNotesArgs {
  readonly paths: readonly string[];
  /** '' is the top of the vault */
  readonly folder: string;
}

export interface BatchFailure {
  readonly path: string;
  readonly reason: string;
}

export interface MoveNotesResult {
  readonly moved: readonly { readonly from: string; readonly to: string }[];
  readonly failed: readonly BatchFailure[];
}

export interface DeleteNotesArgs {
  readonly paths: readonly string[];
}

export interface DeleteNotesResult {
  readonly deleted: readonly string[];
  readonly failed: readonly BatchFailure[];
}

export interface DuplicateNoteArgs {
  readonly path: string;
}

export interface DuplicateNoteResult {
  readonly path: string;
  readonly title: string;
}

export interface NoteJobResult {
  /** The path the note has now: it carries a number when the asked-for name was taken */
  readonly path: string;
  readonly jobId?: string | undefined;
  readonly affectedCount: number;
}

// 4. folder.*
export interface CreateFolderArgs {
  readonly path: string;
}

export interface RenameFolderArgs {
  readonly oldPath: string;
  readonly newPath: string;
}

export interface DeleteFolderArgs {
  readonly path: string;
}

export interface FolderNode {
  readonly name: string;
  readonly relPath: string;
  readonly parentPath: string;
  readonly children: readonly FolderNode[];
  readonly noteCount: number;
  /** Every note in the folder, those in its subfolders too, as the disk had them when listed */
  readonly totalNotes?: number;
}

export type ListFoldersArgs = Record<string, never>;

// 5. app.*
export type GetThemeArgs = Record<string, never>;
export interface SetThemeArgs {
  readonly theme: ThemeName;
}

export type GetAccentArgs = Record<string, never>;
export interface SetAccentArgs {
  readonly accent: AccentName;
}

export interface AppSettingsContract {
  readonly theme: 'light' | 'dark' | 'follow-windows';
  readonly accent: 'sky' | 'yellow' | 'coral' | 'mint' | 'lilac';
  readonly motion: 'follow-windows' | 'reduced' | 'full';
  readonly noteMargin: number;
  /** A table wider than the note: 'scroll' keeps readable columns and scrolls that table; 'narrow' squeezes it to fit */
  readonly tableOverflow: 'scroll' | 'narrow';
  readonly showNoteInfo: boolean;
  readonly keepRunningInBackground: boolean;
  readonly startWithWindows: boolean;
  readonly captureHotkey: string;
  readonly captureVault: 'last-active' | string;
  readonly captureMode: 'on-demand' | 'ready';
  readonly shutdownIndexWorkerOnIdle: boolean;
  readonly noteList: {
    readonly sortBy: 'manual' | 'modified' | 'created' | 'title';
    readonly showSortIcon: boolean;
    readonly showPreviews: boolean;
    readonly showDates: boolean;
    readonly showImages: boolean;
  };
  readonly dragHintShown: boolean;
}

export type GetSettingsArgs = Record<string, never>;
export type SaveSettingsArgs = Partial<AppSettingsContract>;

export interface GetHotkeyStatusArgs {
  readonly hotkey?: string | undefined;
}

export interface HotkeyStatusResult {
  readonly registered: boolean;
  readonly accelerator: string;
  readonly error?: string | undefined;
}

// 5b. capture.*
export type OpenQuickCaptureArgs = Record<string, never>;

export interface OpenPopOutArgs {
  readonly path: string;
}

export interface OpenInMainWindowArgs {
  readonly path: string;
}

export interface SetAlwaysOnTopArgs {
  readonly alwaysOnTop: boolean;
}

export type GetCaptureStateArgs = Record<string, never>;

export interface CaptureStateResult {
  readonly mode: 'quick-capture' | 'pop-out';
  readonly path?: string | undefined;
  readonly isAlwaysOnTop: boolean;
  readonly title?: string | undefined;
  readonly activeVaultName?: string | undefined;
}

export interface SaveQuickNoteArgs {
  readonly text: string;
  readonly path?: string | undefined;
  /** As in SaveNoteArgs */
  readonly expected?: string | undefined;
}

export interface SaveQuickNoteResult {
  readonly path: string;
  readonly title: string;
  readonly written: boolean;
  /** As in SaveOutcome */
  readonly outsideText?: string | undefined;
}

// 6. index.*
export interface IndexGetNotesArgs {
  readonly folder?: string | undefined;
  readonly tag?: string | undefined;
  readonly sortBy?: 'manual' | 'modified' | 'created' | 'title' | undefined;
  readonly after?: { readonly path: string; readonly sortVal: string | number } | null | undefined;
  readonly limit?: number | undefined;
}

export type IndexGetFolderCountsArgs = Record<string, never>;
export type IndexGetTitleListArgs = Record<string, never>;

export interface IndexSearchArgs {
  readonly query: string;
  readonly limit?: number | undefined;
}

/** The snippets (the matching text) of some rows of a search: the rows the window is showing */
export interface IndexSnippetsArgs {
  readonly query: string;
  readonly paths: readonly string[];
}

export interface IndexSnippetItem {
  readonly path: string;
  readonly snippet: string;
}

export type IndexGetStatusArgs = Record<string, never>;
export type IndexGetStatusesArgs = Record<string, never>;
export type IndexGetTagsArgs = Record<string, never>;
export type IndexGetTagCountsArgs = Record<string, never>;

export interface IndexGetBacklinksArgs {
  readonly target: string;
  readonly altTarget?: string | undefined;
}

export interface BacklinkRecord {
  readonly sourcePath: string;
  readonly sourceTitle: string;
  readonly targetName: string;
  readonly lineText: string;
  readonly modified: number;
}

export interface IndexTagCount {
  readonly tag: string;
  /** Notes tagged with exactly this tag */
  readonly count: number;
  /** Different notes under this tag, its children included */
  readonly total?: number | undefined;
}

// 7. tag.*
export interface TagRenameArgs {
  readonly oldTag: string;
  readonly newTag: string;
}

export interface TagRenameResult {
  readonly jobId: string;
  readonly affectedCount: number;
}

export interface TagDeleteArgs {
  readonly tag: string;
}

export interface TagAddArgs {
  /** The note, as a path inside the vault */
  readonly path: string;
  readonly tag: string;
}

export interface TagAddResult {
  /** False when the note already had the tag */
  readonly added: boolean;
}

/** How many notes carry a tag or one of its child tags, each note counted once */
export interface TagCountNotesArgs {
  readonly tag: string;
}

export interface TagCountNotesResult {
  readonly count: number;
}

export interface IndexSearchResultItem {
  readonly path: string;
  readonly title: string;
  readonly folder: string;
  readonly mtime_ms: number;
  readonly preview: string;
  readonly snippet: string;
  readonly rank: number;
}

export interface IndexFolderCount {
  readonly folder: string;
  readonly count: number;
}

export interface IndexTitleItem {
  readonly path: string;
  readonly title: string;
  readonly mtime_ms: number;
}

export interface IndexStatus {
  readonly isIndexing: boolean;
  readonly totalNotes: number;
}

/** Sent to every window as the index is built: "Indexing 12,400 of 50,000" (channel index:progress) */
export interface IndexProgressEvent {
  readonly isIndexing: boolean;
  readonly indexedCount: number;
  readonly totalCount: number;
  readonly message: string;
}

/**
 * Sent to every window by background jobs (channel job:notice). `progress` is "Updating links 120
 * of 3,400" while the job runs; `finished` and `problem` are the last message of a job.
 */
export interface JobNoticeEvent {
  readonly jobId: string;
  readonly message: string;
  readonly kind: 'progress' | 'finished' | 'problem';
}

export interface AttachmentSaveArgs {
  readonly notePath: string;
  readonly fileName: string;
  readonly bytes: Uint8Array;
}

export interface AttachmentSaveResult {
  readonly fileName: string;
  readonly relativePath: string;
  readonly encodedPath: string;
  readonly isImage: boolean;
  readonly size: number;
  readonly markdown: string;
}

export interface AttachmentSavePastedImageArgs {
  readonly notePath: string;
  readonly bytes: Uint8Array;
}

export interface AttachmentGetInfoArgs {
  readonly notePath: string;
  readonly path: string;
}

export interface AttachmentGetInfoResult {
  readonly exists: boolean;
  readonly size: number;
  readonly formattedSize: string;
  readonly fileName: string;
  readonly fileType: string;
  readonly absolutePath: string;
}

export interface AttachmentOpenArgs {
  readonly notePath: string;
  readonly path: string;
}

export interface AttachmentShowInExplorerArgs {
  readonly notePath: string;
  readonly path: string;
}

/** Puts the attachment file on the Windows clipboard (Copy on a file chip) */
export interface AttachmentCopyToClipboardArgs {
  readonly notePath: string;
  readonly path: string;
}

export interface NoteStartDragArgs {
  readonly path: string;
}

export interface AttachmentInspectPathArgs {
  readonly path: string;
}

export interface AttachmentInspectPathResult {
  readonly isDirectory: boolean;
  readonly size: number;
  readonly name: string;
}

export interface AttachmentSaveDroppedFileArgs {
  readonly notePath: string;
  readonly sourcePath: string;
  /** Names this copy, so progress can be reported for it and it can be cancelled */
  readonly jobId?: string | undefined;
}

export interface AttachmentCancelSaveArgs {
  readonly jobId: string;
}

/** Sent from main to the window while a dropped file is being copied */
export interface AttachmentSaveProgressEvent {
  readonly jobId: string;
  readonly bytesDone: number;
  readonly bytesTotal: number;
}

export interface AttachmentImportDroppedPathArgs {
  readonly targetFolder: string;
  readonly sourcePath: string;
}

export interface AttachmentImportDroppedPathResult {
  readonly importedCount: number;
  readonly rootName: string;
  readonly notePath?: string | undefined;
  readonly title?: string | undefined;
}

export interface AttachmentDownloadImageArgs {
  readonly notePath: string;
  readonly url: string;
  readonly altText?: string | undefined;
}

export interface AttachmentDownloadImageResult {
  readonly downloaded: boolean;
  readonly fileName?: string | undefined;
  readonly relativePath?: string | undefined;
  readonly encodedPath?: string | undefined;
  readonly isImage?: boolean | undefined;
  readonly markdown: string;
  readonly error?: string | undefined;
  /** Why the picture was not saved, in words the user can read */
  readonly reason?: string | undefined;
  /** The picture has a web address, so a link to it can stand in for it */
  readonly hasWebLink?: boolean | undefined;
}

// --- Import channels (M4) ---
export interface ImportStartArgs {
  readonly targetFolder?: string | undefined;
  readonly paths?: readonly string[] | undefined;
  readonly pickerType?: 'files' | 'folder' | undefined;
}

export interface ImportCancelArgs {
  readonly jobId: string;
}

export interface ImportGetStatusArgs {
  readonly jobId: string;
}

export interface ImportProgressEvent {
  readonly jobId: string;
  readonly completed: number;
  readonly total: number;
  readonly currentFile: string;
  readonly percent: number;
}

export interface ImportResultSummary {
  readonly jobId: string;
  readonly summary: string;
  readonly cancelled: boolean;
  readonly notesCount: number;
  readonly otherFilesCount: number;
  readonly renamedCount: number;
}

// Fixed Channel Registry
export interface IpcChannelTable {
  'window.minimize': { args: WindowMinimizeArgs; result: void };
  'window.maximize': { args: WindowMaximizeArgs; result: void };
  'window.close': { args: WindowCloseArgs; result: void };
  'window.closeBlocked': { args: WindowCloseBlockedArgs; result: void };
  'window.setPaneWidths': { args: SetPaneWidthsArgs; result: void };
  'window.setPlace': { args: SidebarPlace; result: void };
  'window.setOpenTabs': { args: SetOpenTabsArgs; result: void };
  'window.startBackgroundWork': { args: StartBackgroundWorkArgs; result: void };
  'window.firstPaintComplete': { args: FirstPaintCompleteArgs; result: void };
  'vault.open': { args: OpenVaultArgs; result: VaultInfo };
  'vault.create': { args: CreateVaultArgs; result: VaultInfo };
  'vault.close': { args: CloseVaultArgs; result: void };
  'vault.getActive': { args: GetActiveVaultArgs; result: VaultInfo | null };
  'vault.list': { args: ListVaultsArgs; result: readonly VaultListItem[] };
  'vault.switch': { args: SwitchVaultArgs; result: VaultInfo };
  'vault.rename': { args: RenameVaultArgs; result: void };
  'vault.remove': { args: RemoveVaultArgs; result: void };
  'vault.locate': { args: LocateVaultArgs; result: void };
  'vault.showInExplorer': { args: ShowInExplorerArgs; result: void };
  'vault.selectFolderDialog': { args: SelectFolderDialogArgs; result: string | null };
  'note.read': { args: ReadNoteArgs; result: NoteContent };
  'note.save': { args: SaveNoteArgs; result: SaveOutcome };
  'note.setPinned': { args: SetPinnedArgs; result: void };
  'note.delete': { args: DeleteNoteArgs; result: void };
  'note.list': { args: ListNotesArgs; result: readonly NoteListItem[] };
  'note.setOrder': { args: SetNoteOrderArgs; result: void };
  'note.rename': { args: RenameNoteArgs; result: NoteJobResult };
  'note.move': { args: MoveNoteArgs; result: NoteJobResult };
  'note.moveMany': { args: MoveNotesArgs; result: MoveNotesResult };
  'note.deleteMany': { args: DeleteNotesArgs; result: DeleteNotesResult };
  'note.duplicate': { args: DuplicateNoteArgs; result: DuplicateNoteResult };
  'note.startDrag': { args: NoteStartDragArgs; result: void };
  'folder.create': { args: CreateFolderArgs; result: void };
  'folder.rename': { args: RenameFolderArgs; result: void };
  'folder.delete': { args: DeleteFolderArgs; result: void };
  'folder.list': { args: ListFoldersArgs; result: readonly FolderNode[] };
  'app.getStartupState': { args: GetStartupStateArgs; result: StartupState };
  'app.getTheme': { args: GetThemeArgs; result: ThemeName };
  'app.setTheme': { args: SetThemeArgs; result: void };
  'app.getAccent': { args: GetAccentArgs; result: AccentName };
  'app.setAccent': { args: SetAccentArgs; result: void };
  'app.getSettings': { args: GetSettingsArgs; result: AppSettingsContract };
  'app.saveSettings': { args: SaveSettingsArgs; result: AppSettingsContract };
  'app.getHotkeyStatus': { args: GetHotkeyStatusArgs; result: HotkeyStatusResult };
  'app.openLogFolder': { args: OpenLogFolderArgs; result: void };
  'capture.openQuickCapture': { args: OpenQuickCaptureArgs; result: void };
  'capture.openPopOut': { args: OpenPopOutArgs; result: void };
  'capture.openInMainWindow': { args: OpenInMainWindowArgs; result: void };
  'capture.setAlwaysOnTop': { args: SetAlwaysOnTopArgs; result: void };
  'capture.getCaptureState': { args: GetCaptureStateArgs; result: CaptureStateResult };
  'capture.saveQuickNote': { args: SaveQuickNoteArgs; result: SaveQuickNoteResult };
  'index.getNotes': { args: IndexGetNotesArgs; result: readonly NoteListItem[] };
  'index.getFolderCounts': { args: IndexGetFolderCountsArgs; result: readonly IndexFolderCount[] };
  'index.getTitleList': { args: IndexGetTitleListArgs; result: readonly IndexTitleItem[] };
  'index.search': { args: IndexSearchArgs; result: readonly IndexSearchResultItem[] };
  'index.snippets': { args: IndexSnippetsArgs; result: readonly IndexSnippetItem[] };
  'index.getStatus': { args: IndexGetStatusArgs; result: IndexStatus };
  'index.getStatuses': { args: IndexGetStatusesArgs; result: readonly string[] };
  'index.getTags': { args: IndexGetTagsArgs; result: readonly string[] };
  'index.getTagCounts': { args: IndexGetTagCountsArgs; result: readonly IndexTagCount[] };
  'index.getBacklinks': { args: IndexGetBacklinksArgs; result: readonly BacklinkRecord[] };
  'tag.rename': { args: TagRenameArgs; result: TagRenameResult };
  'tag.countNotes': { args: TagCountNotesArgs; result: TagCountNotesResult };
  'tag.delete': { args: TagDeleteArgs; result: TagRenameResult };
  'tag.addToNote': { args: TagAddArgs; result: TagAddResult };
  'attachment.save': { args: AttachmentSaveArgs; result: AttachmentSaveResult };
  'attachment.savePastedImage': { args: AttachmentSavePastedImageArgs; result: AttachmentSaveResult };
  'attachment.getInfo': { args: AttachmentGetInfoArgs; result: AttachmentGetInfoResult };
  'attachment.open': { args: AttachmentOpenArgs; result: void };
  'attachment.showInExplorer': { args: AttachmentShowInExplorerArgs; result: void };
  'attachment.copyToClipboard': { args: AttachmentCopyToClipboardArgs; result: void };
  'attachment.inspectPath': { args: AttachmentInspectPathArgs; result: AttachmentInspectPathResult };
  'attachment.saveDroppedFile': { args: AttachmentSaveDroppedFileArgs; result: AttachmentSaveResult };
  'attachment.cancelSave': { args: AttachmentCancelSaveArgs; result: void };
  'attachment.importDroppedPath': { args: AttachmentImportDroppedPathArgs; result: AttachmentImportDroppedPathResult };
  'attachment.downloadImage': { args: AttachmentDownloadImageArgs; result: AttachmentDownloadImageResult };
  'import.start': { args: ImportStartArgs; result: ImportResultSummary | null };
  'import.cancel': { args: ImportCancelArgs; result: boolean };
  'import.getStatus': { args: ImportGetStatusArgs; result: ImportProgressEvent | null };
}

export type IpcChannel = keyof IpcChannelTable;

// Validators for each channel's arguments
export const IPC_VALIDATORS: { readonly [K in IpcChannel]: Validator<IpcChannelTable[K]['args']> } = {
  'window.minimize': validateEmptyArgs,
  'window.maximize': validateEmptyArgs,
  'window.close': validateEmptyArgs,
  'window.closeBlocked': validateEmptyArgs,
  'window.startBackgroundWork': validateEmptyArgs,
  'window.firstPaintComplete': validateEmptyArgs,

  'window.setPaneWidths': (input: unknown): Result<SetPaneWidthsArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const sidebarWidth = typeof input['sidebarWidth'] === 'number' && !isNaN(input['sidebarWidth']) ? input['sidebarWidth'] : null;
    const listWidth = typeof input['listWidth'] === 'number' && !isNaN(input['listWidth']) ? input['listWidth'] : null;
    if (sidebarWidth === null) return err({ kind: 'validation', field: 'sidebarWidth', reason: 'expected number' });
    if (listWidth === null) return err({ kind: 'validation', field: 'listWidth', reason: 'expected number' });
    return ok({ sidebarWidth, listWidth });
  },

  'window.setPlace': (input: unknown): Result<SidebarPlace> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const tile = input['tile'];
    if (tile !== 'notes' && tile !== 'inbox' && tile !== 'tags' && tile !== 'archive') {
      return err({ kind: 'validation', field: 'tile', reason: 'expected notes, inbox, tags or archive' });
    }
    const folder = typeof input['folder'] === 'string' ? input['folder'] : null;
    const tag = typeof input['tag'] === 'string' ? input['tag'] : null;
    if (!Array.isArray(input['openFolders'])) return ok({ tile, folder, tag });
    const openFolders = (input['openFolders'] as unknown[]).filter((f): f is string => typeof f === 'string');
    return ok({ tile, folder, tag, openFolders });
  },

  'window.setOpenTabs': (input: unknown): Result<SetOpenTabsArgs> => {
    if (!isObject(input) || !Array.isArray(input['openTabs'])) {
      return err({ kind: 'validation', field: 'openTabs', reason: 'expected array of strings' });
    }
    const openTabs = (input['openTabs'] as unknown[]).filter((t): t is string => typeof t === 'string');
    const activeTabPath = typeof input['activeTabPath'] === 'string' ? input['activeTabPath'] : null;
    if (input['tabHistories'] === undefined) return ok({ openTabs, activeTabPath });
    // Broken histories are dropped, not refused: they must never stop the open tabs being saved
    const tabHistories = Object.fromEntries(sanitizeTabHistories(input['tabHistories'], openTabs));
    return ok({ openTabs, activeTabPath, tabHistories });
  },

  'vault.open': (input: unknown): Result<OpenVaultArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const path = validateNonEmptyString('path', input['path']);
    if (!path.ok) return path;
    return ok({ path: path.value });
  },

  'vault.create': (input: unknown): Result<CreateVaultArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    if (input['path'] !== undefined) {
      const p = validateNonEmptyString('path', input['path']);
      if (!p.ok) return p;
      return ok({ path: p.value });
    }
    return ok({});
  },

  'vault.close': validateEmptyArgs,
  'vault.getActive': validateEmptyArgs,
  'vault.list': validateEmptyArgs,

  'vault.switch': (input: unknown): Result<SwitchVaultArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const vaultId = validateNonEmptyString('vaultId', input['vaultId']);
    if (!vaultId.ok) return vaultId;
    return ok({ vaultId: vaultId.value });
  },

  'vault.rename': (input: unknown): Result<RenameVaultArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const vaultId = validateNonEmptyString('vaultId', input['vaultId']);
    if (!vaultId.ok) return vaultId;
    const newName = validateNonEmptyString('newName', input['newName']);
    if (!newName.ok) return newName;
    return ok({ vaultId: vaultId.value, newName: newName.value });
  },

  'vault.remove': (input: unknown): Result<RemoveVaultArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const vaultId = validateNonEmptyString('vaultId', input['vaultId']);
    if (!vaultId.ok) return vaultId;
    return ok({ vaultId: vaultId.value });
  },

  'vault.locate': (input: unknown): Result<LocateVaultArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const vaultId = validateNonEmptyString('vaultId', input['vaultId']);
    if (!vaultId.ok) return vaultId;
    const newPath = validateNonEmptyString('newPath', input['newPath']);
    if (!newPath.ok) return newPath;
    return ok({ vaultId: vaultId.value, newPath: newPath.value });
  },

  'vault.showInExplorer': (input: unknown): Result<ShowInExplorerArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const vaultId = typeof input['vaultId'] === 'string' && input['vaultId'].length > 0 ? input['vaultId'] : undefined;
    const p = typeof input['path'] === 'string' && input['path'].length > 0 ? input['path'] : undefined;
    if (!vaultId && !p) return err({ kind: 'validation', field: 'vaultId', reason: 'expected vaultId or path' });
    return ok({ vaultId, path: p });
  },

  'vault.selectFolderDialog': (input: unknown): Result<SelectFolderDialogArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    if (input['defaultPath'] !== undefined) {
      const p = validateNonEmptyString('defaultPath', input['defaultPath']);
      if (!p.ok) return p;
      return ok({ defaultPath: p.value });
    }
    return ok({});
  },

  'note.read': (input: unknown): Result<ReadNoteArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const path = validateNonEmptyString('path', input['path']);
    if (!path.ok) return path;
    return ok({ path: path.value });
  },

  'note.save': (input: unknown): Result<SaveNoteArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const path = validateNonEmptyString('path', input['path']);
    if (!path.ok) return path;
    const text = validateString('text', input['text']);
    if (!text.ok) return text;
    const expected = typeof input['expected'] === 'string' ? input['expected'] : undefined;
    return ok({ path: path.value, text: text.value, expected });
  },

  'note.setPinned': (input: unknown): Result<SetPinnedArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const path = validateNonEmptyString('path', input['path']);
    if (!path.ok) return path;
    const pinned = validateBoolean('pinned', input['pinned']);
    if (!pinned.ok) return pinned;
    return ok({ path: path.value, pinned: pinned.value });
  },

  'note.delete': (input: unknown): Result<DeleteNoteArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const path = validateNonEmptyString('path', input['path']);
    if (!path.ok) return path;
    return ok({ path: path.value });
  },

  'note.list': (input: unknown): Result<ListNotesArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const res: { folder?: string; tag?: string; sortBy?: 'manual' | 'modified' | 'created' | 'title' } = {};
    if (typeof input['folder'] === 'string') {
      res.folder = input['folder'];
    }
    if (typeof input['tag'] === 'string') {
      res.tag = input['tag'];
    }
    if (typeof input['sortBy'] === 'string') {
      if (input['sortBy'] === 'manual' || input['sortBy'] === 'modified' || input['sortBy'] === 'created' || input['sortBy'] === 'title') {
        res.sortBy = input['sortBy'];
      }
    }
    return ok(res);
  },

  'note.setOrder': (input: unknown): Result<SetNoteOrderArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const path = validateNonEmptyString('path', input['path']);
    if (!path.ok) return path;
    const list = input['order'];
    if (
      !Array.isArray(list) ||
      !list.every((n) => isObject(n) && typeof n['path'] === 'string' && typeof n['modified'] === 'number')
    ) {
      return err({ kind: 'validation', field: 'order', reason: 'expected a list of notes' });
    }
    const res: { path: string; folder?: string; order: SetNoteOrderArgs['order'] } = {
      path: path.value,
      order: list.map((n) => ({ path: n.path as string, modified: n.modified as number }))
    };
    if (typeof input['folder'] === 'string') res.folder = input['folder'];
    return ok(res);
  },

  'note.rename': (input: unknown): Result<RenameNoteArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const oldPath = validateNonEmptyString('oldPath', input['oldPath']);
    if (!oldPath.ok) return oldPath;
    const newPath = validateNonEmptyString('newPath', input['newPath']);
    if (!newPath.ok) return newPath;
    return ok({ oldPath: oldPath.value, newPath: newPath.value });
  },

  'note.moveMany': (input: unknown): Result<MoveNotesArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const paths = validatePathList(input['paths']);
    if (!paths.ok) return paths;
    const folder = input['folder'];
    if (typeof folder !== 'string') return err({ kind: 'validation', field: 'folder', reason: 'expected string' });
    return ok({ paths: paths.value, folder });
  },

  'note.deleteMany': (input: unknown): Result<DeleteNotesArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const paths = validatePathList(input['paths']);
    return paths.ok ? ok({ paths: paths.value }) : paths;
  },

  'note.move': (input: unknown): Result<MoveNoteArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const oldPath = validateNonEmptyString('oldPath', input['oldPath']);
    if (!oldPath.ok) return oldPath;
    const newPath = validateNonEmptyString('newPath', input['newPath']);
    if (!newPath.ok) return newPath;
    return ok({ oldPath: oldPath.value, newPath: newPath.value });
  },

  'note.duplicate': (input: unknown): Result<DuplicateNoteArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const path = validateNonEmptyString('path', input['path']);
    if (!path.ok) return path;
    return ok({ path: path.value });
  },

  'note.startDrag': (input: unknown): Result<NoteStartDragArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const path = validateNonEmptyString('path', input['path']);
    if (!path.ok) return path;
    return ok({ path: path.value });
  },

  'folder.create': (input: unknown): Result<CreateFolderArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const path = validateNonEmptyString('path', input['path']);
    if (!path.ok) return path;
    return ok({ path: path.value });
  },

  'folder.rename': (input: unknown): Result<RenameFolderArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const oldPath = validateNonEmptyString('oldPath', input['oldPath']);
    if (!oldPath.ok) return oldPath;
    const newPath = validateNonEmptyString('newPath', input['newPath']);
    if (!newPath.ok) return newPath;
    return ok({ oldPath: oldPath.value, newPath: newPath.value });
  },

  'folder.delete': (input: unknown): Result<DeleteFolderArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const path = validateNonEmptyString('path', input['path']);
    if (!path.ok) return path;
    return ok({ path: path.value });
  },

  'folder.list': validateEmptyArgs,

  'app.getStartupState': validateEmptyArgs,

  'app.getTheme': validateEmptyArgs,

  'app.setTheme': (input: unknown): Result<SetThemeArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const theme = input['theme'];
    if (theme !== 'light' && theme !== 'dark' && theme !== 'system') {
      return err({ kind: 'validation', field: 'theme', reason: 'expected light, dark, or system' });
    }
    return ok({ theme });
  },

  'app.getAccent': validateEmptyArgs,

  'app.setAccent': (input: unknown): Result<SetAccentArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const accent = input['accent'];
    if (accent !== 'sky' && accent !== 'yellow' && accent !== 'coral' && accent !== 'mint' && accent !== 'lilac') {
      return err({ kind: 'validation', field: 'accent', reason: 'expected sky, yellow, coral, mint, or lilac' });
    }
    return ok({ accent });
  },

  'app.getSettings': validateEmptyArgs,

  'app.saveSettings': (input: unknown): Result<SaveSettingsArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    return ok(input as SaveSettingsArgs);
  },

  'app.getHotkeyStatus': (input: unknown): Result<GetHotkeyStatusArgs> => {
    if (!isObject(input)) return ok({});
    const hotkey = typeof input['hotkey'] === 'string' ? input['hotkey'] : undefined;
    return ok({ hotkey });
  },

  'app.openLogFolder': validateEmptyArgs,

  'capture.openQuickCapture': validateEmptyArgs,

  'capture.openPopOut': (input: unknown): Result<OpenPopOutArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const path = validateNonEmptyString('path', input['path']);
    if (!path.ok) return path;
    return ok({ path: path.value });
  },

  'capture.openInMainWindow': (input: unknown): Result<OpenInMainWindowArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const path = validateNonEmptyString('path', input['path']);
    if (!path.ok) return path;
    return ok({ path: path.value });
  },

  'capture.setAlwaysOnTop': (input: unknown): Result<SetAlwaysOnTopArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const alwaysOnTop = validateBoolean('alwaysOnTop', input['alwaysOnTop']);
    if (!alwaysOnTop.ok) return alwaysOnTop;
    return ok({ alwaysOnTop: alwaysOnTop.value });
  },

  'capture.getCaptureState': validateEmptyArgs,

  'capture.saveQuickNote': (input: unknown): Result<SaveQuickNoteArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const text = validateString('text', input['text']);
    if (!text.ok) return text;
    const path = typeof input['path'] === 'string' && input['path'].trim() ? input['path'].trim() : undefined;
    const expected = typeof input['expected'] === 'string' ? input['expected'] : undefined;
    return ok({ text: text.value, path, expected });
  },

  'index.getNotes': (input: unknown): Result<IndexGetNotesArgs> => {
    if (!isObject(input)) return ok({});
    const res: {
      folder?: string | undefined;
      tag?: string | undefined;
      sortBy?: 'manual' | 'modified' | 'created' | 'title' | undefined;
      after?: { path: string; sortVal: string | number } | null | undefined;
      limit?: number | undefined;
    } = {};
    if (typeof input['folder'] === 'string') res.folder = input['folder'];
    if (typeof input['tag'] === 'string') res.tag = input['tag'];
    if (
      typeof input['sortBy'] === 'string' &&
      (input['sortBy'] === 'manual' || input['sortBy'] === 'modified' || input['sortBy'] === 'created' || input['sortBy'] === 'title')
    ) {
      res.sortBy = input['sortBy'];
    }
    if (isObject(input['after'])) {
      const p = input['after']['path'];
      const sv = input['after']['sortVal'];
      if (typeof p === 'string' && (typeof sv === 'string' || typeof sv === 'number')) {
        res.after = { path: p, sortVal: sv };
      }
    } else if (input['after'] === null) {
      res.after = null;
    }
    if (typeof input['limit'] === 'number' && !isNaN(input['limit'])) {
      res.limit = input['limit'];
    }
    return ok(res);
  },

  'index.getFolderCounts': validateEmptyArgs,
  'index.getTitleList': validateEmptyArgs,

  'index.search': (input: unknown): Result<IndexSearchArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const query = validateString('query', input['query']);
    if (!query.ok) return query;
    const limit = typeof input['limit'] === 'number' && !isNaN(input['limit']) ? input['limit'] : undefined;
    return ok({ query: query.value, limit });
  },

  'index.snippets': (input: unknown): Result<IndexSnippetsArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const query = validateString('query', input['query']);
    if (!query.ok) return query;
    const rawPaths = input['paths'];
    if (!Array.isArray(rawPaths) || rawPaths.length > 200 || !rawPaths.every((p) => typeof p === 'string')) {
      return err({ kind: 'validation', field: 'paths', reason: 'expected up to 200 paths' });
    }
    return ok({ query: query.value, paths: rawPaths as string[] });
  },

  'index.getStatus': validateEmptyArgs,
  'index.getStatuses': validateEmptyArgs,
  'index.getTags': validateEmptyArgs,
  'index.getTagCounts': validateEmptyArgs,
  'index.getBacklinks': (input: unknown): Result<IndexGetBacklinksArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const target = validateNonEmptyString('target', input['target']);
    if (!target.ok) return target;
    const altTarget = typeof input['altTarget'] === 'string' ? input['altTarget'] : undefined;
    return ok({ target: target.value, altTarget });
  },

  'tag.rename': (input: unknown): Result<TagRenameArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const oldTag = validateNonEmptyString('oldTag', input['oldTag']);
    if (!oldTag.ok) return oldTag;
    const newTag = validateNonEmptyString('newTag', input['newTag']);
    if (!newTag.ok) return newTag;
    return ok({ oldTag: oldTag.value, newTag: newTag.value });
  },

  'tag.delete': (input: unknown): Result<TagDeleteArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const tag = validateNonEmptyString('tag', input['tag']);
    if (!tag.ok) return tag;
    return ok({ tag: tag.value });
  },

  'tag.addToNote': (input: unknown): Result<TagAddArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const path = validateNonEmptyString('path', input['path']);
    if (!path.ok) return path;
    const tag = validateNonEmptyString('tag', input['tag']);
    if (!tag.ok) return tag;
    return ok({ path: path.value, tag: tag.value });
  },

  'tag.countNotes': (input: unknown): Result<TagCountNotesArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const tag = validateNonEmptyString('tag', input['tag']);
    if (!tag.ok) return tag;
    return ok({ tag: tag.value });
  },

  'attachment.save': (input: unknown): Result<AttachmentSaveArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const notePath = validateString('notePath', input['notePath'] ?? '');
    if (!notePath.ok) return notePath;
    const fileName = validateNonEmptyString('fileName', input['fileName']);
    if (!fileName.ok) return fileName;
    const bytes = validateUint8Array('bytes', input['bytes']);
    if (!bytes.ok) return bytes;
    return ok({ notePath: notePath.value, fileName: fileName.value, bytes: bytes.value });
  },

  'attachment.savePastedImage': (input: unknown): Result<AttachmentSavePastedImageArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const notePath = validateString('notePath', input['notePath'] ?? '');
    if (!notePath.ok) return notePath;
    const bytes = validateUint8Array('bytes', input['bytes']);
    if (!bytes.ok) return bytes;
    return ok({ notePath: notePath.value, bytes: bytes.value });
  },

  'attachment.getInfo': (input: unknown): Result<AttachmentGetInfoArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const notePath = validateString('notePath', input['notePath'] ?? '');
    if (!notePath.ok) return notePath;
    const pathVal = validateNonEmptyString('path', input['path']);
    if (!pathVal.ok) return pathVal;
    return ok({ notePath: notePath.value, path: pathVal.value });
  },

  'attachment.open': (input: unknown): Result<AttachmentOpenArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const notePath = validateString('notePath', input['notePath'] ?? '');
    if (!notePath.ok) return notePath;
    const pathVal = validateNonEmptyString('path', input['path']);
    if (!pathVal.ok) return pathVal;
    return ok({ notePath: notePath.value, path: pathVal.value });
  },

  'attachment.copyToClipboard': (input: unknown): Result<AttachmentCopyToClipboardArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const notePath = validateString('notePath', input['notePath'] ?? '');
    if (!notePath.ok) return notePath;
    const pathVal = validateNonEmptyString('path', input['path']);
    if (!pathVal.ok) return pathVal;
    return ok({ notePath: notePath.value, path: pathVal.value });
  },

  'attachment.showInExplorer': (input: unknown): Result<AttachmentShowInExplorerArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const notePath = validateString('notePath', input['notePath'] ?? '');
    if (!notePath.ok) return notePath;
    const pathVal = validateNonEmptyString('path', input['path']);
    if (!pathVal.ok) return pathVal;
    return ok({ notePath: notePath.value, path: pathVal.value });
  },

  'attachment.inspectPath': (input: unknown): Result<AttachmentInspectPathArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const p = validateNonEmptyString('path', input['path']);
    if (!p.ok) return p;
    return ok({ path: p.value });
  },

  'attachment.saveDroppedFile': (input: unknown): Result<AttachmentSaveDroppedFileArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const notePath = validateString('notePath', input['notePath'] ?? '');
    if (!notePath.ok) return notePath;
    const sourcePath = validateNonEmptyString('sourcePath', input['sourcePath']);
    if (!sourcePath.ok) return sourcePath;
    const jobId = input['jobId'];
    if (jobId !== undefined) {
      const j = validateNonEmptyString('jobId', jobId);
      if (!j.ok) return j;
      return ok({ notePath: notePath.value, sourcePath: sourcePath.value, jobId: j.value });
    }
    return ok({ notePath: notePath.value, sourcePath: sourcePath.value });
  },

  'attachment.cancelSave': (input: unknown): Result<AttachmentCancelSaveArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const jobId = validateNonEmptyString('jobId', input['jobId']);
    if (!jobId.ok) return jobId;
    return ok({ jobId: jobId.value });
  },

  'attachment.importDroppedPath': (input: unknown): Result<AttachmentImportDroppedPathArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const targetFolder = validateString('targetFolder', input['targetFolder'] ?? '');
    if (!targetFolder.ok) return targetFolder;
    const sourcePath = validateNonEmptyString('sourcePath', input['sourcePath']);
    if (!sourcePath.ok) return sourcePath;
    return ok({ targetFolder: targetFolder.value, sourcePath: sourcePath.value });
  },

  'attachment.downloadImage': (input: unknown): Result<AttachmentDownloadImageArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const notePath = validateString('notePath', input['notePath'] ?? '');
    if (!notePath.ok) return notePath;
    const url = validateNonEmptyString('url', input['url']);
    if (!url.ok) return url;
    const altText = typeof input['altText'] === 'string' ? input['altText'] : undefined;
    return ok({ notePath: notePath.value, url: url.value, altText });
  },

  'import.start': (input: unknown): Result<ImportStartArgs> => {
    if (!isObject(input)) return ok({});
    const targetFolder = input['targetFolder'] !== undefined ? validateString('targetFolder', input['targetFolder']) : ok(undefined);
    if (!targetFolder.ok) return targetFolder;
    let paths: string[] | undefined = undefined;
    if (Array.isArray(input['paths'])) {
      paths = [];
      for (const p of input['paths']) {
        if (typeof p === 'string' && p.trim()) paths.push(p);
      }
    }
    const pickerType = input['pickerType'] === 'folder' ? 'folder' : (input['pickerType'] === 'files' ? 'files' : undefined);
    return ok({
      targetFolder: targetFolder.value,
      paths,
      pickerType
    });
  },

  'import.cancel': (input: unknown): Result<ImportCancelArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const jobId = validateNonEmptyString('jobId', input['jobId']);
    if (!jobId.ok) return jobId;
    return ok({ jobId: jobId.value });
  },

  'import.getStatus': (input: unknown): Result<ImportGetStatusArgs> => {
    if (!isObject(input)) return err({ kind: 'validation', field: 'args', reason: 'expected object' });
    const jobId = validateNonEmptyString('jobId', input['jobId']);
    if (!jobId.ok) return jobId;
    return ok({ jobId: jobId.value });
  }
};

