import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { isReducedMotionActive } from '../../motion';

/**
 * Step-aside cut stage for typing touches (Features 8, PERFORMANCE.md item 44):
 * 0: All typing touches active (normal typing)
 * 1: New-letter fade stepped aside first (large note or fast typing)
 * 2: Caret glide and selection fade also stepped aside
 */
export type TypingTouchCutStage = 0 | 1 | 2;

export interface TypingTouchesOptions {
  /**
   * Interval threshold in milliseconds below which typing is considered fast
   * and touches are instantly bypassed. Default: 120 ms.
   */
  fastTypingThresholdMs?: number;
  /**
   * Note size in characters above which new-letter fade automatically steps aside.
   * Default: 500,000 characters (~0.5 MB - 1 MB).
   */
  largeNoteSizeThreshold?: number;
}

export interface TypingTouchesState {
  lastKeystrokeTime: number;
  isFastTyping: boolean;
  cutStage: TypingTouchCutStage;
  decorations: DecorationSet;
  /** True while a selection that was already there is being changed, so its highlight does not fade in again */
  selectionSteady: boolean;
  steppedAsideCount: number;
  lastStepAsideReason: string | null;
}

export const typingTouchesPluginKey = new PluginKey<TypingTouchesState>('typingTouches');

// Module-level state for global monitoring and step-aside coordination
let globalCutStage: TypingTouchCutStage = 0;
let globalFastThreshold = 120;
let globalStepAsideReason: string | null = null;
let globalStepAsideListeners: Array<(stage: TypingTouchCutStage, reason: string | null) => void> = [];

export function getTypingTouchesCutStage(): TypingTouchCutStage {
  return globalCutStage;
}

export function setTypingTouchesCutStage(stage: TypingTouchCutStage, reason?: string | null): void {
  globalCutStage = stage;
  globalStepAsideReason = reason ?? null;
  for (const listener of globalStepAsideListeners) {
    listener(stage, globalStepAsideReason);
  }
}

export function stepAsideNewLetterFade(reason = '1 MB note typing touches step-aside: new-letter fade goes first'): void {
  setTypingTouchesCutStage(1, reason);
}

export function stepAsideCaretGlide(reason = 'Caret glide and selection fade stepped aside'): void {
  setTypingTouchesCutStage(2, reason);
}

export function resetTypingTouchesCutStage(): void {
  setTypingTouchesCutStage(0, null);
}

export function setFastTypingThreshold(ms: number): void {
  globalFastThreshold = ms;
}

export function getFastTypingThreshold(): number {
  return globalFastThreshold;
}

export function subscribeTypingTouchCutStage(
  listener: (stage: TypingTouchCutStage, reason: string | null) => void
): () => void {
  globalStepAsideListeners.push(listener);
  return () => {
    globalStepAsideListeners = globalStepAsideListeners.filter((l) => l !== listener);
  };
}

/** Tells the subscribers a stage was reached without changing the stage other notes start from */
function notifyStepAside(stage: TypingTouchCutStage, reason: string | null): void {
  for (const listener of [...globalStepAsideListeners]) {
    listener(stage, reason);
  }
}

/**
 * What the user is told when typing touches are cut, in plain words. The step-aside rule
 * (PERFORMANCE.md item 44) says the new-letter fade goes first, then the others.
 */
export function typingTouchCutNotice(stage: 1 | 2): string {
  return stage === 1
    ? 'This note is large, so the letter fade is turned off to keep typing fast.'
    : 'This note is large, so the letter fade and the caret glide are turned off to keep typing fast.';
}

/** A selection longer than this is left to the browser's own highlight, which is still shown */
export const SELECTION_FADE_MAX_CHARS = 20_000;

/**
 * The range whose highlight fades in, or null: for a caret, a very large selection, reduced
 * motion, or once the caret glide and selection fade have been stepped aside.
 */
