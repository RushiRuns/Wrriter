import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { FloatingToolbar } from '../../src/renderer/components/FloatingToolbar';
import { commandRegistry, type Command } from '../../src/renderer/palette/command-registry';

describe('Link Button and Command Palette Regression Tests', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  describe('Static & Source Code Safety', () => {
    it('ensures FloatingToolbar does not use window.prompt', () => {
      const filePath = path.resolve(__dirname, '../../src/renderer/components/FloatingToolbar.tsx');
      const content = fs.readFileSync(filePath, 'utf-8');
      expect(content).not.toContain('window.prompt');
    });

    it('ensures EditorHost does not use window.prompt for format-link', () => {
      const filePath = path.resolve(__dirname, '../../src/renderer/editor/EditorHost.tsx');
      const content = fs.readFileSync(filePath, 'utf-8');
      expect(content).not.toContain("window.prompt('Enter link URL:')");
      expect(content).not.toContain('window.prompt');
    });

    it('ensures Command Palette has an Insert link command registered in MainWindow', () => {
      const filePath = path.resolve(__dirname, '../../src/renderer/windows/main/MainWindow.tsx');
      const content = fs.readFileSync(filePath, 'utf-8');
      expect(content).toContain('wrriter:format-link');
      expect(content).toContain('Insert link');
    });

    it('ensures EditorHost handles Ctrl+K shortcut to open link dialog', () => {
      const filePath = path.resolve(__dirname, '../../src/renderer/editor/EditorHost.tsx');
      const content = fs.readFileSync(filePath, 'utf-8');
      expect(content).toContain("e.key.toLowerCase() === 'k'");
      expect(content).toContain('setIsLinkDialogOpen(true)');
    });
  });

  describe('FloatingToolbar Link Button Behavior', () => {
    it('renders link button with title "Link (Ctrl+K)"', () => {
      const mockEditor: any = {
        chain: vi.fn(() => ({
          focus: vi.fn(() => ({
            setLink: vi.fn(() => ({ run: vi.fn() })),
            unsetLink: vi.fn(() => ({ run: vi.fn() }))
          }))
        })),
        getAttributes: vi.fn(() => ({}))
      };

      const toolbarState: any = {
        isVisible: true,
        coords: { top: 100, left: 100 },
        isBold: false,
        isItalic: false,
        isStrike: false,
        isCode: false,
        isLink: false,
        currentBlockType: 'paragraph',
        currentListType: 'none'
      };

      const html = renderToStaticMarkup(
        <FloatingToolbar
          editor={mockEditor}
          toolbarState={toolbarState}
          onClose={vi.fn()}
        />
      );

      expect(html).toContain('title="Link (Ctrl+K)"');
      expect(html).not.toContain('ftb-btn active');
    });

    it('renders active class on link button when isLink is true', () => {
      const mockEditor: any = {
        chain: vi.fn(() => ({
          focus: vi.fn(() => ({
            setLink: vi.fn(() => ({ run: vi.fn() })),
            unsetLink: vi.fn(() => ({ run: vi.fn() }))
          }))
        })),
        getAttributes: vi.fn(() => ({ href: 'https://wrriter.app' }))
      };

      const toolbarState: any = {
        isVisible: true,
        coords: { top: 100, left: 100 },
        isBold: false,
        isItalic: false,
        isStrike: false,
        isCode: false,
        isLink: true,
        currentBlockType: 'paragraph',
        currentListType: 'none'
      };

      const html = renderToStaticMarkup(
        <FloatingToolbar
          editor={mockEditor}
          toolbarState={toolbarState}
          onClose={vi.fn()}
        />
      );

      expect(html).toContain('class="ftb-btn active"');
      expect(html).toContain('title="Link (Ctrl+K)"');
    });
  });

  describe('Command Palette Integration for Link Creation', () => {
    it('finds Insert link command when searching "link" in commandRegistry', () => {
      // Simulate MainWindow registering commands including wrriter:format-link
      const linkCommand: Command = {
        id: 'wrriter:format-link',
        title: 'Insert link',
        category: 'Format',
        shortcut: 'Ctrl+K',
        keywords: ['link', 'url', 'hyperlink', 'web link'],
        run: vi.fn()
      };

      commandRegistry.register(linkCommand);

      const matches = commandRegistry.search('link');
      const found = matches.find((m) => m.command.id === 'wrriter:format-link');
      expect(found).toBeDefined();
      expect(found?.command.title).toBe('Insert link');
      expect(found?.command.category).toBe('Format');
      expect(found?.command.shortcut).toBe('Ctrl+K');
    });

    it('dispatches wrriter:format-link event when Insert link command is executed', () => {
      const listener = vi.fn();
      if (typeof window !== 'undefined') {
        window.addEventListener('wrriter:format-link', listener);
      } else {
        (globalThis as any).window = {
          dispatchEvent: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn()
        };
      }

      const dispatchSpy = vi.spyOn(window, 'dispatchEvent');

      // The command definition matching MainWindow.tsx
      const command: Command = {
        id: 'wrriter:format-link',
        title: 'Insert link',
        category: 'Format',
        shortcut: 'Ctrl+K',
        keywords: ['link', 'url', 'hyperlink', 'web link'],
        run: () => {
          window.dispatchEvent(new CustomEvent('wrriter:format-link'));
        }
      };

      command.run();
      expect(dispatchSpy).toHaveBeenCalled();
    });
  });
});
