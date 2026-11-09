/**
 * The spell checker is English (ARCHITECTURE.md, Spell check). Without a language set, Electron
 * follows the language of the operating system, so a Windows in another language would check
 * notes against that language.
 */

/** The part of an Electron session this needs, so it can be tested without Electron */
export interface SpellCheckerSession {
  readonly availableSpellCheckerLanguages: readonly string[];
  setSpellCheckerLanguages(languages: string[]): void;
}

/**
 * US English when it is available, else another English. When the list of available languages is
 * not known yet (empty), US English is asked for anyway. No English in a list that is known: none.
 */
export function chooseSpellCheckerLanguages(available: readonly string[]): string[] {
  if (available.length === 0) return ['en-US'];
  if (available.includes('en-US')) return ['en-US'];
  const english = available.find((language) => /^en(-|$)/i.test(language));
  return english ? [english] : [];
}

/** Sets the spell checker of a session to English. A refusal is not a reason to stop the app. */
export function applyEnglishSpellChecker(session: SpellCheckerSession): void {
  try {
    const languages = chooseSpellCheckerLanguages(session.availableSpellCheckerLanguages);
    if (languages.length > 0) session.setSpellCheckerLanguages(languages);
  } catch {
    // The checker keeps the language it had
  }
}
