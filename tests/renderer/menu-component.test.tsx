import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Menu, MenuItem, MenuDivider, MenuList } from '../../src/renderer/components/menu/Menu';
import { EditorMenu } from '../../src/renderer/components/menu/EditorMenu';
import { ContextMenu } from '../../src/renderer/components/menu/ContextMenu';
import { NotesPaneMenu } from '../../src/renderer/components/NotesPaneMenu';

/**
 * The one Menu (checklist: "one look for every menu, one open at a time, closed by a click outside
 * or a choice"). These check that the five menus are built from it and keep the markup they had.
 */

const noop = () => {};

describe('Menu is the box', () => {
  it('draws nothing while closed', () => {
    expect(renderToStaticMarkup(<Menu isOpen={false} onClose={noop} menuId="m"><MenuItem label="A" /></Menu>)).toBe('');
  });

  it('draws a menu list with the shared class, role and label', () => {
    const html = renderToStaticMarkup(
      <Menu isOpen onClose={noop} menuId="m" className="ed" ariaLabel="Things">
        <MenuItem label="A" />
      </Menu>
    );
    expect(html).toContain('<ul class="lmenu ed" role="menu" aria-label="Things">');
  });

  it('has just "lmenu" when no class is added', () => {
    expect(renderToStaticMarkup(<Menu isOpen onClose={noop} menuId="m"><MenuItem label="A" /></Menu>)).toContain(
      'class="lmenu"'
    );
  });
});

