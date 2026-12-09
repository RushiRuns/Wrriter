import { DURATION_BASE, EASE_ARRIVE, EASE_LEAVE, getEffectiveDuration, isReducedMotionActive } from './index';

/**
 * Motion for the note list (Features 8): a deleted row collapses, a list that is swapped for another
 * (a different tile, a different vault) fades in. Both are Base (180 ms), both stand still under
 * reduced motion, and neither moves anything but opacity, height and clip (no text re-wrapping).
 */

/**
 * Collapses a row to nothing (its height and its fade together) and resolves when it is gone, so the
 * caller can then remove it from the list. Resolves at once under reduced motion or where
 * element.animate does not exist.
 */
export function collapseElement(element: HTMLElement | null): Promise<void> {
  if (!element || typeof element.animate !== 'function' || isReducedMotionActive()) {
    return Promise.resolve();
  }
  const height = element.getBoundingClientRect().height;
  if (height <= 0) return Promise.resolve();

  const previousOverflow = element.style.overflow;
  element.style.overflow = 'hidden';
  element.style.pointerEvents = 'none';
  const animation = element.animate(
    [
      { height: `${height}px`, opacity: 1 },
      { height: '0px', opacity: 0 }
    ],
    { duration: getEffectiveDuration(DURATION_BASE), easing: EASE_LEAVE, fill: 'forwards' }
  );
  return animation.finished.then(
    () => {
      element.style.overflow = previousOverflow;
    },
    () => {
      element.style.overflow = previousOverflow;
    }
  );
}

/** Brings back a row that was collapsed, when what was removing it did not happen */
export function restoreElement(element: HTMLElement | null): void {
  if (!element || typeof element.getAnimations !== 'function') return;
  for (const animation of element.getAnimations()) animation.cancel();
  element.style.pointerEvents = '';
}

/** Fades a list in as it arrives (the new list for another tile or another vault) */
export function fadeInElement(element: HTMLElement | null): Animation | null {
  if (!element || typeof element.animate !== 'function' || isReducedMotionActive()) return null;
  return element.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: getEffectiveDuration(DURATION_BASE),
    easing: EASE_ARRIVE
  });
}
