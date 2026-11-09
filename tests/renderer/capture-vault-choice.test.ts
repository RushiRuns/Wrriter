import { describe, it, expect } from 'vitest';
import { captureVaultChoices } from '../../src/renderer/components/capture-vault-choice';

/**
 * The choices of the "Quick capture goes to" setting. The stored value is 'last-active' or the id of
 * a vault; a vault that was removed since must not leave the control showing a choice that is not there.
 */
const vaults = [
  { id: 'a', name: 'Work' },
  { id: 'b', name: 'Home' }
];

describe('captureVaultChoices', () => {
  it('offers the last used vault first, then every vault by name', () => {
    const { options } = captureVaultChoices(vaults, 'last-active');

    expect(options.map((o) => o.value)).toEqual(['last-active', 'a', 'b']);
    expect(options[0]!.label).toBe('The vault I used last');
    expect(options.slice(1).map((o) => o.label)).toEqual(['Work', 'Home']);
  });

  it('selects the vault that is stored', () => {
    expect(captureVaultChoices(vaults, 'b').selected).toBe('b');
    expect(captureVaultChoices(vaults, 'last-active').selected).toBe('last-active');
  });

  it('shows the last used vault when the stored vault is gone, as capture itself does', () => {
    expect(captureVaultChoices(vaults, 'removed-vault').selected).toBe('last-active');
  });

  it('works with no vaults', () => {
    const { options, selected } = captureVaultChoices([], 'last-active');

    expect(options.map((o) => o.value)).toEqual(['last-active']);
    expect(selected).toBe('last-active');
  });
});
