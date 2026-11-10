import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fs from 'fs';
import * as path from 'path';

const fromWebContents = vi.fn();
vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: (...args: unknown[]) => fromWebContents(...args) },
  ipcMain: { handle: vi.fn() },
  protocol: { handle: vi.fn(), registerSchemesAsPrivileged: vi.fn() },
  net: { fetch: vi.fn() }
}));

import {
  APP_CONTENT_SECURITY_POLICY,
  APP_META_CONTENT_SECURITY_POLICY,
  APP_PAGE_ORIGIN,
  APP_PROTOCOL_PRIVILEGES,
  appUrlForHtml,
  isTrustedPageUrl,
  resolveAppFile
} from '../../src/main/platform/app-protocol';
import { IpcRouter } from '../../src/main/ipc/router';
import { IPC_EVENT_CHANNELS } from '../../src/shared/ipc/event-channels';

/**
 * Regression tests for "Security baseline is weaker than described" (issue 55): the Content Security
 * Policy, the pages' own address, the IPC sender check, the fixed list of events and the file privilege
 * fuse.
 */

const root = path.join(__dirname, '..', '..');
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8');
const directive = (policy: string, name: string) =>
  policy
    .split(';')
    .map((d) => d.trim())
    .find((d) => d.startsWith(name + ' '))
    ?.slice(name.length + 1) ?? null;

describe('Content Security Policy', () => {
  it('allows scripts only from the app: no inline script, no eval', () => {
    const script = directive(APP_CONTENT_SECURITY_POLICY, 'script-src');
    expect(script).toBe("'self'");
    expect(APP_CONTENT_SECURITY_POLICY).not.toMatch(/unsafe-eval/);
  });

  it('allows pictures only from the app, data: and the vault, never http: or https:', () => {
    const img = directive(APP_CONTENT_SECURITY_POLICY, 'img-src')!;
    expect(img.split(' ').sort()).toEqual(["'self'", 'data:', 'wrriter-vault:'].sort());
    expect(APP_CONTENT_SECURITY_POLICY).not.toMatch(/https?:/);
  });

  it('closes plugins, base tag, forms, frames and being framed', () => {
    for (const name of ['object-src', 'base-uri', 'form-action', 'frame-src', 'frame-ancestors']) {
      expect(directive(APP_CONTENT_SECURITY_POLICY, name)).toBe("'none'");
    }
  });

  it('is the same policy in the meta tag of each page, except frame-ancestors, which a meta tag ignores', () => {
    expect(directive(APP_META_CONTENT_SECURITY_POLICY, 'frame-ancestors')).toBeNull();
    for (const html of ['src/renderer/windows/main/index.html', 'src/renderer/windows/capture/index.html']) {
      const meta = read(html).match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/)?.[1];
      expect(meta).toBe(APP_META_CONTENT_SECURITY_POLICY);
      for (const name of ['object-src', 'base-uri', 'form-action']) {
        expect(directive(meta!, name)).toBe("'none'");
      }
    }
  });

  it('has no inline script in either page, and the boot scripts it needs are files in the bundle', () => {
    for (const [html, boot] of [
      ['src/renderer/windows/main/index.html', 'boot-main.js'],
      ['src/renderer/windows/capture/index.html', 'boot-capture.js']
    ] as const) {
      const text = read(html);
      expect(text).not.toMatch(/<script>/);
      expect(text).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
      expect(text).toContain(`src="/${boot}"`);
      expect(fs.existsSync(path.join(root, 'src/renderer/public', boot))).toBe(true);
    }
  });

  it('is sent by the session and by the app protocol from the one constant', () => {
    expect(read('src/main/windows/window-factory.ts')).toContain('APP_CONTENT_SECURITY_POLICY');
    expect(read('src/main/windows/window-factory.ts')).not.toMatch(/unsafe-inline/);
    expect(read('src/main/platform/app-protocol.ts')).toContain("'Content-Security-Policy': APP_CONTENT_SECURITY_POLICY");
  });
});

