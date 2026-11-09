import { describe, it, expect, vi } from 'vitest';
import React from 'react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { WindowShell } from '../../src/renderer/components/WindowShell';
import { createSecureWindow } from '../../src/main/windows/window-factory';

const captured = vi.hoisted(() => ({ options: [] as any[] }));

vi.mock('electron', () => {
  class MockBrowserWindow {
    webContents = { setWindowOpenHandler: vi.fn(), on: vi.fn() };
    constructor(options: any) {
      captured.options.push(options);
    }
    loadFile = vi.fn();
    loadURL = vi.fn();
    once = vi.fn();
  }
  return {
    BrowserWindow: MockBrowserWindow,
    shell: { openExternal: vi.fn() },
    session: {
      defaultSession: {
        setPermissionRequestHandler: vi.fn(),
        setPermissionCheckHandler: vi.fn(),
        setDevicePermissionHandler: vi.fn(),
        webRequest: { onHeadersReceived: vi.fn() }
      }
    }
  };
});

/**
 * Regression tests for "The window has no visible 16 px corners". The window is opaque on purpose
 * (ADR-W06: a transparent window cannot be resized, snapped or maximised by double-click), so Windows
 * draws its corners: square on Windows 10, rounded by Windows 11. The shell drew a 16 px radius on an
 * inner div of that opaque window, which shows nothing and only bends the edge line away from the
 * real corners.
 */

const read = (p: string) => readFileSync(join(__dirname, '../../', p), 'utf-8');

describe('The window shell follows the corners Windows draws', () => {
  const html = renderToStaticMarkup(
    <WindowShell sidebarOpen={true} onToggleSidebar={() => {}} noteName="Weekly plan">
      <div />
    </WindowShell>
  );
  // The style of the outermost element
  const rootStyle = /^<div style="([^"]*)"/.exec(html)?.[1] ?? '';

  it('draws the one pixel edge line over the whole window', () => {
    expect(rootStyle).toContain('box-shadow:inset 0 0 0 1px var(--div)');
  });

  it('does not round the inside of an opaque window, which shows nothing', () => {
    expect(rootStyle).not.toMatch(/border-radius/);
  });

  it('the capture and pop-out window does the same (wiring)', () => {
    const source = read('src/renderer/windows/capture/CaptureWindow.tsx');
    const start = source.indexOf('className="capture-window-container"');
    const rootBlock = source.slice(start, start + 600);

    expect(rootBlock).toContain("boxShadow: 'inset 0 0 0 1px var(--div)'");
    expect(rootBlock).not.toContain('borderRadius');
  });
});

describe('The window stays opaque so it can be resized and snapped (ADR-W06)', () => {
  it('is frameless, not transparent, and keeps the system frame for resizing', () => {
    captured.options = [];

    createSecureWindow({ htmlPath: 'x.html' });

    const options = captured.options[0];
    expect(options.frame).toBe(false);
    expect(options.transparent).not.toBe(true);
    expect(options.thickFrame).not.toBe(false);
    expect(options.show).toBe(false);
  });
});

describe('The decision is written down as it is', () => {
  it('ADR-W06 does not claim the shell draws 16 px corners', () => {
    const adr = read('docs/decisions/ADR-W06-window-shell.md');

    expect(adr).not.toContain('renders the 16 px border-radius');
    expect(adr).toMatch(/Windows draws the corners/);
  });
});
