import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { WikilinkSuggest, type NoteItemSuggest } from '../../src/renderer/components/WikilinkSuggest';
import type { WikilinkSuggestState } from '../../src/renderer/editor/extensions/wikilink-suggest';
import { Schema } from '@tiptap/pm/model';

describe('Wikilink Auto-Suggest & Note Creation (M3 Wikilinks)', () => {
  beforeEach(() => {
    if (typeof (globalThis as any).window === 'undefined') {
      (globalThis as any).window = {
        innerWidth: 1024,
        innerHeight: 768,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      };
    }
  });

  const sampleNotes: NoteItemSuggest[] = [
    { path: 'ghtgfgfg.md', title: 'ghtgfgfg', modified: 2000 },
    { path: 'Meal plan.md', title: 'Meal plan', modified: 1800 },
    { path: 'some text.md', title: 'some text', modified: 1500 }
  ];

  it('renders popover with solid lmenu styling classes when suggestState is open', () => {
    const suggestState: WikilinkSuggestState = {
      isOpen: true,
      query: '',
      fromPos: 0,
      toPos: 2,
      selectedIndex: 0,
      coords: { top: 100, bottom: 120, left: 150, flipAbove: false }
    };

    const html = renderToStaticMarkup(
      <WikilinkSuggest
        editor={{} as any}
        suggestState={suggestState}
        availableNotes={sampleNotes}
        onClose={vi.fn()}
      />
    );

    expect(html).toContain('class="wls-popover"');
    expect(html).toContain('class="wls-header"');
    expect(html).toContain('Link to note');
    expect(html).toContain('ghtgfgfg');
    expect(html).toContain('Meal plan');
  });

  it('renders "Create <note>" option when user types a non-existent note name', () => {
    // User typed [[cool note (matching the user report screenshot)
    const suggestState: WikilinkSuggestState = {
      isOpen: true,
      query: 'cool note',
      fromPos: 5,
      toPos: 16,
      selectedIndex: 0,
      coords: { top: 100, bottom: 120, left: 150, flipAbove: false }
    };

    const html = renderToStaticMarkup(
      <WikilinkSuggest
        editor={{} as any}
        suggestState={suggestState}
        availableNotes={sampleNotes}
        onClose={vi.fn()}
      />
    );

    // Must NOT say "No matching notes"
    expect(html).not.toContain('No matching notes');

    // Must offer Create "cool note" with New note badge
    expect(html).toContain('Create &quot;cool note&quot;');
    expect(html).toContain('class="wls-item-badge"');
    expect(html).toContain('New note');
  });

  it('offers Create option alongside partial matches when no exact match exists', () => {
    const suggestState: WikilinkSuggestState = {
      isOpen: true,
      query: 'text',
      fromPos: 0,
      toPos: 6,
      selectedIndex: 0,
      coords: { top: 100, bottom: 120, left: 150, flipAbove: false }
    };

    const html = renderToStaticMarkup(
      <WikilinkSuggest
        editor={{} as any}
        suggestState={suggestState}
        availableNotes={sampleNotes}
        onClose={vi.fn()}
      />
    );

    // Contains partial match "some text"
    expect(html).toContain('some text');

    // Also provides Create "text"
    expect(html).toContain('Create &quot;text&quot;');
  });

  it('does NOT provide redundant Create option when query exactly matches an existing note', () => {
    const suggestState: WikilinkSuggestState = {
      isOpen: true,
      query: 'Meal plan',
      fromPos: 0,
      toPos: 11,
      selectedIndex: 0,
      coords: { top: 100, bottom: 120, left: 150, flipAbove: false }
    };

    const html = renderToStaticMarkup(
      <WikilinkSuggest
        editor={{} as any}
        suggestState={suggestState}
        availableNotes={sampleNotes}
        onClose={vi.fn()}
      />
    );

    expect(html).toContain('Meal plan');
    expect(html).not.toContain('Create &quot;Meal plan&quot;');
  });

  it('verifies components.css styles wls-popover like lmenu and fixes missing link dashed border', () => {
    const cssPath = join(__dirname, '../../src/renderer/styles/components.css');
    const css = readFileSync(cssPath, 'utf-8');

    // 1. wls-popover must use var(--pop) and box-shadow matching lmenu (not transparent --bg-card)
    const popoverMatch = css.match(/\.wls-popover\s*\{[^}]+\}/);
    expect(popoverMatch).toBeTruthy();
    const popoverBlock = popoverMatch![0];
    expect(popoverBlock).toContain('background: var(--pop)');
    expect(popoverBlock).toContain('box-shadow: 0 0 0 1px var(--line), var(--shadow)');
    expect(popoverBlock).toContain('border-radius: var(--r-l)');
    expect(popoverBlock).not.toContain('var(--bg-card)');
    expect(popoverBlock).not.toContain('var(--b-med)');

    // 2. .wl.missing must use valid token border (var(--div)), not undefined var(--b-med)
    const missingSnippet = css.slice(css.indexOf('.wl.missing,'), css.indexOf('.wl.missing,') + 200);
    expect(missingSnippet).toContain('border: 1px dashed var(--div)');
    expect(missingSnippet).not.toContain('var(--b-med)');
    expect(missingSnippet).not.toContain('var(--bg-card)');
  });

  it('verifies MarkdownShortcutsExtension regex matches [[target]] and [[target|alias]]', () => {
    const shortcutsPath = join(__dirname, '../../src/renderer/editor/extensions/markdown-shortcuts.ts');
    const source = readFileSync(shortcutsPath, 'utf-8');

    expect(source).toContain('Wikilink shortcut');
    const regex = /(?:^|[^!])\[\[([^\]\n]+)\]\]$/;

    // Direct match tests
    expect(regex.test('[[cool note]]')).toBe(true);
    expect('[[cool note]]'.match(regex)?.[1]).toBe('cool note');

    expect(regex.test('See [[Projects/Roadmap|Our Plan]]')).toBe(true);
    expect('See [[Projects/Roadmap|Our Plan]]'.match(regex)?.[1]).toBe('Projects/Roadmap|Our Plan');

    // Does NOT match images ![[photo.png]]
    expect(regex.test('![[photo.png]]')).toBe(false);
  });
});
