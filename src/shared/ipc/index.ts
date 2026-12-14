import type { Result } from '../result';
import type {
  AccentName,
  AppSettingsContract,
  CloseVaultArgs,
  CreateFolderArgs,
  CreateVaultArgs,
  DeleteFolderArgs,
  DeleteNoteArgs,
  FolderNode,
  GetActiveVaultArgs,
  GetStartupStateArgs,
  IpcChannel,
  IpcChannelTable,
  ListNotesArgs,
  ListVaultsArgs,
  LocateVaultArgs,
  NoteContent,
  NoteListItem,
  OpenVaultArgs,
  SidebarPlace,
  ReadNoteArgs,
  RemoveVaultArgs,
  RenameFolderArgs,
  RenameVaultArgs,
  SaveNoteArgs,
  SaveOutcome,
  SaveSettingsArgs,
  SelectFolderDialogArgs,
  SetAccentArgs,
  SetNoteOrderArgs,
  SetOpenTabsArgs,
  SetPaneWidthsArgs,
  SetPinnedArgs,
  SetThemeArgs,
  ShowInExplorerArgs,
  StartupState,
  SwitchVaultArgs,
  ThemeName,
  VaultInfo,
  VaultListItem
} from './contracts';

export * from './contracts';
export * from './validators';
export * from './event-channels';

/**
 * The fixed contract exposed on `window.wrriter` to renderer windows.
 * Contains only domain namespaces and explicit methods backed by the fixed IPC request list.
 */
