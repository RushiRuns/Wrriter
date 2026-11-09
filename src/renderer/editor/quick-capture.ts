/**
 * Rules for the quick capture window that are easy to get wrong and are tested on their own.
 */

/** The folder where a new quick note is created (CaptureService.saveQuickNote puts it there) */
export const QUICK_CAPTURE_FOLDER = 'Inbox';

/** Where a quick note that is not saved yet will be saved. Only its folder matters. */
const UNSAVED_QUICK_NOTE_PATH = `${QUICK_CAPTURE_FOLDER}/Quick note.md`;

/**
 * The path of the note to use when working out links to its attachments. A quick note has no path
 * until its first save, but it is always created in Inbox/, so its attachments are linked from there
 * (../attachments/x.png), not as if the note were at the vault root (attachments/x.png).
 */
export function attachmentNotePath(activePath: string | null, isQuickCapture: boolean): string {
  if (activePath) return activePath;
  return isQuickCapture ? UNSAVED_QUICK_NOTE_PATH : '';
}

export interface OpenCaptureDeps {
  /** Saves what is in the editor and resolves true when all of it is on disk */
  readonly flush: () => Promise<boolean>;
  /** The path of the note now, after the save ('' while nothing was saved yet) */
  readonly getPath: () => string;
  /** Moves the note to the main window */
  readonly open: (path: string) => Promise<unknown>;
  readonly onNotice: (message: string) => void;
}

/**
 * Moves the note of the capture window to the main window. The text is saved first, so the note
 * that is moved is complete, and nothing is moved if there is nothing to move or the save failed.
 */
export async function openCaptureInMainWindow(deps: OpenCaptureDeps): Promise<boolean> {
  const saved = await deps.flush();
  if (!saved) {
    deps.onNotice('The note could not be saved, so it was not moved. Try again.');
    return false;
  }

  const path = deps.getPath();
  if (!path) {
    deps.onNotice('There is nothing to open yet. Type something first.');
    return false;
  }

  await deps.open(path);
  return true;
}
