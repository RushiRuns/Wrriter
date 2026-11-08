# Wrriter V1: what is really built

Every ticked line in `claude/Wrriter_V1_Phases_and_Tasks.md` was checked against the code in `C:\Dev\Wrriter`, on the working tree as of 8 Nov 2026.

## Verdict

The app is large and much of it works: all 733 tests in 109 files pass, and about 120 checklist lines held up under code review. But the checklist says everything is done, and that is not true. This report has 128 entries (some cover several checklist lines) that are partial, missing, hollow or built wrongly, and 29 of them are high severity.

Three problems matter most. The editor does not keep untouched notes byte for byte, and the round-trip check that is supposed to catch this never runs the editor. The "measured" results and "reports to Krishna" mostly do not exist as evidence. And several features have a working back end that no screen shows.

How this was checked: six reviewers each read a slice of the checklist against the source, and I ran the full test suite. The app itself was not launched, so items marked "verify live" are code readings, not observed behaviour.

## Counts

| Milestone | Wrong | Hollow | Partial | Missing | Total |
|---|---|---|---|---|---|
| Setup and M1: Vaults and files | 6 | 10 | 17 | 1 | 34 |
| M2: Editor and window | 6 | 8 | 22 | 2 | 38 |
| M3: Index and search | 4 | 4 | 11 | 0 | 19 |
| M4: Capture and files | 5 | 3 | 14 | 0 | 22 |
| M5: Finish and release | 1 | 7 | 5 | 2 | 15 |
| **All** | **22** | **32** | **69** | **5** | **128** |

## The problems that matter most

1. Editor rewrites notes it should not touch (M2, L222, L223). The editor turns the whole note into markdown with its own converter, then diffs it. Code blocks gain a stray closing fence, table alignment is lost, bullets change from `*` to `-`, and callout types are lowercased. Four of 21 sample notes fail when pushed through the real path. The build's round-trip check only tests the splitter, so it never fails.
2. Switching vaults may not reach the main process (M1, L170 to L176; verify live). In production nothing calls `handleActiveVaultChanged`. After first-run or a vault switch, list, save and delete may still point at no vault or the old one.
3. Note list stops at 100 notes (M1 and M3, L189, L352). With the index ready, the list query defaults to 100 rows and nothing asks for more. Sorting, pinning and the "all notes" count are wrong for larger folders.
4. Edits to a note with broken frontmatter are silently dropped (M3, L359). The notice appears and the file stays untouched, but save returns "ok" without writing, so typed text is lost.
5. Bulk jobs are not what the plan describes (M1 and M3, L149, L388). There is no job worker, so jobs run in the main process. The "random-stop" tests never kill anything and use a one-at-a-time stub. The real runner can skip up to about 5 files when resumed after a crash.
6. Plain click opens a new tab every time (M2, L297, L299, L301). The spec says a click replaces the current tab. After restart only the active tab returns, and forward navigation breaks.
7. Progress and notices go nowhere (M1, M3; L150, L351, L386). Indexing progress, link-update progress and "job finished" notices are produced, but no screen subscribes to them.
8. Measurements and reports are mostly missing (M1 to M5). No milestone report exists. No Windows 10 machine was used. The benchmark covers six micro-tests, not the budget. The numbers in PERFORMANCE.md match neither results file. The 8-hour run is a unit test over a capped array. No release tag exists, and the package version is 0.1.0.
9. Version 2 code was built early (M4). `attachment-crypto.ts` (AES-256-GCM) is wired into the vault protocol and image downloader. The plan forbids V2 features before M5 is done.

## Ledger by category

Each entry shows the checklist line numbers ("L"), the severity, what is wrong, and where to look. Entries are grouped by category, then by milestone.

### Implemented but not properly (built wrongly) (22)

#### Setup and M1: Vaults and files

- **Vault open and switching reach the main process** (L170-176, 203; High)
  VaultService is built without onActiveVaultChanged, so WindowService.activeVault is only set at window creation. After first-run Open or a switch, note list, save and delete may still use the old vault. The old watcher and index worker are not switched either. Verify live.
  Where: `main/index.ts ~53; window-service.ts:79-86,694`
- **Note list paging and the 100-row cap** (L189; High)
  note.list has no paging arguments and the index query defaults to 100. A folder with more than 100 notes appears truncated. The renderer also calls note.list({}) just to count notes.
  Where: `note-service.ts:218-232; db.ts:786; contracts.ts:142`
- **JobRunner in a job worker** (L149; High)
  No job worker exists, so JobRunner runs in the main process, with sync existsSync calls. Progress is one completed count while 6 files run out of order, so a resume can skip about 5 unfinished files. A lock that persists after one retry is silently counted as done.
  Where: `workers/jobs/index.ts ("placeholder"); job-runner.ts:28-80; job-service.ts:3`
- **Folder tree loads children only on expand** (L185; Medium)
  Only rendering is lazy. listFolders reads every directory in the vault recursively, and it is called every 2.5 seconds.
  Where: `folder-service.ts:35-95; MainWindow.tsx:535-545`
