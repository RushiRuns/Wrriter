/**
 * The notice shown when the main window opens and the quick capture shortcut could not be registered
 * (another app already uses it). Nothing is shown when it is registered.
 */
export function hotkeyStartupNotice(status: { registered: boolean; accelerator: string } | null | undefined): string | null {
  if (!status || status.registered) return null;
  return `The shortcut ${status.accelerator} is already used by another app, so quick capture cannot open from it. Choose another shortcut in Settings.`;
}
