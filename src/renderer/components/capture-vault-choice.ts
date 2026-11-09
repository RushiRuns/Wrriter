/** The value of the "Quick capture goes to" setting that follows the vault used last */
export const CAPTURE_VAULT_LAST_ACTIVE = 'last-active';

export interface CaptureVaultOption {
  readonly value: string;
  readonly label: string;
}

/**
 * The choices of the "Quick capture goes to" setting: the vault used last, or one vault by name.
 * A stored vault that no longer exists is shown as "the vault I used last", which is what capture
 * itself falls back to, so the control never shows a choice that is not there.
 */
export function captureVaultChoices(
  vaults: ReadonlyArray<{ readonly id: string; readonly name: string }>,
  stored: string
): { options: readonly CaptureVaultOption[]; selected: string } {
  const options: CaptureVaultOption[] = [
    { value: CAPTURE_VAULT_LAST_ACTIVE, label: 'The vault I used last' },
    ...vaults.map((v) => ({ value: v.id, label: v.name }))
  ];
  const selected = options.some((o) => o.value === stored) ? stored : CAPTURE_VAULT_LAST_ACTIVE;
  return { options, selected };
}