- **Tiles: sliding highlight, Archive and Trash** (L184; Medium)
  Six hand-copied buttons, not a list in code. The highlight fades per tile at 100 ms and does not slide at Base. Archive and Trash tiles are drawn and do nothing, though the decision they wait on is still open.
  Where: `MainWindow.tsx:1717-1790; components.css:308-340`
- **16 px window corners** (L180, L120; Medium)
  The radius is on an inner div of an opaque window, so no rounded corners show on any Windows version. The ADR asserts the expected behaviour but nothing was tested.
  Where: `WindowShell.tsx:100-110`

#### M2: Editor and window

- **Editor saves only the blocks you edited** (L222, L256; High)
  The editor serialises the whole note with its own converter and planSave diffs the result. Untouched blocks change: extra closing fence after code blocks (a second save then swallows the rest of the note), table alignment lost, runs of blank lines collapse, * and + bullets become -, tab indents become spaces, custom task states split lists, [!NOTE] becomes [!note], and |center is dropped from images.
  Where: `EditorHost.tsx:425-447; markdown-converter.ts:211,236,379,522-718`
- **Click opens in current tab; Ctrl+click opens new tab** (L297, L296; High)
  A plain click never replaces the current tab. Every clicked note becomes a tab, so "one tab per open note" turns into a tab for every note ever clicked.
  Where: `EditorHost.tsx:1180-1275; MainWindow.tsx:898-926`
- **Callouts** (L266; Medium)
  The icon is an empty span, so no icon draws and the type dropdown has no target. Only info, tip, warn and danger are coloured, so "warning" and most types render grey. Folding writes a "-" marker to disk. Nested callouts flatten. Type is lowercased.
  Where: `callout.ts:83; components.css:1170-1173; block-drag.ts:281; converter:236,759`
- **Replace never edits wikilinks** (L247; Medium)
  Protection looks for literal [[...]] text. In the real editor a wikilink is a mark with no brackets in its text, so a match inside it is not protected or counted as skipped, and Replace all rewrites the link text. The test uses fake literal brackets.
  Where: `find-replace-core.ts:50-98; links.ts:3`
- **Bold, italic, strike, code** (L260; Medium)
  Regex parser without nesting. "**b *i* b**" marks the wrong spans, "***both***" shows literal asterisks, and "_it_" is plain. Bytes survive but the display is wrong.
  Where: `markdown-converter.ts:22-122`
- **Back and forward per tab** (L301; Medium)
  History is keyed by the current note path. After Back, the stack is stored under the wrong key, so Forward is dimmed and a second Back fails. Not persisted. The three tests re-implement the logic on plain objects.
  Where: `MainWindow.tsx:845-919`

#### M3: Index and search

- **Broken frontmatter note: edits are dropped** (L359; High)
  The notice shows and the file is untouched, but save returns ok without writing. Every body edit in such a note is silently lost.
  Where: `EditorHost.tsx:416-418, 1233`
- **Note list reads from the index** (L352; High)
  Capped at 100 rows. The "all notes" count reads the capped list. When the index returns zero rows the code falls back to a full disk scan that ignores the tag filter.
  Where: `db.ts ~700; note-service.ts:221-300; MainWindow.tsx:268-272`
- **Choosing a tag lists exactly its notes** (L368; Medium)
  Matches the exact tag only, not children. A parent tag shown in the tree returns 0 rows, then the disk fallback lists every note.
  Where: `db.ts stmtListNotesBy*Tag; note-service.ts:221-300`
- **Wikilink suggest, resolution and missing-link styling** (L374, L375, L399; Medium)
  All use the currently visible note list (one folder, at most 100 rows), not the index. A link to a note in another folder shows as missing, and clicking it creates a duplicate.
  Where: `EditorHost.tsx:2127,2316; MainWindow.tsx:967-1020; WikilinkSuggest.tsx:71`

#### M4: Capture and files

- **While idle in the tray nothing runs** (L428; High)
  The watcher is a local variable, so pauseForTrayIdle has nothing to stop in production, and every tray reopen starts another watcher. The test passes only because it calls a function production never calls.
  Where: `window-service.ts:735-815; main/index.ts:53-55`
- **Attachments never deleted with a note** (L445; Medium)
  Deleting a note or folder sends unreferenced attachment images to the Recycle Bin. The spec says never.
  Where: `note-service.ts:80-100; folder-service.ts:223`
- **Drop on list or folder: other files become a note** (L454, L466; Medium)
  Drops go to ImportService, which copies non-.md files loose. The "becomes a note" code is a dead fallback. The two checklist lines describe different behaviour.
  Where: `MainWindow.tsx:1632-1650; attachment-service.ts:336-445`
- **Drag a note out to File Explorer** (L460; Medium)
  startDrag is real, but only fires with Shift, Ctrl or Alt held. It drags the original vault file, not a copy, so Explorer may move it out of the vault. NoteRow keeps 7 debug console.log calls.
  Where: `NoteRow.tsx:41-77; window-service.ts:464-510`
