import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { Schema } from '@tiptap/pm/model';
import { EditorState } from '@tiptap/pm/state';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createPropertiesLinePlugin,
  propertiesLinePluginKey
} from '../../src/renderer/editor/extensions/properties-line';
import { markdownToTipTapDoc } from '../../src/renderer/editor/markdown-converter';

const testSchema = new Schema({
  nodes: {
    doc: { content: 'block+' },
    paragraph: { group: 'block', content: 'inline*' },
    heading: { group: 'block', content: 'inline*', attrs: { level: { default: 1 } } },
    text: { group: 'inline' }
  }
});

describe('Properties Line Keystroke Flicker Regression Test', () => {
  const origDocument = globalThis.document;

  beforeEach(() => {
    (globalThis as any).document = {
      createElement: () => ({
        className: '',
        textContent: '',
        title: '',
        setAttribute: () => {},
        addEventListener: () => {},
        appendChild: () => {}
      })
    };
  });

  afterEach(() => {
    (globalThis as any).document = origDocument;
  });

  function createTestEditor(md = '# My Note Title\n\nFirst paragraph of content body.') {
    const docJson = markdownToTipTapDoc(md);
    const doc = testSchema.nodeFromJSON(docJson);

    let state = EditorState.create({
      schema: testSchema,
      doc,
      plugins: [createPropertiesLinePlugin()]
    });

    return {
      get state() {
        return state;
      },
      dispatch(tr: any) {
        state = state.apply(tr);
      }
    };
  }

  it('preserves widget decoration equality across typing transactions to prevent DOM destruction and flickering', () => {
    const editor = createTestEditor();
    editor.dispatch(
      editor.state.tr.setMeta(propertiesLinePluginKey, {
        tags: ['bug', 'investigation'],
        status: 'in-progress'
      })
    );

    const plugin = propertiesLinePluginKey.get(editor.state);
    expect(plugin).toBeDefined();

    // 1. Initial decoration before typing
    const decosInitial = plugin?.props.decorations?.call(plugin, editor.state);
    const widgetInitial = decosInitial?.find()[0] as any;
    expect(widgetInitial).toBeDefined();

    // The widget must have a spec.key defined
    expect(widgetInitial.spec?.key).toBeDefined();
    expect(widgetInitial.spec.key).toContain('in-progress');
    expect(widgetInitial.spec.key).toContain('bug');

    // 2. Simulate typing a keystroke in the paragraph
    editor.dispatch(editor.state.tr.insertText('x', 20));

    const decosAfterKeystroke = plugin?.props.decorations?.call(plugin, editor.state);
    const widgetAfterKeystroke = decosAfterKeystroke?.find()[0] as any;
    expect(widgetAfterKeystroke).toBeDefined();

    // 3. Crucial check: ProseMirror eq(other) must return true so WidgetView reuses the DOM node
    // instead of destroying and recreating the properties line DOM on every keystroke
    expect(widgetInitial.type.eq(widgetAfterKeystroke.type)).toBe(true);
  });

  it('updates the widget key when tags or status change', () => {
    const editor = createTestEditor();
    editor.dispatch(
      editor.state.tr.setMeta(propertiesLinePluginKey, {
        tags: ['tag1'],
        status: 'draft'
      })
    );

    const plugin = propertiesLinePluginKey.get(editor.state);
    const widget1 = plugin?.props.decorations?.call(plugin, editor.state)?.find()[0] as any;

    editor.dispatch(
      editor.state.tr.setMeta(propertiesLinePluginKey, {
        tags: ['tag1', 'tag2'],
        status: 'published'
      })
    );

    const widget2 = plugin?.props.decorations?.call(plugin, editor.state)?.find()[0] as any;

    // Keys must differ so ProseMirror knows to update the pill contents
    expect(widget1.spec.key).not.toBe(widget2.spec.key);
    expect(widget1.type.eq(widget2.type)).toBe(false);
  });

  it('verifies properties-line.ts source code passes key to Decoration.widget', () => {
    const source = readFileSync(
      join(__dirname, '../../src/renderer/editor/extensions/properties-line.ts'),
      'utf-8'
    );

    // Decoration.widget options must include key
    expect(source).toMatch(/Decoration\.widget\([\s\S]*?key[\s\S]*?\)/);
  });
});
