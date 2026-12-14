import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { IPC_EVENT_CHANNELS } from '../shared/ipc/event-channels';

// The preload is checked without the DOM library: this is the one part of window it uses
declare const window: { dispatchEvent(event: Event): boolean };

import type {
  CreateFolderArgs,
  CreateVaultArgs,
  DeleteFolderArgs,
  DeleteNoteArgs,
  AttachmentSaveProgressEvent,
  ImportCancelArgs,
  ImportGetStatusArgs,
  ImportProgressEvent,
  ImportResultSummary,
  ImportStartArgs,
  IndexProgressEvent,
  IpcChannel,
  IpcChannelTable,
  JobNoticeEvent,
  ListNotesArgs,
  LocateVaultArgs,
  OpenVaultArgs,
  ReadNoteArgs,
  RemoveVaultArgs,
  RenameFolderArgs,
  RenameVaultArgs,
  SaveNoteArgs,
  SaveSettingsArgs,
  SelectFolderDialogArgs,
  SetAccentArgs,
  SetNoteOrderArgs,
  SetPaneWidthsArgs,
  SidebarPlace,
  SetPinnedArgs,
  SetThemeArgs,
  ShowInExplorerArgs,
  SwitchVaultArgs,
  WrriterApi
} from '../shared/ipc';
import type { Result } from '../shared/result';

/**
 * Requests go to channels the main process registered from the fixed IPC_VALIDATORS list (it handles no
 * other); events come only from the fixed IPC_EVENT_CHANNELS list.
 */
const EVENT_CHANNELS: ReadonlySet<string> = new Set(IPC_EVENT_CHANNELS);

function invoke<K extends IpcChannel>(
  channel: K,
  args: IpcChannelTable[K]['args']
): Promise<Result<IpcChannelTable[K]['result']>> {
  return ipcRenderer.invoke(channel, args);
}

/** What the events whose data is passed on to the page carry; the main process is what sends them */
interface EventData {
  'index:progress': IndexProgressEvent;
  'job:notice': JobNoticeEvent;
  'attachment:save-progress': AttachmentSaveProgressEvent;
  'import:progress': ImportProgressEvent;
  'import:completed': ImportResultSummary;
}

/** The one place the preload listens to the main process: only channels on the fixed event list */
function listen<C extends (typeof IPC_EVENT_CHANNELS)[number]>(
  channel: C,
  handler: (data: C extends keyof EventData ? EventData[C] : unknown) => void
): () => void {
  if (!EVENT_CHANNELS.has(channel)) {
    throw new Error(`IPC channel is not on the fixed event list: ${String(channel)}`);
  }
  const listener = (_event: unknown, data: unknown) => handler(data as Parameters<typeof handler>[0]);
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
}