- **Version 2 encryption built before M5** (Scope rule; Medium)
  AES-256-GCM attachment encryption (V2 section 4) is wired into the vault protocol and image downloader, with its own tests. Dormant in production, but it reads 36 header bytes on every file request and breaks the "no V2 before M5" rule.
  Where: `services/attachment-crypto.ts; vault-protocol.ts:93-125; image-downloader.ts:202-240`

#### M5: Finish and release

- **PERFORMANCE.md pre-ship checklist all ticked** (L507; High)
  All 15 boxes and "all checks passed for Version 1.0.0" are ticked, contradicted by the missing data above. The same file still says "none has been measured". The installer is listed as 78.2 MB but is 108.1 MB.
  Where: `PERFORMANCE.md ~236-252`

### Implemented but hollow or fake (32)

#### Setup and M1: Vaults and files

- **SafeWriter kill test, 100 times** (L146, L205; High)
  The test never calls SafeWriter.write and kills nothing. It hand-writes a temp file, re-reads the untouched original and deletes it, 100 times.
  Where: `tests/main/safe-writer.test.ts:77-110`
- **Scripted benchmarks against the packaged app** (L125, L199; High)
  Times fs.readFileSync, String.replaceAll, a 500-row LIKE query in memory, and a stat walk. The only packaged metric is start-to-quit with the window skipped, 3 runs instead of 20. Index, note open, rename, move, import, memory and typing are not measured.
  Where: `tests/bench/benchmark-suite.mjs:55-170`
- **Day-one and window checks "reported to Krishna"; Windows 10 and 11** (L119, L198, L120, L63; High)
  No report exists. No Windows 10 machine was arranged, yet L120, L137 and L198 say both were tested. The window "check" is an ADR statement, not a run.
  Where: `repo-wide; checklist L63 unticked`
- **JobService notices** (L150; Medium)
  "Finished at next start, with a notice" is dispatched to no listener, so the user never sees it.
  Where: `job-service.ts:37-60; no onNotice subscriber in src`
- **Build checks: tokens, motion, contrast, dash** (L135, L200; Medium)
  Token check skips both CSS files and never scans .tsx. Motion check flags only a literal value over 300 ms. Contrast uses a hard-coded table, not tokens.css, and applies 3:1 to text on accent (white on sky 3.20, on mint 3.06) instead of 4.5:1.
  Where: `scripts/check-tokens.mjs:36; check-motion.mjs:13-70; check-contrast.mjs:46-74`
- **Reduced motion and slow-motion switch** (L136, L137; Medium)
  useReducedMotion is never used. The app writes data-motion="reduced" but CSS reads data-reduced-motion. setSlowMotion is never called. flipGlide ignores reduced motion. Only the OS media query affects CSS.
  Where: `motion/index.ts:50-100; tokens.css:439-452; SettingsWindow.tsx:109`
- **Lint and layer checks** (L112; Medium)
  ESLint and dependency-cruiser are configured but no script runs them, so no-floating-promises never runs. The stand-in regex omits existsSync, and there are about 62 existsSync calls in main and workers.
  Where: `eslint.config.mjs; package.json; scripts/check-rules.mjs:122,170`
- **Every check runs on the packaged app** (L108; Medium)
  npm test is vitest on source. Benchmarks run in bare electron. The packaged exe is touched only for the launch timing.
  Where: `package.json check/test; benchmark-suite.mjs:174-190`
- **50,000-note scroll and folder expand check** (L206; Medium)
  No scroll or expand harness exists. The full-tree scan and the 100-row cap mean it was never exercised at 50k.
  Where: `none`
- **Development component gallery** (L140; Low)
  Imports only icons and CSS and renders static hand-written markup, not the real components. Reachable in production with ?gallery=true.
  Where: `gallery/Gallery.tsx:1-4`

#### M2: Editor and window

- **Round-trip check on every build** (L223; High)
  Gate 1 compares planSave(raw, raw), which cannot fail. Gate 2 splices the splitter's own strings. No editor, schema or converter is involved. Through the real converter, 4 of 21 samples fail (03, 10, 11, 17), and the build still passes. It also does not run in build:win.
  Where: `tests/samples/round-trip.test.ts:30-125`
- **Images: corner resize, alignment, selected ring** (L269; High)
  The handles, ring and alignment bar exist only as CSS. No code creates the corner handles or sets the "on" class, so resize and alignment are unreachable. |center is never written. Double-click to natural size works. The test is named for |center but asserts it is dropped.
  Where: `image.ts:104-175; components.css:1539-1580; markdown-converter.ts:675-686`
- **Every slash and toolbar item is a palette command** (L292; High)
  The editor listens for events like wrriter:insert-heading, but nothing registers them in the command registry. The palette cannot run Insert heading, Bold, Table or Turn into. The test only checks that strings exist in an array.
  Where: `EditorHost.tsx:1898-2002; MainWindow.tsx:1564; menus-slash-toolbar.test.ts:67-78`