export function selectionFadeRange(
  state: EditorState,
  cutStage: TypingTouchCutStage
): { from: number; to: number } | null {
  if (cutStage >= 2 || isReducedMotionActive()) return null;
  const { selection } = state;
  if (!(selection instanceof TextSelection) || selection.empty) return null;
  if (selection.to - selection.from > SELECTION_FADE_MAX_CHARS) return null;
  return { from: selection.from, to: selection.to };
}

// --- Measuring a key press to the paint, in the real editor ---

/**
 * Times from a key press to the paint of its letter. The key down starts it; the paint is two
 * animation frames after the change, which is when the letter is on screen. It keeps the latest
 * samples. A paint with no key press behind it (a change made by the app) is ignored, and so is a
 * sample over a second (a key that changed nothing).
 */
export class KeyToPaintMeter {
  private keyAt: number | null = null;
  private samples: number[] = [];

  constructor(
    private readonly now: () => number = () => performance.now(),
    private readonly maxSamples = 200
  ) {}

  keyDown(): void {
    this.keyAt = this.now();
  }

  painted(): void {
    if (this.keyAt === null) return;
    const elapsed = this.now() - this.keyAt;
    this.keyAt = null;
    if (elapsed > 1000) return;
    this.samples.push(elapsed);
    if (this.samples.length > this.maxSamples) this.samples.shift();
  }

  stats(): { count: number; median: number; p99: number } | null {
    const n = this.samples.length;
    if (n === 0) return null;
    const sorted = [...this.samples].sort((a, b) => a - b);
    return { count: n, median: sorted[Math.floor(n / 2)]!, p99: sorted[Math.min(n - 1, Math.floor(n * 0.99))]! };
  }

  reset(): void {
    this.samples = [];
    this.keyAt = null;
  }
}

const keyToPaintMeter = new KeyToPaintMeter();

export function getKeyToPaintStats(): { count: number; median: number; p99: number } | null {
  return keyToPaintMeter.stats();
}

export function resetKeyToPaintStats(): void {
  keyToPaintMeter.reset();
}

/** With every touch forced on, a large note keeps its new-letter fade and fast typing does not skip it (for measuring) */
let globalForceAll = false;

export function setAllTouchesForced(on: boolean): void {
  globalForceAll = on;
}

export function isAllTouchesForced(): boolean {
  return globalForceAll;
}

/**
 * Puts the measuring tools on an object (window.wrriterTypingTouches in a development build):
 * allOn() forces every typing touch on, even in a 1 MB note; stats() gives the median and 99th
 * percentile of key press to paint; normal() puts the rules back.
 */
export function installTypingTouchesDevTools(target: Record<string, unknown>): void {
  target['allOn'] = () => {
    setAllTouchesForced(true);
    resetKeyToPaintStats();
  };
  target['normal'] = () => setAllTouchesForced(false);
  target['stats'] = () => getKeyToPaintStats();
  target['reset'] = () => resetKeyToPaintStats();
}

/**
 * Creates the pure ProseMirror Plugin for typing touches.
 */
