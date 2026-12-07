/**
 * The note a drop was made in. A copy or a download takes a while, and one editor view is shared
 * by all tabs, so by the time it ends the view may show another note. What was dropped goes into
 * its own note, whether that note is on screen, behind another tab, or closed.
 */
import type { EditorState, Transaction } from '@tiptap/pm/state';

export type DropChange = (state: EditorState) => Transaction;

export interface DropTarget {
  /** Applies a change to the note of the drop. Resolves false when it could not be put there. */
  apply(change: DropChange): Promise<boolean>;
}

/** What is needed to know about an open note (a tab) */
export interface DropNote {
  path: string;
  editorState: EditorState | null;
  lastSavedText?: string;
  isDirty: boolean;
  editVersion?: number;
  isStub?: boolean;
  isRemoved?: boolean;
}

export interface DropTargetHost<T extends DropNote> {
  openNotes(): Iterable<T>;
  shownNote(): T | undefined;
  view(): { readonly state: EditorState; dispatch(tr: Transaction): void } | null;
  /** An editor state for a note whose tab holds none (it was reloaded while in the background) */
  stateFromText(text: string): EditorState;
  /** The note as it is on disk, or null when it cannot be read */
  readNote(path: string): Promise<string | null>;
  save(note: T): Promise<boolean>;
}

/** Drops into one note are applied one after another, so each sees what the one before it saved */
const queues = new WeakMap<DropNote, Promise<boolean>>();

export function createNoteDropTarget<T extends DropNote>(host: DropTargetHost<T>, note: T): DropTarget {
  const changed = (target: T, state: EditorState): Promise<boolean> => {
    target.editorState = state;
    target.isDirty = true;
    target.editVersion = (target.editVersion ?? 0) + 1;
    return host.save(target);
  };

  const applyNow = async (change: DropChange): Promise<boolean> => {
    // The note was deleted with its folder: writing to it would bring it back
    if (note.isRemoved) return false;

    const open = Array.from(host.openNotes());
    // The tab of the drop, or the tab the same note was opened in again since
    const target = open.includes(note) ? note : open.find((n) => n.path === note.path && !n.isStub);

    if (target) {
      if (target === host.shownNote()) {
        const view = host.view();
        if (!view) return false;
        view.dispatch(change(view.state));
        return true;
      }
      const base = target.editorState ?? host.stateFromText(target.lastSavedText ?? '');
      const tr = change(base);
      if (tr.docChanged) {
        // A save that fails keeps the text in the tab and is tried again, so it is in the note
        await changed(target, base.apply(tr));
      } else {
        target.editorState = base.apply(tr);
      }
      return true;
    }

    // The tab is closed. Its text is written only if the file is still what the tab last saved
    const base = note.editorState;
    if (!base) return false;
    const tr = change(base);
    if (!tr.docChanged) return true;
    if ((await host.readNote(note.path)) !== note.lastSavedText) return false;
    return changed(note, base.apply(tr));
  };

  return {
    apply(change) {
      const previous = queues.get(note);
      const run = previous ? previous.then(() => applyNow(change)) : applyNow(change);
      const guarded = run.catch(() => false);
      queues.set(note, guarded);
      void guarded.then(() => {
        if (queues.get(note) === guarded) queues.delete(note);
      });
      return guarded;
    }
  };
}