- **Settings: Motion option** (L310; High)
  Choosing Reduced writes data-motion but nothing reads it. "Full" cannot override the OS. The note-margin slider saves only on mouse release, so keyboard changes are never saved. Settings is an in-page modal, not a separate window.
  Where: `SettingsWindow.tsx:105-112; tokens.css:439-470; typing-touches.ts:132,208`
- **Weekly plan matches the screenshots** (L271; Medium)
  The "survives planSave" test is planSave(text, text). No screenshot comparison exists anywhere in the repo.
  Where: `note-column-elements.test.ts:292-330`
- **Typing touches** (L318; Medium)
  Selection fade exists only as CSS and nothing applies it. Nothing tells Krishna if the new-letter fade is cut. In a 1 MB note the new-letter fade is off automatically, so "all animations on" is not what is measured.
  Where: `typing-touches.ts:100-262; components.css:2911`
- **Twelve tabs; key press to letter in a 1 MB note** (L331, L332; Medium)
  The tab test builds a Map of editor states and never touches the tab strip. The typing test times state.apply on a toy schema, with no DOM and no paint. No trace exists.
  Where: `tabs-navigation-palette.test.ts:253; typing-touches.test.ts:322`
- **Done-when lines with no evidence** (L324-326, L329, L330, L333; Medium)
  Force-quit, "open and close leaves mtime unchanged", "# makes a heading" and "UI hand-off sections 4 to 8" have no test through the app. No screenshot comparison exists, though mockup images sit in the repo unused.
  Where: `safe-writer.test.ts:84; round-trip.test.ts`

#### M3: Index and search

- **Random-stop tests, 100 times each** (L388, L409, L389; High)
  The counts are real (5,000 files, 100 runs) but nothing is killed or resumed. The "interruption" applies a planning function to the first N strings in an in-memory Map and resumes with a one-at-a-time stub, with no disk, SafeWriter or parallelism. The "outside rename" test exercises no Wrriter code.
  Where: `tests/main/jobs-random-stop.test.ts:15-130`
- **Indexing progress on screen** (L351; Medium)
  The worker emits progress and the client stores it, but nothing forwards it to a window. No "Indexing" string exists in the renderer.
  Where: `indexer.ts:368-380; index-client.ts:44`
- **Link-update job progress on screen** (L386; Medium)
  onNotice has no subscribers, so the messages go nowhere. Not thousands-formatted.
  Where: `job-service.ts:37-60,98`
- **Done-when at 50,000 notes** (L404, L406, L410, L411; Medium)
  The numbers cite 50,000 and 500 but the tests use 2,000 notes, 20 files, or a raw SQL query for backlinks. "Second launch reads nothing" re-implements the comparison inline. No 50k indexing test exists.
  Where: `m3-verification.test.ts:37-404`

#### M4: Capture and files

- **Capture approaches built, measured and a report** (L437, L475; High)
  Nothing calls setCaptureMode, so the "ready window" mode is unreachable and would not be hidden. The report is a template string that is never written. The numbers (+120 ms, 18 MB saved, 35 ms) are hard-coded constants. No report exists and no choice is recorded.
  Where: `capture-service.ts:81-152; capture-benchmark.test.ts:131-181`
- **Index worker idle shutdown** (L429; Medium)
  The option is never passed in and has no setting, so it is always off. The "measurement" is the test process heap with a mock index client.
  Where: `app-lifecycle.ts:19,58,272; tray-idle-measurement.test.ts:128-183`
- **Explorer drop onto a note: progress and cancel** (L453; Medium)
  The progress bar is a timer adding 5% every 150 ms. The copy is one readFile with no byte progress. Cancel only skips the insert, so the file is still copied and left orphaned. Over 2 GB the read fails. No placeholder for non-image files.
  Where: `drop-handler.ts (progressTimer); attachment-service.ts:265-282`

#### M5: Finish and release

- **Clean Windows 10 and 11 install, no admin, no Inter** (L494, L519, L513; High)
  No install log, screenshot or test for any clean machine. Only the Windows 11 dev laptop is on record.
  Where: `checklist L63 unticked`
- **Speed report: every budget row pass or miss** (L500, L517; High)
  Six micro-metrics only. No run on a packaged install and no cold, warm or Defender data. Cold 1.18 s and first-after-install 1.45 s appear only in the changelog. No slow-disk run. No measurement for: usable window, quick capture, key to letter, frame rate, open from list, tab switch, 50k first page, first index, rename and move jobs, tray memory, 600 MB cap, open from tray.
  Where: `tests/bench/results.json; PERFORMANCE.md`
- **8-hour memory run** (L501; High)
  No script, log or result. The "run" pushes 2,000 strings onto an array capped at 100. "About 210 MB stabilised" has no source.
  Where: `tests/main/m5-verification.test.ts:34-46`
- **Reports, "Krishna said go", DONE.md, "only notes app"** (L514, L515, L520; High)
  M1 to M4 report lines are unticked in the same file and no report exists. DONE.md has zero ticks. The line claiming every Done-when check passes has no walk-through record. Daily use cannot be shown from code.
  Where: `checklist L209, 334, 412, 479; DONE.md`
