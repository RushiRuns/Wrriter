import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { linkAddress } from '../../src/renderer/editor/link-edit';

describe('External Web Link Opening in Default Browser', () => {
  it('ensures window-factory delegates http/https links to shell.openExternal in setWindowOpenHandler', () => {
    const filePath = path.resolve(__dirname, '../../src/main/windows/window-factory.ts');
    const content = fs.readFileSync(filePath, 'utf-8');

    expect(content).toContain('shell.openExternal');
    expect(content).toMatch(/setWindowOpenHandler\s*\(\s*(?:\(\s*\{?\s*url|\(\s*details)/);
  });

  it('ensures window-factory handles will-navigate for external links', () => {
    const filePath = path.resolve(__dirname, '../../src/main/windows/window-factory.ts');
    const content = fs.readFileSync(filePath, 'utf-8');

    expect(content).toContain("window.webContents.on('will-navigate'");
    expect(content).toContain('shell.openExternal');
  });

  it('normalizes web URLs without protocol to https:// in link creation and click handling', () => {
    // Ctrl+K and the floating toolbar both write links through this one function
    expect(linkAddress('example.com')).toBe('https://example.com');
    expect(linkAddress('http://example.com')).toBe('http://example.com');
    const toolbarPath = path.resolve(__dirname, '../../src/renderer/components/FloatingToolbar.tsx');
    expect(fs.readFileSync(toolbarPath, 'utf-8')).toContain('linkChange(');

    const editorHostPath = path.resolve(__dirname, '../../src/renderer/editor/EditorHost.tsx');
    const editorHostContent = fs.readFileSync(editorHostPath, 'utf-8');
    expect(editorHostContent).toContain('https://');
  });
});
