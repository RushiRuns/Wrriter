# Real browser drags

What a real browser puts in the drag when text, a link or a picture is dragged out of a web page.
Recorded by `npm run capture:drags` (`scripts/capture-browser-drags.mjs`): a local page is opened in the
browser, the text, the link and the picture are dragged with the real mouse onto a drop zone, and every type the
browser put in the drag is written down.

| File | Browser | Version when recorded |
|---|---|---|
| `chrome.json` | Google Chrome (installed) | 157.0.8103.50 |
| `edge.json` | Microsoft Edge (installed) | 157.0.4341.42 |

**Firefox is not recorded.** It was not installed and the download for it was not approved (10 Nov 2026), so
Firefox's shapes (for example `text/x-moz-url` for a link) are covered only by the hand-written cases in
`tests/shared/drag-drop.test.ts`. To record it: install Playwright's Firefox (`npx playwright install firefox`),
add `{ name: 'firefox', ... }` to the script (it uses `firefox.launch` instead of `chromium.launch`), run
`npm run capture:drags` and add `firefox` to the lists in `tests/shared/browser-drag-fixtures.test.ts` and
`tests/e2e/drops.e2e.ts`.

The tests that use these files: `tests/shared/browser-drag-fixtures.test.ts` (the parsers) and
`tests/e2e/drops.e2e.ts` (the real Wrriter window). Record again when a browser is updated and look at the diff:
a change in what a browser sends shows up there first.
