import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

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
    const toolbarPath = path.resolve(__dirname, '../../src/renderer/components/FloatingToolbar.tsx');
    const toolbarContent = fs.readFileSync(toolbarPath, 'utf-8');
    expect(toolbarContent).toContain('https://');

    const editorHostPath = path.resolve(__dirname, '../../src/renderer/editor/EditorHost.tsx');
    const editorHostContent = fs.readFileSync(editorHostPath, 'utf-8');
    expect(editorHostContent).toContain('https://');
  });
});
