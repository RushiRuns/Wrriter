import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Schema } from '@tiptap/pm/model';
import { EditorState, TextSelection } from '@tiptap/pm/state';
import {
  createTypingTouchesPlugin,
  typingTouchesPluginKey,
  getTypingTouchesCutStage,
  resetTypingTouchesCutStage,
  subscribeTypingTouchCutStage,
  setAllTouchesForced,
  SELECTION_FADE_MAX_CHARS,
  typingTouchCutNotice,
  KeyToPaintMeter,
  getKeyToPaintStats,
  resetKeyToPaintStats,
  installTypingTouchesDevTools
} from '../../src/renderer/editor/extensions/typing-touches';
import { applyMotionSetting } from '../../src/renderer/motion';

/**
 * Regression tests for "Typing touches: selection fade does not exist, and the test condition is not
 * 'all animations on'". .wr-selection-fade was CSS that no code applied (a transition on ::selection is
 * ignored by browsers), nothing told anyone when a large note cut the new-letter fade, and the latency
 * test ran with the fade already off, on a toy schema.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src', p), 'utf-8');

const schema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    text: { group: 'inline' }
  }
});
const docOf = (text: string) => schema.node('doc', null, [schema.node('paragraph', null, text ? [schema.text(text)] : [])]);

function stateWith(text: string, from?: number, to?: number, options = {}) {
  const plugin = createTypingTouchesPlugin(options);
  let state = EditorState.create({ doc: docOf(text), schema, plugins: [plugin] });
  if (from !== undefined && to !== undefined) {
    state = state.apply(state.tr.setSelection(TextSelection.create(state.doc, from, to)));
  }
  return { plugin, state };
}

const classesOf = (plugin: any, state: EditorState): Array<{ cls: string; from: number; to: number }> => {
  const set = plugin.props.decorations.call(plugin, state);
  return set.find().map((d: any) => ({ cls: d.type.attrs.class, from: d.from, to: d.to }));
};

/** A minimal view of the editor, enough for the plugin's view part */
function fakeView(state: EditorState) {
  const classes = new Set<string>();
  const dom: any = {
    classList: { add: (c: string) => classes.add(c), remove: (c: string) => classes.delete(c), contains: (c: string) => classes.has(c) },
    parentElement: null
  };
  return { classes, view: { state, dom, hasFocus: () => true, coordsAtPos: () => ({ left: 0, top: 0, bottom: 20 }), isDestroyed: false } as any };
}

describe('The selection fade exists', () => {
  beforeEach(() => {
    resetTypingTouchesCutStage();
    applyMotionSetting('full', null);
  });
  afterEach(() => {
    resetTypingTouchesCutStage();
    applyMotionSetting('follow-windows', null);
  });

  it('marks a selected range so the highlight fades in', () => {
    const { plugin, state } = stateWith('Hello wonderful world', 2, 8);

    expect(classesOf(plugin, state)).toEqual([{ cls: 'wr-selection-fade', from: 2, to: 8 }]);
  });

  it('marks nothing for a caret', () => {
    const { plugin, state } = stateWith('Hello wonderful world', 4, 4);

    expect(classesOf(plugin, state)).toEqual([]);
  });

  it('leaves a very large selection to the browser, which still shows it', () => {
    const text = 'x'.repeat(SELECTION_FADE_MAX_CHARS + 500);
    const { plugin, state } = stateWith(text, 1, text.length + 1);

    expect(classesOf(plugin, state)).toEqual([]);
  });

  it('marks nothing with reduced motion', () => {
    applyMotionSetting('reduced', null);
    const { plugin, state } = stateWith('Hello wonderful world', 2, 8);

    expect(classesOf(plugin, state)).toEqual([]);
  });

  it('marks nothing once the caret glide and selection fade have been stepped aside', () => {
    const { plugin, state } = stateWith('Hello wonderful world', 2, 8);
    const cut = state.apply(state.tr);
    // Stage 2 is the stage in which the selection fade is cut as well
    const pluginState: any = typingTouchesPluginKey.getState(cut);
    pluginState.cutStage = 2;

    expect(classesOf(plugin, cut)).toEqual([]);
  });

  it('hides the browser highlight only while the fading highlight is drawn, so a selection is never invisible', () => {
    const { plugin, state } = stateWith('Hello wonderful world', 2, 8);
    const { view, classes } = fakeView(state);
    const pluginView = plugin.spec.view!(view);

    pluginView.update!(view, state);
    expect(classes.has('wr-sel-fade-on')).toBe(true);

    const caretState = state.apply(state.tr.setSelection(TextSelection.create(state.doc, 3, 3)));
    view.state = caretState;
    pluginView.update!(view, state);
    expect(classes.has('wr-sel-fade-on')).toBe(false);

    view.state = state;
    pluginView.update!(view, caretState);
    expect(classes.has('wr-sel-fade-on')).toBe(true);
    pluginView.destroy!();
    expect(classes.has('wr-sel-fade-on')).toBe(false);
  });

  describe('the styling (wiring)', () => {
    const css = read('renderer/styles/components.css');
    const tokens = read('renderer/styles/tokens.css');

    it('fades the highlight in with an animation, which a ::selection transition cannot do', () => {
      const block = /\.wr-selection-fade\s*\{([^}]+)\}/.exec(css)?.[1] ?? '';

      expect(block).toContain('animation:');
      expect(css).toMatch(/@keyframes wr-selection-fade-in/);
    });

    it('hides the browser highlight only when the fading one is on', () => {
      expect(css).toMatch(/\.wrriter-prosemirror\.wr-sel-fade-on\s+::selection\s*\{[^}]*background:\s*transparent/);
    });

    it('is switched off with reduced motion like the other typing touches', () => {
      expect(tokens).toMatch(/data-reduced-motion="false"\]\)\s+\.wr-selection-fade/);
      expect(tokens).toMatch(/data-reduced-motion="true"\]\s+\.wr-selection-fade/);
    });
  });
});