export interface WrriterApi {
  readonly window: {
    minimize(): Promise<Result<void>>;
    maximize(): Promise<Result<void>>;
    close(): Promise<Result<void>>;
    closeBlocked(): Promise<Result<void>>;
    setPaneWidths(args: SetPaneWidthsArgs): Promise<Result<void>>;
    setPlace(args: SidebarPlace): Promise<Result<void>>;
    setOpenTabs(args: SetOpenTabsArgs): Promise<Result<void>>;
    startBackgroundWork(): Promise<Result<void>>;
    firstPaintComplete(): Promise<Result<void>>;
  };
  readonly vault: {
    open(args: OpenVaultArgs): Promise<Result<VaultInfo>>;
    create(args?: CreateVaultArgs): Promise<Result<VaultInfo>>;
    close(): Promise<Result<void>>;
    getActive(): Promise<Result<VaultInfo | null>>;
    list(): Promise<Result<readonly VaultListItem[]>>;
    switch(args: SwitchVaultArgs): Promise<Result<VaultInfo>>;
    rename(args: RenameVaultArgs): Promise<Result<void>>;
    remove(args: RemoveVaultArgs): Promise<Result<void>>;
    locate(args: LocateVaultArgs): Promise<Result<void>>;
    showInExplorer(args: ShowInExplorerArgs): Promise<Result<void>>;
    selectFolderDialog(args?: SelectFolderDialogArgs): Promise<Result<string | null>>;
  };
  readonly note: {
    read(args: ReadNoteArgs): Promise<Result<NoteContent>>;
    save(args: SaveNoteArgs): Promise<Result<SaveOutcome>>;
    rename(args: import('./contracts').RenameNoteArgs): Promise<Result<import('./contracts').NoteJobResult>>;
    move(args: import('./contracts').MoveNoteArgs): Promise<Result<import('./contracts').NoteJobResult>>;
    duplicate(args: import('./contracts').DuplicateNoteArgs): Promise<Result<import('./contracts').DuplicateNoteResult>>;
    moveMany(args: import('./contracts').MoveNotesArgs): Promise<Result<import('./contracts').MoveNotesResult>>;
    deleteMany(args: import('./contracts').DeleteNotesArgs): Promise<Result<import('./contracts').DeleteNotesResult>>;
    setPinned(args: SetPinnedArgs): Promise<Result<void>>;
    delete(args: DeleteNoteArgs): Promise<Result<void>>;
    list(args?: ListNotesArgs): Promise<Result<readonly NoteListItem[]>>;
    setOrder(args: SetNoteOrderArgs): Promise<Result<void>>;
    startDrag(args: import('./contracts').NoteStartDragArgs): Promise<Result<void>>;
  };
  readonly folder: {
    create(args: CreateFolderArgs): Promise<Result<void>>;
    rename(args: RenameFolderArgs): Promise<Result<void>>;
    delete(args: DeleteFolderArgs): Promise<Result<void>>;
    list(): Promise<Result<readonly FolderNode[]>>;
    /** The vault's folders may have changed on disk; returns a function that stops listening */
    onChanged?(callback: () => void): () => void;
  };
  readonly app: {
    getStartupState(): Promise<Result<StartupState>>;
    getTheme(): Promise<Result<ThemeName>>;
    setTheme(args: SetThemeArgs): Promise<Result<void>>;
    getAccent(): Promise<Result<AccentName>>;
    setAccent(args: SetAccentArgs): Promise<Result<void>>;
    getSettings(): Promise<Result<AppSettingsContract>>;
    saveSettings(args: SaveSettingsArgs): Promise<Result<AppSettingsContract>>;
    getHotkeyStatus(args?: import('./contracts').GetHotkeyStatusArgs): Promise<Result<import('./contracts').HotkeyStatusResult>>;
    openLogFolder(): Promise<Result<void>>;
  };
  readonly index: {
    getNotes(args?: import('./contracts').IndexGetNotesArgs): Promise<Result<readonly NoteListItem[]>>;
    getFolderCounts(): Promise<Result<readonly import('./contracts').IndexFolderCount[]>>;
    getTitleList(): Promise<Result<readonly import('./contracts').IndexTitleItem[]>>;
    search(args: import('./contracts').IndexSearchArgs): Promise<Result<readonly import('./contracts').IndexSearchResultItem[]>>;
    snippets(args: import('./contracts').IndexSnippetsArgs): Promise<Result<readonly import('./contracts').IndexSnippetItem[]>>;
    getStatus(): Promise<Result<import('./contracts').IndexStatus>>;
    getStatuses(): Promise<Result<readonly string[]>>;
    getTags(): Promise<Result<readonly string[]>>;
    getTagCounts(): Promise<Result<readonly import('./contracts').IndexTagCount[]>>;
    getBacklinks(args: import('./contracts').IndexGetBacklinksArgs): Promise<Result<readonly import('./contracts').BacklinkRecord[]>>;
    /** Progress while the index is built; returns a function that stops listening */
    onProgress?(callback: (data: import('./contracts').IndexProgressEvent) => void): () => void;
    /** The index changed (notes saved, changed or removed, or a scan ended); returns a function that stops listening */
    onChanged?(callback: () => void): () => void;
  };
  readonly job?: {
    /** Progress and finish messages of background jobs; returns a function that stops listening */
    onNotice?(callback: (data: import('./contracts').JobNoticeEvent) => void): () => void;
  };
  readonly tag: {
    rename(args: import('./contracts').TagRenameArgs): Promise<Result<import('./contracts').TagRenameResult>>;
    countNotes(args: import('./contracts').TagCountNotesArgs): Promise<Result<import('./contracts').TagCountNotesResult>>;
    delete(args: import('./contracts').TagDeleteArgs): Promise<Result<import('./contracts').TagRenameResult>>;
    addToNote(args: import('./contracts').TagAddArgs): Promise<Result<import('./contracts').TagAddResult>>;
  };
  readonly capture: {
    openQuickCapture(): Promise<Result<void>>;
    openPopOut(args: import('./contracts').OpenPopOutArgs): Promise<Result<void>>;
    openInMainWindow(args: import('./contracts').OpenInMainWindowArgs): Promise<Result<void>>;
    setAlwaysOnTop(args: import('./contracts').SetAlwaysOnTopArgs): Promise<Result<void>>;
    getCaptureState(): Promise<Result<import('./contracts').CaptureStateResult>>;
    saveQuickNote(args: import('./contracts').SaveQuickNoteArgs): Promise<Result<import('./contracts').SaveQuickNoteResult>>;
  };
  readonly attachment: {
    save(args: import('./contracts').AttachmentSaveArgs): Promise<Result<import('./contracts').AttachmentSaveResult>>;
    savePastedImage(args: import('./contracts').AttachmentSavePastedImageArgs): Promise<Result<import('./contracts').AttachmentSaveResult>>;
    getInfo(args: import('./contracts').AttachmentGetInfoArgs): Promise<Result<import('./contracts').AttachmentGetInfoResult>>;
    open(args: import('./contracts').AttachmentOpenArgs): Promise<Result<void>>;
    showInExplorer(args: import('./contracts').AttachmentShowInExplorerArgs): Promise<Result<void>>;
    copyToClipboard(args: import('./contracts').AttachmentCopyToClipboardArgs): Promise<Result<void>>;
    inspectPath(args: import('./contracts').AttachmentInspectPathArgs): Promise<Result<import('./contracts').AttachmentInspectPathResult>>;
    saveDroppedFile(args: import('./contracts').AttachmentSaveDroppedFileArgs): Promise<Result<import('./contracts').AttachmentSaveResult>>;
    cancelSave(args: import('./contracts').AttachmentCancelSaveArgs): Promise<Result<void>>;
    onSaveProgress(callback: (data: import('./contracts').AttachmentSaveProgressEvent) => void): () => void;
    importDroppedPath(args: import('./contracts').AttachmentImportDroppedPathArgs): Promise<Result<import('./contracts').AttachmentImportDroppedPathResult>>;
    downloadImage(args: import('./contracts').AttachmentDownloadImageArgs): Promise<Result<import('./contracts').AttachmentDownloadImageResult>>;
  };
  readonly import?: {
    start(args: import('./contracts').ImportStartArgs): Promise<Result<import('./contracts').ImportResultSummary | null>>;
    cancel(args: import('./contracts').ImportCancelArgs): Promise<Result<boolean>>;
    getStatus(args: import('./contracts').ImportGetStatusArgs): Promise<Result<import('./contracts').ImportProgressEvent | null>>;
    onProgress?(callback: (data: import('./contracts').ImportProgressEvent) => void): () => void;
    onCompleted?(callback: (data: import('./contracts').ImportResultSummary) => void): () => void;
  };
  readonly getPathForFile?: (file: unknown) => string;
  readonly showItemInFolder?: (path: string) => Promise<Result<void>>;
  readonly invoke: <K extends IpcChannel>(
    channel: K,
    args: IpcChannelTable[K]['args']
  ) => Promise<Result<IpcChannelTable[K]['result']>>;
}
