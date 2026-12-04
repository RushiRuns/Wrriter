# Wrriter Bug Audit: Version 1 Checklist vs Real Code (Plain English Guide)

This guide explains every gap found between what `claude/Wrriter_V1_Phases_and_Tasks.md` says is done and what the code actually does. It is written in everyday language so a person can see what is broken, and so an AI code editor can jump straight to the file, understand the problem, and fix it.

How it was checked: six reviewers each read one slice of the checklist against the source code, and the full test suite was run (733 tests in 109 files, all passing). **The app itself was not launched.** Anything marked **Verify live** is a code reading, not behaviour anyone watched happen.

Passing tests do not mean the features work. Many tests mock everything, re-implement the logic inline, or only search source text (see Part B, item B4).

---

## Quick Summary

About 120 checklist lines held up under review. We found **128 gaps** (some cover several checklist lines). They are grouped below into **59 issues** you can act on, plus **12 claims with no evidence** in Part B.

| Category | What it means | Entries |
|---|---|---|
| **Wrong** | Built, but does something different from the spec | 22 |
| **Hollow** | Looks done (a button, a function, a test, a tick, a report) but nothing real is behind it | 32 |
| **Partial** | Some of it works, parts are missing | 69 |
| **Missing** | No code found | 5 |

- 🚨 **Tier 1: Data Loss & Broken Core (Fix First).** Notes get changed, text can be lost, or a major feature does not work. Issues 1 to 18.
- ⚠️ **Tier 2: Features That Don't Work as Specified (Fix Second).** Wrong behaviour, features with a back end but no screen, dead settings. Issues 19 to 46.
- 💡 **Tier 3: Partial, Polish and Edge Cases (Fix Last).** Issues 47 to 59.
- 📋 **Part B: Claims With No Evidence.** Reports, measurements and tests the checklist says exist but do not.

Each issue lists a **Category** (Wrong, Hollow, Partial or Missing) and the **Checklist** line numbers ("L" numbers in `claude/Wrriter_V1_Phases_and_Tasks.md`).

Each title starts with a ○ circle. Change it to ✅ when the issue is done. Each issue also has an **Effort & complexity** field, an estimate for one developer that includes writing tests:

- **Effort:** Small is under 1 day, Medium is 1 to 3 days, Large is 3 to 6 days.
- **Complexity:** Low is an isolated change. Medium touches several files or carries some risk. High needs design work, crosses processes, or is easy to break.

---

## 🚨 Tier 1: Data Loss & Broken Core (Fix First)

---