describe('A large note says when the new-letter fade is cut', () => {
  beforeEach(() => resetTypingTouchesCutStage());
  afterEach(() => resetTypingTouchesCutStage());

  function typeInLargeNote() {
    const { plugin, state } = stateWith('x'.repeat(300), undefined, undefined, { largeNoteSizeThreshold: 100, fastTypingThresholdMs: 0 });
    const typed = state.apply(state.tr.insertText('a', 5));
    const { view } = fakeView(typed);
    return { plugin, before: state, after: typed, view };
  }

  it('tells the subscribers once, when the cut starts', () => {
    const events: Array<{ stage: number; reason: string | null }> = [];
    const unsubscribe = subscribeTypingTouchCutStage((stage, reason) => events.push({ stage, reason }));
    const { plugin, before, after, view } = typeInLargeNote();
    const pluginView = plugin.spec.view!(view);

    pluginView.update!(view, before);
    const next = after.apply(after.tr.insertText('b', 6));
    view.state = next;
    pluginView.update!(view, after);
    unsubscribe();

    expect(events).toHaveLength(1);
    expect(events[0]!.stage).toBe(1);
    expect(events[0]!.reason).toMatch(/large|1 MB/i);
  });

  it('does not change the stage for other notes: a small note keeps all its touches', () => {
    const { plugin, before, view } = typeInLargeNote();
    const pluginView = plugin.spec.view!(view);
    pluginView.update!(view, before);

    expect(getTypingTouchesCutStage()).toBe(0);
  });

  it('says it in plain words for the user', () => {
    expect(typingTouchCutNotice(1)).toMatch(/large/i);
    expect(typingTouchCutNotice(1)).toMatch(/letter fade/i);
    expect(typingTouchCutNotice(1)).not.toMatch(/caret/i);
    expect(typingTouchCutNotice(2)).toMatch(/caret/i);
  });

  it('the editor shows it as a notice, once for each stage (wiring)', () => {
    const source = read('renderer/editor/EditorHost.tsx');

    expect(source).toContain('subscribeTypingTouchCutStage(');
    expect(source).toContain('typingTouchCutNotice(');
  });
});

describe('Key press to paint is measured in the real editor', () => {
  it('times from the key press to the paint with the clock it is given', () => {
    let clock = 1000;
    const meter = new KeyToPaintMeter(() => clock);

    for (const ms of [5, 7, 9, 6, 40]) {
      meter.keyDown();
      clock += ms;
      meter.painted();
      clock += 500;
    }

    const stats = meter.stats();
    expect(stats?.count).toBe(5);
    expect(stats?.median).toBe(7);
    expect(stats?.p99).toBe(40);
  });

  it('ignores a paint that no key press started', () => {
    const meter = new KeyToPaintMeter(() => 1);

    meter.painted();

    expect(meter.stats()).toBeNull();
  });

  it('keeps only the latest samples', () => {
    let clock = 0;
    const meter = new KeyToPaintMeter(() => clock, 3);
    for (const ms of [100, 100, 1, 2, 3]) {
      meter.keyDown();
      clock += ms;
      meter.painted();
    }

    expect(meter.stats()?.count).toBe(3);
    expect(meter.stats()?.p99).toBe(3);
  });

  it('the editor measures a key press to the second animation frame after the change', () => {
    resetKeyToPaintStats();
    const frames: Array<() => void> = [];
    vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
      frames.push(cb);
      return frames.length;
    });
    try {
      const { plugin, state } = stateWith('Hello');
      const { view } = fakeView(state);
      const pluginView = plugin.spec.view!(view);

      (plugin.props as any).handleKeyDown.call(plugin, view, {});
      const typed = state.apply(state.tr.insertText('!', 6));
      view.state = typed;
      pluginView.update!(view, state);
      // Paint is two frames later: the first frame runs the change, the second is when it is on screen
      while (frames.length > 0) frames.shift()!();

      expect(getKeyToPaintStats()?.count).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('can be driven from the developer console in the real editor, with every touch forced on', () => {
    const target: any = {};
    installTypingTouchesDevTools(target);

    target.allOn();
    expect(typeof target.stats).toBe('function');
    // With every touch on, a 1 MB note keeps its new-letter fade
    const { state } = stateWith('x'.repeat(600_000), 1, 1);
    const typed = state.apply(state.tr.insertText('a', 5));
    expect((typingTouchesPluginKey.getState(typed) as any).cutStage).toBe(0);

    target.normal();
    setAllTouchesForced(false);
  });
});