- **Motion polish pass, dropped frames** (L502; Medium)
  No trace, frame report or record of a session. "0 dropped frames" is prose.
  Where: `CHANGELOG_INTERNAL.md:15`
- **Works with the network unplugged** (L503; Medium)
  Only a static check that no network imports exist outside the image downloader. No offline run.
  Where: `m5-verification.test.ts:51-80`
- **Dependency audit clean** (L506; Medium)
  No npm audit output anywhere. Licence column still reads "to verify". Playwright and Stylelint are promised and absent.
  Where: `package-lock.json; DEPENDENCIES.md`

### Partially implemented (69)

#### Setup and M1: Vaults and files

- **Watcher adapter and idle start** (L147, L166; High)
  The watcher is a local variable that is never stored or stopped, so it leaks on tray idle and window re-create. fullRescan is only called from tests. List refresh is a 2.5 second renderer poll, not the watcher.
  Where: `watcher-adapter.ts:123; window-service.ts:771-835`
- **First numbers in PERFORMANCE.md** (L129; Medium)
  The documented medians (for example 2.86 ms and 1,229 ms) appear in neither baseline.json nor results.json. Page 1 still says nothing is measured. No record of the tuning session.
  Where: `PERFORMANCE.md:35-46,64-80; tests/bench/*.json`
- **Quick benchmark set fails the build at +20%** (L126; Medium)
  The gate exists, but build and check never call bench:quick. It ignores deltas under 2 ms, so sub-millisecond rows cannot fail.
  Where: `package.json build; benchmark-suite.mjs:128,252`
- **Security baseline (strict CSP)** (L109; Medium)
  Isolation, sandbox, node off and permission denial are real. The CSP is not strict: script-src allows unsafe-inline and img-src allows http and https. The header version may not apply to file:// pages.
  Where: `window-factory.ts:39; main/index.html:6`
- **Day-one checks: SQLite packaged, watcher at 50,000** (L117, L118; Medium)
  SQLite ran in main, worker_threads and utilityProcess, but via electron out/main, not the packaged app. The watcher script creates the 50,000 files before subscribing, so "survives 50,000 created at once" was never tested. ADR-W11 names Electron 39, the repo uses 42.
  Where: `tests/day-one/results-sqlite.json; tests/vault-gen/test-watcher-50k.js:14-30`
- **VaultReader lists names and file info only** (L144; Medium)
  listNotes reads the full text of every note, returns everything unpaged, and turns any error into an empty list.
  Where: `vault-reader.ts:92-143`
- **AppDataStore** (L152; Medium)
  First-paint file has no version. Versions are written, never read or migrated. logs/ is never written to. A corrupt vaults.json or settings.json reads as empty and the next save overwrites it.
  Where: `app-data-store.ts:100,206-224`
- **Refuse a vault nested in another** (L172; Medium)
  Checked only against vaults already in vaults.json, not against .wrriter/vault.json in parent or child folders. "Documents\Wrriter" is built from the home folder, which breaks with OneDrive redirection.
  Where: `vault-service.ts:44-80`
- **Motion built in M1** (L194; Medium)
  No delete-collapse, no list cross-fade on tile or vault change, no folder-opening animation. The pin glide cannot work because pinned and unpinned rows are separate lists.
  Where: `components.css; VirtualList.tsx:176-200`
- **Lag monitor: where a block came from** (L127; Low)
  Prints a duration only. The renderer monitor needs import.meta.env.DEV, which npm run dev does not set.
  Where: `main/platform/lag-monitor.ts; renderer/lag-monitor.ts:9`
- **Router checks sender and arguments** (L110; Low)
  The sender check only asks whether the sender is some BrowserWindow, with no origin or frame check. The preload also exposes event channels outside the fixed request list.
  Where: `ipc/router.ts:38-46; preload/index.ts ~120-160`
- **Windows-safe names: path length** (L153; Low)
  The 260-character constant is defined and used nowhere. No test covers path length. The 100-character cap is also applied to folders. Control characters are not rejected.
  Where: `names.ts:17; names.test.ts`
- **Startup: settings and hidden window only** (L163; Low)
  Before the window exists it also initialises the vault service (sync existsSync) and reads the vault list and first-paint state.
  Where: `window-service.ts:182-199`
- **Folder changed outside Wrriter appears** (L187, L207; Low)
  Works through the 2.5 second poll and window focus, not the watcher.
  Where: `MainWindow.tsx:520-555`
- **Pin shortcut** (L190; Low)
  Context menu and palette work. No keyboard shortcut for pin.
  Where: `MainWindow.tsx:1261; shortcuts.ts`
- **Pane width limits and minimum window** (L193; Low)
  Hard-coded, and no approval is recorded. Default window is 1200 by 800 against 1440 by 900 in the hand-off.
  Where: `MainWindow.tsx:633,657; window-service.ts:210`
- **Governance docs "read and validated"** (L48-55; Low)
  Docs still say "No code exists yet" and "none decided". Mockup images are not in docs/. No trace of validation or approval.
  Where: `SCHEMA.md:12; ARCHITECTURE.md:434; UTILITIES.md:7; PERFORMANCE.md:5`

