/**
 * The sizes of the window and its panes (UI hand-off section 13). Antigravity proposed these limits
 * and Krishna approved them (see CHANGELOG_INTERNAL.md); they live in one place so the window, the
 * main process and the tests all use the same numbers.
 */

/** The window the app opens at the first time: 1440 x 900, fitted to 90% of the screen at most */
export const DEFAULT_WINDOW_SIZE = { width: 1440, height: 900 } as const;

/** The smallest the window can be made */
export const MIN_WINDOW_SIZE = { width: 800, height: 600 } as const;

/** How far the first pane (folders, tags) can be dragged, in px; 248 is where it starts */
export const SIDEBAR_WIDTH_LIMITS = { min: 180, max: 400, default: 248 } as const;

/** How far the notes pane can be dragged, in px; 320 is where it starts */
export const LIST_WIDTH_LIMITS = { min: 240, max: 500, default: 320 } as const;

/** The most of the screen the window may take when it opens */
export const MAX_SCREEN_FRACTION = 0.9;
