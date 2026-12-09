/**
 * Open tabs know their note by its path inside the vault, so a tab left open while the vault
 * changes would be saved into the other vault. Every change of vault runs through here.
 */

export interface VaultChangeSteps {
  /** Saves every note into the vault open now and stops typing; false when one could not be saved */
  readonly leave: () => Promise<boolean>;
  /** The editor carries on as it was */
  readonly stay: () => void;
  /** Starts the editor and the lists again from the vault that is open now */
  readonly reload: () => Promise<void>;
  /** The same vault in a new place, with text still to be saved into it */
  readonly keepEditing: () => Promise<void>;
}

/**
 * Makes a change of vault. Nothing happens when a note cannot be saved, unless `sameVault` says the
 * change is the open vault being found again: its unsaved text then stays in the editor and is
 * saved into the folder that was found. Resolves with null when the change was not made.
 */
export async function runVaultChange<R extends { readonly ok: boolean }>(
  steps: VaultChangeSteps,
  change: () => Promise<R>,
  sameVault = false
): Promise<R | null> {
  let saved: boolean;
  let result: R;
  try {
    saved = await steps.leave();
    if (!saved && !sameVault) {
      steps.stay();
      return null;
    }
    result = await change();
  } catch (error) {
    // Whatever went wrong, the editor must not be left refusing to type
    steps.stay();
    throw error;
  }

  if (!result.ok) {
    steps.stay();
  } else if (saved) {
    await steps.reload();
  } else {
    steps.stay();
    await steps.keepEditing();
  }
  return result;
}
