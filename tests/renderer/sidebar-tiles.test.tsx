import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { SIDEBAR_TILES, SidebarTiles, tileGridPosition } from '../../src/renderer/components/SidebarTiles';

/**
 * Regression tests for "Archive and Trash tiles do nothing, and the active tile does not slide".
 *
 * The tiles were six hand-copied buttons. Archive and Trash only lit up (the decision they wait on,
 * open item 9, is still open), and each tile faded its own background at Fast, so the highlight
 * never moved from one tile to the next.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../src/renderer', p), 'utf-8');
const css = read('styles/components.css');

/** The CSS block that follows a selector, or '' */
const rule = (selector: string): string => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  return match?.[1] ?? '';
};

describe('The tiles come from one list', () => {
  it('lists Notes, Inbox, Tags and Search', () => {
    expect(SIDEBAR_TILES.map((t) => t.id)).toEqual(['notes', 'inbox', 'tags', 'search']);
  });

  it('does not list Archive or Trash, which do nothing until open item 9 is decided', () => {
    const ids = SIDEBAR_TILES.map((t) => t.id as string);
    expect(ids).not.toContain('archive');
    expect(ids).not.toContain('trash');
  });

  it('gives each tile its name as a tooltip, and Search its shortcut', () => {
    expect(SIDEBAR_TILES.map((t) => t.title)).toEqual(['Notes', 'Inbox', 'Tags', 'Search (Ctrl+Shift+F)']);
  });

  it('draws one button for each tile in the list, and no other buttons', () => {
    const html = renderToStaticMarkup(<SidebarTiles activeId="notes" onSelect={() => {}} />);

    expect((html.match(/<button/g) ?? []).length).toBe(SIDEBAR_TILES.length);
    expect(html).toContain('title="Notes"');
    expect(html).not.toContain('title="Archive"');
    expect(html).not.toContain('title="Trash"');
  });

  it('draws the tiles it is given', () => {
    const tiles = [
      { id: 'notes' as const, title: 'One', icon: <i /> },
      { id: 'tags' as const, title: 'Two', icon: <i /> }
    ];
    const html = renderToStaticMarkup(<SidebarTiles tiles={tiles} activeId="tags" onSelect={() => {}} />);

    expect((html.match(/<button/g) ?? []).length).toBe(2);
    expect(html).toContain('title="Two"');
  });

  it('tells which tile was chosen', () => {
    const onSelect = vi.fn();
    const tree = SidebarTiles({ activeId: 'notes', onSelect }) as React.ReactElement<any>;

    const buttons: React.ReactElement<any>[] = [];
    const walk = (node: React.ReactNode): void => {
      if (!React.isValidElement(node)) {
        if (Array.isArray(node)) node.forEach(walk);
        return;
      }
      const el = node as React.ReactElement<any>;
      if (el.type === 'button') buttons.push(el);
      React.Children.forEach(el.props.children, walk);
    };
    walk(tree);

    buttons[2]!.props.onClick();
    expect(onSelect).toHaveBeenCalledWith('tags');
  });
});

describe('The active tile is marked', () => {
  it('marks only the active tile', () => {
    const html = renderToStaticMarkup(<SidebarTiles activeId="tags" onSelect={() => {}} />);

    expect((html.match(/class="tile on"/g) ?? []).length).toBe(1);
    expect((html.match(/aria-pressed="true"/g) ?? []).length).toBe(1);
    expect(html).toMatch(/class="tile on"[^>]*title="Tags"|title="Tags"[^>]*class="tile on"/);
  });
});

describe('One highlight slides from tile to tile', () => {
  it('works out the place of a tile in the grid of three', () => {
    expect(tileGridPosition(0, 3)).toEqual({ row: 0, col: 0 });
    expect(tileGridPosition(2, 3)).toEqual({ row: 0, col: 2 });
    expect(tileGridPosition(3, 3)).toEqual({ row: 1, col: 0 });
    expect(tileGridPosition(4, 3)).toEqual({ row: 1, col: 1 });
  });

  it('draws a single highlight, placed at the active tile', () => {
    const search = renderToStaticMarkup(<SidebarTiles activeId="search" onSelect={() => {}} />);
    const notes = renderToStaticMarkup(<SidebarTiles activeId="notes" onSelect={() => {}} />);

    expect((search.match(/tile-slider/g) ?? []).length).toBe(1);
    expect(search).toContain('--tile-col:0');
    expect(search).toContain('--tile-row:1');
    expect(notes).toContain('--tile-col:0');
    expect(notes).toContain('--tile-row:0');
  });

  it('draws no highlight when no tile is active', () => {
    const html = renderToStaticMarkup(<SidebarTiles activeId={'none' as never} onSelect={() => {}} />);

    expect(html).not.toContain('tile-slider');
  });

  it('moves the highlight with transform at Base on the Move curve', () => {
    const slider = rule('.tile-slider');

    expect(slider).toMatch(/transition:\s*transform var\(--t-base\) var\(--ease-move\)/);
    expect(slider).toMatch(/transform:\s*translate\(/);
    expect(slider).toMatch(/background:\s*var\(--accent\)/);
  });

  it('lets the highlight show through the active tile instead of the tile painting its own', () => {
    const active = rule('.tiles.slides .tile.on');

    expect(active).toMatch(/background:\s*transparent/);
    expect(active).toMatch(/color:\s*var\(--onacc\)/);
  });

  it('keeps the highlight under the icons and out of the way of clicks', () => {
    const slider = rule('.tile-slider');

    expect(slider).toMatch(/pointer-events:\s*none/);
  });
});

describe('The main window uses the list (wiring)', () => {
  // MainWindow cannot be mounted in these tests, so this reads the source
  const source = read('windows/main/MainWindow.tsx');

  it('draws the tiles with the shared component, not six copied buttons', () => {
    expect(source).toContain('<SidebarTiles');
    expect(source).not.toMatch(/className=\{`tile \$\{activeTile/);
  });

  it('no longer has an Archive or Trash tile that only lights up', () => {
    expect(source).not.toContain("setActiveTile('archive')");
    expect(source).not.toContain("setActiveTile('trash')");
    expect(source).not.toMatch(/title="Archive"/);
  });
});