#### M2: Editor and window

- **Hidden tab state and per-note undo** (L229, L238; High)
  Each tab keeps its own editor state snapshot, so no fallback was needed. But first-time tab load calls setContent on the previous tab's live state, so its undo stack is inherited. Ctrl+Z in a fresh note could restore the previous note's text, which autosave would then write into the wrong file. Code reading only.
  Where: `EditorHost.tsx:1188-1289, 1277`
- **Autosave and saved state** (L231, L232; High)
  Retries stop after 3 and then go silent. The notice always blames another program. Switch-away and close-tab ignore a failed save and discard the text after the retries run out. Quit relies on a fire-and-forget beforeunload save. The "saved" indicator turns on even after a failed save.
  Where: `EditorHost.tsx:455-489, 1197-1200, 1501-1506`
- **Tabs restored after restart; first paint includes tabs** (L299; High)
  Open tabs are saved but the renderer never reads them. Only the active note's tab returns, and first paint draws no tabs.
  Where: `MainWindow.tsx:398-405, 2340-2350; window-service.ts:385-395`
- **Pass-through content kept word for word** (L224, L225; Medium)
  HTML and inline pass-through survive. Mermaid and dataview fenced blocks do not (samples 10 and 03).
  Where: `markdown-converter.ts:206-219`
- **Outside changes to an open note** (L233; Medium)
  Works through a 2.5 second poll. The result of saving the conflict copy is ignored, so a notice can claim a copy that was never written. A second conflict overwrites the first "(External)" file.
  Where: `EditorHost.tsx:1390-1451`
- **Table** (L264; Medium)
  Exists, but the delimiter row is rewritten and left alignment is lost on any save.
  Where: `markdown-converter.ts:286-355, 646-672`
- **Slash menu** (L290; Medium)
  No block gets a placeholder. Image inserts a base64 data URL into the note instead of using attachments. Hover does not select, arrows do not scroll, flip-above is a fixed 400 px.
  Where: `slash-menu-items.ts:12-243; SlashMenu.tsx:123`
- **Floating toolbar** (L291; Medium)
  isLink looks for a mark named "link" but the real mark is "webLink", so the link button never shows active and cannot unlink. It clamps to the window, not the pane. Bold, italic and strike tooltips advertise shortcuts that do nothing.
  Where: `floating-toolbar.ts:92-163; links.ts:57`
- **Palette: shortcuts and every right-click action** (L302, L303; Medium)
  Shortcut strings are typed by hand. No commands for rename F2, undo, redo, bold, italic, move block, rename or delete folder, vault rename, remove or locate, tag rename or merge, copy wikilink, file-chip actions. Theme toggle skips the cross-fade. No "prepared after first paint" step.
  Where: `command-registry.ts; MainWindow.tsx:1355-1370, 2174-2243`
- **One shortcut list; Ctrl+B, I, Shift+X** (L304; Medium)
  SHORTCUTS only feeds the read-only Settings list. Ctrl+B is bound to both Bold and Toggle sidebar, and in practice only toggles the sidebar. Bold, italic and strike have no key handlers at all.
  Where: `shortcuts.ts:130-205; MainWindow.tsx:1116-1190`
- **English spell check** (L239; Low)
  Suggestions exist, but no language is set, so it follows the OS.
  Where: `EditorHost.tsx:877; window-service.ts:236-259`
- **Find: unfold on match; 5,000 replacements in 1 s** (L249, L251; Low)
  Only the active match unfolds. The speed test uses a bare schema and the core function, not the real editor.
  Where: `EditorHost.tsx:1586-1602; find-replace.test.ts:433`
- **Note column** (L255; Low)
  Margin, 360 px floor and uncapped width exist. Geometry tests are arithmetic on constants. Pane-hide glide without re-wrap is unverified.
  Where: `EditorHost.tsx:2056-2076; note-column-elements.test.ts:13-35`
- **Pull quote and blockquote** (L265; Low)
  The blockquote is built and tested although its box is unticked. No pull quote exists, and a [!quote] callout renders grey.
  Where: `nodes.ts:154-185; components.css:1128`
- **Code block language header** (L267; Low)
  The header draws, but the Copy pill has no click handler and the language cannot be changed.
  Where: `nodes.ts:121-135`
- **Collapsible headings: cursor skips folded text** (L275; Low)
  Hidden blocks are only display:none, so arrow keys can land in hidden text. The rest works.
  Where: `heading-folding.ts`
- **Callout drag by icon; grips on list items** (L277, L278; Low)
  Icon target does not exist. A whole list is one block, with no per-item grips.
  Where: `block-drag.ts:35-45; block-handles.ts:84-118`
- **Drag effects, tooltip once, fold animation** (L279, L281, L283; Low)
  "Open heading folds to one row" adds a class with no CSS. No glide-back or Base settle. The tooltip fires on any handle. Section folds are instant, and telling Krishna is not recorded.
  Where: `block-drag.ts:127-333; components.css:1811-1813`
