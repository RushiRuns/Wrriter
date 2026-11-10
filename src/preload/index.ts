import { contextBridge, ipcRenderer, webUtils } from 'electron';

declare const window: any;

import type {
  CreateFolderArgs,
  CreateVaultArgs,
  DeleteFolderArgs,
  DeleteNoteArgs,
  IpcChannel,
  IpcChannelTable,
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
  SetPinnedArgs,
  SetThemeArgs,
  ShowInExplorerArgs,
  SwitchVaultArgs,
  WrriterApi
} from '../shared/ipc';
import type { Result } from '../shared/result';

function invoke<K extends IpcChannel>(
  channel: K,
  args: IpcChannelTable[K]['args']
): Promise<Result<IpcChannelTable[K]['result']>> {
  return ipcRenderer.invoke(channel, args);
}

const api: WrriterApi = {
  window: {
    minimize: () => invoke('window.minimize', {}),
    maximize: () => invoke('window.maximize', {}),
    close: () => invoke('window.close', {}),
    setPaneWidths: (args: SetPaneWidthsArgs) => invoke('window.setPaneWidths', args),
    setOpenTabs: (args) => invoke('window.setOpenTabs', args),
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
    onChanged: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('folders:changed', listener);
      return () => ipcRenderer.removeListener('folders:changed', listener);
    }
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
    onProgress: (callback) => {
      const listener = (_e: unknown, data: Parameters<typeof callback>[0]) => callback(data);
      ipcRenderer.on('index:progress', listener);
      return () => ipcRenderer.removeListener('index:progress', listener);
    },
    onChanged: (callback) => {
      const listener = () => callback();
      ipcRenderer.on('index:changed', listener);
      return () => ipcRenderer.removeListener('index:changed', listener);
    }
  },
  job: {
    onNotice: (callback) => {
      const listener = (_e: unknown, data: Parameters<typeof callback>[0]) => callback(data);
      ipcRenderer.on('job:notice', listener);
      return () => ipcRenderer.removeListener('job:notice', listener);
    }
  },
  tag: {
    rename: (args) => invoke('tag.rename', args),
    countNotes: (args) => invoke('tag.countNotes', args)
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
    onSaveProgress: (callback) => {
      const listener = (_e: unknown, data: Parameters<typeof callback>[0]) => callback(data);
      ipcRenderer.on('attachment:save-progress', listener);
      return () => ipcRenderer.removeListener('attachment:save-progress', listener);
    },
    importDroppedPath: (args) => invoke('attachment.importDroppedPath', args),
    downloadImage: (args) => invoke('attachment.downloadImage', args)
  },
  import: {
    start: (args: any) => invoke('import.start', args),
    cancel: (args: any) => invoke('import.cancel', args),
    getStatus: (args: any) => invoke('import.getStatus', args),
    onProgress: (callback: (data: any) => void) => {
      const listener = (_e: any, data: any) => callback(data);
      ipcRenderer.on('import:progress', listener);
      return () => ipcRenderer.removeListener('import:progress', listener);
    },
    onCompleted: (callback: (data: any) => void) => {
      const listener = (_e: any, data: any) => callback(data);
      ipcRenderer.on('import:completed', listener);
      return () => ipcRenderer.removeListener('import:completed', listener);
    }
  },
  getPathForFile: (file: any): string => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function') {
        return webUtils.getPathForFile(file);
      }
    } catch {
      // Fallback
    }
    return (file as any).path || '';
  },
  showItemInFolder: (path: string) => invoke('vault.showInExplorer', { path }),
  invoke
};

ipcRenderer.on('capture:re-enter', () => {
  window.dispatchEvent(new CustomEvent('wrriter:capture-reenter'));
});

ipcRenderer.on('note:opened-in-main', (_event, data) => {
  window.dispatchEvent(new CustomEvent('wrriter:note-opened-in-main', { detail: data }));
});

ipcRenderer.on('note:saved', (_event, data) => {
  window.dispatchEvent(new CustomEvent('wrriter:note-saved', { detail: data }));
});

contextBridge.exposeInMainWorld('wrriter', api);

export type { WrriterApi };
