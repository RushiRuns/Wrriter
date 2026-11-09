import { crossFadeTransition, broadcastThemeChange } from './motion';
import type { AppSettingsContract } from '../shared/ipc/contracts';

/**
 * Changes the theme the way every part of the app should: the page cross-fades to it, the other
 * windows are told, and the choice is saved in the settings. Settings and the command palette both
 * come here.
 */
export async function applyThemeChoice(
  nextTheme: AppSettingsContract['theme'],
  save: (patch: Partial<AppSettingsContract>) => Promise<void> | void
): Promise<void> {
  const fade = crossFadeTransition(() => {
    let effectiveTheme: 'light' | 'dark' = nextTheme === 'dark' ? 'dark' : 'light';
    if (nextTheme === 'follow-windows' && typeof window !== 'undefined' && window.matchMedia) {
      effectiveTheme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.setAttribute('data-theme', effectiveTheme);
  });
  broadcastThemeChange('theme', nextTheme);
  await save({ theme: nextTheme });
  await fade;
}