- **One Menu component** (L287; Low)
  Five separate menus kept to "one open" by a window event.
  Where: `ContextMenu.tsx:57; EditorMenu.tsx; VaultMenu.tsx`
- **Tooltip** (L306; Low)
  Used in exactly one place. The other 62 title attributes use the native OS tooltip.
  Where: `Tooltip.tsx; TabStrip.tsx:196`
- **Theme cross-fade** (L312; Low)
  Real, with a Fast-fade fallback. The Motion setting is not broadcast, the palette toggle skips it, and reduced-motion rules miss the view-transition pseudo-elements.
  Where: `theme-transition.ts; MainWindow.tsx:466-510`
- **Motion list** (L319; Low)
  Tab close has no animation, no image glides, heading folds are instant, and the match pulse likely has no visible effect.
  Where: `components.css:1702-2900; VirtualList.tsx:198`

#### M3: Index and search

- **Rename, folder move and note move jobs** (L383-385; High)
  Real and persisted first. The index stays stale after a job because the watcher ignores SafeWriter writes. Links match by name only, so same-name notes in other folders are rewritten, and [[x]] inside code fences too. Folder rename reads every note before returning, which breaks "control back at once". Runs in main, not a worker.
  Where: `link-service.ts:70-359`
- **Syncthing burst of thousands of files** (L353; Medium)
  Batching code exists. The only test uses 20 files. The renderer also polls every 2.5 seconds.
  Where: `indexer.ts:329-345; m3-verification.test.ts:376`
- **Frontmatter edits touch only tags, status, created** (L358; Medium)
  Obsidian-style "tags:" with unindented "- a" items is parsed as broken frontmatter. A scalar "tags: foo" gets a list appended, producing invalid YAML. Line endings are normalised on rewrite.
  Where: `frontmatter.ts:82-356`
- **Tag rename and merge as a job** (L369; Medium)
  Goes through JobService first and only touches tags. But it blocks the IPC call until done, the confirmation double-counts notes with a parent and child tag, and there is no progress UI.
  Where: `tag-service.ts:152-190; TagTree.tsx ~330`
- **Backlinks list and live update** (L377, L378; Medium)
  A backlinks section with count, line and click-to-open does exist. Lookup is by title, so renamed or duplicated files miss links. Markdown links are not indexed. A link changed in another app does not refresh the list until the note is reopened.
  Where: `EditorHost.tsx:328-345, 2086-2113`
- **Search under 200 ms on 50k; switcher under 30 ms** (L405; Medium)
  The switcher is timed on 50,000 in-memory titles. Search is timed on 2,000 notes. The benchmark query is a 500-row LIKE, not FTS5.
  Where: `m3-verification.test.ts:92-146; benchmark-suite.mjs:110-135`
- **First index: folder on screen first, low priority** (L347; Low)
  mtime and size skipping is real. The active folder is always passed as empty, so it is never indexed first, and there is no low-priority mechanism.
  Where: `window-service.ts:716,782; indexer.ts:62-130`
- **Tags tile and tree counts** (L367; Low)
  Parents show a direct count or a rolled-up count depending on whether they have notes of their own. With no tags in the index it reads every note from disk.
  Where: `TagTree.tsx ~228; tag-service.ts:49-95`
- **Search view** (L393; Low)
  Snippets are built for all 100 returned rows, not rows on screen. Title-first ordering uses only the first word. folder: is case-sensitive.
  Where: `db.ts ~560-600; SearchView.tsx ~116`
- **Index version** (L344; Low)
  Code is at version 3, SCHEMA.md says 1.
  Where: `db.ts:8`
- **Unknown wikilink forms kept byte for byte** (L376; Low)
  Known forms are re-emitted with whitespace inside [[ ]] trimmed, so they are not byte-identical after a save.
  Where: `wikilinks formatWikilink`

#### M4: Capture and files

- **Tray icon** (L423; Medium)
  Menu and click-to-open work. The embedded icon PNG is corrupt (zlib error, bad CRCs), so the icon is likely blank. No .ico in build/.
  Where: `platform/tray.ts:21-30`
- **Close to tray, rebuild under 500 ms** (L424; Medium)
  The 500 ms is measured with the window creation mocked. "Open in main window" from capture creates a main window with no close-to-tray handler.
  Where: `app-lifecycle.ts:146-154; capture-service.ts:355`
- **Quick capture details** (L435, L462; Medium)
  Open in main window on an empty note saves an empty tab path. Text typed in the last second is not flushed before the move. An image pasted before the first save gets a broken relative path once the note lives in Inbox/.
  Where: `capture-service.ts:338-352; attachments.ts:152-161`
- **Fixed capture vault chosen in settings** (L436, L473; Medium)
  The back end resolves captureVault but no Settings control exists. Editor calls use the active vault, not the capture target.
  Where: `capture-service.ts:188-207`
- **Pop-out stays in step with the main window** (L439, L474; Medium)
  "In step" is each editor polling the disk every 2.5 seconds. The note:saved event is never sent from main. If both windows have unsaved edits, the second makes an "(External)" copy. No multi-window test.
  Where: `EditorHost.tsx:1389-1491; preload/index.ts:161`
