/**
 * "Open in main window" from a quick capture or pop-out window. The note may belong to another
 * vault than the one shown here, and a path that cannot be read must not open as an empty note:
 * typing in it would make a second note with that path.
 */

export interface OpenFromCaptureDeps {
  /** The vault shown now */
  readonly activeVaultId: () => Promise<string | null>;
  /** Shows another vault with its tabs; null when it stayed because a note could not be saved */
  readonly switchVault: (vaultId: string) => Promise<{ readonly ok: boolean } | null>;
  readonly canRead: (path: string) => Promise<boolean>;
  readonly open: (path: string) => void;
  readonly onNotice: (message: string) => void;
}

export async function openFromCapture(
  note: { readonly path: string; readonly vaultId?: string | undefined },
  deps: OpenFromCaptureDeps
): Promise<void> {
  const name = note.path.split('/').pop()?.replace(/\.md$/i, '') ?? note.path;

  const elsewhere = Boolean(note.vaultId) && note.vaultId !== (await deps.activeVaultId());
  if (elsewhere && note.vaultId) {
    const switched = await deps.switchVault(note.vaultId);
    if (!switched) {
      deps.onNotice(`"${name}" is in another vault, which was not opened because a note here could not be saved.`);
      return;
    }
    if (!switched.ok) {
      deps.onNotice(`"${name}" is in another vault, which could not be opened.`);
      return;
    }
  }

  if (!(await deps.canRead(note.path))) {
    deps.onNotice(`"${name}" could not be read, so it was not opened.`);
    return;
  }
  // After a change of vault the note is already the open tab
  if (!elsewhere) deps.open(note.path);
}
