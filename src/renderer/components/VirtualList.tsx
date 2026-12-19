import React, { useRef, useState, useEffect, useLayoutEffect, useCallback } from 'react';
import { flipGlide } from '../motion';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

export interface VirtualListProps<T> {
  items: readonly T[];
  itemHeight?: number;
  overscan?: number;
  getKey: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => React.ReactNode;
  className?: string;
  style?: React.CSSProperties;
  enableGlideAnimation?: boolean;
  /**
   * Tells which rows are drawn (from the first to just past the last, overscan included), when
   * that changes: on a scroll, a resize and when the items change. For work that is only needed
   * for the rows on screen.
   */
  onVisibleRangeChange?: ((startIndex: number, endIndex: number) => void) | undefined;
  /** The key of a row to scroll into view, for a row chosen from outside the list */
  revealKey?: string | null | undefined;
  /** Called once that row has been brought into view, so the request is made only once */
  onRevealed?: (() => void) | undefined;
}

/**
 * Resolves the scrolling ancestor element (such as .notes-scroll in MainWindow).
 * When nested inside a scroll container, VirtualList tracks the ancestor's scroll
 * position and viewport dimensions rather than creating an unconstrained nested container.
 */
export function getScrollParent(node: HTMLElement | null): HTMLElement | null {
  if (!node) return null;
  let parent = node.parentElement;
  const docBody = typeof document !== 'undefined' ? document.body : null;
  const docEl = typeof document !== 'undefined' ? document.documentElement : null;
  while (parent && parent !== docBody && parent !== docEl) {
    const inlineOverflow = parent.style?.overflowY || parent.style?.overflow;
    if (inlineOverflow === 'auto' || inlineOverflow === 'scroll') {
      return parent;
    }
    if (parent.classList?.contains?.('notes-scroll') || (typeof parent.className === 'string' && parent.className.includes('notes-scroll'))) {
      return parent;
    }
    try {
      if (typeof window !== 'undefined' && window.getComputedStyle) {
        const computed = window.getComputedStyle(parent);
        if (computed && (computed.overflowY === 'auto' || computed.overflowY === 'scroll')) {
          return parent;
        }
      }
    } catch {
      // Fallback
    }
    parent = parent.parentElement;
  }
  return null;
}

/**
 * Calculates windowed virtual scroll slice and vertical translation offset.
 * When total items exceed viewport height, restricts rendered slice to the visible window plus overscan.
 */
export function computeVirtualWindow(
  totalCount: number,
  itemHeight: number,
  viewportHeight: number,
  scrollTop: number,
  overscan: number = 5
): { isVirtual: boolean; startIndex: number; endIndex: number; offsetY: number } {
  const totalHeight = totalCount * itemHeight;
  const isVirtual = totalHeight > viewportHeight;
  const startIndex = isVirtual ? Math.max(0, Math.floor(scrollTop / itemHeight) - overscan) : 0;
  const endIndex = isVirtual ? Math.min(totalCount, Math.ceil((scrollTop + viewportHeight) / itemHeight) + overscan) : totalCount;
  const offsetY = startIndex * itemHeight;
  return { isVirtual, startIndex, endIndex, offsetY };
}

/** Where to scroll so that a row is seen, in the middle of the view; null when it already is */
export function revealScrollTop(
  rowTop: number,
  rowHeight: number,
  scrollTop: number,
  viewportHeight: number
): number | null {
  if (rowTop >= scrollTop && rowTop + rowHeight <= scrollTop + viewportHeight) return null;
  return Math.max(0, rowTop - (viewportHeight - rowHeight) / 2);
}

/**
 * Helper to determine whether list items have actually reordered or changed membership,
 * warranting a FLIP glide animation. Pure selection changes, content edits, or title updates
 * with identical keys and ordering do not trigger reorder animations.
 */
export function shouldAnimateReorder(
  prevKeys: readonly string[],
  currentKeys: readonly string[]
): boolean {
  if (prevKeys.length === 0) return false;
  if (prevKeys.length !== currentKeys.length) return true;
  return prevKeys.some((key, idx) => key !== currentKeys[idx]);
}

