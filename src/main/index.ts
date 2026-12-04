import { app } from 'electron';
import { join } from 'path';
import { APP_ID } from '../shared/app-identity';
import { IpcRouter } from './ipc/router';
import { AppDataStore } from './store/app-data-store';
import { WindowService } from './services/window-service';
import { VaultReader } from './services/vault-reader';
import { WatcherAdapter, affectsFolderTree } from './services/watcher-adapter';
import { SafeWriter } from './services/safe-writer';
import { JobsStore } from './store/jobs-store';
import { JobService } from './services/job-service';
import { VaultService } from './services/vault-service';
import { TagService } from './services/tag-service';
import { LinkService } from './services/link-service';
import { IndexClient } from './services/index-client';
import { AttachmentService } from './services/attachment-service';
import { ImportService } from './services/import-service';
import { registerVaultProtocolPrivileges, setupVaultProtocolHandler } from './platform/vault-protocol';
import { setupAppProtocolHandler } from './platform/app-protocol';
import { SingleInstanceAdapter } from './platform/single-instance';
import { AppLifecycle } from './app/app-lifecycle';
import { CaptureService } from './services/capture-service';

// 1. Single-instance lock taken first at startup (ARCHITECTURE.md rule 19)
const singleInstance = new SingleInstanceAdapter();
if (!singleInstance.requestLock()) {
  app.quit();
}

// Register Application User Model ID for Windows (M5 / Open item 18)
app.setAppUserModelId(APP_ID);

// Register privileged schemes before app ready
registerVaultProtocolPrivileges();

const appDataDir = app.getPath('userData');
const safeWriter = new SafeWriter();
const appDataStore = new AppDataStore(appDataDir, safeWriter);
const ipcRouter = new IpcRouter();
const vaultReader = new VaultReader();
const indexClient = new IndexClient({
  workerScriptPath: join(__dirname, '../workers/index.js')
});
const jobsStore = new JobsStore(appDataDir, safeWriter);
const jobService = new JobService(jobsStore);
const tagService = new TagService({
  jobService,
  indexClient,
  vaultReader,
  safeWriter
});
const linkService = new LinkService({
  jobService,
  indexClient,
  vaultReader,
  safeWriter,
  // windowService is created below; this only runs later, once a job has rewritten notes
  onNotesRewritten: (files) => windowService.broadcastNotesChanged(files)
});
const vaultService = new VaultService({
  appDataStore,
  safeWriter,
  // Where Windows says Documents is (it moves when OneDrive redirects it), not the home folder + Documents
  suggestedDocsDir: app.getPath('documents'),
  // WindowService only wires this callback itself when it builds its own VaultService. This one
  // is passed in, so without the callback a vault opened or switched here never reached the main
  // process. WindowService is created below; the callback only runs later, once it exists.
  onActiveVaultChanged: (vault) => windowService.handleActiveVaultChanged(vault)
});
const attachmentService = new AttachmentService({
  safeWriter
});
const importService = new ImportService({
  safeWriter,
  // A note made to hold a dropped file is written by Wrriter, so the file watcher skips it: tell the index
  onNotesCreated: (relPaths) => {
    void indexClient.notesBatchChanged(relPaths);
  }
});

const windowService = new WindowService({
  appDataStore,
  ipcRouter,
  vaultService,
  attachmentService,
  importService,
  vaultReader,
  indexClient,
  tagService,
  linkService,
  watcherFactory: (vaultPath: string) =>
    new WatcherAdapter(vaultPath, safeWriter, {
      onEvents: (events) => {
        const mdPaths = events.map((e) => e.path).filter((p) => p.endsWith('.md'));
        if (mdPaths.length > 0) {
          void indexClient.notesBatchChanged(mdPaths);
          // Open windows are told too, so a note changed outside Wrriter shows at once instead of
          // at the next poll. A window only needs to know that something changed, so a big burst
          // (a sync delivering thousands of notes) sends the first 200 paths, not all of them.
          windowService.broadcastNotesChanged(mdPaths.slice(0, 200));
        }
        // A folder made, removed or renamed outside Wrriter: the folder tree reads the folders
        // again when it hears this, instead of on a timer
        if (affectsFolderTree(events)) {
          windowService.broadcastFoldersChanged();
        }
      },
      onRescanNeeded: () => {
        void indexClient.reindex('');
      }
    }),
  jobService,
  htmlPath: join(__dirname, '../renderer/windows/main/index.html')
});

const captureService = new CaptureService({
  appDataStore,
  safeWriter,
  vaultService,
  windowService,
  ipcRouter
});

const appLifecycle = new AppLifecycle({
  appDataStore,
  windowService,
  singleInstanceAdapter: singleInstance,
  onTriggerQuickNote: () => {
    void captureService.openQuickCapture();
  }
});

windowService.setOnSaveSettings(async (patch) => {
  const saved = await appLifecycle.handleSaveSettings(patch);
  // A change of the capture window mode takes effect at once, without a restart
  if (saved.ok && patch.captureMode !== undefined) {
    captureService.setCaptureMode(saved.value.captureMode);
  }
  return saved;
});
// "Open in main window" in the capture window makes the main window the same way the tray does
captureService.setMainWindowOpener(() => appLifecycle.openMainWindow());
windowService.setGetHotkeyStatus((acc) => appLifecycle.getHotkeyStatus(acc));

app.whenReady().then(async () => {
  if (process.argv.includes('--benchmark-launch')) {
    app.quit();
    return;
  }

  ipcRouter.initialize();
  setupVaultProtocolHandler(vaultService);
  // The windows are served from wrriter-app://app/, not from file:// (before the first window is made)
  setupAppProtocolHandler(join(__dirname, '../renderer'));

  const isQuickNoteStartup = process.argv.includes('--quick-note');
  const isHiddenStartup = process.argv.includes('--hidden') || isQuickNoteStartup;

  await appLifecycle.initialize({ isHiddenStartup });

  // The quick capture window is kept ready, or not, as chosen in Settings
  const startupSettings = await appDataStore.getSettings();
  captureService.setCaptureMode(startupSettings.captureMode);

  if (isQuickNoteStartup) {
    await captureService.openQuickCapture();
  }

  app.on('activate', async () => {
    await appLifecycle.openMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (captureService.getQuickCaptureWindow() || captureService.getPopOutWindows().length > 0) {
    return;
  }
  if (!appLifecycle.shouldKeepRunningInBackground()) {
    app.quit();
  }
});