describe('The windows are served from the app address, not file://', () => {
  it('turns the page file into a wrriter-app address, with the query', () => {
    const url = appUrlForHtml('C:\\app\\out\\renderer\\windows\\main\\index.html', { theme: 'dark', listWidth: '320' });
    expect(url).toBe(`${APP_PAGE_ORIGIN}/windows/main/index.html?theme=dark&listWidth=320`);
    // Never a file:// address, even for a page that is not in the bundle
    expect(appUrlForHtml('C:\\somewhere\\else\\index.html')).toBe(`${APP_PAGE_ORIGIN}/index.html`);
  });

  it('is a normal secure origin and nothing more', () => {
    expect(APP_PROTOCOL_PRIVILEGES.scheme).toBe('wrriter-app');
    expect(APP_PROTOCOL_PRIVILEGES.privileges).toEqual({ standard: true, secure: true, supportFetchAPI: true });
  });

  it('loads every window with loadURL and never with loadFile', () => {
    expect(read('src/main/windows/window-factory.ts')).not.toMatch(/\.loadFile\(/);
    expect(read('src/main/windows/window-factory.ts')).toMatch(/loadURL\(appUrlForHtml\(/);
  });

  it('serves only files inside the renderer bundle', () => {
    const bundle = path.resolve('C:/app/out/renderer');
    expect(resolveAppFile(bundle, '/windows/main/index.html')).toBe(path.join(bundle, 'windows', 'main', 'index.html'));
    expect(resolveAppFile(bundle, '/boot-main.js')).toBe(path.join(bundle, 'boot-main.js'));
    for (const bad of [
      '/../secret.txt',
      '/windows/../../secret.txt',
      '/%2e%2e/secret.txt',
      '/windows/%2e%2e/%2e%2e/secret.txt',
      '/..%2fsecret.txt',
      '/windows\\..\\..\\secret.txt',
      '/C:/Windows/win.ini',
      '/a%00b.js',
      '/'
    ]) {
      expect(resolveAppFile(bundle, bad), bad).toBeNull();
    }
  });

  it('switches the file privilege fuse off in the release build', () => {
    expect(read('electron-builder.yml')).toMatch(/^\s+grantFileProtocolExtraPrivileges: false$/m);
  });
});

describe('IPC sender check', () => {
  const router = new IpcRouter();
  const mainFrame = { url: `${APP_PAGE_ORIGIN}/windows/main/index.html?theme=dark` };
  const sender = (frame: unknown = mainFrame) => ({ mainFrame: frame }) as any;

  beforeEach(() => {
    fromWebContents.mockReset();
    fromWebContents.mockReturnValue({ isDestroyed: () => false });
  });

  it('accepts the top frame of a window showing a Wrriter page', () => {
    expect(router.validateSender(sender(), mainFrame as any).ok).toBe(true);
  });

  it('refuses a sender that is not a window, or a destroyed window', () => {
    fromWebContents.mockReturnValue(null);
    expect(router.validateSender(sender(), mainFrame as any).ok).toBe(false);
    fromWebContents.mockReturnValue({ isDestroyed: () => true });
    expect(router.validateSender(sender(), mainFrame as any).ok).toBe(false);
  });

  it('refuses a frame inside the window, and a message with no frame', () => {
    const child = { url: mainFrame.url };
    expect(router.validateSender(sender(), child as any).ok).toBe(false);
    expect(router.validateSender(sender(), null).ok).toBe(false);
    expect(router.validateSender(sender(), undefined).ok).toBe(false);
  });

  it('refuses a page that is not Wrriter: a web page, a local file, another app address', () => {
    for (const url of ['https://example.com/', 'file:///C:/Users/x/evil.html', 'wrriter-app://evil/index.html', 'about:blank', 'not a url']) {
      const frame = { url };
      expect(router.validateSender(sender(frame), frame as any).ok, url).toBe(false);
    }
  });

  it('trusts the development server address only when one is set', () => {
    expect(isTrustedPageUrl('http://localhost:5173/index.html')).toBe(false);
    expect(isTrustedPageUrl('http://localhost:5173/index.html', 'http://localhost:5173')).toBe(true);
    expect(isTrustedPageUrl('http://localhost:6000/index.html', 'http://localhost:5173')).toBe(false);
  });

  it('is given the frame of every request', () => {
    expect(read('src/main/ipc/router.ts')).toContain('this.validateSender(event.sender, event.senderFrame)');
  });
});

describe('Events outside the fixed request list', () => {
  const preload = read('src/preload/index.ts');
  const quoted = (text: string, re: RegExp) => [...text.matchAll(re)].map((m) => m[1]!);

  it('has the preload listen only through the one guarded function', () => {
    // ipcRenderer.on is called exactly once, inside listen(), with a variable
    expect(preload.match(/ipcRenderer\.on\(/g)).toHaveLength(1);
    expect(preload).toMatch(/ipcRenderer\.on\(channel, listener\)/);
    expect(preload).toMatch(/not on the fixed event list/);
  });

  it('only listens to channels on the fixed list', () => {
    const listened = quoted(preload, /\blisten\('([^']+)'/g);
    expect(listened.length).toBeGreaterThanOrEqual(10);
    for (const channel of listened) expect(IPC_EVENT_CHANNELS as readonly string[], channel).toContain(channel);
  });

  it('lists every channel the main process pushes, and no more', () => {
    const files = [
      'src/main/services/window-service.ts',
      'src/main/services/capture-service.ts'
    ];
    const sent = new Set<string>();
    for (const f of files) {
      const text = read(f);
      for (const c of quoted(text, /\.send\('([^']+)'/g)) sent.add(c);
      for (const c of quoted(text, /sendToAllWindows\('([^']+)'/g)) sent.add(c);
    }
    expect([...sent].sort()).toEqual([...IPC_EVENT_CHANNELS].sort());
  });

  it('keeps the fixed list small enough to be built into the sandboxed preload', () => {
    expect(read('src/shared/ipc/event-channels.ts')).not.toMatch(/^import /m);
  });

  it('imports no code into the sandboxed preload except the event list (it cannot load other files)', () => {
    const valueImports = [...preload.matchAll(/^import (?!type)[^;]*from '([^']+)';/gm)].map((m) => m[1]);
    expect(valueImports.sort()).toEqual(['../shared/ipc/event-channels', 'electron']);
  });
});

describe('Electron security checklist', () => {
  it('is written down with one answer per item', () => {
    const doc = read('docs/electron-security-checklist.md');
    expect(doc).toContain('Electron 42');
    for (let n = 1; n <= 20; n++) expect(doc, `item ${n}`).toMatch(new RegExp(`^\\|\\s*${n}\\s*\\|`, 'm'));
    expect(doc).not.toMatch(/\bTODO\b/);
  });
});