const api: WrriterApi = {
  window: {
    minimize: () => invoke('window.minimize', {}),
    maximize: () => invoke('window.maximize', {}),
    close: () => invoke('window.close', {}),
    closeBlocked: () => invoke('window.closeBlocked', {}),
    setPaneWidths: (args: SetPaneWidthsArgs) => invoke('window.setPaneWidths', args),
    setPlace: (args: SidebarPlace) => invoke('window.setPlace', args),
    setOpenTabs: (args) => invoke('window.setOpenTabs', args),
    startBackgroundWork: () => invoke('window.startBackgroundWork', {}),
    firstPaintComplete: () => invoke('window.firstPaintComplete', {})
  },
  vault: {
    open: (args: OpenVaultArgs) => invoke('vault.open', args),
    create: (args: CreateVaultArgs = {}) => invoke('vault.create', args),
    close: () => invoke('vault.close', {}),
    getActive: () => invoke('vault.getActive', {}),
    list: () => invoke('vault.list', {}),
    switch: (args: SwitchVaultArgs) => invoke('vault.switch', args),
    rename: (args: RenameVaultArgs) => invoke('vault.rename', args),
    remove: (args: RemoveVaultArgs) => invoke('vault.remove', args),
    locate: (args: LocateVaultArgs) => invoke('vault.locate', args),
    showInExplorer: (args: ShowInExplorerArgs) => invoke('vault.showInExplorer', args),
    selectFolderDialog: (args: SelectFolderDialogArgs = {}) => invoke('vault.selectFolderDialog', args)
  },
  note: {
    read: (args: ReadNoteArgs) => invoke('note.read', args),
    save: (args: SaveNoteArgs) => invoke('note.save', args),
    rename: (args: import('../shared/ipc/contracts').RenameNoteArgs) => invoke('note.rename', args),
    move: (args: import('../shared/ipc/contracts').MoveNoteArgs) => invoke('note.move', args),
    moveMany: (args: import('../shared/ipc/contracts').MoveNotesArgs) => invoke('note.moveMany', args),
    deleteMany: (args: import('../shared/ipc/contracts').DeleteNotesArgs) => invoke('note.deleteMany', args),
    duplicate: (args: import('../shared/ipc/contracts').DuplicateNoteArgs) => invoke('note.duplicate', args),
    setPinned: (args: SetPinnedArgs) => invoke('note.setPinned', args),
    delete: (args: DeleteNoteArgs) => invoke('note.delete', args),
    list: (args: ListNotesArgs = {}) => invoke('note.list', args),
    setOrder: (args: SetNoteOrderArgs) => invoke('note.setOrder', args),
    startDrag: (args) => invoke('note.startDrag', args)
  },
  folder: {
    create: (args: CreateFolderArgs) => invoke('folder.create', args),
    rename: (args: RenameFolderArgs) => invoke('folder.rename', args),
    delete: (args: DeleteFolderArgs) => invoke('folder.delete', args),
    list: () => invoke('folder.list', {}),
    onChanged: (callback) => listen('folders:changed', () => callback())
  },
  app: {
    getStartupState: () => invoke('app.getStartupState', {}),
    getTheme: () => invoke('app.getTheme', {}),
    setTheme: (args: SetThemeArgs) => invoke('app.setTheme', args),
    getAccent: () => invoke('app.getAccent', {}),
    setAccent: (args: SetAccentArgs) => invoke('app.setAccent', args),
    getSettings: () => invoke('app.getSettings', {}),
    saveSettings: (args: SaveSettingsArgs) => invoke('app.saveSettings', args),
    getHotkeyStatus: (args = {}) => invoke('app.getHotkeyStatus', args),
    openLogFolder: () => invoke('app.openLogFolder', {})
  },
  index: {
    getNotes: (args = {}) => invoke('index.getNotes', args),
    getFolderCounts: () => invoke('index.getFolderCounts', {}),
    getTitleList: () => invoke('index.getTitleList', {}),
    search: (args) => invoke('index.search', args),
    snippets: (args) => invoke('index.snippets', args),
    getStatus: () => invoke('index.getStatus', {}),
    getStatuses: () => invoke('index.getStatuses', {}),
    getTags: () => invoke('index.getTags', {}),
    getTagCounts: () => invoke('index.getTagCounts', {}),
    getBacklinks: (args) => invoke('index.getBacklinks', args),
    onProgress: (callback) => listen('index:progress', (data) => callback(data)),
    onChanged: (callback) => listen('index:changed', () => callback())
  },
  job: {
    onNotice: (callback) => listen('job:notice', (data) => callback(data))
  },
  tag: {
    rename: (args) => invoke('tag.rename', args),
    countNotes: (args) => invoke('tag.countNotes', args),
    delete: (args) => invoke('tag.delete', args),
    addToNote: (args) => invoke('tag.addToNote', args)
  },
  capture: {
    openQuickCapture: () => invoke('capture.openQuickCapture', {}),
    openPopOut: (args) => invoke('capture.openPopOut', args),
    openInMainWindow: (args) => invoke('capture.openInMainWindow', args),
    setAlwaysOnTop: (args) => invoke('capture.setAlwaysOnTop', args),
    getCaptureState: () => invoke('capture.getCaptureState', {}),
    saveQuickNote: (args) => invoke('capture.saveQuickNote', args)
  },
  attachment: {
    save: (args) => invoke('attachment.save', args),
    savePastedImage: (args) => invoke('attachment.savePastedImage', args),
    getInfo: (args) => invoke('attachment.getInfo', args),
    open: (args) => invoke('attachment.open', args),
    showInExplorer: (args) => invoke('attachment.showInExplorer', args),
    copyToClipboard: (args) => invoke('attachment.copyToClipboard', args),
    inspectPath: (args) => invoke('attachment.inspectPath', args),
    saveDroppedFile: (args) => invoke('attachment.saveDroppedFile', args),
    cancelSave: (args) => invoke('attachment.cancelSave', args),
    onSaveProgress: (callback) => listen('attachment:save-progress', (data) => callback(data)),
    importDroppedPath: (args) => invoke('attachment.importDroppedPath', args),
    downloadImage: (args) => invoke('attachment.downloadImage', args)
  },
  import: {
    start: (args: ImportStartArgs) => invoke('import.start', args),
    cancel: (args: ImportCancelArgs) => invoke('import.cancel', args),
    getStatus: (args: ImportGetStatusArgs) => invoke('import.getStatus', args),
    onProgress: (callback) => listen('import:progress', (data) => callback(data)),
    onCompleted: (callback) => listen('import:completed', (data) => callback(data))
  },
  getPathForFile: (file: unknown): string => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function') {
        return webUtils.getPathForFile(file as Parameters<typeof webUtils.getPathForFile>[0]);
      }
    } catch {
      // Fallback
    }
    return (file as { path?: string }).path || '';
  },
  showItemInFolder: (path: string) => invoke('vault.showInExplorer', { path }),
  invoke
};

listen('capture:re-enter', () => {
  window.dispatchEvent(new CustomEvent('wrriter:capture-reenter'));
});

// Something the main process has to tell the person
listen('app:notice', (data) => {
  window.dispatchEvent(new CustomEvent('wrriter:notice', { detail: data }));
});

listen('note:opened-in-main', (data) => {
  window.dispatchEvent(new CustomEvent('wrriter:note-opened-in-main', { detail: data }));
});

listen('note:saved', (data) => {
  window.dispatchEvent(new CustomEvent('wrriter:note-saved', { detail: data }));
});

contextBridge.exposeInMainWorld('wrriter', api);

export type { WrriterApi };