### ✅ 1. The editor rewrites note blocks you never touched
- **Category:** Wrong
- **Effort & complexity:** Effort: Large (3 to 6 days). Complexity: High. Needs per-block edit tracking across editor transactions, then a fix for each converter bug listed. Commit 0a5aee9 already keeps untouched blocks byte-for-byte, so re-check what is still broken first.
- **Checklist:** L222, L256
- **Where:** [`src/renderer/editor/EditorHost.tsx`](file:///c:/Dev/Wrriter/src/renderer/editor/EditorHost.tsx#L425-L447) · Lines 425–447
  Also [`src/renderer/editor/markdown-converter.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/markdown-converter.ts#L522-L718) · Lines 522–718 (see also lines 211, 236, 379)
- **What happens:** Open a note, change one paragraph, save. Other parts of the note change on disk too. Measured examples:
  - Table `|---|:-:|` becomes `| --- | :---: |`, and left alignment `:---` is lost.
  - Runs of blank lines collapse to one. The blank line after the frontmatter is removed.
  - `*` and `+` bullets become `-`. `3)` becomes `3.`. Tab indents become spaces.
  - `***` becomes `---`.
  - A blank line is inserted between a paragraph and the list after it.
  - Task states other than space, `x`, `X` and `/` (such as `[-]`, `[?]`, `[!]`, `[>]`, `[<]`) are not treated as tasks, so the list is split.
  - Callout type is lowercased: `[!NOTE]` becomes `[!note]`.
  - `![a|400|center](x)` becomes `![a|400](x)`.
- **Why it happens:** The editor turns the whole note into markdown with its own hand-written converter, then `planSave` only compares that output against the original. `planSave` and the block splitter are correct, but they are fed a re-written version of every block, so any block the converter does not reproduce exactly gets overwritten even if untouched.
- **How to fix:** Only re-serialise blocks the user actually changed. Track which ProseMirror blocks were edited and reuse the original source text of every other block. As a second layer, fix each converter bug listed above so unedited blocks round-trip exactly.
- **Checked 4 Dec 2026, in the real window (`tests/e2e/data-loss.e2e.ts`):** fixed by earlier commits (`0a5aee9` and later converter fixes). A note holding every example above was edited in one paragraph and compared byte for byte, and so were all 21 sample notes: nothing else changed, and opening alone changed nothing. A note without `created:` is given that line on its first edit, which is intended (checklist L360).
- **Not covered:** the edits were typed in paragraphs. How a list, table or callout is rewritten when you edit inside it was not tried in the window.

---

### ✅ 2. Code blocks gain an extra closing fence, and the next save breaks the rest of the note
- **Category:** Wrong
- **Effort & complexity:** Effort: Small (under half a day). Complexity: Low. One off-by-one in the fence stripping, plus a test for a code block followed by more content.
- **Checklist:** L222, L224, L225
- **Where:** [`src/renderer/editor/markdown-converter.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/markdown-converter.ts#L206-L219) · Lines 206–219 (the `lines.slice(1,-1)` at line 211)
- **What happens:** `# T`, a blank line, a fenced `js` block, a blank line, then `more` saves as the same text but with a second closing ``` after the block. The next time the note opens, that stray fence starts an unterminated code block that swallows everything after it. Dataview and mermaid blocks in the middle of a note are corrupted the same way (sample notes 03 and 10).
- **Why it happens:** The splitter's raw text for a code block ends with a newline, so `slice(1,-1)` removes the opening fence and one empty line, but leaves the real closing fence inside the content. The converter then adds another closing fence.
- **How to fix:** Strip the opening and closing fence lines exactly, and add a test for a code block followed by more content.
- **Checked 4 Dec 2026, in the real window (`tests/e2e/data-loss.e2e.ts`):** fixed by earlier commits. Code, dataview and mermaid blocks followed by more text kept exactly one closing fence through two saves.

---

### ✅ 3. The build's "round-trip check" cannot fail
- **Category:** Hollow
- **Effort & complexity:** Effort: Medium (1 to 2 days). Complexity: Medium. Rewrite the check to run the real converter path and gate `build:win`. It will fail on samples 03, 10, 11 and 17 until issues 1 and 2 are fixed.
- **Checklist:** L223, L516
- **Where:** [`tests/samples/round-trip.test.ts`](file:///c:/Dev/Wrriter/tests/samples/round-trip.test.ts#L30-L125) · Lines 30–125
  Also [`package.json`](file:///c:/Dev/Wrriter/package.json#L18-L21) · Lines 18–21
- **What happens:** The check passes on every build, so it looks like notes are safe. They are not (issues 1 and 2). Pushing the 21 sample notes through the real editor converter gives 4 failures (samples 03, 10, 11 and 17). Sample 12 only passes because the editor re-adds frontmatter.
- **Why it happens:** Gate 1 compares `planSave(raw, raw)`, which cannot differ. Gate 2 splices the splitter's own output. Gate 3 only checks that helper functions return spans. TipTap, the editor schema and `markdown-converter.ts` are never involved. Also, `build:win` does not run `npm run check`, so the installer is not gated at all.
- **How to fix:** Run each sample through the real path: `markdownToTipTapDoc`, then `tipTapDocToMarkdown`, then `planSave`, and compare bytes. Make `build:win` run the check first. The spec says to stop and tell Krishna if TipTap cannot keep a note intact; that moment has arrived.
- **Done 4 Dec 2026:** the round-trip check already ran the real converter and save path, with a gate that shows it can fail; what was left is that the installer was not gated. `build:win` now runs the full `npm run check` first (decision (Krishna): the full check, speed limits included, so a build on a busy PC can fail and need running again).
- **Not covered:** the build check does not start the editor window; that is done by `npm run test:e2e`, which the build does not run.

---

### ✅ 4. Typing in a note with broken frontmatter is silently thrown away
- **Category:** Wrong
- **Effort & complexity:** Effort: Small (half a day). Complexity: Medium. The save path now passes the broken-frontmatter flag to `planEditorSave`, so this may already be fixed. Confirm with a test before changing anything.
- **Checklist:** L359
- **Where:** [`src/renderer/editor/EditorHost.tsx`](file:///c:/Dev/Wrriter/src/renderer/editor/EditorHost.tsx#L416-L418) · Lines 416–418 (notice at line 1233)
- **What happens:** A notice says the frontmatter is broken, and the file is left alone. But every edit to the note body is dropped without any message, so the user loses what they type.
- **Why it happens:** The save function returns `ok` when `tab.isBrokenFrontmatter` is true, without writing anything.
- **How to fix:** Save the body while keeping the broken frontmatter bytes untouched, or block typing with a clear message. Never report success without writing.
- **Checked 4 Dec 2026, in the real window (`tests/e2e/data-loss.e2e.ts`):** fixed by earlier commits. Text typed under broken frontmatter reaches the file and the broken lines are kept byte for byte.

---

### ✅ 5. A failed autosave can lose typed text, and "saved" shows even after a failure
- **Category:** Partial
- **Effort & complexity:** Effort: Medium (1 to 3 days). Complexity: High. Commit a47db44 added retries, a flush on close and a real save indicator. Re-check what is left, mainly the main-process quit handshake and the real error text.
- **Checklist:** L231, L232
- **Where:** [`src/renderer/editor/EditorHost.tsx`](file:///c:/Dev/Wrriter/src/renderer/editor/EditorHost.tsx#L455-L489) · Lines 455–489, 1133–1139, 1197–1200, 1501–1506
- **What happens:**
  - The retry stops after 3 attempts (1 s, 2 s, 4 s) and then goes silent.
  - Switching away from a note or closing its tab ignores a failed save, so the tab and its text are gone once the retries run out.
  - Quitting or closing the window relies on a fire-and-forget `beforeunload` save, with no check that it finished.
  - The notice always says "another program is holding this file", whatever the real error.
  - The saved indicator turns on even when the save failed.
- **Why it happens:** The result of `saveTabSession` is ignored on switch and close, `setIsSaving(false)` runs regardless of outcome, and the main-process close handler (`app-lifecycle.ts` line 146) does nothing to flush.
- **How to fix:** Keep the tab and text until a save succeeds. Make close and quit wait for an acknowledged save. Show the real error. Only mark "saved" after success.
- **Checked 4 Dec 2026, in the real window (`tests/e2e/data-loss.e2e.ts`):** text typed just before closing the window or quitting is on disk. With the file locked, the text is kept, a notice says it could not be saved, "Saved" is not shown, closing the tab and the window is refused, and the text is written once the file is free.
- **Fixed in this check:** the tray Quit removed the tray icon and the shortcut before the app had agreed to quit, so a Quit held back by an unsaved note left Wrriter running without them. They are now removed on `will-quit` (`tests/main/data-loss-regression.test.ts`).
- **Left as it was:** the tray menu itself was not clicked by the test. After a refused Quit, the next time the window is closed the app ends instead of going to the tray.

---

### ✅ 6. A newly opened tab inherits the previous tab's undo history
- **Category:** Partial
- **Effort & complexity:** Effort: Small (under half a day). Complexity: Low. Code fix and regression test are committed (19416db). Only the live Ctrl+Z check in the running app remains.
- **Checklist:** L229, L238
- **Where:** [`src/renderer/editor/EditorHost.tsx`](file:///c:/Dev/Wrriter/src/renderer/editor/EditorHost.tsx#L1277) · Line 1277
- **What happens:** After opening a note for the first time in a tab, Ctrl+Z could bring back text from the previous note, and autosave would then write that text into the wrong file. **Code reading only. Verify live.**
- **Why it happens:** A first-time tab load calls `editor.commands.setContent` on whatever editor state is currently live, which still belongs to the previous tab. The load becomes an undoable step on top of that tab's history.
- **How to fix:** Create a fresh editor state for a first-time load instead of calling `setContent` on the live one, or clear history after the load. Add a test with two tabs.
- **Checked 4 Dec 2026, in the real window (`tests/e2e/data-loss.e2e.ts`):** fixed by `19416db`. Ctrl+Z six times in a newly opened tab, and in a replaced tab, brought in nothing from the note before and left the file unchanged.

---

### ✅ 7. Switching or opening a vault may not reach the main process
- **Category:** Wrong
- **Effort & complexity:** Effort: Medium (1 to 2 days). Complexity: Medium. The wiring is a few lines, but it needs a test through the real vault-switch IPC path and a check that the watcher and index worker switch.
- **Checklist:** L170, L173, L176, L203
- **Where:** [`src/main/index.ts`](file:///c:/Dev/Wrriter/src/main/index.ts#L53) · around line 53
  Also [`src/main/services/window-service.ts`](file:///c:/Dev/Wrriter/src/main/services/window-service.ts#L79-L86) · Lines 79–86 and 694
- **What happens:** After first-run "Open folder" or after switching vaults, the screen updates but note list, save, delete and folder calls in the main process may still use no vault or the old one. The old watcher and index worker are not switched either. **Verify live in the packaged app.**
- **Why it happens:** `VaultService` is built without an `onActiveVaultChanged` callback, so `WindowService.handleActiveVaultChanged` is never called in production. `WindowService.activeVault` is only set when the window is created. The tests pass because they call `handleActiveVaultChanged` directly.
- **How to fix:** Pass the callback when constructing `VaultService` (or call the handler from the vault IPC handlers). Add a test that goes through the real vault-switch IPC path.

---

### ✅ 8. The note list stops at 100 notes
- **Category:** Wrong
- **Effort & complexity:** Effort: Large (3 to 5 days). Complexity: High. Cursor paging has to go through the database query, the IPC contract, the main service and the virtual list, plus COUNT queries for totals.
- **Checklist:** L189, L352
- **Where:** [`src/main/services/note-service.ts`](file:///c:/Dev/Wrriter/src/main/services/note-service.ts#L218-L232) · Lines 218–232
  Also [`src/workers/index/db.ts`](file:///c:/Dev/Wrriter/src/workers/index/db.ts) (around line 700, `options.limit ?? 100`) and [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L268-L272) · Lines 268–272
- **What happens:** A folder or vault with more than 100 notes shows only 100. Sorting and pinning apply to those 100 only. The "all notes" count reads the capped list. If the index returns no rows, the code falls back to a full disk scan that ignores the tag filter (see issue 12).
- **Why it happens:** `note.list` has no paging arguments, the index query defaults to 100, and nothing passes a limit or a "continue after this row" cursor.
- **How to fix:** Add paging (cursor) to `note.list` and have the list ask for more as it scrolls. Use a COUNT query for totals. The checklist requires "continue after this row" paging.

---

### ✅ 9. Bulk jobs: no job worker, resume can skip files, errors counted as done
- **Category:** Wrong
- **Effort & complexity:** Effort: Large (3 to 5 days). Complexity: High. Per-file completion state, resume logic, error propagation, and either a real worker or an ADR change.
- **Checklist:** L149, L150, L388, L409
- **Where:** [`src/workers/jobs/job-runner.ts`](file:///c:/Dev/Wrriter/src/workers/jobs/job-runner.ts#L28-L80) · Lines 28–80
  Also [`src/workers/jobs/index.ts`](file:///c:/Dev/Wrriter/src/workers/jobs/index.ts) (a placeholder) and [`src/main/services/job-service.ts`](file:///c:/Dev/Wrriter/src/main/services/job-service.ts#L3) · Line 3
- **What happens:**
  - There is no job worker. `JobRunner` runs inside the main process, with synchronous `existsSync` calls, though the plan and ADR-W11 say it runs in a worker.
  - Progress is one "completed count" while 6 files run at once and finish out of order. After a crash, resume restarts at `files.slice(completedCount)`, so up to about 5 unfinished files can be skipped for good (a link would stay un-updated).
  - A write that stays locked after one retry, or hits a disk-full error, is silently counted as done.
- **Why it happens:** Parallel writes are tracked with a single counter, and errors are not propagated.
- **How to fix:** Record per-file completion (a set or per-file flags) in the jobs list, and resume from the files not marked done. Treat failed writes as failed, not done. Move the runner into a real worker, or update the ADR if main is the decision.

---

### ✅ 10. Link-update jobs leave the index stale and rewrite more than they should
- **Category:** Partial
- **Effort & complexity:** Effort: Large (4 to 6 days). Complexity: High. Several separate defects: index notification, link resolution by full target, code fence skipping, background execution and affected-file lookup from the index.
- **Checklist:** L383, L384, L385
- **Where:** [`src/main/services/link-service.ts`](file:///c:/Dev/Wrriter/src/main/services/link-service.ts#L70-L359) · Lines 70–359
  Also [`src/main/services/watcher-adapter.ts`](file:///c:/Dev/Wrriter/src/main/services/watcher-adapter.ts#L95) · Line 95
- **What happens:**
  - After a rename or move, the files rewritten by the job are not re-indexed, so backlinks and link text in search stay stale until a restart or reindex.
  - Links are matched by name only, so a same-name note in another folder gets its links rewritten too.
  - `[[x]]` inside code fences is rewritten.
  - Folder rename reads every note in the vault before returning, so "control back at once" is not true at 50,000 notes.
  - Note move is awaited, not run in the background, and uses a case-sensitive `[[oldPath` substring scan over every note.
  - An open tab is updated only by the 2.5 second poll or a focus refresh.
- **Why it happens:** The writes go through `SafeWriter`, so the watcher ignores them (`isRecentlyWritten`), and `link-service` never tells the index.
- **How to fix:** Notify the index after each batch. Resolve links by full target (path or unique name), skip code fences, and compute the affected-file list from the index instead of reading every note.

---

### ✅ 11. Wikilinks resolve against the visible note list only, so clicking a link can create a duplicate note
- **Category:** Wrong
- **Effort & complexity:** Effort: Medium (1 to 2 days). Complexity: Medium. Pass the index title list instead of the folder list, and cache the lookup so decorations do not rescan on every change.
- **Checklist:** L374, L375, L399
- **Where:** [`src/renderer/editor/EditorHost.tsx`](file:///c:/Dev/Wrriter/src/renderer/editor/EditorHost.tsx#L2127) · Lines 2127 and 2316
  Also [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L967-L1020) · Lines 967–1020 and [`src/renderer/components/WikilinkSuggest.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/WikilinkSuggest.tsx#L71) · Line 71
- **What happens:** Typing `[[` suggests only notes in the current folder (at most 100). A link to a note in another folder, or beyond row 100, is styled as "missing", and clicking it creates a new note in the current folder. "Links to deleted notes show as unresolved" over-reports for the same reason. The link decoration also rescans the whole list for every link on every change.
- **Why it happens:** `availableNotes={notes}` passes the folder-filtered list instead of the index title list (`TitleList`).
- **How to fix:** Resolve and suggest from the in-memory title list built from the index.

---

### ✅ 12. Selecting a parent tag lists every note in the vault
- **Category:** Wrong
- **Effort & complexity:** Effort: Small (half a day to 1 day). Complexity: Low. Change one index query to match child tags and apply the tag filter in the disk fallback.
- **Checklist:** L368
- **Where:** [`src/workers/index/db.ts`](file:///c:/Dev/Wrriter/src/workers/index/db.ts) (`stmtListNotesBy*Tag`)
  Also [`src/main/services/note-service.ts`](file:///c:/Dev/Wrriter/src/main/services/note-service.ts#L221-L300) · Lines 221–300
- **What happens:** If a tag like `project` exists only through children such as `project/x`, the tree shows a count but clicking it lists nothing, then falls back to listing every note.
- **Why it happens:** The index query matches the exact tag only. The `length > 0` guard then triggers the disk fallback, which ignores the tag filter.
- **How to fix:** Match the tag and its children in the index query, and apply the tag filter in the fallback.

---

### ✅ 13. Frontmatter handling breaks on common tag forms
- **Category:** Partial
- **Effort & complexity:** Effort: Medium (1 to 2 days). Complexity: Medium. YAML edge cases (unindented lists, scalar tags, line endings) each need a test, and the writer must not corrupt existing files.
- **Checklist:** L358
- **Where:** [`src/shared/domain/frontmatter.ts`](file:///c:/Dev/Wrriter/src/shared/domain/frontmatter.ts#L82-L356) · Lines 82–356
- **What happens:**
  - The common Obsidian form `tags:` followed by unindented `- a` lines is read as broken frontmatter, so those notes lose tags and status in the index and cannot be edited.
  - A scalar `tags: foo` is treated as list form, so adding a tag writes `tags: foo` then `  - x`, which is invalid YAML.
  - Line endings are normalised to one style on rewrite.
- **Why it happens:** The list regex needs leading whitespace, and the writer does not check whether the existing value is a scalar.
- **How to fix:** Accept unindented list items, convert scalar `tags` to a list properly, and keep the file's original line endings.

---

### ✅ 14. Replace all rewrites the text inside wikilinks
- **Category:** Wrong
- **Effort & complexity:** Effort: Medium (1 day). Complexity: Medium. Detect the wikilink mark while matching and count those matches as skipped. The test also needs the real schema.
- **Checklist:** L247
- **Where:** [`src/renderer/editor/find-replace-core.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/find-replace-core.ts#L50-L98) · Lines 50–98 and 154–160
  Also [`src/renderer/editor/extensions/links.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/links.ts#L3) · Line 3
- **What happens:** The spec says wikilinks are highlighted but never replaced, and counted as skipped. In the real editor a match inside a rendered wikilink is not protected, not counted, and Replace all changes the link text (which then saves as a new alias).
- **Why it happens:** Protection looks for literal `[[...]]` text, but in the editor a wikilink is a mark whose text has no brackets. The test uses fake literal brackets, so it passes.
- **How to fix:** Detect the wikilink mark when matching, and fix the test to use the real schema.

---

### ✅ 15. Images cannot be resized, aligned or selected
- **Category:** Hollow
- **Effort & complexity:** Effort: Large (3 to 4 days). Complexity: High. A real node view with resize handles, drag logic, selection state, alignment, and serialiser changes that must stay safe for existing notes.
- **Checklist:** L269
- **Where:** [`src/renderer/editor/extensions/image.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/image.ts#L104-L175) · Lines 104–175
  Also [`src/renderer/styles/components.css`](file:///c:/Dev/Wrriter/src/renderer/styles/components.css#L1539-L1580) · Lines 1539–1580 and [`src/renderer/editor/markdown-converter.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/markdown-converter.ts#L675-L686) · Lines 675–686
- **What happens:** The selected ring, four corner handles and Left/Centre/Right/Remove bar exist only as CSS. No code creates the corner handles or sets the `on` class, so resizing and alignment cannot be reached. `|center` is never written to the file, and default alignment is centre, which contradicts SCHEMA.md (left writes nothing extra). Double-click back to natural size works. Height is not reserved before decode.
- **Why it happens:** The node view never builds the handle elements, and the serialiser omits the alignment segment. The test named for `|center` actually asserts it is dropped.
- **How to fix:** Build the handles and toggle `.on` on selection, write alignment per SCHEMA.md, and fix the test.

---

### ✅ 16. The command palette cannot run slash-menu or toolbar actions
- **Category:** Hollow
- **Effort & complexity:** Effort: Medium (1 to 2 days). Complexity: Low. Repetitive work: register every slash and toolbar item in the command registry and test the registry itself.
- **Checklist:** L292
- **Where:** [`src/renderer/editor/EditorHost.tsx`](file:///c:/Dev/Wrriter/src/renderer/editor/EditorHost.tsx#L1898-L1950) · Lines 1898–1950 and 2000–2002
  Also [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L1564) · Line 1564
- **What happens:** The spec says every slash menu and toolbar item is also a palette command. The editor listens for events like `wrriter:insert-heading`, `wrriter:format-bold` and `wrriter:turn-into-*`, but nothing registers them, so the palette cannot run Insert heading, Bold, Table or Turn into. Only `format-link` is there.
- **Why it happens:** The only registration call (`registerBatch`) lists none of these. The test only checks that the strings exist in the items array.
- **How to fix:** Register every slash and toolbar item in the command registry, and make the test check the registry.

---

### ✅ 17. The Motion setting does nothing
- **Category:** Hollow
- **Effort & complexity:** Effort: Medium (1 to 2 days). Complexity: Medium. Pick one name for the setting, then update the CSS, the JS animation helpers, the cross-window broadcast and the slider save.
- **Checklist:** L136, L137, L310, L312, L318
- **Where:** [`src/renderer/components/SettingsWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/SettingsWindow.tsx#L105-L112) · Lines 105–112 and 279–299
  Also [`src/renderer/styles/tokens.css`](file:///c:/Dev/Wrriter/src/renderer/styles/tokens.css#L439-L470) · Lines 439–470 and [`src/renderer/editor/extensions/typing-touches.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/typing-touches.ts#L132) · Lines 132 and 208
- **What happens:** Choosing Reduced writes `data-motion="reduced"` on the page, but nothing reads it. The CSS uses `data-reduced-motion`, which only the Gallery sets. Only "Follow Windows" works (through the OS media query), and "Full" cannot override the OS. `useReducedMotion` is never used, `setSlowMotion` is never called, `flipGlide` ignores reduced motion, and typing touches call `isReducedMotionActive()` with no argument. The note-margin slider also saves only on mouse release, so keyboard changes are never saved.
- **Why it happens:** The setting, the CSS selector and the JavaScript helpers were wired to three different names.
- **How to fix:** Use one source of truth (`data-reduced-motion` or a hook), read it in CSS and in the JS animation helpers, broadcast it to other windows, and save slider changes on every change.

---

### ✅ 18. A file watcher leaks, and "nothing runs while idle in the tray" is not true
- **Category:** Wrong
- **Effort & complexity:** Effort: Small (half a day to 1 day). Complexity: Medium. Assigning the watcher is one line, but starting and stopping it correctly on idle and vault change depends on issue 7.
- **Checklist:** L147, L166, L428
- **Where:** [`src/main/services/window-service.ts`](file:///c:/Dev/Wrriter/src/main/services/window-service.ts#L735-L815) · Lines 735–815
  Also [`src/main/index.ts`](file:///c:/Dev/Wrriter/src/main/index.ts#L53-L55) · Lines 53–55
- **What happens:** `triggerIdleWork` stores the watcher in a local variable and never assigns `this.activeWatcher`. So `pauseForTrayIdle` has nothing to stop in production, and every tray reopen starts another watcher (`isIdleWorkStarted` is reset). The watcher's events also go only to the index worker.
- **Why it happens:** `handleActiveVaultChanged` is the only code that sets `activeWatcher`, and it is never called in production (issue 7). The idle test calls it directly, so it passes.
- **How to fix:** Assign the watcher to `this.activeWatcher`, stop it on tray idle and vault change, and test the real code path.

---

## ⚠️ Tier 2: Features That Don't Work as Specified (Fix Second)

---

### ✅ 19. A plain click on a note opens a new tab every time
- **Category:** Wrong
- **Effort & complexity:** Effort: Medium (1 to 2 days). Complexity: Medium. Needs a new-tab flag passed from `MainWindow` into `EditorHost`, and a replace-current-tab path.
- **Checklist:** L296, L297
- **Where:** [`src/renderer/editor/EditorHost.tsx`](file:///c:/Dev/Wrriter/src/renderer/editor/EditorHost.tsx#L1180-L1275) · Lines 1180–1275
  Also [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L898-L926) · Lines 898–926
- **What happens:** The spec says a click opens the note in the current tab and only Ctrl+click or middle-click opens a new tab. In reality every clicked note becomes a tab, so "one tab per open note" becomes a tab for every note ever clicked.
- **Why it happens:** When `activeNotePath` changes, `EditorHost` saves the previous tab and keeps it. `isNewTab` in `handleSelectNote` only affects history, and `EditorHost` is never told.
- **How to fix:** Pass the new-tab flag to `EditorHost` and replace the current tab on a plain click.

---

### ✅ 20. Only the active tab comes back after a restart
- **Category:** Partial
- **Effort & complexity:** Effort: Medium (1 to 2 days). Complexity: Medium. Restore the whole saved tab list at startup and draw it in first paint without loading every note.
- **Checklist:** L299
- **Where:** [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L398-L405) · Lines 398–405 and 2340–2350
  Also [`src/main/services/window-service.ts`](file:///c:/Dev/Wrriter/src/main/services/window-service.ts#L385-L395) · Lines 385–395
- **What happens:** Open tabs are saved per vault, but after a restart only the active note's tab returns, and first paint draws no tabs.
- **Why it happens:** The renderer never reads `state.openTabs` or `firstPaintNotes`; it uses only `state.activeTabPath`.
- **How to fix:** Restore the whole saved tab list at startup and draw it in the first paint.

---

### ✅ 21. Forward and a second Back do not work
- **Category:** Wrong
- **Effort & complexity:** Effort: Medium (1 to 2 days). Complexity: High. History must be re-keyed by tab id, which touches navigation state across `MainWindow`. Easy to cause regressions.
- **Checklist:** L301
- **Where:** [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L845-L919) · Lines 845–919
- **What happens:** After pressing Back, Forward stays dimmed and a second Back fails. History is also lost on restart. (Static reading; verify live.)
- **Why it happens:** History is stored in a ref map keyed by the current note's path. A plain click re-keys it under the new path, and Back changes the selected path without moving the stack, so the stack is orphaned. The three history tests re-implement the logic on plain objects.
- **How to fix:** Key history by tab id, not note path, and test it through `MainWindow`.
- **Done:** Back, Forward and a second Back work, because a tab's history now moves to the new note's path on a click, Back and Forward (`recordOpen`, `recordStep` in `tab-navigation.ts`). History is saved per vault with the open tabs (`tabHistories` in the first-paint file) and comes back after a restart and after closing to the tray. History is still keyed by note path, not tab id (the editor has no tab id), so a tab opened as a new tab because it had unsaved text starts with a fresh history. Not yet checked by hand in the app.

---

### ✅ 22. The toolbar Link button never shows active and cannot remove a link
- **Category:** Partial
- **Effort & complexity:** Effort: Medium (1 day). Complexity: Low. Rename the mark lookup to `webLink`, add Update and Unlink, and clamp the toolbar to the editor pane.
- **Checklist:** L291
- **Where:** [`src/renderer/editor/extensions/floating-toolbar.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/floating-toolbar.ts#L92) · Line 92 and 150–163
  Also [`src/renderer/components/FloatingToolbar.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/FloatingToolbar.tsx#L192) · Lines 192 and 242
- **What happens:** On a link, the Link button stays unlit, "Update" and "Unlink" never appear, and an empty URL cannot remove a link. The toolbar is positioned inside the window, not the editor pane, so it can cover the notes list. It repositions whenever the selection start moves more than 10 positions, and fades in but not out. Bold, Italic and Strike tooltips advertise shortcuts that do nothing (issue 48).
- **Why it happens:** The code looks for a mark named `link`, but the real mark is `webLink` (`extensions/links.ts` line 57). The test schema defines a `link` mark, which hides the bug.
- **How to fix:** Check for `webLink`, clamp to the editor pane, and fix the test to use the real schema.
- **Done:** The toolbar checks for `webLink`, so the Link button lights and Update, Unlink and "empty URL removes the link" work. It is placed inside the editor pane (`.edscroll`), keeps the place it was given when the selection appeared (the old position was never stored, so it moved on every editor update), and fades out at Fast on the leave curve. The tooltip shortcuts now work (issue 48). New tests use the real editor schema and plugin (`tests/renderer/floating-toolbar-regression.test.ts`). Not yet checked by hand in the app.

---

### ✅ 23. Callouts: no icon, wrong colours, fold writes to disk
- **Category:** Wrong
- **Effort & complexity:** Effort: Medium (2 to 3 days). Complexity: Medium. Icons, colour rules for every type and the marker rule are easy. Nested callouts and lists inside a callout are the hard part.
- **Checklist:** L266, L277
- **Where:** [`src/renderer/editor/extensions/callout.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/callout.ts#L83) · Line 83
  Also [`src/renderer/styles/components.css`](file:///c:/Dev/Wrriter/src/renderer/styles/components.css#L1170-L1173) · Lines 1170–1173 and 1807, and [`src/renderer/editor/markdown-converter.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/markdown-converter.ts#L236) · Lines 236, 243–263 and 759
- **What happens:**
  - The icon is an empty `<span class="ch-icon">`, so no icon shows and the type dropdown has nothing to click.
  - Only `info`, `tip`, `warn` and `danger` are coloured. `warning` (the standard name, and the dropdown's own value) and most other types render grey.
  - Folding a callout that had no marker writes `-` into the file, which breaks "markers are the starting state only".
  - Nested callouts and lists inside a callout flatten to paragraph text.
  - The type is lowercased, so an unknown type is not kept by its original name.
- **Why it happens:** The icon is never filled, colour classes cover a few names, and the serialiser uses `marker || folded ? '-'`.
- **How to fix:** Render the SVG icon and make it the dropdown target, add colour rules for every type, write markers only when the user set them, and keep the type as typed.
- **Done:** The header icon is now a drawing from the UI reference (info, tip, warning, danger; a note, a quote and any other type use the info drawing), so the type dropdown has something to click. "warning" and "warn" get the warning colours, and a note, a quote or an unknown type keeps the grey look as the hand-off describes. Folding or opening a callout no longer changes the markers in the file (only the markers it was written with are saved). The body of a callout is read as real blocks, so lists, code and nested callouts are kept. The type keeps the name it was written with (`[!NOTE]` stays `[!NOTE]`). Tests: `tests/renderer/callout-icons-colours-fold-regression.test.ts`. Not yet checked by hand in the app. Left as they were: other names such as caution, error or success have no colours in the hand-off, so they stay grey, and a plain `>` blockquote still reads its body as paragraphs.

---

### ✅ 24. Bold and italic nesting is parsed wrongly
- **Category:** Wrong
- **Effort & complexity:** Effort: Medium (1 to 3 days). Complexity: Medium. Replace the regex inline parser with a stack-based one, while keeping notes byte-exact (see issue 1).
- **Checklist:** L260
- **Where:** [`src/renderer/editor/markdown-converter.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/markdown-converter.ts#L22-L122) · Lines 22–122
- **What happens:** `**b *i* b**` marks the wrong spans. `***both***` shows literal asterisks around bold text. `**x**` inside a link shows raw asterisks. `_it_` and `__bd__` stay plain. The bytes still round-trip, but the display is wrong.
- **Why it happens:** The inline parser is a set of regexes with no nesting support, and `**` and `*` are checked separately.
- **How to fix:** Replace the regexes with a small stack-based inline parser, or match `***` first and support nesting.
- **Done:** `parseInlineMarkdown` now reads bold and italic with the CommonMark rules for runs of `*` and `_` (pairing, nesting, `***both***`, no emphasis inside a word or around spaces, a backslash makes a delimiter plain text), and reads the marks inside a link or strike. `_it_` and `__bd__` work. `serializeInlineNodes` keeps marks open across neighbouring text, so nested marks are written as one nested run, in the same order whatever order the editor lists the marks, with spaces at the edge of a run written outside it. Decision (Krishna): a paragraph that is edited and has `_it_` or `__bd__` is saved with `*it*` and `**bd**`; paragraphs that are not edited keep their bytes. Left as they were: the editor does not allow other marks on code, so emphasis is not paired across a code span and a link or strike with code in it stays flat text. Tests: `tests/renderer/inline-emphasis-regression.test.ts`. Not yet checked by hand in the app.

---

### ✅ 25. Progress messages are produced but never shown
- **Category:** Hollow
- **Effort & complexity:** Effort: Medium (2 to 3 days). Complexity: Medium. New IPC event plus a screen to show it. Where it shows is still an open decision (open item 15).
- **Checklist:** L150, L351, L386
- **Where:** [`src/workers/index/indexer.ts`](file:///c:/Dev/Wrriter/src/workers/index/indexer.ts#L368-L380) · Lines 368–380 and [`src/main/services/index-client.ts`](file:///c:/Dev/Wrriter/src/main/services/index-client.ts#L44) · Line 44
  Also [`src/main/services/job-service.ts`](file:///c:/Dev/Wrriter/src/main/services/job-service.ts#L37-L60) · Lines 37–60 and 98
- **What happens:**
  - "Indexing 12,400 of 50,000": the worker builds the message and `IndexClient.onProgress()` exists, but nothing calls it and the renderer has no "Indexing" text.
  - "Updating links 120 of 3,400": `JobService.onNotice` has no subscribers anywhere, so nothing reaches a window. The text is not thousands-formatted.
  - "Finished at next start, with a notice": the same dead notice path.
- **Why it happens:** No IPC channel carries progress to the renderer, and the checklist ticked these while saying "where it shows waits on open item 15" (still undecided).
- **How to fix:** Add an IPC event for index and job progress, show it somewhere (Krishna must decide where, open item 15), and format counts with thousands separators.
- **Done:** Main now sends `index:progress` and `job:notice` to every open window (`WindowService` listens to `IndexClient.onProgress` and `JobService.onNotice`; the preload bridge adds `index.onProgress` and `job.onNotice`). Decision (Krishna, open item 15): progress shows in a small pill in the bottom right corner with no Cancel button, and the last message of a job (finished, or could not finish, including an interrupted job that finishes at the next start) shows as the usual pop-up notice. Counts are written with English thousands separators on every machine (`Indexing 12,400 of 50,000`, `Updating links 120 of 3,400`). A job that throws, or whose run returns an error, now ends with a message so the pill never stays on screen. Tests: `tests/main/progress-events.test.ts`, `tests/renderer/background-progress.test.tsx`. Not yet checked by hand in the app. Left as it was: the finish message still reads `Finished job <id>: updating links (3,400 files)`, which shows an internal job id and could be reworded.

---

### ✅ 26. Backlinks list: stale, title-based, and unindexed markdown links
- **Category:** Partial
- **Effort & complexity:** Effort: Medium (2 days). Complexity: Medium. Look up by stem or path, push backlink changes to the open editor and virtualise the list.
- **Checklist:** L377, L378
- **Where:** [`src/renderer/editor/EditorHost.tsx`](file:///c:/Dev/Wrriter/src/renderer/editor/EditorHost.tsx#L328-L345) · Lines 328–345 and 2086–2113
  Also [`src/main/index.ts`](file:///c:/Dev/Wrriter/src/main/index.ts#L78-L90) · Lines 78–90
- **What happens:** A backlinks section with count, line and click-to-open does exist (the "waits on item 15" note is stale). But the lookup is by title, so a renamed or sanitised file (for example "Note 2" after Duplicate) misses links. Markdown `[x](Note.md)` links are not indexed (`light-index.ts` lines 98–110). A link changed in another app updates the index but not the list, which only refetches when the active tab changes. The list is not virtualised. The only test greps source text.
- **Why it happens:** The index change is never pushed to the renderer (`notesBatchChanged` has no effect on this effect's dependencies).
- **How to fix:** Look up by file stem or path, push backlink changes to the open editor, and virtualise the list.
- **Done:** Backlinks are looked up by the note's file name and its path (`backlinkLookup` in `renderer/editor/backlinks.ts`), so a duplicate or a note whose file name was cleaned up finds its own links and not the original's. A link that uses only a first-line title no longer counts (decision: file name or path only). Markdown links `[text](Note.md)` are indexed as the path of the note (`light-index.ts`), and the index version is now 4, so an older index is rebuilt and existing notes get them. `IndexClient` says when the index changed (a note saved, changed or removed, or a scan ended), the main process sends `index:changed` to the windows, and the open note reads its backlinks again after a short pause. A list of more than 50 backlinks is drawn in a scrolling box that holds only the cards on screen (decision: recommended option). Tests: `tests/shared/light-index-markdown-links.test.ts`, `tests/workers/backlinks-by-file-name.test.ts`, `tests/main/index-changed-event.test.ts`, `tests/renderer/backlinks-list.test.tsx`. Not yet checked by hand in the app. Left as it was: the whole list is still read from the index in one query (no paging), and a link to a note of the same file name in another folder is shown under both notes. The link rename job also finds notes through this lookup, so notes that link by `[text](Note.md)` now go through a rename job too.

---

### ✅ 27. Tag rename and merge: blocks the app, wrong confirmation count, no progress
- **Category:** Partial
- **Effort & complexity:** Effort: Medium (1 to 2 days). Complexity: Medium. Make the job return early, count distinct notes, and show progress. Depends on issues 9 and 25.
- **Checklist:** L369
- **Where:** [`src/main/services/tag-service.ts`](file:///c:/Dev/Wrriter/src/main/services/tag-service.ts#L152-L190) · Lines 152–190
  Also [`src/renderer/components/TagTree.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/TagTree.tsx) (around line 330)
- **What happens:** It does go through `JobService` first and touches only `tags`. But `submitJob` is awaited, so the IPC call blocks until the whole job finishes. The confirmation note count adds per-tag counts, so a note with both a parent and child tag is counted twice. Merge is the same rename call, and there is no progress display.
- **Why it happens:** The job runs in the main process (issue 9) and the count is a sum, not a distinct count.
- **How to fix:** Return after the job is written and let it run in the background, count distinct notes, and show progress (issue 25).
- **Done:** `TagService.renameTag` now runs the job in the background and returns as soon as the job is saved, so the window is not left waiting. The index is told about the rewritten notes only after the job has ended (`JobService.submitJob` has a new optional hook, `onSettled`). The dialog asks the index for the exact number of notes with a new read-only request, `tag.countNotes` (decision: recommended option), which uses the distinct count that `TagService.getNotesCountForTag` already had, so a note with a tag and a child of it is counted once. The notice after starting says "Renaming tag #x across N notes" and progress shows in the pill from issue 25 ("Updating tags 120 of 3,400"), with the finish notice when the job ends. The sidebar tag counts, and the notes list of a selected tag, are read again when the index changes. Merge is the same job and has all of this. Tests: `tests/main/tag-rename-background.test.ts`, `tests/renderer/tag-actions.test.ts`; the two older tag service tests now wait for the background job. Not yet checked by hand in the app. Left as it was: the tree total in the sidebar (`buildTagTree`) still adds a child's count to its parent; it is shown only for a parent with no notes of its own. An interrupted tag job that resumes at the next start does not tell the index afterwards.

---

### ✅ 28. Archive and Trash tiles do nothing, and the active tile does not slide
- **Category:** Wrong
- **Effort & complexity:** Effort: Small (half a day to 1 day). Complexity: Low. Hide the two tiles until decided, drive tiles from one array and add the sliding highlight.
- **Checklist:** L184
- **Where:** [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L1717-L1790) · Lines 1717–1790
  Also [`src/renderer/styles/components.css`](file:///c:/Dev/Wrriter/src/renderer/styles/components.css#L308-L340) · Lines 308–340
- **What happens:** Archive and Trash tiles are drawn, highlight on click, and do nothing, although the decision they wait on (open item 9) is still open. The active highlight fades per tile at 100 ms instead of sliding at Base. The tiles are six hand-copied buttons, not "a list in code".
- **Why it happens:** Each button has its own background fade; there is no shared sliding element.
- **How to fix:** Hide the two tiles until decided (or build them), drive tiles from one array, and add the sliding highlight.
- **Done:** Decision (Krishna, open item 9): hide Archive and Trash until it is decided. The tiles now come from one list in code (`SIDEBAR_TILES` in `components/SidebarTiles.tsx`: Notes, Inbox, Tags, Search, still three to a row), and `MainWindow` draws them with `<SidebarTiles>` and one handler, `handleSelectTile`, instead of six copied buttons. The active highlight is a single element (`.tile-slider`) that slides to the active tile with a transform transition at Base on the Move curve; the active tile no longer paints its own fill. The Archive and Trash icons stay in `icons.tsx`, and a tile is added back as one more entry in the list once item 9 is decided. Tests: `tests/renderer/sidebar-tiles.test.tsx`. Not yet checked by hand in the app. Left as it was: with four tiles, Search sits alone on the second row.

---

### ✅ 29. The folder tree reads every folder in the vault every 2.5 seconds
- **Category:** Wrong
- **Effort & complexity:** Effort: Medium (2 days). Complexity: Medium. Load one level at a time on expand and refresh from watcher events instead of polling.
- **Checklist:** L185, L187, L207
- **Where:** [`src/main/services/folder-service.ts`](file:///c:/Dev/Wrriter/src/main/services/folder-service.ts#L35-L95) · Lines 35–95
  Also [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L520-L555) · Lines 520–555
- **What happens:** "Children loaded only on expand" is true for drawing only. `listFolders` reads every directory in the vault recursively on each call, and it is called every 2.5 seconds. Outside changes appear through that poll and window focus, not the watcher.
- **Why it happens:** The renderer polls instead of reacting to watcher events.
- **How to fix:** Load one level on expand, and refresh from watcher events instead of polling.
- **Done:** The 2.5 second timer in `MainWindow.tsx` is gone. Changes made outside Wrriter now arrive as events. The watcher callback in `main/index.ts` sends `folders:changed` when something that is not a note is created or deleted outside the dot folders and `attachments/` (`affectsFolderTree` in `watcher-adapter.ts`, `WindowService.broadcastFoldersChanged`, preload `folder.onChanged`), and the window reads the folders again after a short pause. When the index changes (`index:changed`) the window puts the counts from the index into the folders already on screen (`applyFolderCounts` in `folder-counts.ts`) and reads the note list again after the typing pauses, so saving a note never scans the folders on disk. The total note count is the sum of the index's folder counts, so the whole note list is no longer fetched just to count it. The window-focus refresh stays as a safety net, and the explicit refreshes after folder and import actions stay. Decision (Krishna): stop the polling and refresh from events; the folder list is not loaded one level at a time. Tests: `tests/renderer/folder-counts.test.ts`, `tests/main/folder-events.test.ts`, `tests/renderer/folder-refresh-wiring.test.ts`. Not yet checked by hand in the app. Left as it was: `FolderService.listFolders` still reads every directory when it does run (on a folder change, on focus and after folder actions), so loading one level at a time on expand would still help a vault with thousands of folders. It needs a new argument on `folder.list` and a lazily filled tree, which is an architecture change to plan separately. Notes created through Wrriter's own safe writes are not seen by the watcher, so the folder actions keep refreshing the tree themselves.

---

### ✅ 30. Outside changes to an open note: conflict copy result ignored
- **Category:** Partial
- **Effort & complexity:** Effort: Small (half a day). Complexity: Low. Check the write result before the notice, and number the `(External)` copies.
- **Checklist:** L233
- **Where:** [`src/renderer/editor/EditorHost.tsx`](file:///c:/Dev/Wrriter/src/renderer/editor/EditorHost.tsx#L1390-L1451) · Lines 1390–1451
- **What happens:** Quiet reload keeps the cursor and the deleted or renamed notice work. But the result of saving the `Name (External).md` copy is ignored, so a notice can say a copy exists when the write failed. A second conflict overwrites the first `(External)` file. Detection runs on a 2.5 second poll. One test greps source text.
- **Why it happens:** The write result is not checked, and the copy name does not get a number.
- **How to fix:** Check the write result before showing the notice, and number the copies.
- **Done:** The conflict copy is saved by `saveExternalCopy` (`renderer/editor/external-conflict.ts`), which looks at what really happened. It never overwrites a copy that exists: the first copy is `Name (External).md` and the next free number is used after that (`Name (External 2).md`). If a copy with exactly that version is already there, nothing new is written and the notice names it. If the write fails, the notice says no copy was made and why, in plain words, and the outside version is not marked as handled, so the next check tries again (the user is told once per outside version). The check of open notes now runs when main reports a change and when the window gets focus, with a 30 second timer as a backup instead of every 2.5 seconds (decision: recommended option). Tests: `tests/renderer/external-conflict.test.ts` (it runs the real code, unlike the older logic copies in `external-changes-regression.test.ts`). Not yet checked by hand in the app. Left as it was: while a copy cannot be made, saving the note's own text still replaces the outside version on disk; this fix makes sure the user is told and the copy is retried.

---

### ✅ 31. Deleting a note or folder also recycles its attachments
- **Category:** Wrong
- **Effort & complexity:** Effort: Small (half a day). Complexity: Low. Remove the attachment cleanup from delete and hash with a stream.
- **Checklist:** L445
- **Where:** [`src/main/services/note-service.ts`](file:///c:/Dev/Wrriter/src/main/services/note-service.ts#L80-L100) · Lines 80–100
  Also [`src/main/services/folder-service.ts`](file:///c:/Dev/Wrriter/src/main/services/folder-service.ts#L223) · Line 223
- **What happens:** The spec says attachments are never deleted with a note. Deleting a note or folder sends unreferenced attachment images to the Recycle Bin. The whole file is read into memory to hash it. The `attachments/` folder is "hidden" only inside Wrriter, not on disk.
- **Why it happens:** Delete code cleans up unreferenced attachments.
- **How to fix:** Remove that cleanup, and hash with a stream.
- **Done:** Deleting a note or a folder now sends only that note or folder to the Recycle Bin (`NoteService.deleteNote`, `FolderService.deleteFolder`); the attachments cleanup is gone. Decision (Krishna): never delete attachments with a note, as the checklist says. `SYSTEM.md` and `SCHEMA.md` still carried the 4 November exception that allowed recycling unused images, so both were corrected to match. Identical-file reuse in `saveAttachment` now hashes a stored file of the same size in pieces (`hashFile`, a read stream) instead of reading it whole into memory. The attachments folder is marked hidden on disk the first time an attachment is saved in a vault (`attrib +h` on Windows, nothing elsewhere; if it fails the attachment is still saved) (decision: recommended option). Tests: the delete tests in `tests/main/image-drop-regression.test.ts` now check the new rule, and `tests/main/attachment-hash-and-hide.test.ts`. Not yet checked by hand in the app. Left as it was: `IndexClient.getUnreferencedAttachments`, `getNotePathsInFolder` and the matching index query are now unused and could be removed; a dropped file or pasted image is still read into memory once, because the whole content is needed to save it.

---

### ✅ 32. Dropping a non-markdown file on the list or a folder copies it loose instead of making a note
- **Category:** Wrong
- **Effort & complexity:** Effort: Small (half a day). Complexity: Low. Small once Krishna decides which behaviour is right. Then fix the checklist and delete the dead path.
- **Checklist:** L454, L466
- **Where:** [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L1632-L1650) · Lines 1632–1650
  Also [`src/renderer/components/FolderTree.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/FolderTree.tsx#L458-L472) · Lines 458–472 and [`src/main/services/attachment-service.ts`](file:///c:/Dev/Wrriter/src/main/services/attachment-service.ts#L336-L445) · Lines 336–445
- **What happens:** L454 says any other file becomes a new note that holds it; L466 says other files are copied alongside. The code does the second. The "becomes a note" logic in `AttachmentService.importDroppedPath` is a dead fallback.
- **Why it happens:** Drops go to `import.start` (`ImportService`), which copies non-`.md` files as loose files.
- **How to fix:** Decide which behaviour is right (Krishna), fix the checklist, and delete the dead code path.
- **Done:** Decision (Krishna): a single file that is dropped on the note list or a folder, or picked with Import, and is not a note becomes a new note that holds it, titled with the file name (L454); the other files inside a folder that is imported are still copied alongside in the same structure (L466). `ImportService` now marks such a file (`asNote`) and makes the note with `AttachmentService.importFileAsNote`, one at a time so two files with the same name cannot pick the same note name; the note is numbered if its name is taken, counts as a note in the summary and shows progress like any item. The note now starts with `# <file name>`, so it is titled with the file name and not with the link text. The L466 checklist line was reworded so the two lines no longer contradict each other. Tests: `tests/main/dropped-file-becomes-note.test.ts`. Not yet checked by hand in the app. Left as it was: `AttachmentService.importDroppedPath` and the renderer fallbacks to it that never run (`attachment.importDroppedPath` is still a request channel) are not deleted, because removing them means changing the request list and its tests; its folder branch also wraps files inside folders in notes, which the real path does not do.

---

### ✅ 33. Dragging a note out to File Explorer needs a modifier key and drags the original file
- **Category:** Wrong
- **Effort & complexity:** Effort: Medium (1 to 2 days). Complexity: Medium. Drag a temporary copy and drop the modifier requirement. The OLE crash risk means it needs careful testing on Windows.
- **Checklist:** L460
- **Where:** [`src/renderer/components/NoteRow.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/NoteRow.tsx#L41-L77) · Lines 41–77
  Also [`src/main/services/window-service.ts`](file:///c:/Dev/Wrriter/src/main/services/window-service.ts#L464-L510) · Lines 464–510
- **What happens:** `startDrag` is real, with a real path and icon, but only fires when Shift, Ctrl or Alt is held. A plain drag stays internal. It drags the vault's own file, not a copy, so Explorer's same-drive default may move the note out of the vault (not tested). `NoteRow.tsx` still has 7 `[DEBUG-RENDERER]` console logs.
- **Why it happens:** A comment says the modifier avoids an OLE crash, and the code never copies first.
- **How to fix:** Drag a temporary copy, drop the modifier requirement (or document it), and remove the debug logs.
- **Done:** Explorer is now handed a temporary copy of the note, never the vault's own file (`createDragExportCopy` in `main/services/drag-export.ts`): a byte for byte copy with the same name and modified time in its own folder under the system temp folder, so a move in Explorer cannot take the note out of the vault. Copies older than an hour are removed at the next drag. Decision (Krishna): keep the modifier key and document it, because a plain drag carries the in-app payload that reordering, moving to a folder and link drops read, and a file drag cannot carry both. The key is in the shortcut list in Settings (`Shift+Drag`, Shift, Ctrl or Alt), and the checklist line says so. The eight `[DEBUG-RENDERER]` console messages in `NoteRow.tsx` are gone, and a failed start now shows a plain notice instead of a console error. Tests: `tests/main/drag-export.test.ts`, the DragOut test in `tests/main/drag-out.test.ts`, `tests/renderer/note-drag-out-wiring.test.ts`. Not yet checked by hand in Windows Explorer (the audit asks for careful testing there). Left as it was: the editor is told to save the note (`wrriter:flush-note`) just before the copy is made, but main does not wait for that save.

---

### ✅ 34. The tray icon image is corrupt
- **Category:** Partial
- **Effort & complexity:** Effort: Small (under half a day). Complexity: Low. Swap in a real icon file from the design set and add a test that loads it.
- **Checklist:** L423
- **Where:** [`src/main/platform/tray.ts`](file:///c:/Dev/Wrriter/src/main/platform/tray.ts#L21-L30) · Lines 21–30
- **What happens:** The menu (New quick note, Open Wrriter, Quit), click-to-open and keep-running-on by default work. But the embedded icon PNG fails to decode (zlib "invalid distance code", bad chunk CRCs), so the tray icon is likely blank or invisible. There is no `.ico` or icon file in `build/`.
- **Why it happens:** The PNG appears to be hand-written base64, and no test decodes it.
- **How to fix:** Replace it with a real icon file from the design set and add a test that loads it.
- **Done:** The icon is now drawn and encoded by `renderAppIconPng` (`main/platform/app-icon.ts`): a rounded square in the default yellow with three dark note lines, a valid 8-bit RGBA PNG at any size, always the same bytes. The tray uses it at 16 px with a 32 px picture for high-DPI screens (`createFromBuffer` and `addRepresentation`). The drag icon in `window-service.ts` had the same fault (its data chunk was cut short with a bad checksum, and the call that uses it swallows errors) and now uses the 32 px picture. Decision (Krishna): a simple generated icon now, replaced later by a designed one in this one place; no designed icon file exists in the project. Tests: `tests/main/app-icon.test.ts` decodes the icon with a strict PNG reader (`tests/main/png-test-helper.ts`: signature, every chunk checksum, header, inflate, pixels) and checks it is not blank; the tray and drag tests now check the picture they are given. Not yet checked by hand in the Windows tray. Left as it was: there is still no `.ico` or icon in `build/`, so the installer, the .exe and the taskbar entry use the default Electron icon; that needs a designed icon.

---

### ✅ 35. Dropped non-image files can break the editor, and "Copy" copies text
- **Category:** Partial
- **Effort & complexity:** Effort: Small (half a day to 1 day). Complexity: Low. Convert size to a string, set `fileType` on creation and copy the real file instead of text.
- **Checklist:** L448
- **Where:** [`src/renderer/editor/extensions/drop-handler.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/drop-handler.ts) (file chip creation)
  Also [`src/renderer/editor/extensions/file-chip.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/file-chip.ts#L50-L71) · Lines 50–71
- **What happens:** A chip created by a drop gets a numeric `size` attribute. ProseMirror's `renderSpec` throws "Invalid array passed to renderSpec" on numbers (reproduced on a stub document), so dropping a non-image file may break rendering. **Code reading only. Verify live.** The `fileType` attribute is missing until a tab reload. "Copy" puts the markdown text `[name](path)` on the clipboard, not the file. Open, Show in Explorer, Remove and `File not found: name` do work.
- **Why it happens:** `renderHTML` places a number as a DOM child, and the drag-drop test uses a mocked schema with no `renderHTML`.
- **How to fix:** Convert size to a string in `renderHTML`, set `fileType` at creation, copy the real file, and test with the real schema.
- **Done:** `FileChipNode.renderHTML` now only draws text: a number of bytes is shown in readable units (`15 KB`) and any other odd value is left out, so ProseMirror no longer throws "Invalid array passed to renderSpec". A chip made by a drop is built by `fileChipAttrsFor` (`file-chip.ts`), with the size as text and the type badge of the file (`PDF`, `DOC`...), so it is complete from the start and does not wait for a tab reload. "Copy" on a chip now puts the real file on the Windows clipboard, through a new read-only-style request `attachment.copyToClipboard` and `AttachmentService.copyAttachmentFile`, which only copies a file inside the vault and runs Windows PowerShell's `Set-Clipboard -LiteralPath` with the path passed in the environment, not in the command text; it is greyed out for a missing file, and a failure shows a plain notice. Decision (Krishna): copy the real file, which adds the capability of Wrriter starting Windows PowerShell for this one action. Tests: `tests/renderer/file-chip-render.test.ts` draws the real chip with the real schema through ProseMirror's own `renderSpec` (it reproduces the error before the fix), and `tests/main/attachment-copy-to-clipboard.test.ts`. Not yet checked by hand in Windows (paste the copied chip file into Explorer). Left as it was: pasting a file from the clipboard into a note is not part of this; the copied file pastes into Explorer, the desktop or an email.

---

### ✅ 36. Drop progress is a fake timer, and Cancel leaves an orphaned file
- **Category:** Hollow
- **Effort & complexity:** Effort: Medium (2 days). Complexity: Medium. Stream the copy with real byte progress, support cancel with cleanup, and map the drop position through later edits.
- **Checklist:** L453
- **Where:** [`src/renderer/editor/extensions/drop-handler.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/drop-handler.ts) (`progressTimer`, `isAborted`)
  Also [`src/main/services/attachment-service.ts`](file:///c:/Dev/Wrriter/src/main/services/attachment-service.ts#L265-L282) · Lines 265–282
- **What happens:** The progress bar is a `setInterval` adding 5% every 150 ms up to 90%. The copy is a single read, hash and write with no byte progress. Cancel only sets a flag, so the nodes are not inserted but the file is still copied into `attachments/` and left orphaned. Files over 2 GB fail to read. There is no placeholder for non-image files, and the insert position is the stale `dropPos`. The drop line, ordering, 500 MB confirmation, folder message and one-step Ctrl+Z are real.
- **Why it happens:** The copy does not report progress or accept a cancel.
- **How to fix:** Copy with a stream, report real bytes, delete the partial file on cancel, and map the drop position through later edits.
- **Done:** `AttachmentService.saveDroppedFile` now copies in pieces (a read stream through a meter that hashes and counts bytes, into a hidden unfinished file `attachments/.wr-copy-<random>.tmp`), so a file is never held in memory whole and files over 2 GB work. Only when the copy is complete is it finished one file at a time: a stored file with exactly the same bytes is reused (and the unfinished one removed), otherwise it is renamed to its final name, numbered if taken. A cancel (or an error) removes the unfinished file, so nothing is left behind; unfinished files older than a day (a crash) are removed at the next drop. The window names each copy with a `jobId`; `attachment.saveDroppedFile` takes it (optional) and sends `attachment:save-progress` with the real bytes (at most about ten a second, and always the last), and the new request `attachment.cancelSave` stops that copy. The fake timer in `drop-handler.ts` is gone: the progress bar follows the bytes (a share per file plus the bytes of the one being copied, 100% only when the file is in). A "Copying ..." mark is shown in the note at the place of the drop at once, for any file, and follows later edits, so the files are inserted where the drop was (placement rule re-applied there), in one step for Ctrl+Z. Decision (Krishna): Cancel keeps the files that already finished and inserts them; it only stops the one being copied and the ones after it. Tests: `tests/main/attachment-streaming-save.test.ts`, `tests/renderer/drop-progress-regression.test.ts`; `tests/renderer/drag-drop-editor.test.ts` cancel test rewritten for the new rule. Not yet checked by hand with a large file. Left as it was: a failed copy shows no message (as before).

---

### ✅ 37. Quick capture: three edge-case bugs
- **Category:** Partial
- **Effort & complexity:** Effort: Small (1 day). Complexity: Low. Three small edge cases: empty path guard, flush before move, and attachment path from the final note location.
- **Checklist:** L435, L462
- **Where:** [`src/main/services/capture-service.ts`](file:///c:/Dev/Wrriter/src/main/services/capture-service.ts#L338-L352) · Lines 338–352
  Also [`src/renderer/windows/capture/CaptureWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/capture/CaptureWindow.tsx#L114-L119) · Lines 114–119 and [`src/shared/domain/attachments.ts`](file:///c:/Dev/Wrriter/src/shared/domain/attachments.ts#L152-L161) · Lines 152–161
- **What happens:**
  - "Open in main window" on an empty note saves an empty-string tab path.
  - Text typed in the last second is not flushed before the note moves.
  - An image pasted or dropped before the first save gets the path `attachments/x.png`, which is a broken link once the note lives in `Inbox/` (it should be `../attachments/x.png`).
  - No test covers drops in the capture or pop-out windows.
- **Why it happens:** No guard for empty path, no flush step, and the relative path is computed from the empty note path.
- **How to fix:** Guard the empty case, flush before the move, and compute attachment paths from the final note location.
- **Done:** All four share one cause: a quick note has no path until its first save, and the window treated it as a note at the vault root and moved it without finishing the save. 1) `CaptureService.openInMainWindow` adds no tab and sends no "opened" message when it is given no path (it still shows the main window and closes the capture window). From the window, an empty note now shows the notice "There is nothing to open yet. Type something first." and nothing is sent (the request itself already refused an empty path, so the button did nothing without saying why). 2) "Open in main window" now asks the editor to save first and waits for it (`wrriter:flush-note` with a `pending` list, answered by `EditorHost` with `flushOpenTabs`), then reads the note's path, so text typed in the last second is in the file and a note that was never saved gets its path; if the save fails the note is not moved and a notice says so. The waiting autosave is cancelled by that flush, so it cannot save the note a second time as "Title 2". 3) `EditorHost` gives paste, drop and the chip actions (open, show in Explorer, copy) the path `Inbox/Quick note.md` for a quick note that is not saved yet, through `attachmentNotePath` in the new `renderer/editor/quick-capture.ts`, so the link is `../attachments/x.png`, the same as once the note is in `Inbox/`. 4) Tests: `tests/renderer/quick-capture-regression.test.ts` (new, includes drops in the capture window before and after the first save and in a pop-out window in a subfolder) and two tests in `tests/main/capture-service.test.ts` (one also ties the `Inbox` folder to what the service really does). Decision (Claude, not asked): an empty note shows a notice instead of closing the capture window or opening an empty main window. Not yet checked by hand: type, then press the button within a second; paste an image into a fresh capture and open it in the main window. Left as it was: an image link written before this fix stays `attachments/x.png` in an existing note.

---

### ✅ 38. Capture window: no "fixed vault" setting, and editor calls fail after a hidden start
- **Category:** Partial
- **Effort & complexity:** Effort: Medium (1 to 2 days). Complexity: Medium. New Settings control and routing editor IPC to the capture vault. Shares its root cause with issue 7.
- **Checklist:** L436, L441, L473
- **Where:** [`src/main/services/capture-service.ts`](file:///c:/Dev/Wrriter/src/main/services/capture-service.ts#L188-L207) · Lines 188–207
  Also [`src/renderer/components/SettingsWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/SettingsWindow.tsx) (no `captureVault` control) and [`src/main/index.ts`](file:///c:/Dev/Wrriter/src/main/index.ts#L109-L118) · Lines 109–118
- **What happens:** The back end resolves a fixed `captureVault`, but no Settings control lets the user pick one. Editor calls (`note.read`, attachments) use `WindowService`'s active vault, not the capture target, so a fixed vault different from the active one would break follow-up reads. After a `--quick-note` or hidden start, `activeVault` is null until a main window exists, so editor calls in the capture window return `vaultUnavailable`. The `--quick-note` flag itself works.
- **Why it happens:** Same root cause as issue 7.
- **How to fix:** Add the Settings control, route editor IPC to the capture target vault, and set the active vault before the capture window opens.
- **Done:** 1) Settings, System tab, has a new "Quick capture goes to" control: "The vault I used last" or one vault by name, saved as `captureVault` (choices in `renderer/components/capture-vault-choice.ts`; a stored vault that was removed is shown as the last used one, as capture itself falls back). 2) `WindowService.ensureActiveVault()` sets the active vault when there is no main window, and `CaptureService` calls it before it opens quick capture or a pop-out, so after `--quick-note` or `--hidden` the editor's calls no longer return `vaultUnavailable`. 3) Each capture or pop-out window is registered with its vault (`registerWindowVault` by web contents id, forgotten when it closes) and the editor channels `note.read`, `note.save` and all `attachment.*` calls that use a vault look it up from the sender (`vaultFor`), falling back to the active vault, so a fixed capture vault that differs from the main window's vault gets its own notes and attachments. A pop-out is registered with the vault the app is using (the note comes from there), not with the capture vault. A window prepared in advance (ready mode) is registered again with the current choice when it is shown. Decision (Krishna): windows keep their own vault (a new rule: editor calls follow the window, not only one global vault). Tests: `tests/main/capture-vault-routing.test.ts` (routing by window, hidden start, registering and forgetting, the Settings wiring) and `tests/renderer/capture-vault-choice.test.ts`; the mocks of the two older capture tests got the new methods. Not yet checked by hand: choose a second vault in Settings, press the shortcut, paste an image, and open the capture from a `--quick-note` start. Left as it was, not covered by this fix: in a capture window on another vault, images still preview from the app's vault (the `wrriter-vault://` links use the active vault) and wikilink suggestions come from the active vault's index; note-list, folder, tag and index channels, which the capture window does not use, still use the active vault.

---

### ✅ 39. Pop-out windows stay in sync by polling the disk, and the sync event is dead code
- **Category:** Partial
- **Effort & complexity:** Effort: Small (1 day). Complexity: Medium. Send `note:saved` from main after each save and reload from it in other windows without echo loops.
- **Checklist:** L439, L474
- **Where:** [`src/renderer/editor/EditorHost.tsx`](file:///c:/Dev/Wrriter/src/renderer/editor/EditorHost.tsx#L1389-L1491) · Lines 1389–1491
  Also [`src/preload/index.ts`](file:///c:/Dev/Wrriter/src/preload/index.ts#L161) · Line 161 and [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L942) · Line 942
- **What happens:** The three entry points (note menu, tab menu, palette), one window per note, survive-main-close and no-restart-reopen are real. But "stays in step" is each editor polling the disk every 2.5 seconds and on focus. The `note:saved` event the preload and `MainWindow` listen for is never sent from main. If both windows have unsaved edits, the second gets a `Name (External).md` conflict copy. There is no multi-window test.
- **Why it happens:** No main-process broadcast on save.
- **How to fix:** Send `note:saved` from main after each save and let other windows reload from it.
- **Done:** Part of this was already in place from earlier fixes: the editor's poll is only a 30 second backup (`EXTERNAL_CHECK_SAFETY_MS`), the preload turns `note:saved` into the window event, and the editor and `MainWindow` check at once when it arrives; main sent it for changes made outside Wrriter (file watcher) and for link-update jobs. What was missing was the case in the title: a save made in Wrriter itself. The `note.save` handler told no one, and the file watcher ignores Wrriter's own writes, so a save in one window reached the others only at their next focus or backup check. `WindowService` now sends `note:saved` with the saved path after every successful `note.save` (`broadcastNoteSaved`), to every other window that shows the same vault: not to the window that saved (no echo, no extra read), not to a window on another vault, and nothing when the save failed. Tests: `tests/main/note-saved-broadcast.test.ts` (several windows, with the editor's own `subscribeToNoteSaved` on each); a mock in `tests/main/capture-vault-routing.test.ts` got `getAllWindows`. Left as it was, on purpose: if both windows have unsaved edits, the second to save still keeps the other version as a `Name (External).md` copy, which protects text from being lost; it now shows when the first window saves, not up to 30 seconds later. Also not covered: quick notes saved by the capture window (`capture.saveQuickNote`) do not send the event. Not yet checked by hand with a real pop-out (type in one window, see the other change without clicking it).

---

### ✅ 40. Close to tray: windows made from capture have no tray handling, and the rebuild time is mocked
- **Category:** Partial
- **Effort & complexity:** Effort: Medium (1 day). Complexity: Medium. Route every main-window creation through one function, then time the real rebuild in the packaged app.
- **Checklist:** L424
- **Where:** [`src/main/app/app-lifecycle.ts`](file:///c:/Dev/Wrriter/src/main/app/app-lifecycle.ts#L146-L154) · Lines 146–154
  Also [`src/main/services/capture-service.ts`](file:///c:/Dev/Wrriter/src/main/services/capture-service.ts#L355) · Line 355 and [`tests/main/tray-idle-measurement.test.ts`](file:///c:/Dev/Wrriter/tests/main/tray-idle-measurement.test.ts#L143-L171) · Lines 143–171
- **What happens:** Destroying the window on close is real. The "under 500 ms" rebuild is timed with `createMainWindow` mocked, so it is not a real timing. `CaptureService.openInMainWindow` calls `createMainWindow()` directly, so that main window has no close-to-tray handler, ready-to-show wiring or lag monitor.
- **Why it happens:** Window creation is split across two code paths.
- **How to fix:** Route every main-window creation through one function, and time the real rebuild in the packaged app.
- **Done:** 1) `AppLifecycle.openMainWindow` is now the only place a main window is made. `CaptureService` has a new `setMainWindowOpener`, and `main/index.ts` gives it `appLifecycle.openMainWindow`, so "Open in main window" in the capture window gets the close-to-tray handler, the show at `ready-to-show` (it no longer shows the window before it is ready), the lag monitor and the timing. Without an opener it still calls `createMainWindow` as before. 2) Two requests at the same moment (the tray and the capture window) wait for one window instead of making two, each with its own close handler. 3) The real time to open the window is no longer only held in memory: when the window is ready, the running app adds a line such as `main window ready in 312 ms (opened again after closing to the tray)` to `logs/performance.log` (Settings, Open log folder). 4) The two tests that time a reopen with `createMainWindow` stubbed (`tray-idle-measurement.test.ts`, `app-lifecycle.test.ts`) now say they measure only the lifecycle's own work. Tests: `tests/main/main-window-single-path.test.ts`; mocks in `vault-switch-wiring.test.ts` got the new method. **Not done, needs you:** the real "under 500 ms" number has not been measured. Close Wrriter to the tray, open it from the tray in a packaged build, and read the new line in `performance.log`; record it in the PERFORMANCE.md measurements and CHANGELOG_INTERNAL.md with the machine and whether Windows Defender was on.

---

### ✅ 41. Two quick-capture approaches were never really built or measured
- **Category:** Hollow
- **Effort & complexity:** Effort: Medium (2 to 3 days). Complexity: Medium. Mostly measuring in the packaged build and writing the report. Krishna must record a choice.
- **Checklist:** L437, L475
- **Where:** [`src/main/services/capture-service.ts`](file:///c:/Dev/Wrriter/src/main/services/capture-service.ts#L81-L152) · Lines 81–152
  Also [`tests/main/capture-benchmark.test.ts`](file:///c:/Dev/Wrriter/tests/main/capture-benchmark.test.ts#L131-L181) · Lines 131–181 and [`src/main/windows/window-factory.ts`](file:///c:/Dev/Wrriter/src/main/windows/window-factory.ts#L122-L125) · Lines 122–125
- **What happens:** Nothing calls `setCaptureMode` and no setting exists, so the "ready" (pre-warmed) mode is unreachable. It would not be hidden anyway, because `createSecureWindow` shows every window on `ready-to-show`, and the pre-warmed window has no `closed` handler. The "report" is a template string that is never printed or written. Its numbers are constants: `+120` for the entrance, "~18 MB saved", "+24 MB", "~35 ms", and the memory figure is the test process's Node RSS. No report exists and no choice by Krishna is recorded.
- **Why it happens:** The benchmark test mocks Electron and prints hard-coded numbers.
- **How to fix:** Make the mode reachable and hidden-capable, measure both in the packaged app, write the report, and record the choice.
- **Done (built), not yet measured:** 1) New setting `captureMode` (`on-demand` default, or `ready`) with a "Quick capture window" choice in Settings, System. It is applied at startup and when saved, without a restart. 2) `createSecureWindow` takes `showOnReady: false`, so the prepared window really stays hidden until the shortcut. 3) `CaptureService` now handles the ready mode properly: the shortcut waits for a window that is still being prepared (it never makes two), the window in use is replaced by a new hidden one every time it closes (before, only the first shortcut was fast), a prepared window that is closed or a mode changed meanwhile is forgotten, and leaving the ready mode closes the prepared window. 4) The running app writes real numbers to `logs/performance.log`: `quick capture visible in N ms (on demand|ready)` and `quick capture window kept ready (prepared in N ms)`, each with the memory of all Wrriter processes from Electron (`app.getAppMetrics`). 5) The fake report is gone: `tests/main/capture-benchmark.test.ts` (constants, a template string never printed, and the test process's memory) was deleted and replaced by `tests/main/capture-modes.test.ts`, which tests the behaviour. 6) PERFORMANCE.md has a "Measuring the two quick capture approaches" section and its release checklist line for capture is unticked, because it claimed a report that did not exist. Decision (Krishna): build both and measure. **Not done, needs you:** measure both modes in a packaged build as described in PERFORMANCE.md, record the numbers in CHANGELOG_INTERNAL.md, and record which approach to ship. The default stays on demand until then. Known limits: "visible" is the first frame, not the moment the caret blinks; a kept-ready window is built with the theme and accent of when it was prepared (theme changes reach it through the cross-window sync, not checked by hand).

---

### ✅ 42. Index worker idle shutdown is never turned on
- **Category:** Hollow
- **Effort & complexity:** Effort: Small (1 day). Complexity: Low. Add the setting and wire it. The real memory measurement needs the packaged app.
- **Checklist:** L429
- **Where:** [`src/main/app/app-lifecycle.ts`](file:///c:/Dev/Wrriter/src/main/app/app-lifecycle.ts#L19) · Lines 19, 58 and 272
  Also [`src/main/index.ts`](file:///c:/Dev/Wrriter/src/main/index.ts#L105-L112) · Lines 105–112
- **What happens:** `shutdownIndexWorkerOnIdle` is never passed in and has no setting or UI, so it is always false. The "memory saved vs start time" measurement is the vitest process's `heapUsed` with a mock index client. No choice by Krishna is recorded.
- **Why it happens:** The option exists in code but nothing connects it.
- **How to fix:** Add the setting, wire it, measure real memory in the packaged app, and record the decision.
- **Done (wired), not yet measured:** 1) New setting `shutdownIndexWorkerOnIdle` (off by default) with a checkbox "Save memory while idle in the tray" in Settings, System (offered only while keep running in the background is on). `AppLifecycle` reads the saved setting at startup and takes a change at once, without a restart; the old constructor option now only overrides it in tests. 2) `WindowService.pauseForTrayIdle` shuts the worker down only when no other window is showing, and says whether it did (it now returns true or false). Without this, a pop-out or capture window left open after the main window is closed would lose the index (a rename there rewrites links through it). 3) The running app writes real numbers to `logs/performance.log`: the memory of all Wrriter processes idle in the tray before the next open, with whether the worker was shut down, and the real time the worker took to start again. 4) The old test that printed the vitest process's `heapUsed` with a fake index client now only checks behaviour, and says so. Tests: `tests/main/index-idle-shutdown.test.ts`. PERFORMANCE.md has a "Measuring the index worker idle shutdown" section. **Not done, needs you:** measure with the setting off and on in a packaged build as described there, record the numbers in CHANGELOG_INTERNAL.md, and record the choice (PERFORMANCE.md 35 says Krishna chooses). The default stays off until then. Known limit: with the setting on, wikilink suggestions in a quick capture window opened while idle are empty until the main window is opened (the Settings text says so).

---

### ✅ 43. The window has no visible 16 px corners
- **Category:** Wrong
- **Effort & complexity:** Effort: Medium (1 to 2 days). Complexity: Medium. Needs checks on Windows 10 and 11. Either accept square corners and change the spec, or go transparent and lose resize and snap.
- **Checklist:** L120, L180
- **Where:** [`src/renderer/components/WindowShell.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/WindowShell.tsx#L100-L110) · Lines 100–110
- **What happens:** The 40 px toolbar and dragging work, but the corners are not drawn on any Windows version. No window check was recorded on Windows 10 or 11 (see Part B, B2).
- **Why it happens:** The 16 px radius is on an inner div of an opaque, non-transparent window, so the OS paints square corners around it.
- **How to fix:** Test on Windows 10 and 11, then either use a transparent window (and give up resize and snap, per ADR-W06) or accept square corners and update the spec.
- **Done (spec and code made honest), hands-on check not run:** The choice between the two options was already made: Question 1 (decided in Setup, ADR-W06) says resizing, maximising and snapping win, and Wrriter uses the corners Windows draws, so a transparent window is not used. 1) `WindowShell` and `CaptureWindow` no longer put a 16 px `borderRadius` on an inner div of the opaque window, which showed nothing and only bent the one pixel edge line away from the real corners; the edge line now follows the window edge as Windows shapes it (square on Windows 10, about 8 px rounded on Windows 11). 2) ADR-W06 now says plainly that Windows draws the corners and that the 16 px corners of the mockup are not drawn on any Windows version; the UI hand-off, ARCHITECTURE.md, RELEASE_NOTES.md and the phases plan no longer promise 16 px window corners, and the phases line that ticked the Windows 10 and 11 window check is unticked. 3) Tests: `tests/renderer/window-corners.test.tsx` (the shell and capture window have no inner radius, and the window stays opaque with its system frame so it can be resized and snapped). **Not done, needs you:** run the window check on a Windows 10 machine and a clean Windows 11 machine as listed in ADR-W06 and record it there (this is audit item B2), and look at the corners on both to confirm they look right with the straight edge line. Left as it was: other 16 px radii (menus, dialogs, tiles) are not window corners and stay.

---

### ✅ 44. Typing touches: selection fade does not exist, and the test condition is not "all animations on"
- **Category:** Hollow
- **Effort & complexity:** Effort: Medium (2 days). Complexity: Medium. Apply the selection fade, surface the cut notice, and build a key-to-paint measurement in the real editor.
- **Checklist:** L318, L332
- **Where:** [`src/renderer/editor/extensions/typing-touches.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/typing-touches.ts#L100-L262) · Lines 100–262
  Also [`src/renderer/styles/components.css`](file:///c:/Dev/Wrriter/src/renderer/styles/components.css#L2911) · Line 2911
- **What happens:** Caret glide and the new-letter fade are real. `.wr-selection-fade` exists only as CSS and no code applies it. Nothing calls `stepAsideNewLetterFade` or `subscribeTypingTouchCutStage`, so there is no way to tell Krishna. In a 1 MB note the new-letter fade is automatically off (cut above 500,000 characters), so "key press to letter with all animations on" is not what is measured. That test times `state.apply` on a toy schema, with no DOM or paint.
- **Why it happens:** The selection fade was never wired up, and the latency test measures the plugin alone.
- **How to fix:** Apply the selection fade class, surface the cut notice, and measure key-to-paint in the real editor.
- **Done (built), real numbers not yet taken:** 1) The selection fade now exists. A `::selection` transition does nothing in browsers, so the plugin draws the selected range with an inline decoration `.wr-selection-fade` whose highlight fades in at Fast (a real animation), and hides the browser's own highlight only while that one is drawn (`wr-sel-fade-on` on the editor), so a selection is never invisible. It is not drawn for a caret, a selection over 20,000 characters (the browser's highlight still shows), reduced motion, or once the caret glide and selection fade are stepped aside; while a selection is being changed (shift + arrow, drag) it does not fade in again at every step. 2) The cut notice: when a large note cuts the new-letter fade, the plugin tells the subscribers (without changing the stage other notes start from), and `EditorHost` subscribes with `subscribeTypingTouchCutStage` and shows "This note is large, so the letter fade is turned off to keep typing fast." once per stage in the window. 3) Key press to paint is measured in the real editor: `KeyToPaintMeter` times the key down to two animation frames after the change; in a development build `window.wrriterTypingTouches` has `allOn()` (forces every touch on, even in a 1 MB note, with no keystroke counted as fast), `stats()` (count, median, p99) and `normal()`. 4) The unit latency test now really has every touch on (it asserts the fade decorations exist and nothing is cut), and a second test covers the normal size cut; both say they time the plugin only. Tests: `tests/renderer/typing-touches-wiring.test.ts`, `tests/renderer/typing-touches.test.ts`. PERFORMANCE.md has "Measuring key press to letter (typing touches)". Decision (Claude, not asked): the large note notice is shown to the user once per window; if you would rather keep it for the developer only, remove the subscription in `EditorHost`. **Not done, needs you:** take the numbers in the editor as described in PERFORMANCE.md (all on, and normal, in a 1 MB note) and record them in CHANGELOG_INTERNAL.md; also look at the selection fade by eye in light and dark themes.

---

### ✅ 45. Command palette: many shortcuts and right-click actions have no command
- **Category:** Partial
- **Effort & complexity:** Effort: Medium (2 to 3 days). Complexity: Medium. Generate commands from the right-click menus and `SHORTCUTS`, and route the theme toggle through the settings path.
- **Checklist:** L302, L303, L304, L190
- **Where:** [`src/renderer/palette/command-registry.ts`](file:///c:/Dev/Wrriter/src/renderer/palette/command-registry.ts)
  Also [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L1355-L1370) · Lines 1355–1370 and 2174–2243
- **What happens:**
  - Missing commands: rename (F2), undo, redo, move block, paste plain text, bold, italic, strike, copy wikilink, rename or delete folder, folder Show in File Explorer, rename vault, remove or locate vault, rename and merge tag, and the file-chip actions. Pin has no shortcut.
  - Shortcut text beside each command is typed by hand, not read from `SHORTCUTS`.
  - "Toggle light/dark theme" sets `data-theme` directly and skips the cross-fade, the broadcast and saved settings.
  - Commands are registered in a `useEffect` that re-runs on every `notes` change; there is no "prepared after first paint" step.
- **Why it happens:** Registration was done by hand for a subset.
- **How to fix:** Generate commands from the right-click menus and from `SHORTCUTS`, route the theme toggle through the settings path, and register once.
- **Done (built), not yet tried by hand:** 1) Shortcut text is read from `SHORTCUTS` (`palette/app-commands.ts`: `COMMAND_SHORTCUT_IDS`, `applyShortcuts`), and no command in `MainWindow` types its shortcut any more (the two move-note items in the note menu read it too). A test fails if any shortcut has neither a palette command nor a written reason (`SHORTCUTS_WITHOUT_COMMAND`: drag a note out, the palette itself, F3 and Shift+F3 which only work with the find bar open, and the global quick capture key). Bold, italic and strikethrough already had palette commands (an earlier fix) and now show their shortcuts. 2) New commands: Rename note (F2), Undo, Redo, Move block up and down, Paste as plain text, Copy wikilink, Rename folder, Delete folder, Show folder in File Explorer, Rename vault, Remove vault from Wrriter, Locate vault, Rename tag, Merge tag into, and the file chip actions Open file, Show file in File Explorer, Copy file and Remove file from note. Each fires a window event and the part of the app that owns the menu listens and runs the same code as its menu item, on what is selected: the open note, the selected folder, the selected tag, the active vault (the first missing vault for Locate), the selected file chip. They are only offered when there is something to act on. The folder and tag commands first show the sidebar and the right tile, and the vault commands open the vault menu first. The file chip menu now calls one function (`runFileChipAction`) that the palette shares. 3) "Toggle light / dark theme" and the Settings theme buttons now both use `applyThemeChoice` (`renderer/theme-change.ts`): cross-fade, tell the other windows, save the setting. 4) The commands are built by one builder that is replaced at every render and registered once after the first paint, when the browser is idle (`latest-commands.ts`); each command runs, and says whether it is offered, from the latest version, so nothing is registered again when the note list changes. Tests: `tests/renderer/palette-coverage.test.ts`; three older source-reading tests were updated for the moved code. **Not done:** Pin note still has no shortcut, because the shortcut list (the spec) defines none; choosing a key for it is for Krishna. **Needs checking by hand:** run each new command with its target (folder, tag, vault, file chip selected), and the theme toggle with another window open.

---

### ✅ 46. Version 2 encryption code was built before Version 1 was finished
- **Category:** Wrong (scope)
- **Effort & complexity:** Effort: Small (half a day to 1 day). Complexity: Low. Move or remove dormant code and the per-request header read. Needs Krishna to accept or reject it.
- **Checklist:** L445 (and the "no V2 or V3 before M5" rule at the top of the file)
- **Where:** [`src/main/services/attachment-crypto.ts`](file:///c:/Dev/Wrriter/src/main/services/attachment-crypto.ts)
  Also [`src/main/platform/vault-protocol.ts`](file:///c:/Dev/Wrriter/src/main/platform/vault-protocol.ts#L93-L125) · Lines 93–125 and [`src/main/services/image-downloader.ts`](file:///c:/Dev/Wrriter/src/main/services/image-downloader.ts#L202-L240) · Lines 202–240
- **What happens:** AES-256-GCM attachment encryption (a `WRRENC01` header and a `VaultKeyProvider` interface) belongs to Version 2 section 4. It is wired into the vault protocol (which reads 36 header bytes on every file request) and the image downloader, with its own test file. `window-service.ts` line 471 also refuses to drag out `.wrrc` and `.wrrenc` files. It is dormant: `setVaultKeyProvider` is never called in production. `docs/encrypted-format.md` does not exist.
- **Why it happens:** It arrived in commit `4aea9ce`, a "fix(tests)" commit.
- **How to fix:** Move it out of V1 (or ask Krishna to accept it), and remove the per-request header read until V2.
- **Done:** Decision (Krishna): remove it from Version 1. `attachment-crypto.ts` and `tests/main/attachment-crypto.test.ts` are deleted; `vault-protocol.ts` no longer has the key provider (`setVaultKeyProvider`, `getVaultKeyProvider`, the `keyProvider` argument) and no longer opens and reads 36 bytes of every file it serves, it hands the file to Electron as before; `image-downloader.ts` lost its `keyProvider` option and the encrypted branch, so every downloaded or dropped image goes through `AttachmentService`; the drag-out check in `window-service.ts` no longer knows `.wrrc` and `.wrrenc`. Nothing is lost: the code is in git history (commit `4aea9ce`) for Version 2, which should start from a written `docs/encrypted-format.md` (the plan in SCHEMA.md and ARCHITECTURE.md already names it) and bring the key provider back then. Tests: `tests/main/no-v2-encryption.test.ts` (the protocol does not open files and serves a file with the old header like any other, a path that escapes the vault is still refused, no source file mentions the old header or key provider, no `.wrrc` or `.wrrenc` in the drag-out check) and the two drag-out tests for encrypted extensions were replaced by one that says they are ordinary files. Left as it was: the Version 2 sections of SCHEMA.md and ARCHITECTURE.md describe the plan, not code, and stay.

---

## 💡 Tier 3: Partial, Polish & Edge Cases (Fix Last)

---

### ✅ 47. Missing editor elements: highlight, placeholders, pull quote
- **Category:** Missing (highlight, placeholders), Partial (pull quote)
- **Effort & complexity:** Effort: Large (3 to 5 days). Complexity: Medium. New highlight mark, placeholder extension and pull quote. Blocked on two UI decisions (open items 11 and 12).
- **Checklist:** L261, L265, L270
- **Where:** [`src/renderer/editor/extensions/marks.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/marks.ts) (only bold, italic, strike, code)
  Also [`src/renderer/editor/extensions/nodes.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/nodes.ts#L154-L185) · Lines 154–185
- **What happens:**
  - Highlight and coloured text: no mark and no CSS, so `==x==` stays plain text. (The checklist box is unticked, matching this.)
  - Placeholders: no text such as "Type / for commands" exists. Selected-text styling does exist.
  - Blockquote is built and tested although its box is unticked. A pull quote does not exist, and a `[!quote]` callout renders grey.
- **Why it happens:** These wait on UI hand-off decisions 1 and 2 (open items 11 and 12), and nothing is recorded as decided.
- **How to fix:** Get the two decisions, then build the mark and the pull quote, and add the placeholder extension.
- **Done:** Decisions (Krishna, both the recommended option): a highlight is saved as `<mark class="wr-m2">text</mark>` and coloured text as `<span class="wr-c3">text</span>` (the number is the colour, 1 to 5; a phrase is one or the other, never both), and `==text==` stays plain text saved word for word; a plain `>` is the blockquote and `> [!quote]` is the pull quote. New marks `highlight` and `textColor` (`marks.ts`) are read and written by the markdown converter (`parseInlineMarkdown`, `serializeInlineNodes`) with the `.mk` and `.fc1` to `.fc5` styles in `components.css`. A callout of type quote (any case) is drawn as the pull quote, with the rules, the large quote mark and the 30/38 text, and no header (`callout.ts`); other callout types are unchanged. A new placeholder extension (`placeholder.ts`) marks empty blocks: "Type / for commands" on an empty last line (also below other text), and Heading, List item, To-do, Write code and Write a note on the blocks the slash menu inserts; the old CSS-only rule that worked only on an empty note was replaced. The plain blockquote was already built and tested, so its box is ticked with this. Tests: `tests/renderer/highlight-pullquote-placeholder-regression.test.ts`; the three older callout assertions that said a quote stays grey were changed to match decision 2. Not yet checked by hand in the app. Left as they were: there is no toolbar or palette button to choose a highlight or text colour yet (the marks have `toggleHighlight(color)` and `toggleTextColor(color)` commands for it), a pull quote has no type dropdown or fold arrow, and an unedited note with `<mark>` or `<span>` tags in other forms keeps them as plain text.

---

### ✅ 48. Keyboard shortcuts for Bold, Italic and Strike do nothing
- **Category:** Missing
- **Effort & complexity:** Effort: Small (1 day). Complexity: Low. Add key handlers to the marks and connect `MainWindow` to `SHORTCUTS`. Krishna must settle the Ctrl+B conflict.
- **Checklist:** L304
- **Where:** [`src/shared/shortcuts.ts`](file:///c:/Dev/Wrriter/src/shared/shortcuts.ts#L130-L205) · Lines 130–205
  Also [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L1116-L1190) · Lines 1116–1190
- **What happens:** `SHORTCUTS` only feeds the read-only list in Settings. Real handlers use hard-coded literals. Ctrl+B is listed as both Bold and Toggle sidebar, and in practice only toggles the sidebar (even while text is selected). Ctrl+I and Ctrl+Shift+X have no handler. The marks have no `addKeyboardShortcuts`, and the only `Mod-` keys in the editor are z, y and Shift-z.
- **Why it happens:** The shortcut table and the handlers were never connected.
- **How to fix:** Resolve the Ctrl+B conflict (Krishna), add key handlers to the marks, and have `MainWindow` read `SHORTCUTS`.
- **Done:** Ctrl+B, Ctrl+I and Ctrl+Shift+X toggle Bold, Italic and Strikethrough in the editor (key handlers on the marks). The Ctrl+B conflict was settled as: Bold while the cursor is in a note, and show or hide the sidebar only when the cursor is anywhere else (the palette command Toggle sidebar is unchanged). Still open: `MainWindow` still uses shortcut text written in the code rather than reading `SHORTCUTS`, and the Settings list still shows Ctrl+B twice.

---

### ✅ 49. Slash menu details
- **Category:** Partial
- **Effort & complexity:** Effort: Medium (1 to 2 days). Complexity: Low. Several small fixes: hover, scroll into view, flip check, placeholders and image import through the attachment service.
- **Checklist:** L290
- **Where:** [`src/renderer/editor/extensions/slash-menu-items.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/slash-menu-items.ts#L12-L243) · Lines 12–243
  Also [`src/renderer/components/SlashMenu.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/SlashMenu.tsx#L123-L137) · Lines 123–137
- **What happens:** Twelve items in four groups, filtering, key wrap, the no-match state and flip-above are real. Gaps: no inserted block gets a placeholder; Image inserts a base64 data URL read by `FileReader` instead of using the attachment pipeline (a huge data URI lands in the note); mouse hover does not move the selection (`onMouseEnter` is empty); arrow-key selection never scrolls into view (the menu is capped at 388 px and 12 items plus 4 headers is taller); flip-above uses a fixed 400 px threshold without checking room above.
- **Why it happens:** Unfinished handler and no scroll-into-view call.
- **How to fix:** Fill in the hover handler, call `scrollIntoView` on the selected item, use the attachment service for images, and measure space before flipping.
- **Done:** Hovering an item now selects it (`onMouseMove` calls `setSlashMenuSelection`; mouse move and not mouse enter, so a list scrolling under a resting pointer does not steal the selection). The selected item scrolls into view with `scrollIntoView({ block: 'nearest' })`, and the list returns to the top, group title included, on the first item. The menu flips above only when it does not fit below and there is more room above, using its real height (`estimateSlashMenuHeight`, `shouldFlipAbove`) in place of the fixed 400 px. Image saves the picked file with `attachment.save` (the attachment pipeline, original file name, centred) and puts the short path in the note, never a base64 data URL; a failed save inserts nothing and shows a notice, and closing the picker removes its hidden input. Decision (Krishna, recommended option): the Table item inserts an empty table whose header cells show the grey "Column" placeholder, as the UI hand-off says. The other blocks already had placeholders from issue 47. Tests: `tests/renderer/slash-menu-details-regression.test.tsx`. Not yet checked by hand in the app. Left as they were: a Quote has no placeholder (the hand-off lists none), the list height is not shrunk when neither side has room for it, and the image is saved under the note it was inserted in even if the tab changes while the file is read.

---

### ✅ 50. Heading folding and block dragging: missing pieces
- **Category:** Partial
- **Effort & complexity:** Effort: Large (3 to 5 days). Complexity: High. Fold-aware cursor movement, nested handles, missing CSS and drag animations across several interacting extensions.
- **Checklist:** L275, L277, L278, L279, L281, L283
- **Where:** [`src/renderer/editor/extensions/heading-folding.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/heading-folding.ts)
  Also [`src/renderer/editor/extensions/block-drag.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/block-drag.ts#L35-L333) · Lines 35–333 and [`src/renderer/editor/extensions/block-handles.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/block-handles.ts#L84-L118) · Lines 84–118
- **What happens:**
  - The cursor does not skip folded text: hidden blocks are only `display:none`, so arrow keys can land in hidden text.
  - Handles exist only for top-level blocks. A whole list is one block with no per-item grips, and nothing inside callouts or quotes.
  - "Open heading folds to one row" adds a class (`wr-drag-folded`) with no CSS. A callout only gets `shut`, which is never removed on Escape or drop in place. There is no glide-back and no Base settle.
  - The "Drag to move" tooltip fires on mousedown on any handle, not when the pointer rests on a fold arrow or callout grab area. It is shown once and remembered.
  - Section folds are instant (`display:none`); only the arrow rotates. That is the allowed fallback, but no record of telling Krishna exists.
- **Why it happens:** Features were built to the minimum and the CSS and keymap pieces never added.
- **How to fix:** Add a keymap or transaction filter to skip folded ranges, per-item grips, the missing CSS, and the glide and settle animations.
- **Done:** The cursor no longer stays in folded text: a transaction filter in `heading-folding.ts` moves any selection that lands in a folded section (or a folded callout's body) out of it. Moving down lands after the folded part, moving up lands at the end of the heading, folding while the caret is inside also lands at the end of the heading, and a section at the end of the note sends the caret back to its heading. Handles now reach list and task items (one grip each, carrying nested items; the list itself has none) and the blocks inside callouts and quotes (`getHandleTargets` in `block-handles.ts`). Decision (Krishna, recommended option): a nested block moves only among the blocks of its own container (a list item among its list's items, a block inside a callout or quote inside that callout or quote), so a drop cannot break the note's structure; moving a block into a different list or container is left for a later task. "Open heading folds to one row" now works: the dragged heading hides its section and shows its arrow as folded (`wr-drag-folded`, `wr-drag-hidden`), an open callout hides its body with the same class, and `shut` is no longer used, so nothing is left behind after Escape or a drop in place. Escape glides the faint copy back to the block at Base, and a drop (in place or elsewhere) settles the block at Base; both are instant with reduced motion. The "Drag to move" tooltip now shows when the pointer rests for half a second on a fold arrow, a callout margin strip or a callout icon, is cancelled when the pointer leaves or presses, and still shows once and is remembered; it is no longer started by pressing any handle. Section folds stay instant (decision, Krishna, recommended option): the spec allows folding at once if a height animation risks the note, a collapse animation could not be watched or checked in this build, so only the arrow turns. This is the record that Krishna was told. Tests: `tests/renderer/folding-handles-drag-regression.test.ts`. Not yet checked by hand in the app; the position of the new grips (`.grip-nested`, `.grip-item` in `components.css`) and the look of the folded-for-drag row are worth a look. Left as they were: a heading inside a callout or quote has no handle, the whole list cannot be dragged as one unit (move its items, or use Alt+Up and Alt+Down), and the nested grips show when the pointer is over the container around them as well.

---

### ✅ 51. Code block Copy button does nothing, and language cannot be changed
- **Category:** Partial
- **Effort & complexity:** Effort: Small (half a day to 1 day). Complexity: Low. Add a copy click handler and a language picker to the code block header.
- **Checklist:** L267
- **Where:** [`src/renderer/editor/extensions/nodes.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/nodes.ts#L121-L135) · Lines 121–135
- **What happens:** The language header draws (uppercase, "TEXT" fallback), but the Copy pill has no click handler and the language can only be set with the ``` shortcut.
- **Why it happens:** No handlers were attached to the header elements.
- **How to fix:** Add a copy handler and a language picker.
- **Done:** The Copy pill copies the text of its block to the clipboard and says "Copied" for 1.5 seconds (or "Copy failed" if the clipboard refuses). The language label opens a list under it (Plain text, JavaScript, TypeScript, Python, JSON, HTML, CSS, Bash, SQL, Markdown, YAML, Java, C#, C++, Go, Rust) in the same look as the callout type list, with the current language checked; a language the list does not know, such as mermaid, is kept and shown too. Choosing one sets the language and the note is written with it after the fence (Plain text writes a bare fence). Both controls also work from the keyboard (Tab to reach them, Enter or Space). The clicks are handled by a new `code-block-header.ts`, registered by `CodeBlockNode`; the header markup change is in `nodes.ts`, with a few style lines in `components.css`. A Dataview block keeps its "Not run" label with no copy action. Tests: `tests/renderer/code-block-header-regression.test.ts`. Not yet checked by hand in the app. Left as it was: the list holds common languages only, with no box to type another one (the ``` shortcut still accepts any name).

---

### ✅ 52. Other editor and settings partials
- **Category:** Partial
- **Effort & complexity:** Effort: Large (4 to 6 days). Complexity: Medium. Seven unrelated sub-items (spell check, find, geometry tests, theme fade, motion, tooltips, menus). Split before starting.
- **Checklist:** L239, L249, L251, L255, L312, L319, L306, L287
- **Where:** [`src/renderer/editor/EditorHost.tsx`](file:///c:/Dev/Wrriter/src/renderer/editor/EditorHost.tsx#L877) · Line 877 and 1586–1602, [`src/main/services/window-service.ts`](file:///c:/Dev/Wrriter/src/main/services/window-service.ts#L236-L259) · Lines 236–259, [`src/renderer/motion/theme-transition.ts`](file:///c:/Dev/Wrriter/src/renderer/motion/theme-transition.ts)
- **What happens:**
  - Spell check: suggestions work, but no language is set (`setSpellCheckerLanguages` is never called), so it follows the OS, not English.
  - Find: only the active match unfolds a folded heading; other matches inside folds stay hidden but are counted. The 5,000-replacement speed test runs on a bare schema and the core function, not the real editor.
  - Note column: margin, 360 px floor and uncapped width exist, but the geometry tests are arithmetic on constants.
  - Theme cross-fade: real, with a Fast-fade fallback, but the Motion setting is not broadcast, the palette toggle skips it, reduced-motion rules miss the view-transition pseudo-elements, and `BroadcastChannel` across `file://` windows is unverified.
  - Motion list: tab close has no animation, there are no image glides (`flipGlide` is only used for note rows), heading folds are instant, and the match pulse uses `transform: scale` on an inline span, which likely has no effect.
  - Tooltip: the component works but is used in one place (the word count). The other 62 `title` attributes use the native OS tooltip.
  - Menus: there is no single `Menu` component. Five separate menus are kept to "one open" by a `wrriter:close-all-menus` window event.
- **Why it happens:** Spec details were not all carried through.
- **How to fix:** Set the spellcheck language, unfold all matches (or count only visible ones), and fix the listed animations and tooltips.
- **Done so far (this entry stays open, see Still open):** Split into its seven parts. Spell check: the session is set to US English (another English if US is missing) when the window session is set up (`platform/spellcheck.ts`, called from `window-factory.ts`). Find (decision, Krishna, recommended option): kept as it is. The active match unfolds its heading, and Next and Previous reach every match inside a fold and unfold each as it becomes active, as the checklist line says; unfolding every heading at once would wipe the user's folds on a common word. Theme cross-fade: the report was partly out of date (the palette toggle and Settings already use the fade through `applyThemeChoice`, and the Motion setting is already broadcast). Fixed what was left: with reduced motion the change is made at once with no view transition (`theme-transition.ts`), and the `::view-transition-*` pseudo-elements are instant under the Windows setting and the Reduced setting (`components.css`). Match pulse: it scaled an inline span, which ignores transform, so it is now a ring that grows and fades. Tooltips (decision, Krishna): every element with a `title` attribute now shows the app's own tooltip after half a second instead of the OS one (`tooltips.ts`, started in the main and capture windows). It takes the title off the element on hover and keeps an icon-only button named for screen readers in `aria-label`; the 67 places in the components are unchanged. Heading folds stay instant, as recorded in issue 50. Tests: `tests/main/spellcheck-language.test.ts`, `tests/renderer/editor-settings-partials-regression.test.ts`. Not yet checked by hand in the app.
- **Done (menus, approved plan):** There is now one `Menu` (`components/menu/Menu.tsx`: the box, `MenuItem`, `MenuDivider`, `MenuList` with submenus). "One open at a time" is a menu manager (`menu-manager.ts`: `openMenu`, `closeAllMenus`, `onMenusClosed`) and the Escape, click-outside and choice-closes behaviour is one hook (`useMenuBehaviour.ts`), instead of a copy in each menu. `EditorMenu`, `ContextMenu` (same props, so its six call sites did not change), `NotesPaneMenu` and `VaultMenu` are built on them, and `FolderTree`, `TagTree`, `MainWindow`, `EditorHost`, the command palette and the quick switcher use the manager. The `wrriter:close-all-menus` window event is gone. Look and markup are unchanged (same `lmenu`, `vi`, `vn`, `vmd` classes). Tests: `tests/renderer/menu-manager.test.ts`, `menu-component.test.tsx`, `menu-choice.test.tsx`; two older tests that only re-implemented the event now test the real manager. Not yet checked by hand in the app. Worth a look there: the vault menu is closed when its own right-click menu opens (this is how it worked before, since both closed each other through the event), and the Vault menu has no Escape key close, as before.
- **Done (first look at the menus in the app, Playwright):** Playwright is now in the project (`@playwright/test`, `npm run test:e2e`, files `tests/e2e/*.e2e.ts`, which `npm test` does not run). It starts the real built app on a throwaway vault and data folder. It found three real menu bugs, all now fixed and covered: (1) the editor three-dot menu never opened, because `MainWindow` closed it on the same click that opened it; (2) the "Move to folder" and "Move folder" flyouts were cut off by the row they hang from (`.vi` hides what overflows), so nothing was ever seen, and a click on the row closed a flyout that hovering had opened; (3) the vault menu's right-click menu closed the vault menu as it opened, so it never showed. A menu can now name a parent (`parentMenuId`) and the parent stays open. "Sort by" in the notes pane menu is now a flyout (to the left, over the list) with the current sort in the row and a check mark on the chosen one.
- **Done (layout, motion, windows, Playwright):** The note column is measured in the real layout (`note-column.e2e.ts`): 24 px default margin each side and the setting changes it, 88 px to the first line and 64 px below the last, no width cap in a wide window, and a 360 px floor with a sideways scroll bar in a narrow one. All pass. A tab now fades out at Fast when it is closed, and closes at once with reduced motion (`TabStrip.tsx`). An image now glides to its new place at Base when its alignment changes (`image.ts`, `flipGlide`). `BroadcastChannel` across the `file://` windows works: a theme or accent chosen in the main window reaches an open pop-out window (`windows.e2e.ts`).
- **Done (large notes, Playwright and a CPU profile):** Replace all of 5,000 matches in a 1 MB note now takes about 0.3 seconds in the real editor (it was 11 to 12 seconds; spec: under 1 second), opening that note about 1 second (it was 13) and the find box about 0.9 seconds (it was 4). Two causes, found with a profile (`PROFILE=1 npx playwright test tests/e2e/profile.e2e.ts`, or `PROFILE=open`): (1) the block handles made about 20,000 decorations in a note of 10,000 blocks, on every update, and ProseMirror looks through all of them for each block it draws; handles are now drawn only for the block under the pointer, the block holding the caret and folded headings (`block-handles.ts`; a note of 10,000 blocks makes at most 3), so typing and moving the caret in a big note is no longer slowed by them either; (2) Replace all made one step per match, and TipTap's changed-range code and the undo history map every step through all the others, so the time grew with the square of the steps; it is now one step that rebuilds only the blocks holding a match and keeps the other blocks as the very same nodes (`find-replace-core.ts`), which is also one undo step. Decision (Krishna, recommended option): handles for the hovered or caret block only. Tests: `tests/e2e/find-replace.e2e.ts` now asserts Replace all under 1 second, with ceilings for opening the note and the find box; `tests/e2e/handles.e2e.ts` (a grip appears for the block under the pointer and stays while the pointer goes to it, drags still move a block, the caret block has its grip, a folded heading keeps its arrow); `tests/renderer/replace-all-one-step-regression.test.ts`; the handle unit tests were rewritten for the new rule. Checklist line L251 is now true.
- **Found on the way (not fixed):** the first note opened after the app starts waits about 5.5 seconds, whatever the note (a tiny vault too): the first search-index call waits for the index worker to start. After that a note opens in milliseconds. A real user clicking a note soon after start would see it. Worth its own look (why the worker takes so long to start, and whether the first note can load without waiting for it).
- **Done (the last items):** Quitting right after an edit works. Checked in the real app: with text unsaved, a quit is held back, the note is saved, and then the app exits (about 0.2 seconds with the setting "keep running in the background" off, and the edit is on disk). With that setting on, closing the window hides it to the tray by design, and Quit from the tray ends the app (it sets "quitting" first, so the save-then-close ends with the app exiting). What looked like a hang was the test closing the app the way the window's X does, which keeps it in the tray; the test harness now starts the app with that setting off, which also made the Playwright run about twice as fast. Typing in a 1 MB note was measured (`find-replace.e2e.ts`): about 55 to 90 ms from key to the next frame, against about 12 ms in a small note; the rest is mostly the browser's own layout. The test has a loose ceiling (150 ms) to catch a return of the old per-key cost.
- **Issue 52 is complete.** All seven parts are done or decided: spell check set to English; find keeps matches in folds reachable with Next and Previous (decision); the replace-all speed and the note-column geometry measured in the real app; theme fade, accent and Motion setting reach other windows, with reduced motion respected; tab close, image alignment glide and the match pulse; every `title` shows the app's tooltip; one `Menu` for all menus; heading folds stay instant (decision, issue 50). Playwright runs 24 tests against the real app (`npm run test:e2e`).
- **Separate finding, not part of this issue:** the first note opened after the app starts waits about 5.5 seconds, whatever the note, because the first search-index call waits for the index worker to start (see above). It deserves its own task.

---

### ✅ 53. Search view and index details
- **Category:** Partial
- **Effort & complexity:** Effort: Large (3 to 5 days). Complexity: High. Touches the index worker, search snippets, first-index priority and tag counts, and needs large-vault tests.
- **Checklist:** L344, L347, L353, L367, L393, L405
- **Where:** [`src/workers/index/db.ts`](file:///c:/Dev/Wrriter/src/workers/index/db.ts#L8) · Line 8 and 560–600, [`src/workers/index/indexer.ts`](file:///c:/Dev/Wrriter/src/workers/index/indexer.ts#L62-L130) · Lines 62–130, [`src/renderer/components/TagTree.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/TagTree.tsx) (around line 228)
- **What happens:**
  - Search snippets are built by SQL for all returned rows (up to 100), not "only for rows on screen". Title-first ordering uses only the first word. `folder:` is case-sensitive while `tag:` is not.
  - First index: the active folder is always passed as empty, so "folder on screen first" never happens, and there is no low-priority mechanism.
  - Syncthing burst: batching code exists but the only test uses 20 files.
  - Tag tree: a parent with its own notes shows its direct count, one without shows the rolled-up count. With no tags in the index it reads every note from disk on each open.
  - Index version: code is at version 3, SCHEMA.md says 1.
  - Search and switcher speed: the switcher is timed on 50,000 in-memory titles (domain function only). Search is timed on 2,000 notes, not 50k.
- **Why it happens:** Features were built to work on small vaults.
- **How to fix:** Build snippets only for visible rows, pass the on-screen folder to the indexer, show consistent counts, and update SCHEMA.md.
- **Done:** (1) Snippets: a search now returns its rows without snippets (`withSnippets: false` in the index worker), and the window asks for the snippets of the rows it shows with a new request, `index.snippets` (query and up to 200 paths), and again as the list scrolls; a row is asked for once and an answer for an old search is thrown away (`loadSnippetsForRange` in `SearchView.tsx`; `VirtualList` reports the drawn rows with `onVisibleRangeChange`). Decision (Krishna, recommended option): fetch for rows as they scroll into view. First results on 50,000 notes took about 65 ms with the snippet work removed, against about 130 ms with it. (2) Title-first ordering: a title with every word of the query comes first, then a title with some word, then text-only matches, then newest first; percent and underscore in the query no longer act as wildcards. (3) `folder:` ignores case like `tag:` and `status:`. (4) First index: the folder of the note that was open last time is passed to the indexer at both starts (`first-index-folder.ts`; decision, Krishna: the open note's folder, nothing new saved), and the indexer now yields to waiting requests every few files, also for a burst of changed files (cooperative low priority; a worker thread has no operating-system priority to lower). (5) Syncthing burst: a test with 3,000 files arriving in pieces of 100 (one indexing pass, and a request gets in before it is done). (6) Tag counts: the index now returns, for every tag and every parent of a tag, its own notes (`count`) and the different notes under it, children included (`total`), a note counted once; the tag list shows that total for every tag (decision, Krishna: total of the tag and its children), which is also the length of the list a click shows. The old sum counted a note with a parent and a child tag twice. The tag list reads notes from disk only when there is no index or it failed, no longer when the index simply has no tags. (7) SCHEMA.md and the code agree on the index version (a test compares them). (8) Speed on 50,000 notes, in the index database with a real file: search 40 to 65 ms (spec: under 200 ms), snippets for 20 rows about 75 ms, quick switcher results from the index's title list about 14 ms (spec: under 30 ms), and building the 50,000 note index 8.6 s. Tests: `tests/workers/search-and-index-details-regression.test.ts`, `tests/renderer/search-lazy-snippets-regression.test.ts`, `tests/e2e/search.e2e.ts` (snippets in the real window for the rows on screen and for rows scrolled into view, `folder:WORK`, and a parent tag showing 3 and a parent with no notes of its own showing 2).
- **Found on the way and fixed (index version 5):** writing a note replaced its full-text row by path, in a column that has no index, so the whole full-text table was read for every note written. Indexing a vault took time that grew with the square of the number of notes: the 50,000 note test did not finish in 5 minutes before, and takes 8.6 seconds now. The full-text row now has the row number of the note and is found by that. The index version is 5, so an older index is deleted and rebuilt once when the app starts. This is the cost behind "first index" on a big vault.
- **Left as it was:** the search does not run again by itself when the index finishes or changes (typing a search in the first seconds after start, while the index is still being built, finds nothing or too little until the next key); the tag counts take about 0.2 s to work out on 50,000 notes with 33,000 tag rows each time the tag list is read; the first note opened after the app starts still waits for the index worker (see issue 52).

---

### ✅ 54. Smaller M1 gaps
- **Category:** Partial
- **Effort & complexity:** Effort: Large (4 to 6 days). Complexity: Medium. A long list of small items across vault reading, storage, names, startup, motion and docs. Split before starting.
- **Checklist:** L144, L152, L153, L163, L172, L190, L193, L194, L48–L55
- **Where:** [`src/main/services/vault-reader.ts`](file:///c:/Dev/Wrriter/src/main/services/vault-reader.ts#L92-L143) · Lines 92–143, [`src/main/store/app-data-store.ts`](file:///c:/Dev/Wrriter/src/main/store/app-data-store.ts#L100) · Lines 100 and 206–224, [`src/shared/domain/names.ts`](file:///c:/Dev/Wrriter/src/shared/domain/names.ts#L17) · Line 17, [`src/main/services/vault-service.ts`](file:///c:/Dev/Wrriter/src/main/services/vault-service.ts#L44-L80) · Lines 44–80
- **What happens:**
  - `VaultReader.listNotes` reads the full text of every note, returns everything unpaged, and turns any error into an empty list.
  - `AppDataStore`: the first-paint file has no version field. Versions are written but never read or migrated. `logs/` is never written to. A corrupt `vaults.json` or `settings.json` reads as empty and the next save overwrites it.
  - Names: `WINDOWS_MAX_PATH_TRADITIONAL=260` is defined and used nowhere, no test covers path length, the 100-character cap is also applied to folder names, and control characters are not rejected.
  - Startup: before the window exists it also runs `vaultService.initialize()` (sync `existsSync`) and reads the vault list and first-paint state.
  - Nested vault refusal checks only vaults already in `vaults.json`, not `.wrriter/vault.json` in a parent or child folder. "Documents\Wrriter" is built from the home folder, which breaks with OneDrive redirection.
  - Motion: no delete-collapse, list cross-fade on tile or vault change, or folder-opening animation. The pin glide cannot work because pinned and unpinned rows are separate lists.
  - Pane limits and window size are hard-coded with no recorded approval (default window is 1200 by 800, the hand-off says 1440 by 900).
  - Governance docs still say "No code exists yet", "none decided" and "no number measured yet", and no mockup images are in `docs/`.
- **Why it happens:** Spec details were skipped or left as first drafts.
- **How to fix:** Work through the list, adding tests for each.
- **Done:** (1) `VaultReader.listNotes` now reads only the first 8 KB of a note for its preview, takes options (`previews: false` for callers that read the notes themselves, `previewFor` so a folder list opens only that folder, `limit`), and returns an error when the vault cannot be read instead of an empty list. (2) `AppDataStore`: every file is read through one function that reads the version (no version = 1), runs the migration steps one version at a time (`MIGRATIONS`, none needed yet), keeps a `<name>.corrupt-<time>` copy of a damaged file and writes a line to `logs/app.log` (once per file per run), and starts with the defaults; a file from a newer version is read and never overwritten. The first-paint file now has a `version`. (3) Names: control characters 0 to 31 are refused, folder names are held to Windows' 255 and only note files to 100, and a path of 260 characters or more is refused with the reason when a note is created, renamed or moved and when a folder is created or renamed (`getPathLengthError`). (4) Startup: the window is created after reading only the settings and the window state; the vault, the vault list and the first-paint state load while the page loads, and the active vault check uses the async `fs.promises.access`. (5) Opening a vault is also refused by `.wrriter/vault.json` in a parent folder or in a folder below (4 levels, at most 2,000 folders, not dot folders or `attachments`); `Documents\Wrriter` is built from `app.getPath('documents')`. (6) Motion at Base 180 ms, still for reduced motion: a deleted row collapses before it leaves the list; the new list fades in when the tile or the vault changes; the folders inside a folder ease in when it opens; a pinned or unpinned note glides from where it was to where it lands, between the two lists. (7) Limits and window size are in one file, `src/shared/domain/layout.ts` (first pane 180 to 400, notes pane 240 to 500, smallest window 800 x 600, default window 1440 x 900 and never more than 90% of the screen), and the approval is recorded in `ARCHITECTURE.md` and `CHANGELOG_INTERNAL.md`. (8) `SCHEMA.md`, `UTILITIES.md`, `PERFORMANCE.md` and the Version 1 phases file no longer say that no code exists or that nothing is measured, and the 15 numbered mockup screens are in `docs/mockups/` with a README.
- **Tests:** `tests/main/smaller-m1-gaps-regression.test.ts` (27 tests: each item above; they import names that did not exist before the fix, so they fail on the old code), and in the real app `tests/e2e/motion.e2e.ts` (delete collapse, reduced motion, pin glide between lists, folder opening) and `tests/e2e/windows.e2e.ts` (first start size).
- **Left as it was:** the list "cross-fade" is the new list fading in over Base; the old list is replaced at once rather than shown fading out under it. The folder opening also plays when the tree first draws folders that were left open. A damaged file is copied aside once per run; each new run with the same damaged file makes one more copy until the next save replaces it. The remaining 60 files in `mockup images/` (video frames and a recording, about 77 MB) stay out of git on purpose.

---

### ✅ 55. Security baseline is weaker than described
- **Category:** Partial
- **Effort & complexity:** Effort: Medium (2 to 3 days). Complexity: Medium. A stricter CSP can break inline scripts and remote images, and the sender frame check touches every IPC call.
- **Checklist:** L109, L110, L505
- **Where:** [`src/main/windows/window-factory.ts`](file:///c:/Dev/Wrriter/src/main/windows/window-factory.ts#L19-L52) · Lines 19–52 and 39
  Also [`src/main/ipc/router.ts`](file:///c:/Dev/Wrriter/src/main/ipc/router.ts#L38-L46) · Lines 38–46 and [`src/renderer/windows/main/index.html`](file:///c:/Dev/Wrriter/src/renderer/windows/main/index.html#L6) · Line 6
- **What happens:** Context isolation, sandbox, node off, permission denial and navigation denial are real. But the CSP is not strict: `script-src 'unsafe-inline'` and `img-src https: http:`. The header version is set through `webRequest`, which may not apply to `file://` pages, and the meta version omits `object-src`, `base-uri` and `frame-ancestors`. The router's "sender check" only asks whether the sender is some BrowserWindow, with no origin or frame check. The preload exposes `ipcRenderer.on` event channels outside the fixed request list. `GrantFileProtocolExtraPrivileges` is still on. No Electron security checklist artefact exists.
- **Why it happens:** Convenience settings were left in.
- **How to fix:** Tighten the CSP, check the sender frame and origin, and write the checklist.
- **Done:** (1) The CSP is one constant (`APP_CONTENT_SECURITY_POLICY` in `src/main/platform/app-protocol.ts`): `script-src 'self'` with no `'unsafe-inline'` and no eval, `img-src 'self' data: wrriter-vault:` with no `http:` or `https:`, and `object-src`, `base-uri`, `form-action`, `frame-src` and `frame-ancestors` all `'none'`. The two inline theme scripts became `boot-main.js` and `boot-capture.js` (in `src/renderer/public/`). (2) The `webRequest` header could not be relied on for `file://` pages, so the windows are now served from `wrriter-app://app/` by a protocol handler that sends the header itself on every file (with `nosniff` and `no-referrer`) and refuses anything outside the renderer bundle; the meta tag of each page carries the same policy minus `frame-ancestors`, which a meta tag ignores. (3) `IpcRouter.validateSender` now also needs the sender to be the top frame of a window (not an inner frame) and the page to be Wrriter's own (`wrriter-app://app/`, or the development server address when one is set). (4) The preload listens to the main process in one place (`listen`), only for the channels in the new fixed list `IPC_EVENT_CHANNELS` (`src/shared/ipc/event-channels.ts`); `<webview>` is off and sub-frame navigation is cancelled. (5) `grantFileProtocolExtraPrivileges: false` in `electron-builder.yml`. (6) `docs/electron-security-checklist.md` answers all 20 items of Electron's checklist for Electron 42.11.18, with the accepted exceptions.
- **Decisions (Krishna):** windows served from an app address instead of `file://` (architecture change, approved); web pictures in notes blocked (approved).
- **Tests:** `tests/main/security-baseline-regression.test.ts` (23 tests: the policy text and both pages, no inline script, traversal into the bundle refused, `validateSender` for another window, an inner frame, no frame, a web page, a local file and another app address, the fixed event list against what the main process sends, the fuse), and in the real app `tests/e2e/security.e2e.ts` (the page address, the policy as a header, an inline script and a web picture refused, no Node, an unknown request channel refused, a normal request still accepted).
- **Left as it was:** `style-src` keeps `'unsafe-inline'` (the pages carry a `<style>` block and the editor sets styles); it is recorded as an accepted exception in the checklist. The fuse is set in the installer configuration, so it takes effect in a packaged build, which was not built here; the unpackaged app runs on the same app address, so the same code paths were exercised. A note with a web picture shows a broken picture until the picture is saved into the vault.

---

### ✅ 56. Debug leftovers and small code issues
- **Category:** Partial
- **Effort & complexity:** Effort: Small (1 day). Complexity: Low. Remove the logs, define `--acc`, and align image types, failure behaviour and the hotkey result with the spec.
- **Checklist:** L447, L449, L457, L427
- **Where:** [`src/renderer/components/NoteRow.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/NoteRow.tsx#L161-L162) · Lines 161–162 and 41–77
  Also [`src/main/services/image-downloader.ts`](file:///c:/Dev/Wrriter/src/main/services/image-downloader.ts) and [`src/main/app/app-lifecycle.ts`](file:///c:/Dev/Wrriter/src/main/app/app-lifecycle.ts#L102) · Line 102
- **What happens:**
  - 8 `[DEBUG-RENDERER]` or `[DEBUG-MAIN]` logs remain in shipping code (7 in `NoteRow.tsx`).
  - `--acc` is used for the drag-drop line colour but is not defined in any CSS, so that indicator has no colour.
  - GIF and BMP are listed as inline image types, but `ImageDownloader` refuses dropped web GIF and BMP images, and has a 20 MB cap. On failure it shows a modal instead of inserting a link as the spec says. It is the only network code, as required.
  - Pasted images are always saved as `.png` whatever the bytes.
  - At startup the hotkey result is discarded, so a taken Ctrl+Alt+N is silent until Settings is opened.
- **Why it happens:** Left over from development.
- **How to fix:** Remove the logs, define `--acc`, align the image types and failure behaviour with the spec, and show the hotkey result at startup.
- **Done:** (1) Debug logs: no `[DEBUG-...]` log is left in `src/` (they were taken out earlier, in `e4d29ad`); a test now fails if one comes back. (2) `--acc` was never a token: the colour is `--accent`, so the nine uses of `var(--acc)` in four files (the note list drop line, the folder drop outline and tint, the copy progress bar, the editor drop line) now use `var(--accent)`. (3) Images: `isAcceptedDroppedImageType` takes the same types the editor shows inline, so a web GIF or BMP is downloaded; an image that cannot be downloaded is replaced at once by a text link to its address (not an image, as web pictures are blocked) and a notice says why, and the question modal (`imageFailureModal`, `onRequestImageFailureModal`) is removed; the 20 MB limit stays and is written in `ARCHITECTURE.md` as approved. (4) A pasted image is named with the extension its bytes have (`formatPastedImageName(date, extension)`), so a JPEG is `.jpg`; a screenshot is still `.png`. (5) The startup result of the quick capture shortcut is kept: if it cannot be registered, a line goes to `logs/app.log`, and the main window shows a notice when it opens (`hotkey-notice.ts`).
- **Decisions (Krishna):** failed web image becomes a text link at once with a notice; keep the 20 MB limit and record it; hotkey warning as a notice in the main window plus the log.
- **Tests:** `tests/main/debug-leftovers-regression.test.ts` (11 tests: no debug logs, no `var(--acc)`, GIF and BMP accepted, the 20 MB limit, pasted JPEG/GIF/BMP/PNG names, the log line and the notice for a taken shortcut), and the two older tests that expected the modal and the GIF/BMP refusal now expect the new behaviour (`tests/renderer/drop-placement.test.ts`, `tests/main/image-drop-regression.test.ts`).
- **Left as it was:** the `[DEBUG-...]` logs were already gone, so that part of the report was out of date and only the guard is new. A pasted image whose bytes are not a known image type is still saved as `.png`. The shortcut notice appears when the main window opens, so with a start hidden in the tray it is seen at the next time the window is opened (the log line is written at once). Found on the way and not touched: about 30 other `var(--name)` tokens used in the styles are defined nowhere (for example `--bg`, `--fs-caption`, `--accent-fg`, `--sk1`); they need a separate pass.

---

### ✅ 57. Drop and text-handling tests only use string fixtures
- **Category:** Partial
- **Effort & complexity:** Effort: Medium (1 to 2 days). Complexity: Medium. Manual browser testing plus an end-to-end test, which depends on B7.
- **Checklist:** L455, L477
- **Where:** [`tests/shared/drag-drop.test.ts`](file:///c:/Dev/Wrriter/tests/shared/drag-drop.test.ts)
- **What happens:** The text and link conversion code is real. The "tested in Chrome, Edge and Firefox" claim rests on string fixtures only, with no real browser. Several Features 5 Done-when lines (L448, L453, L454, L460) are wrong or hollow, so the tick at L477 is unsupported.
- **Why it happens:** No end-to-end test exists (Part B, B7).
- **How to fix:** Test in each browser by hand and record it, then add an end-to-end test.
- **Done:** (1) Real payloads: `scripts/capture-browser-drags.mjs` (`npm run capture:drags`) opens a local page in the installed Chrome and Edge, drags text, a list, a link and a picture out of it with the real mouse, and writes every type each browser sent to `tests/fixtures/browser-drags/chrome.json` and `edge.json` (Chrome 157.0.8103.50, Edge 157.0.4341.42). (2) `tests/shared/browser-drag-fixtures.test.ts` runs the parsers on those payloads. (3) `tests/e2e/drops.e2e.ts` (17 tests) replays them into the real Wrriter window, for each browser: selected text with bold, italic and a link, a selected list, a dragged link, a picture that downloads from a local web server into `attachments/`, and a picture that cannot be downloaded (link and notice, no modal). It also drops real files from disk as File Explorer hands them over (real `File` objects with real paths): an image and two files in order as an image and chips with name and size, the drop line, Ctrl+Z removing the lines and keeping the files, a chip opening on double-click and its menu (Open, Show in File Explorer, Copy, Remove from note, which keeps the file), a missing file showing `File not found: name` with the note unchanged, a file over 500 MB asking first, a `.md` file and another file dropped on the note list, and a note dragged out with Shift (a temporary copy, the note stays in the vault) and without it (Explorer not involved). (4) The audit's four implementation problems in L448, L453, L454 and L460 had been fixed earlier (`9899380`, `8672272`, `d5aedb0`, `e4d29ad`); the real window now proves them.
- **Bugs the real tests found and fixed:** (a) Selected text that contains a link (the usual case on a web page) was read as a dragged link: only the link was inserted and the words around it were lost. `parseBrowserLinkDrop` now takes the HTML as a link only when the link is all of its visible text. (b) A file chip never opened on double-click and its right-click menu never appeared: both handlers looked for the chip as an ancestor of a position, and a chip is a leaf node with nothing inside it. `fileChipFromElement` in `file-chip.ts` finds it from its element; both handlers use it. (c) The note made to hold a dropped PDF or other file was written but never reached the index (the file watcher ignores what Wrriter writes itself, and `ImportService` did not tell the index), so it never showed in the list. `ImportService` now takes `onNotesCreated`, wired to `indexClient.notesBatchChanged` in `main/index.ts`.
- **Decision (Krishna):** test Chrome and Edge only, no Firefox download. Checklist line L455 now says Firefox was not tested, and `tests/fixtures/browser-drags/README.md` says how to add it.
- **Tests:** `tests/shared/browser-drag-fixtures.test.ts` (10 tests; the two about selected text with a link fail on the old parser), `tests/main/drop-handling-regression.test.ts` (8 tests: the index is told, the chip lookup, the wiring, link shapes), `tests/e2e/drops.e2e.ts` (17 tests; the chip and note-list ones fail on the old code).
- **Left as it was:** Firefox payloads (see above). The e2e drops are dispatched into the window as drop events carrying the recorded types and real files; the operating system's own drag from a browser or Explorer into the Electron window cannot be driven from the test, so that last step is not covered. A folder dropped on a note, the progress bar and Cancel of a long copy, and the chip's Copy (it would overwrite the clipboard of whoever runs the tests) are not in the e2e tests. The copy progress and Cancel are covered with real files in `tests/main/attachment-streaming-save.test.ts`; a folder dropped on a note is covered only by mock-based unit tests, and Copy only by `attachment-copy-to-clipboard.test.ts`. Two timing tests (`quick-switcher` 30 ms gate, `capture-modes`) failed in the last full unit runs while the PC was at about 71% CPU from other programs; they passed in the earlier full runs of this work and touch none of the changed code, but they were not re-run on an idle PC.

---

### ✅ 58. Component gallery shows fake markup, not the real components
- **Category:** Hollow
- **Effort & complexity:** Effort: Small (1 day). Complexity: Low. Render the real components with fake data and turn the route off in production.
- **Checklist:** L140
- **Where:** [`src/renderer/components/gallery/Gallery.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/gallery/Gallery.tsx#L1-L4) · Lines 1–4
- **What happens:** It imports only icons and CSS and renders static hand-written markup, not `NoteRow`, `FolderTree`, `VirtualList`, `WindowShell`, `Notice`, `VaultMenu` or `FirstRunScreen`. It is reachable in production with `?gallery=true`.
- **Why it happens:** It was built as a style sheet preview, not a component gallery.
- **How to fix:** Render the real components with fake data, and disable the route in production.
- **Done:** (1) `Gallery.tsx` now imports and draws the real components: `WindowShell`, `SidebarTiles`, `FolderTree`, `NoteRow`, `VirtualList`, `TagTree`, `SearchView`, `BacklinksList`, `TabStrip`, `VaultMenu`, `NotesPaneMenu`, `EditorMenu`, `ContextMenu`, `SlashMenu`, `FloatingToolbar`, `WikilinkSuggest`, `Notice`, `BackgroundProgress`, `Tooltip`, `Dialog`, `FindBar`, `CommandPalette`, `QuickSwitcher`, `SettingsWindow`, `FirstRunScreen`, the icons, and the real `EditorHost` with a note that uses every kind of block. The hand-written imitation markup is gone. Light and dark, all five accents, reduced and slow motion. Made-up data is in `fake-data.ts`, and a stand-in for `window.wrriter` (`fake-api.ts`) lets the components run without the app; it touches no file. (2) The `?gallery=true` route is removed from the app window. The gallery is its own page (`src/renderer/gallery/`), opened with `npm run gallery` (development server, in the browser), and it is not an input of the app build, so none of it ships.
- **Decision (Krishna):** a separate developer page rather than a hidden route inside the app.
- **Tests:** `tests/renderer/component-gallery-regression.test.ts` (9 tests: every component file in `src/renderer/components` is imported, no imitation markup, the editor note, accents, no route or build input in the app, the stand-in API), and `tests/e2e/gallery.e2e.ts` (4 tests in the installed Edge: every section draws the real component with no errors, menus and popups open, theme and all five accents change the page, the built app contains no gallery).
- **Left as it was:** the window controls and file actions in the gallery do nothing (there is no app behind them). Popups that belong to the editor (slash menu, format toolbar, note name list) are shown from buttons with a small sample editor, and also work live in the `EditorHost` section. The gallery renders without React `StrictMode`: its development-only double mounting makes the editor report an error about a closed editor, which the built app never does. `WindowShell` is sized to the whole screen, so the gallery page fits it into its box with one style of its own.

---

### ✅ 59. Installer details
- **Category:** Partial
- **Effort & complexity:** Effort: Medium (1 to 3 days). Complexity: Medium. Config changes are small. The clean-machine install and uninstall runs take the time.
- **Checklist:** L489, L492
- **Where:** [`electron-builder.yml`](file:///c:/Dev/Wrriter/electron-builder.yml#L36-L45) · Lines 36–45 and [`build/installer.nsh`](file:///c:/Dev/Wrriter/build/installer.nsh#L5-L41) · Lines 5–41
- **What happens:** Current-user install, Start menu entry, the Quick Note shortcut (`--quick-note`) and the "Open with" keys (no default app) are present. The desktop shortcut is unconditional (`createDesktopShortcut: true`), not optional. With `oneClick:false`, an "only me / all users" page may appear and then fail without admin (nothing shows it was tried). Only `en-US` and `en-GB` locales ship. The configured fuses really are flipped, but `GrantFileProtocolExtraPrivileges` and `WasmTrapHandlers` stay on, and `@electron/fuses` is only a transitive dependency. The uninstall prompt for settings and index exists in code but was never run. The installer is 108.1 MB, under the 120 MB cap. The only test is a regex over the config text.
- **Why it happens:** No clean-machine install was done.
- **How to fix:** Make the desktop shortcut a choice, turn off the unused fuses, and run an install and uninstall on clean machines.
- **Done:** (1) Current user only: `customInstallMode` skips the "only me / all users" page (reading the template, "all users" was greyed out without administrator rights rather than failing). (2) The desktop shortcut is a checkbox on a page of its own, ticked to begin with, not asked on an update; a silent install makes it unless `--no-desktop-shortcut` is given; uninstalling removes it only if this installer made it. (3) Fuses: `grantFileProtocolExtraPrivileges` is off in the built app (set in issue 55, now confirmed in a build); `@electron/fuses` is a direct development dependency; `scripts/check-fuses.mjs` reads all 9 fuses back after `npm run build:win` and fails on a wrong or unknown one. (4) Locales: en-US and en-GB are both English, so nothing to change. (5) `scripts/test-installer.mjs` (`npm run test:installer`) installs the built installer twice (without and with the desktop shortcut), starts the installed app, uninstalls it and checks what is left: 32 of 32 checks passed on the development PC. The installer is 108.1 MB.
- **Serious problem found and fixed:** answering "Yes" to "remove settings and search index" deleted the whole of `%APPDATA%\wrriter` and `%LOCALAPPDATA%\wrriter`. On this PC an older `wrriter` 1.0.0 is installed in the second and keeps its own files (reminders, drawing libraries, config) in the first, so both would have been destroyed. The uninstaller now deletes only the files and folders Wrriter writes, never touches `%LOCALAPPDATA%`, and removes the data folder only when it is empty. A silent uninstall keeps the settings (`/SD IDNO`).
- **Decisions (Krishna):** desktop shortcut checkbox, ticked; `WasmTrapHandlers` left on and recorded; run the install test on this PC with backups; "Yes" removes only the files this Wrriter writes.
- **Tests:** `tests/main/installer-details-regression.test.ts` (14 tests; they fail on the old script and config), `tests/main/installer-config.test.ts` updated, and `npm run test:installer` on a real PC.
- **Left as it was / still to do:** no run on a clean Windows 10 or Windows 11 (none available), so checklist line L494 is unticked. The two things only a person sees, the checkbox page and answering "Yes" at uninstall, have not been run: try them by hand. In the first install test one round reported the app as not removed within 90 seconds; a repeat passed all checks and nothing was left behind, and the cause was not found. This Wrriter and the older `wrriter` still share `%APPDATA%\wrriter`; giving this one its own data folder would be a separate change with a move of existing settings. The installer closes any running program called `wrriter.exe`, including the older one.

---

# 📋 Part B: Claims in the Checklist With No Evidence

These are not single code bugs. They are things the checklist says are done, with no artefact, report, measurement or working test behind them. They matter because DONE.md says "a feature with an unticked line is not done".

---

### ○ B1. No milestone report exists, and nobody recorded "Krishna said go"
- **Effort & complexity:** Effort: Small (half a day to 1 day). Complexity: Low. Write the reports, or untick the lines that claim they exist.
- **Checklist:** L209, L334, L412, L479 (unticked), L514 (ticked), L119, L198, L513
- **What happens:** The M1 to M4 report lines are unticked in the same file, yet L514 says each of M1 to M5 ended with a report and a go. No report document exists in `docs/`, `claude/`, the root or `CHANGELOG_INTERNAL.md`. The only "report" is a console string in `capture-benchmark.test.ts`. The day-one and window checks were "reported in plain words" with nothing written down.
- **How to fix:** Write the reports (or untick L514, L119, L198 and L513).

### ○ B2. Windows 10 was never tested
- **Effort & complexity:** Effort: Medium (1 to 2 days). Complexity: Low. Needs access to Windows 10 and a clean Windows 11 machine. Mostly manual checking and recording.
- **Checklist:** L63 (unticked), L120, L137, L198, L494, L519
- **What happens:** L63 says no Windows 10 or clean Windows 11 machine was arranged, but L120, L137, L198, L494 and L519 are ticked as if both were tested. The only machine on record is the Windows 11 dev laptop. There is no install log, screenshot or test output for any clean machine, and no test of the "looks the same without Inter" claim.
- **How to fix:** Run the window check and a clean install on both versions, record the results, or untick the lines.

### ○ B3. Benchmarks and numbers do not match the checklist
- **Effort & complexity:** Effort: Large (4 to 6 days). Complexity: High. A real benchmark harness against the packaged build for every budget row, with output stored and PERFORMANCE.md generated from it.
- **Checklist:** L125, L126, L127, L129, L500, L517
- **Where:** [`tests/bench/benchmark-suite.mjs`](file:///c:/Dev/Wrriter/tests/bench/benchmark-suite.mjs#L55-L170) · Lines 55–170, [`tests/bench/results.json`](file:///c:/Dev/Wrriter/tests/bench/results.json), [`PERFORMANCE.md`](file:///c:/Dev/Wrriter/PERFORMANCE.md)
- **What happens:**
  - Only 6 metrics exist: `fs.readFileSync` for 10 KB and 1 MB, `String.replaceAll`, a 500-row `LIKE` query in memory (not FTS5 on 50,000 notes), a stat walk of 50,000 files, and "packaged launch".
  - "Packaged launch" starts the exe and quits right after `whenReady` with `--benchmark-launch`: process start to quit, not a usable window, 3 runs instead of 20. The p95 of 5,282 ms in `results.json` is a timeout.
  - The PERFORMANCE.md table does not match `results.json` (for example 10 KB 0.17 vs 0.10 ms, 1 MB 2.86 vs 1.79 ms, rescan 1,229 vs 1,463 ms, launch 320.61 vs 343.77 ms).
  - PERFORMANCE.md lists the installer as 78.2 MB; the real file is 108.1 MB (108,088,307 bytes).
  - The regression gate ignores deltas under 2 ms, so sub-millisecond rows can never fail, and `build` and `check` never call `bench:quick`.
  - No measurement exists for: usable window, quick capture, key press to letter, frame rate, open from list, tab switch, first page on 50k, first index, relaunch, rename or move jobs, tray memory, memory with 50k open, 8-hour memory, or open from tray.
  - Cold 1.18 s and first-after-install 1.45 s appear only in `CHANGELOG_INTERNAL.md`, not in any artefact. No slow-disk or Defender run exists.
  - The lag monitor prints a duration only, not where it came from, and the renderer one needs `import.meta.env.DEV`, which `npm run dev` does not set.
- **How to fix:** Measure each budget row in the packaged build, store the output, and make PERFORMANCE.md read from it.

### ○ B4. Build checks and tests that cannot fail
- **Effort & complexity:** Effort: Large (4 to 5 days). Complexity: Medium. Many separate checks and tests to repair, each needing to fail on a real violation.
- **Checklist:** L108, L112, L135, L146, L205, L200, L388, L409
- **What happens:**
  - Token check skips both CSS files (`tokens.css`, `components.css`) and never scans `.tsx`, so it checks nothing ([`scripts/check-tokens.mjs`](file:///c:/Dev/Wrriter/scripts/check-tokens.mjs#L36) line 36).
  - Motion check only flags a literal value over 300 ms; the approved-duration and curve lists are unused and the tab-switch branch is empty ([`scripts/check-motion.mjs`](file:///c:/Dev/Wrriter/scripts/check-motion.mjs#L13-L70) lines 13–70).
  - Contrast check uses a hard-coded colour table, not `tokens.css`, and applies 3:1 (not 4.5:1) to text on accent (white on sky 3.20, on mint 3.06). It does not test icons or outlines ([`scripts/check-contrast.mjs`](file:///c:/Dev/Wrriter/scripts/check-contrast.mjs#L46-L74) lines 46–74).
  - Dash check shares a `/g` regex across lines, which can skip lines ([`scripts/check-dash.mjs`](file:///c:/Dev/Wrriter/scripts/check-dash.mjs#L44) line 44).
  - ESLint and dependency-cruiser are configured but no npm script runs them. There are about 62 `existsSync` calls in main and workers, which contradicts the "no synchronous file call" rule, and the check regex omits `existsSync`.
  - The SafeWriter "kill test" ([`tests/main/safe-writer.test.ts`](file:///c:/Dev/Wrriter/tests/main/safe-writer.test.ts#L77-L110) lines 77–110) never calls `SafeWriter.write` and kills nothing. It hand-writes a temp file, re-reads the untouched original and deletes it, 100 times.
  - The "random-stop" tests ([`tests/main/jobs-random-stop.test.ts`](file:///c:/Dev/Wrriter/tests/main/jobs-random-stop.test.ts#L15-L130) lines 15–130) use real counts (5,000 files, 100 runs) but kill nothing. The "outside rename updates no links" test exercises no Wrriter code.
  - Tests that re-implement logic or assert their own constants: the slash key-wrap test, the three-dot menu test, the toolbar button-list and clamp tests, the three history tests, the twelve-tabs test, the Weekly plan `planSave` test, the handles and 4 px / 10 px/frame tests, the note-column geometry tests, the backlinks test (source grep), the "second launch" index test, and the 50k Done-when tests that use 20 to 2,000 items.
  - Tests that only check config or source text: [`tests/main/m5-verification.test.ts`](file:///c:/Dev/Wrriter/tests/main/m5-verification.test.ts) and [`tests/main/installer-config.test.ts`](file:///c:/Dev/Wrriter/tests/main/installer-config.test.ts).
- **How to fix:** Make each check read the real files and fail on a real violation, and replace the simulated tests with ones that exercise the real code.

### ○ B5. Long-run and environment claims with no run behind them
- **Effort & complexity:** Effort: Large (3 to 5 days). Complexity: Medium. Mostly waiting time: an 8 hour run, an offline run and an audit run, each with stored output.
- **Checklist:** L501, L502, L503, L504, L506
- **What happens:**
  - The 8-hour memory run is a unit test pushing 2,000 strings onto an array capped at 100 ([`tests/main/m5-verification.test.ts`](file:///c:/Dev/Wrriter/tests/main/m5-verification.test.ts#L34-L46) lines 34–46). "About 210 MB stabilised" has no source. The undo cap of 100 is real code.
  - Motion polish with Krishna and "0 dropped frames" are prose only. No trace or frame report.
  - "Network unplugged" is a static check that no network imports exist outside the image downloader. No offline run.
  - "Script tag shown as text" has unit-level logic and no end-to-end check.
  - No `npm audit` output exists anywhere. The DEPENDENCIES.md licence column still reads "to verify", and Playwright and Stylelint are listed but are in neither `package.json` nor `node_modules`.
- **How to fix:** Run each one for real and store the output.

### ○ B6. PERFORMANCE.md pre-ship checklist is fully ticked
- **Effort & complexity:** Effort: Small (half a day). Complexity: Low. Untick what has no data and fill in the rest as measurements arrive.
- **Checklist:** L507
- **Where:** [`PERFORMANCE.md`](file:///c:/Dev/Wrriter/PERFORMANCE.md#L236-L252) · Lines 236–252
- **What happens:** All 15 boxes are ticked, plus "All checks passed for Version 1.0.0 release". Several are contradicted by missing data (8-hour run, idle memory, key-to-screen, dropped frames, slow-disk, main-process blocks over 50 ms). `run.log` records main-process blocks of 53, 66 and 936 ms (undated, probably a dev run). The status paragraph at the top of the same file still says "None has been measured yet".
- **How to fix:** Untick what has no data and fill it in as the data arrives.

### ○ B7. No end-to-end tests, and Playwright and Stylelint were never added
- **Effort & complexity:** Effort: Large (4 to 6 days). Complexity: High. Add Playwright against the packaged Electron app, then cover each feature in an empty, filled and interaction state.
- **Checklist:** L72, L108, DONE.md section 7
- **What happens:** There is no `playwright`, `_electron` or `e2e` directory. DONE.md requires an end-to-end test of the empty state, the filled state and one interaction for every feature. Every "tested in the packaged build" claim therefore left no trace. Stylelint was due in M1 with the token checks and is absent.
- **How to fix:** Add Playwright against the packaged app and cover each feature's empty, filled and one interaction state.

### ○ B8. No release tag, and the version is 0.1.0
- **Effort & complexity:** Effort: Small (under half a day). Complexity: Low. Version bump and tag are quick, but they are blocked until the Tier 1 issues and evidence gaps are closed.
- **Checklist:** L496, L508, L509
- **What happens:** `git tag` is empty, `package.json` says `0.1.0`, the installer is named `Wrriter Setup 0.1.0.exe`, and `RELEASE_NOTES.md` says "Version 1.0.0". The pre-ship checklist says "Version 1.0.0 release". There is no `v1.0.0` commit, and many fix commits followed the last M5 commit (`5a10138`, 2026-11-02). Whether the repo is public cannot be checked offline; only the remote is set. `build:win` skips the checks, so the shipped installer is not gated. Release notes claim "under 200 ms on 50,000 notes" and "completely replace Obsidian", which no packaged measurement backs.
- **How to fix:** Do not tag until Part A Tier 1 and the evidence gaps are closed.

### ○ B9. DONE.md has zero ticks
- **Effort & complexity:** Effort: Medium (2 to 3 days). Complexity: Low. A manual walk-through of every feature, recorded in DONE.md.
- **Checklist:** L515, plus DONE.md
- **What happens:** DONE.md is a per-feature template and it is completely unticked. It asks for packaged-build checks on the reference machine and end-to-end tests. L515 says every Done-when check passes, with no walk-through record. L520 "Krishna uses Wrriter as his only notes app" cannot be shown from code or files.
- **How to fix:** Walk it for each feature, or untick L515 and L520.

### ○ B10. "Each UI slice was shown beside the mockup" has no stored comparison
- **Effort & complexity:** Effort: Medium (2 days). Complexity: Medium. Needs a screenshot harness that compares each slice with its mockup in both themes.
- **Checklist:** L271, L329, L330, L333
- **What happens:** No screenshot comparison exists. There is no Playwright, no pixelmatch, and nothing uses the `mockup images/` folder (reference PNGs and a video). The Weekly plan check is `planSave(text, text)`, and that note contains a mid-note code block and a `| :--- | :---: | ---: |` table that the converter alters. "UI hand-off sections 4 to 8 Done-when" has no harness.
- **How to fix:** Screenshot each slice beside its mockup at the same size in both themes, and keep the pictures.

### ○ B11. Open decisions are still open, but the features they block were built or ticked
- **Effort & complexity:** Effort: Small (half a day). Complexity: Low. Recording the decisions is quick. Reverting anything built without a decision would take longer.
- **Checklist:** L72 to L87 (rows 9 to 17), L232, L351, L386, L434, L461
- **What happens:** Rows 9 to 17 (Archive and Trash tiles, saved-state and word-count location, highlight storage, quote elements, tag colour, `created:` format, where progress shows, the capture strip, non-drag reorder) have no recorded answer, yet the lines that "wait on" them are ticked or built. The strip is always visible, reorder via Alt+Shift+Up/Down and a Move folder dialog exist, and the blockquote is built, all without a recorded decision. L351 and L386 are ticked while nothing shows the progress.
- **How to fix:** Record Krishna's answers, or untick and revert the parts built without one.

### ○ B12. Day-one checks: partly real
- **Effort & complexity:** Effort: Medium (1 to 2 days). Complexity: Medium. Re-run both checks against the packaged app with files created while watching, then update ADR-W11.
- **Checklist:** L117, L118, L119
- **Where:** [`tests/day-one/results-sqlite.json`](file:///c:/Dev/Wrriter/tests/day-one/results-sqlite.json), [`tests/vault-gen/test-watcher-50k.js`](file:///c:/Dev/Wrriter/tests/vault-gen/test-watcher-50k.js#L14-L70) · Lines 14–70
- **What happens:** The SQLite results are real (main, `worker_threads` and `utilityProcess` each ran one query), but via `electron out/main/...`, not the packaged app. ADR-W11 says Electron 39.8.10; `package.json` pins 42.11.18. The watcher script creates the 50,000 files before subscribing, then edits 100, so "survives 50,000 files created at once, no freeze, no lost track" was never tested. It runs in plain node, and `chokidar` is not a dependency, so its numbers cannot be reproduced. The rescan timing (about 1 s) is real. The vault generator is real but has only 10 leaf folders, so no 50,000-note folder exists. The ADR-W06 window check is a statement, not a run.
- **How to fix:** Re-run both checks against the packaged app with the files created while watching, and update ADR-W11.

---

## 🎯 Recommended Action Plan

If you want to start fixing these, here is the fastest order of work. Every step ends with a test that goes through the real code path, not a mock.

1. **Step 1: Stop the data loss (do these first).**
   - Issue 4: write the body of a broken-frontmatter note instead of dropping it.
   - Issue 5: keep the tab and text until a save succeeds, and report real errors.
   - Issue 2: fix the extra closing fence on code blocks.
   - Issue 9: record per-file completion in jobs, and treat failed writes as failed.
   - Issue 6: give a first-time tab load a fresh editor state.

2. **Step 2: Make saving trustworthy.**
   - Issue 1: only re-serialise edited blocks, then fix each converter bug.
   - Issue 3: make the round-trip check run the real editor path, and gate `build:win` on it.
   - Issue 13: fix tag-form handling in frontmatter.

3. **Step 3: Fix the vault wiring (everything else leans on it).**
   - Issue 7: connect `VaultService` to `WindowService.handleActiveVaultChanged`.
   - Issue 18: store the watcher and stop it on idle and vault change.
   - Issue 8: add paging to `note.list` and COUNT queries.
   - Issue 11 and 12: resolve wikilinks and tags from the index.

4. **Step 4: Make the features that look finished actually work.**
   - Issue 15: images (corner handles, alignment, `|center`).
   - Issue 16: register every slash and toolbar item in the palette.
   - Issue 17: wire the Motion setting end to end.
   - Issue 19, 20, 21: tabs and back/forward.
   - Issue 22, 23, 24: link button, callouts, inline nesting.
   - Issue 25: show indexing and job progress.

5. **Step 5: Fix capture, drag and files.**
   - Issues 31 to 42: attachments on delete, drop behaviour, drag-out, tray icon, chip rendering, real progress, capture bugs and modes.
   - Issue 46: decide what to do with the early V2 encryption code.

6. **Step 6: Finish the polish and tidy the evidence.**
   - Tier 3 issues 47 to 59.
   - Part B: write the reports, measure the budget in the packaged build, add end-to-end tests, run clean installs on Windows 10 and 11, then correct or untick the checklist and tag a release only when it is honest.
