import { protocol, net, type CustomScheme } from 'electron';
import { pathToFileURL } from 'url';
import * as path from 'path';
import * as fs from 'fs';

/**
 * The windows of Wrriter are served from their own address, wrriter-app://app/..., not from file://.
 * (Electron security checklist, "Avoid usage of the file:// protocol"; ADR-W10.) That is what lets the
 * release build switch the GrantFileProtocolExtraPrivileges fuse off, and it lets the Content Security
 * Policy go out as a real response header on every page, which a meta tag cannot do for frame-ancestors.
 */
export const APP_PROTOCOL_SCHEME = 'wrriter-app';
export const APP_PROTOCOL_HOST = 'app';
export const APP_PAGE_ORIGIN = `${APP_PROTOCOL_SCHEME}://${APP_PROTOCOL_HOST}`;

/** Privileges of the scheme: a normal, secure web origin (module scripts and fetch work), nothing more */
export const APP_PROTOCOL_PRIVILEGES: CustomScheme = {
  scheme: APP_PROTOCOL_SCHEME,
  privileges: {
    standard: true,
    secure: true,
    supportFetchAPI: true
  }
};

/**
 * The Content Security Policy of every window.
 * - Scripts only from the app bundle: no inline script, no eval, no remote script.
 * - Pictures only from the app, data: (pasted pictures) and the vault. No http: or https:, so opening a
 *   note never contacts a web server (ADR-W07).
 * - Styles keep 'unsafe-inline' (the pages carry a small <style> block and the editor sets styles);
 *   that is recorded as an accepted exception in docs/electron-security-checklist.md.
 */
const CSP_DIRECTIVES: ReadonlyArray<readonly [string, string]> = [
  ['default-src', "'self'"],
  ['script-src', "'self'"],
  ['style-src', "'self' 'unsafe-inline'"],
  ['img-src', "'self' data: wrriter-vault:"],
  ['font-src', "'self'"],
  ['connect-src', "'self'"],
  ['object-src', "'none'"],
  ['base-uri', "'none'"],
  ['form-action', "'none'"],
  ['frame-src', "'none'"],
  ['frame-ancestors', "'none'"]
];

/** Directives a <meta> tag ignores (the browser reports an error if they are there) */
const META_IGNORED = new Set(['frame-ancestors']);

const toPolicy = (directives: ReadonlyArray<readonly [string, string]>) =>
  directives.map(([name, value]) => `${name} ${value}`).join('; ') + ';';

/** The policy sent as a response header by the app protocol (and the session) */
export const APP_CONTENT_SECURITY_POLICY = toPolicy(CSP_DIRECTIVES);

/** The same policy for the <meta http-equiv> tag in each page: a second layer if a header were missing */
export const APP_META_CONTENT_SECURITY_POLICY = toPolicy(CSP_DIRECTIVES.filter(([name]) => !META_IGNORED.has(name)));

/** Headers added to every page and file the app protocol serves */
export const APP_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': APP_CONTENT_SECURITY_POLICY,
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer'
};

/**
 * The address a window page is loaded from. `htmlPath` is the file in the renderer bundle
 * (out/renderer/windows/main/index.html); the part after the `renderer` folder becomes the path.
 */
export function appUrlForHtml(htmlPath: string, query?: Record<string, string>): string {
  const normalized = htmlPath.replace(/\\/g, '/');
  const marker = '/renderer/';
  const at = normalized.lastIndexOf(marker);
  // A page outside the bundle (a test fixture) still gets an app address, by its file name: the address
  // can only ever name a file inside the bundle, so nothing outside it is reachable
  const pagePath = at >= 0 ? normalized.slice(at + marker.length) : normalized.slice(normalized.lastIndexOf('/') + 1);
  const url = new URL(`${APP_PAGE_ORIGIN}/${pagePath}`);
  for (const [key, value] of Object.entries(query ?? {})) {
    url.searchParams.set(key, value);
  }
  return url.toString();
}

/**
 * Maps the path of a request to a file inside the renderer bundle, or null when the path is not
 * inside it (traversal, encoded traversal, drive letters, backslashes, null bytes).
 */
export function resolveAppFile(rendererRoot: string, requestPath: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(requestPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0') || decoded.includes('\\') || /^\/*[a-zA-Z]:/.test(decoded)) return null;
  const relative = decoded.replace(/^\/+/, '');
  if (relative === '' || relative.split('/').some((part) => part === '..')) return null;

  const root = path.resolve(rendererRoot);
  const resolved = path.resolve(root, relative);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) return null;
  return resolved;
}

/** Serves the renderer bundle (pages, scripts, styles, fonts) at wrriter-app://app/ with the security headers */
export function setupAppProtocolHandler(rendererRoot: string): void {
  protocol.handle(APP_PROTOCOL_SCHEME, async (request) => {
    try {
      const url = new URL(request.url);
      if (url.host !== APP_PROTOCOL_HOST) {
        return new Response('Not found', { status: 404 });
      }
      const file = resolveAppFile(rendererRoot, url.pathname);
      if (!file) {
        return new Response('Access Denied', { status: 403 });
      }
      const stat = await fs.promises.stat(file).catch(() => null);
      if (!stat || !stat.isFile()) {
        return new Response('Not found', { status: 404 });
      }
      const fileResponse = await net.fetch(pathToFileURL(file).toString());
      const headers = new Headers(fileResponse.headers);
      for (const [name, value] of Object.entries(APP_RESPONSE_HEADERS)) headers.set(name, value);
      return new Response(fileResponse.body, { status: fileResponse.status, headers });
    } catch {
      return new Response('Internal error', { status: 500 });
    }
  });
}

/**
 * True when a page address is one of Wrriter's own windows: the app origin, or the development server
 * address when one is set. Anything else (a file, a web page, a frame from elsewhere) is not trusted.
 */
export function isTrustedPageUrl(pageUrl: string, devServerUrl: string | undefined = process.env['ELECTRON_RENDERER_URL']): boolean {
  let parsed: URL;
  try {
    parsed = new URL(pageUrl);
  } catch {
    return false;
  }
  if (parsed.protocol === `${APP_PROTOCOL_SCHEME}:` && parsed.host === APP_PROTOCOL_HOST) return true;
  if (devServerUrl) {
    try {
      return parsed.origin === new URL(devServerUrl).origin;
    } catch {
      return false;
    }
  }
  return false;
}
