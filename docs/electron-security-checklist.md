# Electron Security Checklist

Checked against **Electron 42.11.18** (the version pinned in `package.json`), item by item from Electron's own security checklist ("Security" in the Electron documentation). Checked on 10 Nov 2026 for audit issue 55.

Status: **Done** means the code does it and a test keeps it that way. **Accepted** means it is not done on purpose, with the reason. Nothing is left unanswered.

| # | Item | Status | How Wrriter does it | Kept by |
|---|---|---|---|---|
| 1 | Only load secure content | Done | The windows load from the app's own address `wrriter-app://app/`. Nothing is loaded from the web. `allowRunningInsecureContent` is off | `tests/main/security-baseline-regression.test.ts` (loadURL, no loadFile), e2e `security.e2e.ts` |
| 2 | Do not enable Node.js integration for remote content | Done | `nodeIntegration: false` in every window; no remote content is ever loaded | `window-factory.ts`, e2e `security.e2e.ts` |
| 3 | Enable context isolation | Done | `contextIsolation: true`. The page gets only what `contextBridge` exposes | `window-factory.ts` |
| 4 | Enable process sandboxing | Done | `sandbox: true` in every window. The preload builds into one file with no other code to load | `window-factory.ts`, regression test (the preload imports no code but the event list) |
| 5 | Handle session permission requests from remote content | Done | Every permission request, permission check and device request is denied | `configureSessionSecurity` in `window-factory.ts` |
| 6 | Do not disable `webSecurity` | Done | `webSecurity: true` | `window-factory.ts` |
| 7 | Define a Content Security Policy | Done | One policy (`APP_CONTENT_SECURITY_POLICY`): scripts only from the app (no inline script, no eval), pictures only from the app, `data:` and the vault (no `http:` or `https:`), `object-src`, `base-uri`, `form-action`, `frame-src` and `frame-ancestors` all `'none'`. Sent as a response header by the app protocol on every page and file, and again in each page's `<meta>` tag (which cannot carry `frame-ancestors`) | Regression test (policy text, both pages, no inline script), e2e `security.e2e.ts` (the page refuses an inline script and a web picture) |
| 8 | Do not enable `allowRunningInsecureContent` | Done | Set to `false` | `window-factory.ts` |
| 9 | Do not enable experimental features | Done | `experimentalFeatures` is not set anywhere | search of `src/` |
| 10 | Do not use `enableBlinkFeatures` | Done | Not used anywhere | search of `src/` |
| 11 | `<webview>`: do not use `allowpopups` | Done | There is no `<webview>`: `webviewTag: false` | `window-factory.ts` |
| 12 | `<webview>`: verify options and params | Done | `will-attach-webview` is cancelled, so none can be attached | `window-factory.ts` |
| 13 | Disable or limit navigation | Done | `will-navigate` and `will-redirect` are cancelled; a web link in a note opens in the default browser and an email link in the mail app; frames cannot navigate (`will-frame-navigate`) | `window-factory.ts` |
| 14 | Disable or limit creation of new windows | Done | `setWindowOpenHandler` always denies; only `http:`, `https:` and `mailto:` links are handed to Windows | `window-factory.ts` |
| 15 | Do not use `shell.openExternal` with untrusted content | Done | `shell.openExternal` is called in one place, for a parsed `http:`, `https:` or `mailto:` address only. A mail link keeps its address, subject, body, cc and bcc; anything else in it (such as `attach=`) is dropped. `mailto:` was added on 20 Dec 2026 | `window-factory.ts`, `external-url.ts` and its test |
| 16 | Use a current version of Electron | Done | Electron 42.11.18, pinned. Updates are manual (ADR-W07), so the version is reviewed at each release | `package.json`, `DEPENDENCIES.md` |
| 17 | Validate the sender of all IPC messages | Done | Every request must come from a known window, from its top frame (not a frame inside it) and from a page of Wrriter itself (`wrriter-app://app/`). Anything else is refused. Arguments are then validated per channel | Regression test (`validateSender`: other window, child frame, no frame, web page, local file, other app address) |
| 18 | Avoid the `file://` protocol, prefer custom protocols | Done | Windows are served from `wrriter-app://`, vault files from `wrriter-vault://`. The app protocol serves only files inside the renderer bundle (traversal, encoded traversal, drive letters and backslashes are refused) | Regression test (`resolveAppFile`, `appUrlForHtml`) |
| 19 | Check which fuses you can change | Done | `runAsNode`, node options, node inspect arguments off; cookie encryption, asar integrity and `onlyLoadAppFromAsar` on; `grantFileProtocolExtraPrivileges` off (the windows no longer use `file://`); `loadBrowserProcessSpecificV8Snapshot` off (the default). `wasmTrapHandlers` left on (decided 3 Dec 2026): it is how WebAssembly memory stays checked quickly, not an extra power, and the windows cannot compile WebAssembly (`script-src 'self'`). Read back from the built app after every installer build | `electron-builder.yml`, `scripts/check-fuses.mjs`, regression tests |
| 20 | Do not expose Electron APIs to untrusted web content | Done | The preload exposes one object, `window.wrriter`, with fixed request functions. It does not expose `ipcRenderer`. It listens to the main process only for the channels in `IPC_EVENT_CHANNELS`, through one guarded function | Regression test (one `ipcRenderer.on`, every channel on the fixed list, list equals what the main process sends) |

## Accepted exceptions

- **`style-src 'unsafe-inline'`.** The pages carry a small `<style>` block and the editor and the lists set styles on elements. Style cannot run code, and a nonce or hash cannot cover styles that the editor creates while it runs. Scripts, which can run code, have no such exception. Review when the editor's styling no longer needs it.
- **`frame-ancestors` only as a header.** A `<meta>` tag ignores it. The header from the app protocol carries it, and the windows do not allow frames at all (`frame-src 'none'`, `will-frame-navigate`).
- **Web pictures in notes are blocked** (ADR-W07: no network call except the explicit image download). A note with `![](https://...)` shows a broken picture until the picture is saved into the vault by drag and drop.

## When this is checked again

At each release, with the Electron version at that time (`PERFORMANCE.md` speed report step, M5 release task: "The Electron security checklist checked against the Electron version in use").