export function createTypingTouchesPlugin(options: TypingTouchesOptions = {}): Plugin<TypingTouchesState> {
  const threshold = options.fastTypingThresholdMs ?? globalFastThreshold;
  const largeNoteThreshold = options.largeNoteSizeThreshold ?? 500_000;

  return new Plugin<TypingTouchesState>({
    key: typingTouchesPluginKey,

    state: {
      init() {
        return {
          lastKeystrokeTime: 0,
          isFastTyping: false,
          cutStage: globalCutStage,
          decorations: DecorationSet.empty,
          selectionSteady: false,
          steppedAsideCount: 0,
          lastStepAsideReason: globalStepAsideReason
        };
      },

      apply(tr, prevState, oldEditorState, newEditorState) {
        let nextDecorations = prevState.decorations.map(tr.mapping, tr.doc);
        const now = performance.now();
        const timeSinceLast = prevState.lastKeystrokeTime > 0 ? now - prevState.lastKeystrokeTime : 9999;
        // Forced on (for measuring): no keystroke counts as fast
        const isFast = timeSinceLast < (globalForceAll ? 0 : threshold);

        let currentCutStage = globalCutStage;
        let steppedAsideCount = prevState.steppedAsideCount;
        let stepAsideReason = prevState.lastStepAsideReason;

        // Check large note threshold for automatic step-aside
        const largeLimit = globalForceAll ? Infinity : largeNoteThreshold;
        if (newEditorState.doc.content.size >= largeLimit && currentCutStage === 0) {
          currentCutStage = 1;
          stepAsideReason = '1 MB note typing touches step-aside: new-letter fade goes first';
          steppedAsideCount++;
        }

        // Clean up expired decorations
        const metaClear = tr.getMeta('clearTypingTouchDecorations');
        if (metaClear) {
          nextDecorations = DecorationSet.empty;
        }

        // Detect single character insertion (letter typing)
        if (tr.docChanged && tr.steps.length > 0) {
          const reduced = isReducedMotionActive();

          // Only apply new-letter fade if not fast typing, cut stage is 0, and reduced motion is off
          if (!isFast && currentCutStage === 0 && !reduced) {
            for (const step of tr.steps) {
              const stepMap = step.getMap();
              stepMap.forEach((oldStart, oldEnd, newStart, newEnd) => {
                const insertedLength = newEnd - newStart;
                if (insertedLength === 1 && oldEnd === oldStart) {
                  const dec = Decoration.inline(
                    newStart,
                    newEnd,
                    { class: 'wr-new-letter-fade' },
                    { class: 'wr-new-letter-fade' }
                  );
                  nextDecorations = nextDecorations.add(tr.doc, [dec]);
                }
              });
            }
          } else if (isFast || currentCutStage > 0) {
            nextDecorations = DecorationSet.empty;
          }
        }

        return {
          lastKeystrokeTime: tr.docChanged ? now : prevState.lastKeystrokeTime,
          isFastTyping: isFast,
          cutStage: currentCutStage,
          decorations: nextDecorations,
          selectionSteady: !oldEditorState.selection.empty && !newEditorState.selection.empty,
          steppedAsideCount,
          lastStepAsideReason: stepAsideReason
        };
      }
    },

    props: {
      decorations(state) {
        const pluginState = this.getState(state);
        const base = pluginState?.decorations ?? DecorationSet.empty;
        // The selected text gets a highlight that fades in. A ::selection transition cannot do it:
        // browsers ignore transitions on ::selection.
        const range = selectionFadeRange(state, pluginState?.cutStage ?? globalCutStage);
        if (!range) return base;
        const cls = pluginState?.selectionSteady ? 'wr-selection-fade wr-selection-steady' : 'wr-selection-fade';
        return base.add(state.doc, [Decoration.inline(range.from, range.to, { class: cls }, { class: cls })]);
      },

      handleKeyDown(view, event) {
        keyToPaintMeter.keyDown();
        const pluginState = typingTouchesPluginKey.getState(view.state);
        if (!pluginState) return false;

        // Clear fade decorations periodically to prevent accumulation
        if (pluginState.decorations.find().length > 0) {
          setTimeout(() => {
            if (view.isDestroyed) return;
            const tr = view.state.tr.setMeta('clearTypingTouchDecorations', true);
            view.dispatch(tr);
          }, 120);
        }

        return false;
      }
    },

    view(editorView) {
      // The measuring tools, in a development build or with ?typingStats=1
      if (typeof window !== 'undefined' && (import.meta.env?.DEV || window.location?.search?.includes('typingStats=1'))) {
        const w = window as unknown as { wrriterTypingTouches?: Record<string, unknown> };
        installTypingTouchesDevTools((w.wrriterTypingTouches ??= {}));
      }

      let glider: HTMLDivElement | null = null;
      let prevCoords: { left: number; top: number; height: number } | null = null;

      const parent = editorView.dom?.parentElement;
      if (parent && typeof document !== 'undefined') {
        glider = document.createElement('div');
        glider.className = 'wr-caret-glider';
        glider.setAttribute('aria-hidden', 'true');
        parent.appendChild(glider);
      }

      return {
        update(view, prevState) {
          const pluginState = typingTouchesPluginKey.getState(view.state);

          // The browser's own highlight is hidden only while the fading one is drawn
          if (selectionFadeRange(view.state, pluginState?.cutStage ?? globalCutStage)) {
            view.dom?.classList?.add('wr-sel-fade-on');
          } else {
            view.dom?.classList?.remove('wr-sel-fade-on');
          }

          // A large note cut the new-letter fade: say so
          const previousCut = typingTouchesPluginKey.getState(prevState)?.cutStage ?? 0;
          if (pluginState && pluginState.cutStage > previousCut) {
            notifyStepAside(pluginState.cutStage, pluginState.lastStepAsideReason);
          }

          // A key press to the paint of its letter: two animation frames after the change
          if (view.state.doc !== prevState.doc && typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => requestAnimationFrame(() => keyToPaintMeter.painted()));
          }

          if (!glider) return;

          const cutStage = pluginState?.cutStage ?? globalCutStage;
          const isFast = pluginState?.isFastTyping ?? false;
          const reduced = isReducedMotionActive();

          if (!view.hasFocus() || cutStage >= 2 || reduced) {
            glider.style.opacity = '0';
            prevCoords = null;
            view.dom?.classList?.remove('has-caret-glider');
            return;
          }

          const { selection } = view.state;
          if (!selection.empty) {
            glider.style.opacity = '0';
            prevCoords = null;
            view.dom?.classList?.remove('has-caret-glider');
            return;
          }

          const parentEl = view.dom.parentElement;
          if (!parentEl) return;

          const parentRect = parentEl.getBoundingClientRect();
          const coords = view.coordsAtPos(selection.from);
          const x = coords.left - parentRect.left + parentEl.scrollLeft;
          const y = coords.top - parentRect.top + parentEl.scrollTop;
          const height = Math.max(16, coords.bottom - coords.top);

          if (!prevCoords || isFast) {
            glider.style.transition = 'none';
            glider.style.transform = `translate(${x}px, ${y}px)`;
            glider.style.height = `${height}px`;
            glider.style.opacity = '1';
          } else {
            glider.style.transition = 'transform var(--t-fast) var(--ease-move), height var(--t-fast) var(--ease-move)';
            glider.style.transform = `translate(${x}px, ${y}px)`;
            glider.style.height = `${height}px`;
            glider.style.opacity = '1';
          }

          view.dom?.classList?.add('has-caret-glider');
          prevCoords = { left: x, top: y, height };
        },

        destroy() {
          editorView.dom?.classList?.remove('wr-sel-fade-on');
          editorView.dom?.classList?.remove('has-caret-glider');
          if (glider && glider.parentElement) {
            glider.parentElement.removeChild(glider);
            glider = null;
          }
        }
      };
    }
  });
}

/**
 * TipTap extension implementing the typing touches from Features 8:
 * 1. Caret glide: smooth 100 ms gliding indicator when navigating or typing normally.
 * 2. Selection fade: smooth 100 ms selection transition.
 * 3. New-letter fade: subtle 100 ms opacity fade when typing normally.
 *
 * Fast-typing bypass:
 * Whenever consecutive keystrokes occur under the threshold (120 ms), touches are skipped
 * instantly so typing is never delayed or throttled.
 *
 * Step-aside rule (PERFORMANCE.md item 44):
 * In notes >= 500,000 characters (~1 MB), new-letter fade steps aside first, and the user is told
 * (subscribeTypingTouchCutStage, shown as a notice by the editor).
 */
export const TypingTouchesExtension = Extension.create<TypingTouchesOptions>({
  name: 'typingTouches',

  addOptions() {
    return {
      fastTypingThresholdMs: 120,
      largeNoteSizeThreshold: 500_000
    };
  },

  addProseMirrorPlugins() {
    return [createTypingTouchesPlugin(this.options)];
  }
});