export function VirtualList<T>({
  items,
  itemHeight = 84, // 80px row + 4px margin
  overscan = 5,
  getKey,
  renderItem,
  className = 'rows',
  style,
  enableGlideAnimation = true,
  onVisibleRangeChange,
  revealKey,
  onRevealed
}: VirtualListProps<T>): React.ReactElement {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(600);
  const [hasScrollParent, setHasScrollParent] = useState(false);

  // Position tracking for FLIP glide animations
  const prevRectsRef = useRef<Map<string, DOMRect>>(new Map());
  const itemRefsRef = useRef<Map<string, HTMLElement>>(new Map());
  const prevKeysRef = useRef<string[]>([]);

  // Update viewport dimensions and attach to scroll container
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const scrollParent = getScrollParent(el);
    const targetEl = scrollParent || el;
    setHasScrollParent(Boolean(scrollParent));

    const updateHeight = () => {
      setViewportHeight(targetEl.clientHeight || 600);
    };

    const updateScroll = () => {
      if (scrollParent) {
        const relativeScroll = Math.max(0, scrollParent.scrollTop - el.offsetTop);
        setScrollTop(relativeScroll);
      } else {
        setScrollTop(el.scrollTop);
      }
    };

    updateHeight();
    updateScroll();

    const onScroll = () => {
      if (rafIdRef.current !== null) return;
      rafIdRef.current = requestAnimationFrame(() => {
        rafIdRef.current = null;
        updateScroll();
      });
    };

    targetEl.addEventListener('scroll', onScroll, { passive: true });

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => updateHeight());
      resizeObserver.observe(targetEl);
    }

    return () => {
      targetEl.removeEventListener('scroll', onScroll);
      if (resizeObserver) {
        resizeObserver.disconnect();
      }
      if (rafIdRef.current !== null) {
        cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
    };
  }, []);

  // Brings the asked-for row into view. The row may not be drawn yet, so its place is worked out
  // from its index. Declared after the effect above, which is then listening for the scroll
  useEffect(() => {
    const el = containerRef.current;
    if (!revealKey || !el) return;
    const index = items.findIndex((item, i) => getKey(item, i) === revealKey);
    if (index < 0) return;
    const scroller = getScrollParent(el) ?? el;
    const listTop =
      scroller === el ? 0 : el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
    const target = revealScrollTop(listTop + index * itemHeight, itemHeight, scroller.scrollTop, scroller.clientHeight);
    if (target !== null) scroller.scrollTop = target;
    onRevealed?.();
  }, [revealKey, items, itemHeight, getKey, onRevealed]);

  // Handle scroll events with RAF (for direct container scroll in standalone mode)
  const handleScroll = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = requestAnimationFrame(() => {
      rafIdRef.current = null;
      const el = containerRef.current;
      if (!el) return;
      const scrollParent = getScrollParent(el);
      if (scrollParent) {
        setScrollTop(Math.max(0, scrollParent.scrollTop - el.offsetTop));
      } else {
        setScrollTop(el.scrollTop);
      }
    });
  }, []);

  // FLIP glide animation on reordering (for lists <= 50 items)
  // Executes synchronously before paint so the inverted transform is applied before the user sees the new position
  useIsomorphicLayoutEffect(() => {
    if (!enableGlideAnimation || items.length > 50) return;

    const prevRects = prevRectsRef.current;
    const currentItemRefs = itemRefsRef.current;
    const prevKeys = prevKeysRef.current;
    const currentKeys = items.map((item, idx) => getKey(item, idx));
    const orderChanged = shouldAnimateReorder(prevKeys, currentKeys);

    // Only capture layout bounding boxes when items have reordered or initially mounted.
    // In-place text/title edits retain existing rects, avoiding expensive synchronous layout reflows.
    if (orderChanged || prevRects.size === 0) {
      const newRects = new Map<string, DOMRect>();
      for (const [key, element] of currentItemRefs.entries()) {
        if (element) {
          newRects.set(key, element.getBoundingClientRect());
        }
      }

      if (orderChanged) {
        for (const [key, element] of currentItemRefs.entries()) {
          const prevRect = prevRects.get(key);
          if (prevRect && element) {
            flipGlide(element, prevRect);
          }
        }
      }

      prevRectsRef.current = newRects;
    }

    prevKeysRef.current = currentKeys;
  }, [items, enableGlideAnimation, getKey]);

  const totalCount = items.length;
  const totalHeight = totalCount * itemHeight;

  // When all items fit comfortably in the viewport without scrolling, bypass virtualization
  // to eliminate phantom offsetY jumps from ephemeral scroll/layout recalculations.
  const { isVirtual, startIndex, endIndex, offsetY } = computeVirtualWindow(
    totalCount,
    itemHeight,
    viewportHeight,
    scrollTop,
    overscan
  );

  const visibleItems = items.slice(startIndex, endIndex);

  const rangeCallbackRef = useRef(onVisibleRangeChange);
  rangeCallbackRef.current = onVisibleRangeChange;
  useEffect(() => {
    rangeCallbackRef.current?.(startIndex, endIndex);
  }, [startIndex, endIndex, items]);

  return (
    <div
      ref={containerRef}
      className={className}
      onScroll={handleScroll}
      style={{
        overflowY: hasScrollParent ? 'visible' : 'auto',
        position: 'relative',
        ...style
      }}
    >
      <div
        style={{
          height: totalHeight,
          width: '100%',
          position: 'relative'
        }}
      >
        <div
          style={{
            transform: `translateY(${offsetY}px)`,
            position: 'absolute',
            left: 0,
            right: 0,
            top: 0
          }}
        >
          {visibleItems.map((item, localIdx) => {
            const index = startIndex + localIdx;
            const key = getKey(item, index);
            return (
              <div
                key={key}
                ref={(el) => {
                  if (el) {
                    itemRefsRef.current.set(key, el);
                  } else {
                    itemRefsRef.current.delete(key);
                  }
                }}
              >
                {renderItem(item, index)}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
