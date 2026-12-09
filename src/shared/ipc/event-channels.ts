/**
 * The messages the main process pushes to a window, and the only ones the preload listens for.
 * Requests go the other way through the fixed IPC_VALIDATORS list; this is the matching fixed list for
 * events, so a page can never subscribe to a channel that is not named here.
 *
 * Its own file with no imports on purpose: the preload runs sandboxed and cannot load other code, so
 * everything it imports must be small enough to be built into it.
 */
export const IPC_EVENT_CHANNELS = [
  'folders:changed',
  'index:progress',
  'index:changed',
  'job:notice',
  'attachment:save-progress',
  'import:progress',
  'import:completed',
  'capture:re-enter',
  'note:opened-in-main',
  'note:saved',
  'app:notice'
] as const;

export type IpcEventChannel = (typeof IPC_EVENT_CHANNELS)[number];