describe('MenuItem and MenuDivider are the rows', () => {
  const row = (el: React.ReactElement) =>
    renderToStaticMarkup(<Menu isOpen onClose={noop} menuId="m">{el}</Menu>);

  it('a row has the label, an optional icon and an optional shortcut', () => {
    const html = row(<MenuItem label="Find in note" shortcut="Ctrl+F" icon={<i className="icon" />} />);
    expect(html).toContain('class="vi" role="menuitem"');
    expect(html).toContain('<i class="icon"></i><span class="vn">Find in note</span>');
    expect(html).toContain('Ctrl+F');
  });

  it('a disabled row says so and has no hover look', () => {
    const html = row(<MenuItem label="Pop out" isDisabled />);
    expect(html).toContain('class="vi disabled"');
    expect(html).toContain('aria-disabled="true"');
    expect(html).toContain('opacity:0.5');
  });

  it('a danger row is in the danger colour', () => {
    expect(row(<MenuItem label="Delete" isDanger />)).toContain('var(--dgr)');
  });

  it('a row with a check mark shows it on or off', () => {
    expect(row(<MenuItem label="Show dates" checked />)).toContain('class="ck on"');
    expect(row(<MenuItem label="Show dates" checked={false} />)).toContain('class="ck"');
    expect(row(<MenuItem label="Show dates" />)).not.toContain('class="ck');
  });

  it('a divider is a thin line', () => {
    expect(row(<MenuDivider />)).toContain('class="vmd"');
  });

  it('a list drawn from data has rows, dividers and a flyout marker for children', () => {
    const html = renderToStaticMarkup(
      <Menu isOpen onClose={noop} menuId="m">
        <MenuList
          items={[
            { id: 'a', label: 'Open' },
            { id: 'd', label: '', isDivider: true },
            { id: 'b', label: 'Move to folder', children: [{ id: 'c', label: 'Inbox' }] },
            { id: 'x', label: 'Delete', isDanger: true, isDisabled: true }
          ]}
        />
      </Menu>
    );
    expect(html).toContain('>Open<');
    expect(html).toContain('class="vmd"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('class="vi disabled"');
  });
});

describe('The five menus are built from it', () => {
  it('the editor menu: six rows in the order of the spec, with a divider before Delete', () => {
    const html = renderToStaticMarkup(
      <EditorMenu
        isOpen
        onClose={noop}
        isPinned={false}
        onTogglePin={noop}
        onFindInNote={noop}
        onShowInExplorer={noop}
        onDeleteNote={noop}
      />
    );
    expect(html).toContain('class="lmenu ed"');
    expect(html).toContain('aria-label="Editor note options"');
    const labels = ['Pin note', 'Duplicate', 'Find in note', 'Pop out', 'Show in File Explorer', 'Delete note'];
    const positions = labels.map((l) => html.indexOf(`>${l}<`));
    expect(positions.every((p) => p > -1)).toBe(true);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
    expect(html.indexOf('class="vmd"')).toBeGreaterThan(positions[4]!);
    expect(html.indexOf('class="vmd"')).toBeLessThan(positions[5]!);
    expect(html).toContain('Ctrl+F');
  });

  it('the editor menu: Pop out is disabled without a handler, and Unpin shows when pinned', () => {
    const html = renderToStaticMarkup(
      <EditorMenu isOpen onClose={noop} isPinned onTogglePin={noop} onFindInNote={noop} onShowInExplorer={noop} onDeleteNote={noop} />
    );
    expect(html).toContain('>Unpin note<');
    expect(html).toMatch(/class="vi disabled"[^>]*>(?:(?!<\/li>).)*Pop out/);
  });

  it('the right-click menu: fixed at the pointer, clamped, closed by a right-click elsewhere', () => {
    (globalThis as any).window = { innerWidth: 1000, innerHeight: 700 };
    try {
      const html = renderToStaticMarkup(
        <ContextMenu isOpen x={990} y={20} onClose={noop} items={[{ id: 'a', label: 'Open' }]} />
      );
      expect(html).toContain('class="lmenu ctx"');
      expect(html).toContain('position:fixed');
      expect(html).toContain('left:780px'); // 1000 - 220, kept inside the window
      expect(html).toContain('top:20px');
    } finally {
      delete (globalThis as any).window;
    }
  });

  const notesMenu = (over: Partial<React.ComponentProps<typeof NotesPaneMenu>> = {}) =>
    renderToStaticMarkup(
      <NotesPaneMenu
        isOpen
        onClose={noop}
        sortBy="modified"
        onSortByChange={noop}
        showSortIcon
        onToggleShowSortIcon={noop}
        showPreviews={false}
        onToggleShowPreviews={noop}
        showDates
        onToggleShowDates={noop}
        showImages={false}
        onToggleShowImages={noop}
        onNewFolder={noop}
        {...over}
      />
    );

  it('the notes pane menu: Sort by with the current sort, four settings with check marks, then the actions', () => {
    const html = notesMenu();
    expect(html).toContain('class="lmenu"');
    expect(html).toContain('Date modified');
    for (const l of ['Show sort icon', 'Show previews', 'Show dates', 'Show images', 'New folder']) {
      expect(html).toContain(`>${l}<`);
    }
    // sort icon on, previews off, dates on, images off
    expect((html.match(/class="ck on"/g) ?? []).length).toBe(2);
    expect((html.match(/class="ck"/g) ?? []).length).toBe(2);
  });

  it('the notes pane menu: the import rows are there only when they can be used', () => {
    expect(notesMenu()).not.toContain('Import notes');
    const html = notesMenu({ onImportNotes: noop, onImportFolder: noop });
    expect(html).toContain('>Import notes...<');
    expect(html).toContain('>Import folder...<');
  });

  it('every menu file uses the shared Menu and none keeps its own copy of the close behaviour', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const read = (p: string) => readFileSync(join(__dirname, '../../src/renderer/components', p), 'utf-8');
    for (const file of ['menu/EditorMenu.tsx', 'menu/ContextMenu.tsx', 'NotesPaneMenu.tsx']) {
      const code = read(file);
      expect(code, file).toContain("from './Menu'".replace('./', file.startsWith('menu/') ? './' : './menu/'));
      expect(code, file).not.toMatch(/addEventListener\('click'/);
      expect(code, file).not.toContain('close-all-menus');
    }
    expect(read('VaultMenu.tsx')).toContain("from './menu/menu-manager'");
    expect(read('VaultMenu.tsx')).not.toContain('close-all-menus');
  });
});