- **Quick Note start flag** (L441; Medium)
  The flag works. After a hidden start the active vault is null until a main window exists, so editor calls in the capture window fail. The start time is a mock-window test, not a measurement.
  Where: `main/index.ts:109-118`
- **FileChip** (L448; Medium)
  "Copy" copies the markdown text, not the file. A chip made by drop gets a numeric size that ProseMirror's renderSpec throws on, so dropping a non-image file may break rendering. The test uses a schema with no renderHTML. Code reading only.
  Where: `drop-handler.ts; file-chip.ts:50-71`
- **Features 5 drag, attachment and import Done-when lines** (L477; Medium)
  Several of those behaviours are wrong or hollow, so the tick is unsupported.
  Where: `see L448, L453, L454, L460`
- **Hotkey result at startup** (L427; Low)
  Rebinding and the "taken" message work in Settings. At startup the result is discarded, so a taken Ctrl+Alt+N is silent.
  Where: `app-lifecycle.ts:102; SettingsWindow.tsx:426-445`
- **Top strip and non-drag reorder (open items 16 and 17)** (L434, L461; Low)
  Both were built without a recorded decision. The strip is always visible. Reorder via Alt+Shift+Up/Down and a Move folder dialog does exist.
  Where: `CaptureWindow.tsx:157-180; MainWindow.tsx:1028-1535`
- **Inline image types** (L447; Low)
  GIF and BMP are listed as inline, but dropped web GIF and BMP images are refused.
  Where: `image-downloader.ts; attachments.ts:12-21`
- **Text drops tested in Chrome, Edge, Firefox** (L455; Low)
  The conversion code is real. The three-browser claim rests on string fixtures only.
  Where: `tests/shared/drag-drop.test.ts`
- **ImageDownloader** (L457; Low)
  On failure it shows a modal instead of inserting a link. Rejects GIF and BMP and has a 20 MB cap. Only network code, as required.
  Where: `image-downloader.ts`
- **Pasted image name** (L449; Low)
  Always saved as .png whatever the bytes.
  Where: `attachments.ts`

#### M5: Finish and release

- **Round-trip check on every build** (L516; Medium)
  Wired into npm run check but build:win skips it, so the shipped installer is not gated. See also M2 L223.
  Where: `package.json check, build:win`
- **NSIS installer** (L489; Low)
  Current-user, Start menu, Quick Note shortcut and "Open with" keys are present. The desktop shortcut is unconditional, not optional. The only test is a regex over the config.
  Where: `electron-builder.yml:36-45; build/installer.nsh`
- **English locales, fuses, size** (L492; Low)
  Only en-US and en-GB locales ship. The configured fuses are really flipped, but file-protocol privileges and wasm trap handlers stay on, and @electron/fuses is not a direct dependency. Installer is 108.1 MB, under the 120 MB cap.
  Where: `electron-builder.yml; dist/win-unpacked`
- **Repository goes public** (L496; Low)
  Remote is set. Whether it is public cannot be checked offline, and there is no release.
  Where: `git remote -v`
- **Script tags as text; Electron security checklist** (L504, L505; Low)
  Unit-level logic and CSP exist. No end-to-end check and no checklist artefact. GrantFileProtocolExtraPrivileges is still on.
  Where: `m5-verification.test.ts; window-factory.ts:19-52`

### Not implemented at all (5)

#### Setup and M1: Vaults and files

- **Stylelint and Playwright** (L72; Medium)
  Both were approved "Yes" and due in M1, and neither was ever added. There is no end-to-end test of any kind.
  Where: `package.json; package-lock`

#### M2: Editor and window

- **Highlight and coloured text** (L261; Low)
  No mark and no CSS. The line was left unticked, consistent with this.
  Where: `marks.ts: only bold, italic, strike, code`
- **Placeholders** (L270; Low)
  No placeholder text such as "Type / for commands" exists. Selected-text styling does exist.
  Where: `grep for placeholder text and is-empty`

#### M5: Finish and release

- **Version 1 release tagged in git** (L509; High)
  No tag, no v1.0.0 commit. The installer is named 0.1.0. Many fix commits came after the last M5 commit.
  Where: `git tag (empty); package.json 0.1.0`
- **End-to-end tests** (L72, DONE.md; High)
  DONE.md requires an end-to-end test of empty and filled states for each feature. None exist, so every "tested in the packaged build" claim left no trace.
  Where: `no playwright, _electron or e2e directory`

## How to read this

- **Partial:** some of the requirement exists, and the entry says what is missing.
- **Missing:** no code found for it.
- **Hollow:** it looks finished (a button, a function, a test, a tick, a report) but nothing real is behind it. Tests that only grep source text or re-implement logic are counted here.
- **Wrong:** it exists but does something different from the spec.
- "L" numbers are line numbers in the checklist file. Lines judged complete are not listed, and many of those are proven only by unit tests with mocks, not in the packaged app.
- Not checked: anything that needs the running app, a clean Windows 10 or 11 machine, or a person's judgement (look and feel against the mockups, "Krishna uses it daily").
