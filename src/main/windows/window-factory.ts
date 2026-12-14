import { MIN_WINDOW_SIZE } from '../../shared/domain/layout';
import { BrowserWindow, type BrowserWindowConstructorOptions, session, shell } from 'electron';
import { join } from 'path';

export interface WindowFactoryOptions {
  width?: number;
  height?: number;
  minWidth?: number;
  minHeight?: number;
  x?: number;
  y?: number;
  backgroundColor?: string;
  query?: Record<string, string>;
  htmlPath: string;
  /** Show the window when its first frame is ready (default). False keeps it hidden until the caller shows it. */
  showOnReady?: boolean;
}

import { applyEnglishSpellChecker } from '../platform/spellcheck';
import { APP_CONTENT_SECURITY_POLICY, appUrlForHtml } from '../platform/app-protocol';

let sessionSecurityConfigured = false;

/**
 * Configures global session-level security policies (CSP headers, permission denial, device access).
 */
export function configureSessionSecurity(): void {
  if (sessionSecurityConfigured) return;
  sessionSecurityConfigured = true;

  const defaultSession = session.defaultSession;

  // The spell checker is English, not whatever language the operating system uses
  applyEnglishSpellChecker(defaultSession);

  // 1. Deny every permission request (camera, microphone, geolocation, notifications, etc.)
  defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false);
  });
  defaultSession.setPermissionCheckHandler(() => false);
  defaultSession.setDevicePermissionHandler(() => false);

  // 2. Strict Content Security Policy header on every response (the app protocol sends it too, on its own)
  defaultSession.webRequest.onHeadersReceived((details, callback) => {
    // A response that already carries a policy (the app protocol sets it) is left as it is
    const hasPolicy = Object.keys(details.responseHeaders ?? {}).some((name) => name.toLowerCase() === 'content-security-policy');
    if (hasPolicy) {
      callback({});
      return;
    }
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [APP_CONTENT_SECURITY_POLICY]
      }
    });
  });
}

/**
 * Creates an Electron window adhering strictly to the security baseline defined in ARCHITECTURE.md:
 * - Context isolation on
 * - Node integration off
 * - Sandbox on
 * - Strict CSP
 * - Navigation and new windows denied
 * - Every permission request denied
 * - Frameless window shell with zero white flash on show
 */
export function createSecureWindow(options: WindowFactoryOptions): BrowserWindow {
  configureSessionSecurity();

  const windowOptions: BrowserWindowConstructorOptions = {
    width: options.width ?? 1200,
    height: options.height ?? 800,
    minWidth: options.minWidth ?? MIN_WINDOW_SIZE.width,
    minHeight: options.minHeight ?? MIN_WINDOW_SIZE.height,
    ...(options.x !== undefined ? { x: options.x } : {}),
    ...(options.y !== undefined ? { y: options.y } : {}),
    frame: false,
    backgroundColor: options.backgroundColor ?? '#18181A',
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false
    }
  };

  const window = new BrowserWindow(windowOptions);

  // Deny new in-app windows and navigation; delegate external http(s) links to default browser
  window.webContents.setWindowOpenHandler((details) => {
    try {
      const parsed = new URL(details.url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        void shell.openExternal(details.url);
      }
    } catch {
      // Ignore invalid URL
    }
    return { action: 'deny' };
  });
  window.webContents.on('will-navigate', (event, navigationUrl) => {
    event.preventDefault();
    try {
      const parsed = new URL(navigationUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        void shell.openExternal(navigationUrl);
      }
    } catch {
      // Ignore invalid URL
    }
  });
  window.webContents.on('will-redirect', (event) => {
    event.preventDefault();
  });
  // No <webview>, no frames: the windows never embed another page
  window.webContents.on('will-attach-webview', (event) => {
    event.preventDefault();
  });
  window.webContents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame) event.preventDefault();
  });

  // Load target file or dev URL
  if (process.env['ELECTRON_RENDERER_URL']) {
    const devUrl = new URL(process.env['ELECTRON_RENDERER_URL']);
    if (options.query) {
      for (const [k, v] of Object.entries(options.query)) {
        devUrl.searchParams.set(k, v);
      }
    }
    void window.loadURL(devUrl.toString());
  } else {
    // From the app address, never file://
    void window.loadURL(appUrlForHtml(options.htmlPath, options.query));
  }

  // Prevent white flash: show only when first frame is ready. A window kept hidden on purpose
  // (a quick capture window prepared in advance) is shown later by whoever owns it.
  if (options.showOnReady !== false) {
    window.once('ready-to-show', () => {
      window.show();
    });
  }

  return window;
}

