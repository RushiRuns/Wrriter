import { DURATION_FAST, isReducedMotionActive } from './index';

/**
 * Cross-fade transition helper for theme and accent changes across the window at Slow.
 * Strictly adheres to M2 specification:
 * - Checks whether Electron's engine supports View Transitions.
 * - Falls back to a Fast fade (100 ms) if View Transitions API is not available.
 * - Broadcasts theme/accent changes to all open windows via BroadcastChannel.
 */

export type ThemeSyncMessage = {
  type: 'theme' | 'accent' | 'motion';
  value: string;
};

const THEME_SYNC_CHANNEL_NAME = 'wrriter:theme-sync';

/**
 * Executes a cross-fade transition using View Transitions API when supported,
 * or falls back to a Fast (100 ms) CSS opacity cross-fade.
 */
export async function crossFadeTransition(updateFn: () => void | Promise<void>): Promise<void> {
  if (typeof document === 'undefined') {
    await updateFn();
    return;
  }

  // Reduced motion (the user's setting, or Windows when the setting follows it): change at once
  if (isReducedMotionActive()) {
    await updateFn();
    return;
  }

  const doc = document as Document & {
    startViewTransition?: (callback: () => void | Promise<void>) => {
      finished: Promise<void>;
      ready: Promise<void>;
      updateCallbackDone: Promise<void>;
    };
  };

  // 1. View Transitions API path (Chromium 111+ / Electron)
  if (typeof doc.startViewTransition === 'function') {
    const transition = doc.startViewTransition(async () => {
      await updateFn();
    });

    // Wait for the DOM update callback to finish (this throws if updateFn throws)
    await transition.updateCallbackDone;

    // Wait for the animation to finish; if skipped by the browser/engine, finished rejects with AbortError
    try {
      await transition.finished;
    } catch (err: unknown) {
      if (!(err instanceof Error && err.name === 'AbortError')) {
        throw err;
      }
    }
    return;
  }

  // 2. Fallback path: Fast (100 ms) transition
  const root = document.documentElement;
  root.classList.add('wr-theme-fade-fallback');
  try {
    await updateFn();
  } finally {
    await new Promise<void>((resolve) => {
      setTimeout(() => {
        root.classList.remove('wr-theme-fade-fallback');
        resolve();
      }, DURATION_FAST);
    });
  }
}

/**
 * Broadcasts a theme or accent change to all open windows so every window
 * fades simultaneously.
 */
export function broadcastThemeChange(type: 'theme' | 'accent' | 'motion', value: string): void {
  if (typeof BroadcastChannel !== 'undefined') {
    try {
      const channel = new BroadcastChannel(THEME_SYNC_CHANNEL_NAME);
      channel.postMessage({ type, value } satisfies ThemeSyncMessage);
      channel.close();
    } catch {
      // Safe skip if BroadcastChannel is unavailable in test environment
    }
  }
}

/**
 * Subscribes to theme and accent changes broadcast from other windows.
 */
export function subscribeThemeSync(
  callback: (message: ThemeSyncMessage) => void
): () => void {
  if (typeof BroadcastChannel === 'undefined') {
    return () => {};
  }

  try {
    const channel = new BroadcastChannel(THEME_SYNC_CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent<ThemeSyncMessage>) => {
      if (
        event.data &&
        (event.data.type === 'theme' || event.data.type === 'accent' || event.data.type === 'motion')
      ) {
        callback(event.data);
      }
    };

    return () => {
      channel.close();
    };
  } catch {
    return () => {};
  }
}
