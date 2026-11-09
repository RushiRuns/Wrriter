import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Regression test for "Spell check: suggestions work, but no language is set".
 * setSpellCheckerLanguages was never called, so the checker followed the OS language and not
 * English, which the spec (ARCHITECTURE.md, Spell check) asks for.
 */

const fakeSession = vi.hoisted(() => ({
  availableSpellCheckerLanguages: ['de', 'en-GB', 'en-US', 'fr'] as string[],
  setSpellCheckerLanguages: vi.fn(),
  setPermissionRequestHandler: vi.fn(),
  setPermissionCheckHandler: vi.fn(),
  setDevicePermissionHandler: vi.fn(),
  webRequest: { onHeadersReceived: vi.fn() }
}));

vi.mock('electron', () => ({
  BrowserWindow: class {},
  session: { defaultSession: fakeSession },
  shell: { openExternal: vi.fn() }
}));

import {
  chooseSpellCheckerLanguages,
  applyEnglishSpellChecker
} from '../../src/main/platform/spellcheck';

describe('The spell checker is set to English', () => {
  beforeEach(() => fakeSession.setSpellCheckerLanguages.mockReset());

  it('prefers US English', () => {
    expect(chooseSpellCheckerLanguages(['de', 'en-GB', 'en-US'])).toEqual(['en-US']);
  });

  it('takes another English when US English is not there', () => {
    expect(chooseSpellCheckerLanguages(['de', 'en-GB'])).toEqual(['en-GB']);
  });

  it('sets nothing when the list has no English', () => {
    expect(chooseSpellCheckerLanguages(['de', 'fr'])).toEqual([]);
  });

  it('asks for US English when the list is not known yet', () => {
    expect(chooseSpellCheckerLanguages([])).toEqual(['en-US']);
  });

  it('applies the choice to the session', () => {
    applyEnglishSpellChecker(fakeSession);
    expect(fakeSession.setSpellCheckerLanguages).toHaveBeenCalledWith(['en-US']);
  });

  it('does not stop the app when the session refuses', () => {
    const refusing = {
      availableSpellCheckerLanguages: ['en-US'],
      setSpellCheckerLanguages() {
        throw new Error('unsupported');
      }
    };
    expect(() => applyEnglishSpellChecker(refusing)).not.toThrow();
  });

  it('is done when the window session is set up', async () => {
    fakeSession.setSpellCheckerLanguages.mockReset();
    vi.resetModules();
    const { configureSessionSecurity } = await import('../../src/main/windows/window-factory');
    configureSessionSecurity();
    expect(fakeSession.setSpellCheckerLanguages).toHaveBeenCalledWith(['en-US']);
  });
});
