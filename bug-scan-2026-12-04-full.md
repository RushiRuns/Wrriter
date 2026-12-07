# Wrriter bug scan (full audit), 2026-12-04

Repository state: `main` at `0e71e3a`. No source, test, config or existing doc was changed. The earlier `bug-scan-2026-12-04.md` was left untouched, which is why this file has the `-full` suffix.

**Totals: 66 CONFIRMED, 3 LIKELY.**

## How to read this

- **CONFIRMED**: the full path was traced in code. Many were also reproduced by running the real source in scratch files outside the repo.
- **LIKELY**: strong evidence, with one link not verified.
- **Reproduced**: a scratch run showed the wrong result. **Harness** means the real `EditorHost` was mounted with a fake DOM, a headless ProseMirror stand-in, mocked child components and an in-memory vault. **Traced**: code reading only.
- **needs app check**: only the running app can confirm the timing or what is on screen. The GUI was never launched.
- Where a status covers only part of a bug (a second branch, a UI symptom), the section says which part.

Test suite (`scripts/run-tests.mjs`): 186 of 187 files and 1744 of 1745 tests passed. The one failure was the timing test "50,000 notes under 30 ms" in `tests/shared/quick-switcher.test.ts` (40.3 ms). Run on its own it failed once more and passed the other times, so it depends on machine load and is not listed as a bug. End-to-end tests were not run because they launch the GUI.

Path shorthand: `EditorHost` = `src/renderer/editor/EditorHost.tsx`; `MainWindow` = `src/renderer/windows/main/MainWindow.tsx`; `converter` = `src/renderer/editor/markdown-converter.ts`; `ext/` = `src/renderer/editor/extensions/`; `svc/` = `src/main/services/`; `domain/` = `src/shared/domain/`.

## 1. Summary table

| # | Bug | Severity | Where the user sees it | Confidence | Status | Resolved? | Group | Must follow |
|---|---|---|---|---|---|---|---|---|
| 1 | Clicking an open tab keeps the old note in the editor; typing overwrites the clicked note | data loss | tab strip, editor | CONFIRMED | Reproduced (harness) | ✅ Resolved | — | — |
| 2 | Rename or move silently overwrites an existing note | data loss | rename, move, drag, leaving a new note | CONFIRMED | Reproduced | ❌ Unresolved | J | — |
| 3 | After a vault switch, old tabs save into the new vault | data loss | vault menu, then typing | CONFIRMED | Reproduced (harness); needs app check | ❌ Unresolved | N | — |
| 4 | Following a "missing" link overwrites an existing note | data loss | clicking a link | CONFIRMED | Reproduced (wikilink) | ❌ Unresolved | S | — |
| 5 | An open tab writes old properties back after a tag rename or outside edit | data loss | tags, status, other properties | CONFIRMED | Reproduced (harness) | ❌ Unresolved | Q | — |
| 6 | Open tabs keep the old path after rename, move or folder delete | data loss | old file reappears | CONFIRMED | Reproduced (harness); needs app check | ✅ Resolved | A | — |
| 7 | Copy, cut and paste (inside the app and from others) destroys content | data loss | pasted text | CONFIRMED | Reproduced (DOM shim); needs app check | ❌ Unresolved | — | — |
| 8 | Enter or Tab on a line starting with `/` deletes the line | data loss | editor | CONFIRMED | Reproduced | ❌ Unresolved | — | — |
| 9 | Code block containing a triple backtick is corrupted on save | data loss | rest of the note becomes code | CONFIRMED | Reproduced | ✅ Resolved | E | — |
| 10 | Table cells are not escaped or parsed correctly | data loss | tables | CONFIRMED | Reproduced | ✅ Resolved | E | — |
| 11 | List items with a second paragraph, code or quote are flattened | data loss | lists | CONFIRMED | Reproduced (old audit #3) | ✅ Resolved | E | — |
| 12 | Deleting a note within about a second of typing brings it back | data loss | note list | CONFIRMED | Reproduced (harness) | ❌ Unresolved | R | — |
| 13 | A failed delete silently drops the tab and unsaved text | data loss | note list | CONFIRMED | Traced | ❌ Unresolved | R | — |
| 14 | A keystroke during a note switch writes the old note into the new one | data loss | editor | CONFIRMED | Reproduced (harness); needs app check | ✅ Resolved | A | — |
| 15 | Importing `x.md` with `x.txt` loses the markdown note | data loss | import | CONFIRMED | Reproduced | ✅ Resolved | D | — |
| 16 | Quick capture follows a changed capture vault and can overwrite a note | data loss | quick capture | CONFIRMED | Traced | ❌ Unresolved | O | — |
| 17 | A UTF-8 BOM gives title `---`, loses tags, and import destroys properties | data loss | cards, tags, imported file | CONFIRMED | Reproduced | ✅ Resolved | C | — |
| 18 | Importing a non-UTF-8 note mangles its text and reports success | data loss | imported note | CONFIRMED | Reproduced | ✅ Resolved | D | — |
| 19 | A dropped web image can stay as "Saving image..." for ever | data loss | note body | CONFIRMED | Traced; needs app check | ✅ Resolved | G | — |
| 20 | A dropped file that finishes after a note switch lands in the other note | data loss | wrong note | CONFIRMED | Traced; needs app check | ✅ Resolved | G | — |
| 21 | Enter after `[[` in a code block replaces code with a note title | data loss | code block | CONFIRMED | Reproduced | ❌ Unresolved | — | — |
| 22 | A resumed background job applies rewrites twice | data loss | tags, image paths | CONFIRMED | Reproduced (double run) | ❌ Unresolved | L | — |
| 23 | Renaming a parent tag corrupts a child tag written with `#` | data loss | tags | CONFIRMED | Reproduced | ❌ Unresolved | L | — |
| 24 | An outside edit just after Wrriter's own save can be overwritten | data loss | externally synced file | LIKELY | Traced; needs app check | ❌ Unresolved | Q | — |
| 25 | A note with a properties block shows `---` as title and its file name stops following the title | broken feature | tab, top bar, card | CONFIRMED | Reproduced (harness) | ✅ Resolved | B | — |
| 26 | Clicking a backlink from a note in a folder creates a bogus note | broken feature | backlinks list | CONFIRMED | Reproduced | ❌ Unresolved | S | — |
| 27 | Index keeps ghost notes after folder rename, move or delete | broken feature | All notes, search, counts | CONFIRMED | Reproduced | ❌ Unresolved | M | — |
| 28 | Ctrl+N reopens an existing "Untitled" file | broken feature | new note | CONFIRMED | Traced | ❌ Unresolved | T | — |
| 29 | After retitling, clicking another note jumps back to the retitled one | broken feature | note list | CONFIRMED | Reproduced (harness) | ✅ Resolved | A | — |
| 30 | Closing a retitled note's tab does not close it | broken feature | tab strip | CONFIRMED | Reproduced (harness) | ✅ Resolved | A | — |
| 31 | File name and title use the whole first block | broken feature | file names, cards | CONFIRMED | Reproduced (harness) | ✅ Resolved | B | — |
| 32 | Editing a long note name field truncates the file name | broken feature | top bar | CONFIRMED | Traced | ❌ Unresolved | — | — |
| 33 | Manual reorder puts notes in the wrong place | broken feature | note list | CONFIRMED | Reproduced | ❌ Unresolved | — | — |
| 34 | Pins and manual order are lost on rename or move | broken feature | pinned notes | CONFIRMED | Reproduced (pins) | ❌ Unresolved | J | — |
| 35 | Moving a folder or note breaks links and rewrites others wrongly | broken feature | images, chips, links | CONFIRMED | Reproduced | ❌ Unresolved | K | — |
| 36 | Link rewriting after rename misses links | broken feature | links | CONFIRMED | Reproduced | ❌ Unresolved | K | — |
| 37 | Failed link or tag jobs are never retried | broken feature | stale links and tags | CONFIRMED | Reproduced | ❌ Unresolved | L | — |
| 38 | Rename waits behind any running job and stalls note switching | broken feature | note switch | CONFIRMED | Reproduced (wait); needs app check | ❌ Unresolved | L | — |
| 39 | A failed folder move or note drag says nothing | broken feature | folder tree | CONFIRMED | Traced | ❌ Unresolved | — | — |
| 40 | Attachments with ordinary file names break | broken feature | images, file chips | CONFIRMED | Reproduced | ✅ Resolved | F | — |
| 41 | A dropped browser link becomes raw markdown | broken feature | editor | CONFIRMED | Reproduced (round trip) | ✅ Resolved | G | — |
| 42 | A failed dropped-file save is silent | broken feature | drop | CONFIRMED | Traced | ✅ Resolved | G | — |
| 43 | Only the first file over 500 MB is confirmed | broken feature | drop | CONFIRMED | Traced | ✅ Resolved | G | — |
| 44 | Dropping files on an empty note list does nothing | broken feature | note list | CONFIRMED | Traced; needs app check | ❌ Unresolved | — | — |
| 45 | A URL containing parentheses opens the wrong page | broken feature | clicking a link | CONFIRMED | Reproduced | ✅ Resolved | F | — |
| 46 | Find misses accented words; Replace skips ordinary text | broken feature | find bar | CONFIRMED | Reproduced | ❌ Unresolved | — | — |
| 47 | Backspace, Delete and Enter beside a folded heading edit hidden text | broken feature | folded headings | CONFIRMED | Reproduced | ❌ Unresolved | H | — |
| 48 | Alt+Up on a heading can move it inside the previous section | broken feature | headings | CONFIRMED | Reproduced | ❌ Unresolved | I | — |
| 49 | Alt+Up/Down does nothing on a selected image, divider or file chip | broken feature | editor | CONFIRMED | Traced | ❌ Unresolved | I | — |
| 50 | "Open with Wrriter" never opens the file | broken feature | File Explorer | CONFIRMED | Traced | ❌ Unresolved | — | — |
| 51 | "Open in main window" fails from a non-active vault | broken feature | quick capture | CONFIRMED | Traced; needs app check | ❌ Unresolved | O | 3 |
| 52 | Locating the active unavailable vault has no effect until restart | broken feature | vault menu | CONFIRMED | Traced; needs app check | ❌ Unresolved | N | — |
| 53 | Opening a copy of a vault takes over the original's entry | broken feature | vault list | CONFIRMED | Traced | ❌ Unresolved | N | — |
| 54 | Importing a folder that contains the vault copies the vault into itself | broken feature | import | CONFIRMED | Traced | ✅ Resolved | D | — |
| 55 | "Kept ready" capture with keep-running off: the app never exits | broken feature | closing the app | CONFIRMED | Traced; needs app check | ❌ Unresolved | P | — |
| 56 | After a blocked Quit, closing the window quits the app | broken feature | tray | CONFIRMED | Traced; needs app check | ❌ Unresolved | P | — |
| 57 | Quick switcher "Create X" drops the typed title | broken feature | quick switcher | LIKELY | Traced; needs app check | ❌ Unresolved | T | — |
| 58 | Quick capture can create a second Inbox note | broken feature | Inbox | LIKELY | Traced (timing) | ❌ Unresolved | ? | — |
| 59 | A separator line (`***`, `___`, `---`) becomes the card title | wrong display | note list | CONFIRMED | Reproduced | ✅ Resolved | B | — |
| 60 | An unclosed leading `---` blanks title, preview, tags and search text | wrong display | note list, search | CONFIRMED | Reproduced | ✅ Resolved | C | — |
| 61 | A card keeps a stale title when the new one starts with "Untitled" | wrong display | note list | CONFIRMED | Traced | ❌ Unresolved | — | — |
| 62 | No thumbnails for notes in subfolders | wrong display | note list | CONFIRMED | Reproduced (URL parsing); needs app check | ❌ Unresolved | — | — |
| 63 | Capture and pop-out windows load images from the active vault | wrong display | pop-out windows | CONFIRMED | Traced; needs app check | ❌ Unresolved | O | — |
| 64 | Delete folder dialog undercounts the notes | wrong display | delete dialog | CONFIRMED | Reproduced | ❌ Unresolved | M | — |
| 65 | `_` acts as a wildcard in tag and folder filters | wrong display | filtered lists | CONFIRMED | Reproduced (tags) | ❌ Unresolved | — | — |
| 66 | An image with a title shows as a file chip | wrong display | editor | CONFIRMED | Reproduced | ✅ Resolved | F | — |
| 67 | An indented code block shows as text and stops being code when edited | wrong display | editor | CONFIRMED | Reproduced | ✅ Resolved | E | — |
| 68 | Moving a folded heading moves or loses the fold | wrong display | editor | CONFIRMED | Reproduced (keyboard) | ❌ Unresolved | H | — |
| 69 | Toolbar block label says "Text" in a quote and for H4 to H6 | cosmetic | floating toolbar | CONFIRMED | Traced | ❌ Unresolved | — | — |

**Groups.** Fix bugs with the same label together in one pass.

- **A**: 6, 14, 29, 30. Tab and path handling in `EditorHost` (tab keys, `activePathRef`, rename-on-leave re-keying), plus the callers in `MainWindow` and `FolderTree` that must tell it about renames and moves.
- **B**: 25, 31, 59. Title derivation: the first-line rule in `EditorHost`, `light-index.ts` and `titles.ts`.
- **C**: 17, 60. Frontmatter and BOM handling in `frontmatter.ts` and the index reader.
- **D**: 15, 18, 54. `import-service.ts` (read, rewrite and collect steps).
- **E**: 9, 10, 11, 67. Block writing and parsing in `markdown-converter.ts` and `blocks.ts` (code fences, tables, lists, indented code).
- **F**: 40, 45, 66. Inline link, image and attachment-path patterns in `markdown-converter.ts` (with the attachment path encoding).
- **G**: 19, 20, 41, 42, 43. `drop-handler.ts`.
- **H**: 47, 68. `heading-folding.ts`.
- **I**: 48, 49. `keyboard-move.ts`.
- **J**: 2, 34. Note rename and move in `link-service.ts` (destination check, pins and order).
- **K**: 35, 36. Link rewriting in `job-plans.ts` and `image-paths.ts`.
- **L**: 22, 23, 37, 38. Background jobs and tag rewriting: `job-runner.ts`, `job-service.ts`, `tags.ts`.
- **M**: 27, 64. Folder rename, move and delete versus the index: `folder-service.ts`, `link-service.ts` folder paths, index worker.
- **N**: 3, 52, 53. Vault switching and vault identity: `VaultMenu.tsx`, `vault-service.ts`, `MainWindow` vault callbacks.
- **O**: 16, 51, 63. Capture and pop-out windows tied to a vault: `capture-service.ts`, `vault-protocol.ts`.
- **P**: 55, 56. App lifecycle and quit handling: `app-lifecycle.ts`, `main/index.ts`, capture keep-ready window.
- **Q**: 5, 24. External-change reload and save baseline: `checkExternalChanges` in `EditorHost`, `note-service.ts`, tag job broadcast.
- **R**: 12, 13. Note delete flow: `MainWindow` delete handler and the `EditorHost` note-deleted handler.
- **S**: 4, 26. Link following in `MainWindow` (`handleFollowLink`, missing-link creation, backlink open).
- **T**: 28, 57. New-note creation in `MainWindow` (Ctrl+N and quick switcher Create).

Bugs shown as "—" in Group (7, 8, 21, 32, 33, 39, 44, 46, 50, 61, 62, 65, 69) have no shared code with another bug and can be fixed alone.

### Grouping notes

- **Bug 58 (?)**: its fix is in the `EditorHost` quick-capture save (`:523-541`). It touches the tab object like group A, but the document ties it to quick capture and gives no shared fix, so it was left ungrouped.
- **Must follow**: only bug 51 is listed, because the document says to fix it after bug 3. No other dependency is stated in Section 2.

## 2. Bugs in severity order

### Data loss

#### 1. Clicking an open tab keeps the old note in the editor; typing overwrites the clicked note
- **Confidence:** CONFIRMED (harness).
- **Cause:** `EditorHost:1834-1838` (`handleSelectTab`) sets `activeTabPath` and `activePathRef` to the clicked tab before the switch effect runs. The effect then sees "already loaded and active" and returns early (`EditorHost:1467-1475`), so the editor view is never swapped. The two halves come from commits `841f08d`, `395aa41` and `a9992e6`.
- **User sees it:** `TabStrip.tsx:175` to `EditorHost:2592` (click); `EditorHost:1276-1317` writes the editor's document into the clicked tab and autosaves it.
- **Also reached by:** Ctrl+Tab (`EditorHost:2329-2346`), closing the active tab (`1859-1865`), Close others (`1898-1900`), Close to the right (`1935-1937`).
- **Reproduction:** open A, open B in a second tab, click tab A, type one word, wait one second. Harness output: tab A highlighted, editor still shows B; then `SAVE A.md` with `# B … bravo TYPED`.
- **Expected:** the editor shows A. **Actual:** it shows B, and A's file is replaced with B's text. Restored tabs that have not been loaded yet load correctly on their first click (inferred from the `isStub` condition).
- **Fix direction:** do not pre-set `activeTabPath` in the click handler, or have the effect compare with the note the editor is actually showing.

#### 2. Rename or move silently overwrites an existing note
- **Confidence:** CONFIRMED (service reproduced for rename and move; UI triggers traced).
- **Cause:** `svc/link-service.ts:109-113` (rename) and `:298-302` (move) call `fs.rename` with no destination check, and Windows replaces the file.
- **User sees it:** rename on leaving a note (`EditorHost:771-778`); F2 or top-bar rename (`MainWindow:981-986`); Move to folder (`MainWindow:942-947`); dragging a note onto a folder (`FolderTree.tsx:469-470`).
- **Reproduction:** with `Meeting.md` present, press Ctrl+N, type `Meeting` as the first line, click another note. Or drag `Inbox/n.md` onto `Work`, which already has `n.md`.
- **Expected:** refusal, or "Meeting 2". **Actual:** the existing note's content is gone and is not in the Recycle Bin.
- **Fix direction:** refuse or number the clash when the destination exists, while still allowing a case-only rename of the same file.

#### 3. After a vault switch, old tabs save into the new vault
- **Confidence:** CONFIRMED (harness and code path); UI needs app check.
- **Cause:** `VaultMenu.tsx:113-134` (switch), `:173-185` (remove) and `:209-215` (open) change vault without flushing or closing tabs; `MainWindow:2076-2081` only sets the vault and refreshes lists. Tabs are keyed by relative path.
- **User sees it:** `svc/window-service.ts:254-257, 563-570` resolves `note.save` to the new vault; `svc/note-service.ts:53-73` overwrites or creates. Rename on leave and saved open tabs also run against the new vault (`window-service.ts:516-530, 585-589`).
- **Reproduction:** vaults A and B both have `Todo.md`. Open A's, switch to B in the vault menu, type in the still-open tab. Harness: B's `Todo.md` was overwritten with A's list plus the typing.
- **Expected:** A's note is saved in A; B is untouched. **Actual:** B's note is replaced (or a stray file appears in B), and an autosave pending at switch time also goes to B.
- **Fix direction:** flush every tab before switch, open, create or remove (abort if a flush fails), then reset the editor and selection.

#### 4. Following a "missing" link overwrites an existing note
- **Confidence:** CONFIRMED for wikilinks (reproduced); LIKELY for the markdown-link branch when the title list is stale.
- **Cause:** `MainWindow:1260-1272` turns the link target into a file name and saves `# target` without checking that it exists; `svc/note-service.ts:55-61` writes over it. A path-style target counts as missing unless that exact path exists (`domain/links.ts:82-104`), and file-name cleaning (`domain/names.ts`, around line 110) strips `/` and punctuation. The markdown-link branch does the same (`MainWindow:1233-1241`).
- **User sees it:** the existing note opens containing only the new heading.
- **Reproduction:** (a) with `Meeting.md` present, click `[[Meeting?]]` in the same folder: `Meeting.md` becomes `# Meeting?`. (b) Click a missing `[[Work/Plan]]` (creates `WorkPlan.md`), type in it, click the same link again: `WorkPlan.md` is reset.
- **Related:** Copy wikilink uses the title (`MainWindow:911-913`), so a note titled `C# tips` yields a link parsed as note `C`, heading `tips`.
- **Fix direction:** never save over an existing file when creating from a link, create path targets inside their folder, and copy the file name rather than the title.

#### 5. An open tab writes old properties back
- **Confidence:** CONFIRMED (harness).
- **Cause:** the quiet reload (`EditorHost:1736-1759`) updates bytes, text and document but not `frontmatterRaw`, tags, status or created. Tag rename and merge also tell only the index, not the windows (`svc/tag-service.ts:170-174`).
- **User sees it:** the next save rebuilds the properties from the stale values (`src/renderer/editor/note-save.ts:41-51`).
- **Reproduction:** open a note with `tags: [oldtag]`. Outside Wrriter change it to `tags: [newtag]` and add `status:` and a custom key. Let the app reload, then type. Saved file has `tags: [oldtag]`; the status and custom key are gone. A tag rename while the note is open is undone the same way.
- **Fix direction:** refresh all property fields on reload, and broadcast tag-job rewrites to windows as link jobs do.

#### 6. Open tabs keep the old path after rename, move or folder delete
- **Confidence:** CONFIRMED (harness); exact tab UI needs app check.
- **Cause:** folder rename, move, delete and note drag (`FolderTree.tsx:172-184, 273-284, 345-357, 448-473`) never tell the editor. Move to folder and F2 (`MainWindow:934-967, 970-993`) only change the selection. Only note delete notifies tabs (`MainWindow:895-897`).
- **User sees it:** `EditorHost:577-580` saves to the old `tab.path`, and `svc/note-service.ts:62-66` creates the missing file.
- **Reproduction:** open `Work/n`, rename folder `Work` to `Job`, keep typing in the old tab. Harness: `Work/n.md` has the new words, `Job/n.md` the old ones. A deleted folder comes back the same way, and a ghost tab remains.
- **Related (LIKELY, needs app check):** a later "moved or deleted outside Wrriter" notice (`EditorHost:1722-1725`); after F2 the reopened note shows its old title because the first line did not change (`EditorHost:1547-1548`).
- **Fix direction:** flush, then retarget or close affected tabs on every rename, move and delete; never let autosave recreate a file that used to exist.

#### 7. Copy, cut and paste destroys content
- **Confidence:** CONFIRMED (real `renderHTML` and the real converter over a DOM shim); exact whitespace needs app check.
- **Cause:** `ext/paste-handler.ts:247-254` converts every `text/html` payload, including the app's own clipboard, with a limited converter (`htmlToCleanMarkdown`, `paste-handler.ts:8-101`).
- **User sees it:** insertion at `paste-handler.ts:264-309`.
- **Reproduction (copy then paste inside Wrriter):** `[[Project Plan|the plan]]` becomes `the plan`; highlight and colour are lost; task boxes become plain bullets; a table becomes separate lines; a callout loses its marker; an image loses size and alignment and gets a `wrriter-vault:///` path; a file chip becomes `PDFreport.pdfAttachment`; nested lists flatten; a list starting at 5 restarts at 1.
- **Reproduction (from other apps):** the Google Docs wrapper leaves stray `**`; one-div-per-line text is run together; an HTML table becomes `NameQtyApple12`; `<b>bold </b>word` becomes `**bold **word`.
- **Fix direction:** when the HTML carries `data-pm-slice`, let ProseMirror paste it; for other HTML use a real HTML-to-schema parse with a plain-text fallback.

#### 8. Enter or Tab on a line starting with `/` deletes the line
- **Confidence:** CONFIRMED (reproduced).
- **Cause:** `ext/slash-menu.ts:151-167` opens the menu whenever the paragraph starts with `/`, even after only clicking into it. With no match (`:209-220`) or a match (`:226-236`) the whole paragraph text is deleted. Clicking a menu item does the same (`SlashMenu.tsx:66-76`).
- **User sees it:** the line disappears or is replaced by a block.
- **Reproduction:** note text `/etc/hosts is the file we edit`; click in the middle, press Enter: the line is gone. `/data` plus Enter replaces the line with an empty table. Escape first avoids it only until the caret moves.
- **Fix direction:** open only right after `/` is typed, require the caret inside the command, and on no match neither delete nor consume the key.

#### 9. A code block containing a triple backtick is corrupted on save
- **Confidence:** CONFIRMED (reproduced).
- **Cause:** `converter:930-934` and `:1131-1135` always write a three-backtick fence.
- **User sees it:** after reopening, the fence splits and the rest of the note is inside a code block.
- **Reproduction:** `intro`, then a four-backtick block holding a three-backtick example, then `## Next`. Edit only `intro` and save: the block is rewritten with three backticks, and `## Next` and everything after it reopen as code. `~~~` blocks and a typed ``` line behave the same.
- **Fix direction:** choose a fence longer than any backtick run in the content.

#### 10. Table cells are not escaped or parsed correctly
- **Confidence:** CONFIRMED (reproduced).
- **Cause:** writing does not escape `|` or newlines and joins a cell's paragraphs with nothing (`converter:382-383, 954-981, 1149-1175`). Reading uses `split('|').slice(1,-1)` (`converter:597-601, 610-613, 634-637`).
- **User sees it:** extra columns, lost cells, broken tables.
- **Reproduction:** type `x | y` in a cell: a new column appears. Enter inside `line1` then `line2` saves `line1line2`. Pasting two lines into a cell breaks the table and loses text on the next save. A hand-written row `| 1 | 2` (no closing pipe) never shows `2`, and editing the table deletes it. `x \| y` loads as two cells, which also breaks `[[Note\|alias]]`. Ctrl+Shift+V of two lines into a heading (`paste-handler.ts:212-217`) splits it on reopen.
- **Fix direction:** one pipe splitter that honours `\|` and optional outer pipes; escape pipes and turn newlines into `<br>` or spaces on write.

#### 11. List items with a second paragraph, code or quote are flattened (old audit #3)
- **Confidence:** CONFIRMED (reproduced).
- **Cause:** `converter:663` drops blank lines; `:736-746` appends continuation lines to the item's first paragraph.
- **User sees it:** the merged item after any edit to that list.
- **Reproduction:** `- item`, blank, indented `second para`, `- next`. Edit `next`: the file becomes `- item second para`. The editor creates this shape itself with Backspace at the start of a second item.
- **Fix direction:** parse list item bodies recursively by indentation and separate paragraphs with a blank line.

#### 12. Deleting a note within about a second of typing brings it back
- **Confidence:** CONFIRMED (harness).
- **Cause:** the autosave timer (`EditorHost:1309-1315`) is not cleared by the delete handler (`EditorHost:2347-2362`).
- **User sees it:** the deleted note reappears, because `svc/note-service.ts:62-66` creates a missing file.
- **Reproduction:** type in a note and delete it at once. **Expected:** it stays deleted. **Actual:** the file is written again.
- **Fix direction:** cancel the tab's pending save and retries when it is deleted, and refuse writes for a deleted tab.

#### 13. A failed delete silently drops the tab and unsaved text
- **Confidence:** CONFIRMED (traced).
- **Cause:** `MainWindow:871-908` removes the row and tells the editor to drop the tab before calling delete, then ignores a failure. `svc/note-service.ts:86-88` has already removed the pin.
- **User sees it:** the row vanishes with no message.
- **Reproduction:** delete a locked note that has unsaved edits. **Actual:** tab and edits gone, file still on disk, pin lost.
- **Fix direction:** delete first, drop the tab only on success, and report failures.

#### 14. A keystroke during a note switch writes the old note into the new one
- **Confidence:** CONFIRMED (harness with a 150 ms save delay); real timing needs app check.
- **Cause:** `EditorHost:306` points `activePathRef` at the new note on render, while the editor still shows the old one during the awaited save and rename (`EditorHost:1496-1505`) and read (`:1542-1544`).
- **User sees it:** `EditorHost:1276-1317` stores the old document under the new tab.
- **Reproduction:** A has unsaved text, B is already open. Click B and keep typing at once. Harness: `SAVE B.md` received A's text. If B is not yet open, the keystroke is dropped instead.
- **Fix direction:** bind each editor update to the note the view is showing, or make the editor read-only during a switch.

#### 15. Importing `x.md` with `x.txt` loses the markdown note
- **Confidence:** CONFIRMED (10 of 10 scripted runs).
- **Cause:** `svc/import-service.ts:432-435` reserves no name for wrapper notes; `svc/attachment-service.ts:612-625` picks a name with `existsSync` before the `.md` has landed, and the rename at `import-service.ts:510` and the wrapper write replace each other.
- **User sees it:** "Imported 2 notes", but one note exists.
- **Reproduction:** drop `meeting.md` and `meeting.txt` together on the note list. The markdown text is nowhere in the vault (the source file outside is intact).
- **Related (LIKELY):** a note created at a planned destination during a long import is replaced.
- **Fix direction:** allocate all destination names from one reservation set and create files exclusively.

#### 16. Quick capture follows a changed capture vault
- **Confidence:** CONFIRMED (traced).
- **Cause:** `svc/capture-service.ts:371-390` resolves the target vault on every save and writes the bare relative path; `EditorHost:516-519` sends no vault.
- **User sees it:** the capture is saved in another vault.
- **Reproduction:** capture target "last used". Type in capture until it saves, switch the main window to vault B, type more. **Actual:** `B/Inbox/<name>.md` is written, replacing any note of that name, and the original goes stale. Attachments still go to the first vault (`window-service.ts:739-751`).
- **Fix direction:** pin the vault at the first save and reuse it.

#### 17. A UTF-8 byte order mark breaks title, tags and import
- **Confidence:** CONFIRMED (reproduced).
- **Cause:** `domain/frontmatter.ts:39` does not see `---` after a BOM. The indexer keeps the BOM (`src/workers/index/indexer.ts:198-199, 307-308`), as do the tag job (`svc/tag-service.ts:36-37`) and import (`svc/import-service.ts:490-507`). The editor's reader strips it (`svc/vault-reader.ts:44-45`), so editor and list disagree.
- **User sees it:** cards built from the index (`svc/note-service.ts:288-296`).
- **Reproduction:** a BOM file with frontmatter `tags: [keep]` and `# Heading`. List shows title `---`, no tags, preview starting `created: …`; the editor looks fine. Importing it adds a second properties block above the old one, so tags and status become body text. This is another possible cause of the reported `---` title.
- **Fix direction:** strip the BOM before any parsing and add it back on write.

#### 18. Importing a non-UTF-8 note mangles its text
- **Confidence:** CONFIRMED (reproduced).
- **Cause:** `svc/import-service.ts:490` and `:507` read and rewrite as UTF-8 unconditionally.
- **User sees it:** the imported note, reported as a success.
- **Reproduction:** import a Windows-1252 or UTF-16 `.md`: accented characters become replacement characters; UTF-16 becomes junk with NULs. The source file is untouched.
- **Fix direction:** detect the encoding and convert, or copy the bytes unchanged and say so.

#### 19. A dropped web image can stay as "Saving image..." for ever
- **Confidence:** CONFIRMED (code path, serialization scripted); needs app check.
- **Cause:** `ext/drop-handler.ts:340-355` inserts a real image node with src `__wr_placeholder__`; `:414-436` looks for it only in whatever note the view shows when the download ends. `svc/image-downloader.ts:207` clears the timeout once headers arrive.
- **User sees it:** `![Saving image...|center](__wr_placeholder__)` saved in the first note.
- **Reproduction:** drag an image from a slow site into note A and click note B at once. **Expected:** the image ends up in A. **Actual:** A keeps the placeholder and the downloaded file is linked nowhere. Two drops in flight can also swap images, because the last placeholder found is used (`:416-421`).
- **Fix direction:** give each drop an id, apply the result to its own tab, and keep the abort timer running over the body.

#### 20. A dropped file that finishes after a note switch lands in the other note
- **Confidence:** CONFIRMED (traced); needs app check.
- **Cause:** `ext/drop-handler.ts:667-684`; line 671 falls back to the current cursor when the drop marker is not in the document shown. One view is shared by all tabs.
- **User sees it:** the link appears in note B with a path computed for note A; A gets nothing.
- **Reproduction:** drop a large file on A and click B before the copy finishes.
- **Fix direction:** keep the originating tab's state and insert there.

#### 21. Enter after `[[` in a code block replaces code with a note title
- **Confidence:** CONFIRMED (path traced, replacement reproduced).
- **Cause:** `ext/wikilink-suggest.ts:102` accepts any text block (match at `:115`), and `:171-176` takes Enter and Tab.
- **User sees it:** `WikilinkSuggest.tsx:68-122, 154-171`.
- **Reproduction:** in a code block type `const m = [[` and press Enter: `[[` is replaced by the first suggested title. `if [[ -f x` became `if Some Note`.
- **Fix direction:** do not open the popup in code blocks or inline code.

#### 22. A resumed background job applies rewrites twice
- **Confidence:** CONFIRMED for the double application (reproduced); the quit-and-resume path is traced.
- **Cause:** `src/workers/jobs/job-runner.ts:60-63` assumes handlers can safely repeat, and progress is saved only every 100 files or at the end (`:88-89`). `domain/tags.ts:289-303` and `domain/job-plans.ts:366-374` are not repeatable.
- **User sees it:** wrong tags or image paths after restart.
- **Reproduction:** quit during a rename of tag `work` to `work/old`; already-done files become `work/old/old`. Quit during a move of `Work/n.md` to the root; `../attachments/p.png` is rebased twice to `Work/attachments/p.png`.
- **Fix direction:** make the rewrites repeatable, or record completion per file.

#### 23. Renaming a parent tag corrupts a child tag written with `#`
- **Confidence:** CONFIRMED (reproduced).
- **Cause:** `domain/tags.ts:297` slices the raw tag using the cleaned parent's length.
- **User sees it:** the child tag drops out of the tag list.
- **Reproduction:** frontmatter tag `"#work/sub"`; rename `work` to `job`. **Expected:** `job/sub`. **Actual:** `job//sub`.
- **Fix direction:** slice the cleaned tag.

#### 24. An outside edit just after Wrriter's own save can be overwritten
- **Confidence:** LIKELY (timing); needs app check.
- **Cause:** the watcher ignores every event on a path for 1000 ms after Wrriter writes it (`svc/safe-writer.ts:48-51`, `svc/watcher-adapter.ts:111-112`), and a save does not compare the disk with the tab's baseline (`EditorHost:554-586`, `svc/note-service.ts:55-61`).
- **User sees it:** the other program's change disappears with no conflict copy.
- **Reproduction:** type, let autosave run, have a sync tool or script change the same file within a second, then type again before the next focus or 30-second check.
- **Fix direction:** pass the expected baseline with each save and make a conflict copy when the disk differs.

### Broken features

#### 25. A note with a properties block shows `---` as its title, and its file name stops following the title
- **Confidence:** CONFIRMED (harness).
- **Cause:** on load the tab title is taken from the first line of the raw file, which is `---` (`EditorHost:1547-1548`, kept as `initialTitle` at `:1579`). Rename on leave requires the file name to match that title (`domain/titles.ts:50-72`), so it never does again.
- **User sees it:** tab and top bar; the card through `MainWindow:2537-2540` and `:316-318`.
- **Reproduction:** open a note with `created:` frontmatter followed by `# Heading`. **Expected:** title "Heading". **Actual:** `---` from opening until the next keystroke (the live update at `EditorHost:1292-1297` then corrects it), and changing the heading never renames the file. Wrriter adds `created:` when it saves, so this affects most notes it has saved once they are opened again.
- **Note:** this is a second route to the example symptom, separate from the index rule in bug 59.
- **Fix direction:** derive the title from the body after frontmatter, using one shared title function.

#### 26. Clicking a backlink from a note in a folder creates a bogus note
- **Confidence:** CONFIRMED (resolver reproduced, handler traced).
- **Cause:** `EditorHost:2474` passes a vault path to the link follower, which treats it as relative to the open note's folder (`MainWindow:1227-1245`, `domain/links.ts:199-201`).
- **User sees it:** a new note opens.
- **Reproduction:** `Work/Ref.md` links to `Work/Target.md`. Open Target and click the Ref backlink. **Actual:** `Work/Work/Ref.md` is created.
- **Fix direction:** open the backlink's source path directly.

#### 27. Index keeps ghost notes after folder rename, move or delete
- **Confidence:** CONFIRMED (scripted for rename and watcher events; delete path traced).
- **Cause:** folder rename never removes old index rows (`svc/link-service.ts:211-224`); folder delete sends nothing (`svc/folder-service.ts:232-238`, `svc/window-service.ts:657-662`); the watcher forwards only `.md` paths (`src/main/index.ts:94-96`), and a scratch watch showed folder changes arrive as folder events only.
- **User sees it:** All notes, search, quick switcher and counts list old and new copies, or deleted notes.
- **Reproduction:** rename a folder and search for a word inside it: two hits. Opening a ghost shows an empty note, and typing recreates the file.
- **Fix direction:** remove all rows under the old folder and index the new paths, including on external folder events.

#### 28. Ctrl+N reopens an existing "Untitled" file
- **Confidence:** CONFIRMED (traced).
- **Cause:** `MainWindow:1004-1030` picks the name from the titles in the current list (`domain/titles.ts:22-33`), not from files on disk.
- **User sees it:** a duplicate row; typing continues in the old note, or an old note opens.
- **Reproduction:** Ctrl+N, type `# Plan`, press Ctrl+N again before leaving: the new path is `Untitled.md` again. The same happens in a tag view, or when `Untitled.md` has another title.
- **Fix direction:** have the main process allocate a free file name.

#### 29. After retitling, clicking another note jumps back
- **Confidence:** CONFIRMED (harness).
- **Cause:** rename on leave reports the new path and title (`EditorHost:791-792`), and `MainWindow:2576-2586` and `:2537-2540` apply them to the current selection, which is already the note just clicked.
- **User sees it:** selection returns to the retitled note, and the clicked card gets its title.
- **Reproduction:** change a note's heading, click another note.
- **Fix direction:** update selection and title only if the renamed note is still selected.

#### 30. Closing a retitled note's tab does not close it
- **Confidence:** CONFIRMED (harness).
- **Cause:** rename on leave re-keys the tab to its new path (`EditorHost:780-790`), but the close handlers then delete the old key (`EditorHost:1853-1857, 1921-1923`).
- **User sees it:** the tab stays.
- **Reproduction:** change the heading and press the tab's close button.
- **Fix direction:** use the path returned by the rename for the rest of the close.

#### 31. File name and title use the whole first block
- **Confidence:** CONFIRMED (harness).
- **Cause:** `EditorHost:759-760` and `:1292-1293` use `textContent` of the first block; the index uses the raw first line (`src/shared/markdown/light-index.ts:128-140`).
- **User sees it:** file names and card titles.
- **Reproduction:** a note starting with a list `milk`, `eggs` is renamed `milkeggs.md`, while the card shows `- milk`. `**Bold** title` shows with its asterisks on the card.
- **Fix direction:** take the first line of plain text, with markdown stripped, in both places.

#### 32. Editing a long note name field truncates the file name
- **Confidence:** CONFIRMED (traced).
- **Cause:** `WindowShell.tsx:72-80` cuts the field to 60 characters and renames whenever that differs from the full name.
- **User sees it:** the file is renamed.
- **Reproduction:** with a 70-character note name, click the name field and click away without typing.
- **Fix direction:** rename only if the user changed the text, and compare before truncating.

#### 33. Manual reorder puts notes in the wrong place
- **Confidence:** CONFIRMED (reproduced for root and folder views); the drag exception is LIKELY.
- **Causes:** only the moved note and its neighbour get keys, so they drop below all unranked notes (`domain/ordering.ts:93-115`, `MainWindow:1285-1368`); keys are generated in ASCII order but compared with `localeCompare` (`ordering.ts:106-107`); the root view reads keys under `.` and writes them under an empty string (`svc/note-service.ts:282-284, 352-354` against `:320-322`; `svc/window-service.ts:580-583`).
- **User sees it:** the note list. Drag reorder shares this (`MainWindow:1871-1906`); equal neighbour keys throw (`ordering.ts:36-39`) with no message.
- **Reproduction:** notes A B C D, Move C up. **Expected:** A C B D. **Actual:** A D B C, and further moves change nothing.
- **Fix direction:** assign keys to the whole visible group on the first manual move, compare with plain `<`, and use one root key.

#### 34. Pins and manual order are lost on rename or move
- **Confidence:** CONFIRMED (reproduced for pins on rename; order and folder rename traced).
- **Cause:** nothing in the rename and move paths (`svc/link-service.ts:84-333`) updates `pins.json` or `order.json`; matching is by path (`svc/note-service.ts:282-285`).
- **User sees it:** the note list.
- **Reproduction:** pin `a.md`, rename it, then create a new `a.md`: the renamed note is unpinned and the new one is pinned.
- **Fix direction:** remap both files on rename and move, and prune on delete.

#### 35. Moving a folder or note breaks links and rewrites others wrongly
- **Confidence:** CONFIRMED (scripted for images, file chip and false rewrite).
- **Cause:** folder moves treat markdown links as vault-root paths (`domain/job-plans.ts:302-320`); a moved note has only its images rebased, not file chips or note links (`:366-374`); markdown links pointing at a moved note are ignored (`:346-364`).
- **User sees it:** missing images and dead links.
- **Reproduction:** move folder A into B: `../attachments/p.png` now resolves to `B/attachments/p.png`. Move root `n.md` into `Work`: its file chip points to `Work/attachments/`. Rename root folder `Alpha`: a link in `Other/` that means `Other/Alpha/N.md` is rewritten to `Beta/N.md`.
- **Fix direction:** resolve every relative target from the old location, map moved ones, and recompute from the new location.

#### 36. Link rewriting after rename misses links
- **Confidence:** CONFIRMED (scripted; the self-link case traced).
- **Causes:** folder prefixes are matched case-sensitively (`domain/job-plans.ts:288`, `domain/image-paths.ts:130-134`) although resolution ignores case; encoded or anchored links are not decoded (`job-plans.ts:104-113, 234`); the paragraph split ignores CRLF blank lines (`job-plans.ts:79`); the renamed note itself is excluded (`svc/link-service.ts:371, 384`).
- **User sees it:** links that stop resolving, which can then trigger bug 4.
- **Reproduction:** `[[projects/alpha/N]]` survives renaming `Projects/Alpha`; `(My%20Note.md)` and `(My Note.md#sec)` survive renaming "My Note"; in a CRLF note a stray backtick shields a later link.
- **Fix direction:** case-insensitive matching, decode and strip anchors, accept `\r` in blank lines, include the renamed note.

#### 37. Failed link or tag jobs are never retried
- **Confidence:** CONFIRMED (reproduced).
- **Cause:** startup resumes only pending or running jobs (`svc/job-service.ts:74`) while failures are marked "failed" (`:163-171`).
- **User sees it:** a note keeps the old link or tag permanently.
- **Reproduction:** lock one linking note during a rename, then restart.
- **Fix direction:** resume failed jobs with a retry limit.

#### 38. Rename waits behind any running job
- **Confidence:** CONFIRMED for the wait (about 2 s behind a 2 s job); the UI stall needs app check.
- **Cause:** jobs run one at a time and the caller polls (`svc/job-service.ts:143-146`), awaited by rename and move (`svc/link-service.ts:154-160, 318`).
- **User sees it:** `EditorHost:775` and `:1504` await it during a note switch.
- **Reproduction:** during a large tag rename, leave a retitled note that has backlinks.
- **Fix direction:** return once the job is persisted.

#### 39. A failed folder move or note drag says nothing
- **Confidence:** CONFIRMED (traced).
- **Cause and effect:** `FolderTree.tsx:172-184` and `:448-473` ignore error results.
- **Reproduction:** move a folder to a parent that already has that name: nothing happens.
- **Fix direction:** show the returned error.

#### 40. Attachments with ordinary file names break
- **Confidence:** CONFIRMED (reproduced).
- **Cause:** unencoded paths are stored (`ext/drop-handler.ts:427, 635`; `ext/paste-handler.ts:192`; `ext/slash-menu-items.ts:44`; `ext/file-chip.ts:19`), written verbatim (`converter:989, 996`) and re-read by patterns that stop at `)` or `]` (`converter:44, 829, 866`). `encodeAttachmentPath` leaves parentheses alone (`domain/attachments.ts:167-170`), which also breaks the import wrapper note (`svc/attachment-service.ts:624`).
- **User sees it:** literal markdown instead of an image or chip.
- **Reproduction:** add `photo (1).png`, `report (final).pdf` or `report [v2].pdf` and reopen. A `#` in an image name means it never displays and `%` makes the request fail (`ext/image.ts:36-41`). Pasted names with spaces get no list thumbnail and are not indexed (`domain/titles.ts:112`, `domain/attachments.ts:292`).
- **Fix direction:** percent-encode on write (including `()[]#%`), decode on read, and keep reading old raw paths.

#### 41. A dropped browser link becomes raw markdown
- **Confidence:** CONFIRMED (round trip scripted).
- **Cause:** `ext/drop-handler.ts:450` and `:723` look up the mark `link`; the mark is `webLink` (`ext/links.ts:57`).
- **User sees it:** `[title](url)` text in the editor.
- **Reproduction:** drag a link from a browser into a note. The fallback for a failed image download does the same.
- **Fix direction:** use `webLink`.

#### 42. A failed dropped-file save is silent
- **Confidence:** CONFIRMED (traced).
- **Cause and effect:** `ext/drop-handler.ts:606-626` ignores a failed result and `:650-652` swallows exceptions; the "Copying" state just disappears.
- **Reproduction:** drop a locked or unreadable file.
- **Fix direction:** report each failed file.

#### 43. Only the first file over 500 MB is confirmed
- **Confidence:** CONFIRMED (traced).
- **Cause:** `ext/drop-handler.ts:549` picks one large item.
- **User sees it:** the single question at `:690-706`.
- **Reproduction:** drop two 600 MB files: one question; the other is copied whatever the answer.
- **Fix direction:** confirm every large file.

#### 44. Dropping files on an empty note list does nothing
- **Confidence:** CONFIRMED (traced); needs app check.
- **Cause:** the empty-state element (`MainWindow:2258-2261`) has no drop handlers; only `.notes-scroll` (`:2263` onward) does.
- **User sees it:** "No notes yet", and nothing is imported.
- **Reproduction:** open an empty folder and drag a file onto the list area.
- **Fix direction:** put the handlers on a container that covers both states.

#### 45. A URL containing parentheses opens the wrong page
- **Confidence:** CONFIRMED (reproduced).
- **Cause:** `converter:43-44` ends the URL at the first `)`.
- **User sees it:** `EditorHost:1162-1186` opens the cut URL; a stray `)` shows in the text.
- **Reproduction:** `[wiki](https://en.wikipedia.org/wiki/A_(b))`.
- **Fix direction:** allow balanced parentheses.

#### 46. Find misses accented words; Replace skips ordinary text
- **Confidence:** CONFIRMED (reproduced).
- **Cause:** whole-word search uses ASCII `\b` (`src/renderer/editor/find-replace-core.ts:128-129`); the HTML and math patterns are too broad (`:41-42`).
- **User sees it:** zero matches, or matches left unreplaced.
- **Reproduction:** whole-word `résumé`, `über`, `café` find nothing. In `cost $5 and $10 total`, `and` is treated as protected; so is text between `a<b` and `c>d`.
- **Fix direction:** Unicode-aware boundaries; require a real tag and stricter `$` rules.

#### 47. Keys beside a folded heading edit hidden text
- **Confidence:** CONFIRMED (Enter reproduced again; Backspace and Delete reproduced in a headless editor).
- **Cause:** `ext/heading-folding.ts:227-247` only moves the selection out of hidden ranges; no key unfolds or protects them.
- **User sees it:** silent structural changes.
- **Reproduction:** `## A / body a / ## B / body b` with A folded. Backspace at the start of B joins heading B into hidden text and the rest disappears into the fold. Delete at the end of A merges `body a` into the heading. Enter at the end of A seems to do nothing, then typed text goes into the heading.
- **Fix direction:** unfold first, or handle these keys at fold edges.

#### 48. Alt+Up on a heading can move it inside the previous section
- **Confidence:** CONFIRMED (reproduced).
- **Cause:** `ext/keyboard-move.ts:52-72` stops at the nearest section that ends here, even a subsection.
- **User sees it:** the outline changes ownership.
- **Reproduction:** `# A`, `## A1`, `# B`; Alt+Up on B gives `# A`, `# B`, `## A1`.
- **Fix direction:** jump to the previous heading of the same or a higher level.

#### 49. Alt+Up/Down does nothing on a selected image, divider or file chip
- **Confidence:** CONFIRMED (traced).
- **Cause and effect:** `ext/keyboard-move.ts:22` returns when depth is below 1, which is the case for a top-level node selection.
- **Reproduction:** click an image and press Alt+Up.
- **Fix direction:** handle top-level node selections.

#### 50. "Open with Wrriter" never opens the file
- **Confidence:** CONFIRMED (traced).
- **Cause:** the installer passes `"%1"` (`build/installer.nsh:72-81`), but startup and second-instance handling ignore file arguments (`src/main/index.ts:146-157`, `src/main/app/app-lifecycle.ts:82-90`).
- **User sees it:** only the app appears.
- **Reproduction:** right-click a `.md` file, Open with Wrriter.
- **Fix direction:** handle the path at start and on second instance, or remove the registration.

#### 51. "Open in main window" fails from a non-active vault
- **Confidence:** CONFIRMED (traced); needs app check.
- **Cause:** `svc/capture-service.ts:424-461` never switches vault.
- **User sees it:** `MainWindow:1175-1180` opens the path in the active vault, and `EditorHost:1543-1596` treats a failed read as an empty note.
- **Reproduction:** capture to vault B while the main window shows A, then press Open in main window. **Actual:** a blank note (or A's note of that path); typing creates the file in A.
- **Fix direction:** switch vault first (after fixing bug 3) or open a pop-out, and report read failures.

#### 52. Locating the active unavailable vault has no effect until restart
- **Confidence:** CONFIRMED (traced); needs app check.
- **Cause:** `svc/vault-service.ts:478-518` saves the new path without notifying that the active vault changed.
- **User sees it:** `VaultMenu.tsx:188-200` only reloads the list, and clicking the vault just closes the menu (`:114-117`).
- **Reproduction:** move the only vault's folder while Wrriter is closed, start, choose Locate.
- **Fix direction:** fire the vault-changed callback when the located vault is active.

#### 53. Opening a copy of a vault takes over the original's entry
- **Confidence:** CONFIRMED (traced).
- **Cause:** `svc/vault-service.ts:329-336` matches the copied vault id and replaces the stored path.
- **User sees it:** the original disappears from the vault list.
- **Reproduction:** copy a vault folder in Explorer and open the copy.
- **Fix direction:** if the known path still exists, give the copy a new id.

#### 54. Importing a folder that contains the vault copies the vault into itself
- **Confidence:** CONFIRMED (traced).
- **Cause:** `svc/import-service.ts:266-271` rejects only sources inside the vault.
- **User sees it:** duplicate notes after import.
- **Reproduction:** import the vault's parent folder.
- **Fix direction:** skip the vault subtree while collecting files.

#### 55. "Kept ready" capture with keep-running off: the app never exits
- **Confidence:** CONFIRMED (traced); needs app check. The tray Quit variant is LIKELY.
- **Cause:** a hidden prewarmed window is kept regardless of the keep-running setting (`svc/capture-service.ts:94-99, 149-157`; `src/main/index.ts:162-163`), so `window-all-closed` (`index.ts:174-181`) does not fire.
- **User sees it:** both settings can be chosen (`SettingsWindow.tsx`, around line 515); the process stays running.
- **Reproduction:** set capture to kept ready, turn keep-running off, close the window.
- **Fix direction:** do not prewarm when keep-running is off, or destroy that window with the main one.

#### 56. After a blocked Quit, closing the window quits the app
- **Confidence:** CONFIRMED (traced); needs app check.
- **Cause:** `src/main/app/app-lifecycle.ts:345-354` sets `isQuitting` and never resets it when the quit is held back.
- **User sees it:** `app-lifecycle.ts:184-185` and `:253-256` skip run-in-background.
- **Reproduction:** make a save fail, choose tray Quit, fix the save, close the window.
- **Fix direction:** reset the flag when a quit is cancelled.

#### 57. Quick switcher "Create X" drops the typed title
- **Confidence:** LIKELY; needs app check.
- **Cause:** `MainWindow:2853-2877` only opens a new path; the editor loads an empty document (`EditorHost:1569`).
- **User sees it:** rename on leave (`EditorHost:759-775`) renames the file to whatever is typed first.
- **Reproduction:** Ctrl+P, create "Project plan", type "Agenda", switch notes: likely `Agenda.md`.
- **Fix direction:** start the note with `# X`.

#### 58. Quick capture can create a second Inbox note
- **Confidence:** LIKELY (timing).
- **Cause:** a save replaces the tab object (`EditorHost:523-541`) while an autosave timer set meanwhile (`:1285-1315`) still holds the old one with an empty path.
- **User sees it:** two notes in Inbox.
- **Reproduction:** type, pause a second, type while the first write is running, pause.
- **Fix direction:** update the tab object in place.

### Wrong display

#### 59. A separator line becomes the card title
- **Confidence:** CONFIRMED (reproduced).
- **Cause:** `src/shared/markdown/light-index.ts:128-140` takes the first non-empty line, and `domain/titles.ts:8-17` strips only `#`. The preview code skips separators.
- **User sees it:** note list.
- **Reproduction:** `***`, blank, `# Real` gives title `***` with preview `Real`.
- **Fix direction:** skip separator lines in the shared title function.

#### 60. An unclosed leading `---` blanks the card
- **Confidence:** CONFIRMED (reproduced).
- **Cause:** `domain/frontmatter.ts:79-92` returns an empty body, and `light-index.ts:126` uses it.
- **User sees it:** title falls back to the file name; no preview, tags or searchable body.
- **Reproduction:** a file starting `---` then `Hello world` with no closing line.
- **Fix direction:** treat an unclosed block as ordinary body text for indexing.

#### 61. A card keeps a stale title when the new one starts with "Untitled"
- **Confidence:** CONFIRMED (traced).
- **Cause and effect:** `MainWindow:319-321` keeps the previous title whenever the disk title starts with "Untitled".
- **Reproduction:** change a note's heading outside Wrriter from "Plan" to "Untitled ideas": the card still says "Plan".
- **Fix direction:** keep the local title only for the unsaved selected note.

#### 62. No thumbnails for notes in subfolders
- **Confidence:** CONFIRMED (URL parsing reproduced in Node); needs app check in Chromium.
- **Cause:** the note-relative cover path is passed through (`light-index.ts:145`, `svc/note-service.ts:288-296`) and resolved from the vault root.
- **User sees it:** `NoteRow.tsx:18-30` builds the URL and `src/main/platform/vault-protocol.ts:48-57` refuses it.
- **Reproduction:** a note in `Inbox/` with `../attachments/x.png`.
- **Fix direction:** resolve the cover against the note's folder first.

#### 63. Capture and pop-out windows load images from the active vault
- **Confidence:** CONFIRMED (traced); needs app check.
- **Cause:** `vault-protocol.ts:39-44` always serves the active vault.
- **User sees it:** a missing or different image.
- **Reproduction:** pop out a note from A with an image, switch the main window to B, reopen the pop-out. Pop-outs are also keyed by path only (`svc/capture-service.ts:223-228`), so the same path in B focuses A's window.
- **Fix direction:** put the vault id in the asset URL and the pop-out key.

#### 64. Delete folder dialog undercounts the notes
- **Confidence:** CONFIRMED (reproduced).
- **Cause:** `svc/folder-service.ts:75-77` uses direct-only counts from the index (`src/workers/index/db.ts:308`).
- **User sees it:** `FolderTree.tsx:888`.
- **Reproduction:** delete a folder holding only a subfolder with two notes: "its 0 notes".
- **Fix direction:** sum descendants.

#### 65. `_` acts as a wildcard in tag and folder filters
- **Confidence:** CONFIRMED (tag list and tag search reproduced; other queries traced).
- **Cause and effect:** unescaped `LIKE` in `src/workers/index/db.ts:349, 354, 400, 426, 452, 572, 733, 744, 796, 807`.
- **Reproduction:** filtering tag `a_b` also lists a note tagged `aXb/child`.
- **Fix direction:** escape `_` and `%` with an `ESCAPE` clause.

#### 66. An image with a title shows as a file chip
- **Confidence:** CONFIRMED (reproduced).
- **Cause:** `converter:829` captures `x.png "T"` as the path.
- **User sees it:** the file chip branch at `converter:838-851`. The bytes survive unless that block is edited.
- **Reproduction:** `![a](x.png "T")`.
- **Fix direction:** parse the title separately.

#### 67. An indented code block shows as text and stops being code when edited
- **Confidence:** CONFIRMED (reproduced).
- **Cause:** it is parsed as a paragraph (`src/shared/markdown/blocks.ts`, around line 428) and the converter trims it (`converter:828`).
- **User sees it:** plain text in the editor.
- **Reproduction:** four-space lines `code line` and `more`; edit the second. Saved: the first line has lost its indent, so it is no longer code.
- **Fix direction:** recognise indented code, or keep the raw indentation.

#### 68. Moving a folded heading moves or loses the fold
- **Confidence:** CONFIRMED for Alt+arrows (reproduced); drag is LIKELY.
- **Cause:** `ext/heading-folding.ts:202-216` maps fold positions without following the moved range (drag uses the same remap, `ext/block-drag.ts:467`).
- **User sees it:** another section folds, or the fold disappears.
- **Reproduction:** fold A, Alt+Down: B becomes folded and A opens.
- **Fix direction:** carry fold state with the moved range.

### Cosmetic

#### 69. Toolbar block label says "Text" in a quote and for H4 to H6
- **Confidence:** CONFIRMED (traced).
- **Cause:** `ext/floating-toolbar.ts:131-140` looks only at the immediate parent, so a quoted paragraph reads as a paragraph.
- **User sees it:** `FloatingToolbar.tsx:68-83`.
- **Reproduction:** select text inside a quote, or in an H4.
- **Fix direction:** check ancestors and add the missing labels.

## 3. Stale or fixed items checked

The stale list from the brief, checked against current code:

| Item | Result | Evidence |
|---|---|---|
| `window.prompt` link button (old #4) | fixed | no match in `src`; Insert link dialog around `EditorHost:2738-2789` |
| Missing link creates blank file (old #5) | fixed as described | content is sent as `text` (`MainWindow:1236-1241, 1267-1272`); a different problem remains in the same path (bug 4) |
| Tag filter dependency (old #7) | fixed | `selectedTagRef` at `MainWindow:298` |
| Drop image loses marks (old #8) | fixed | `content.cut` at `ext/drop-handler.ts:170-171` |
| Properties line flicker (old #9) | fixed | decoration `key` at `ext/properties-line.ts:128-134` |
| Search race (old #12) | fixed | sequence guard, `SearchView.tsx:29-48` |
| Link highlight (old #13) | fixed | `webLink`, `ext/floating-toolbar.ts:124-125` |
| Slash menu hover (old #14) | fixed | `SlashMenu.tsx:153` |

Other items from `bug-report-note-list-editor.md`. The brief says it lists 43 issues; the file in the repo has 33 numbered items.

| Old # | Result | Evidence |
|---|---|---|
| 1 blockquote flattening | fixed | scripted save and reload is stable |
| 2 callout spacing | fixed | scripted save and reload is stable |
| 3 list items | **still present** | bug 11 |
| 6 delete jumps to another folder | main window part fixed | picks a neighbour from the on-screen list (`MainWindow:881-886`); the editor side was not re-checked |
| 11 double scroll container | fixed in code | list uses the scroll parent (`VirtualList.tsx:116-131, 243`); needs app check |
| 18 paste into code block | fixed | `ext/paste-handler.ts:220-245` |
| 19 Tab at end of table | works in a headless editor | scratch run |
| 33 back-to-back refreshes | fixed | 1500 ms guard (`MainWindow:591-596`, `EditorHost:1810-1816`) |

Not re-checked: old items 10, 15, 16, 17, 20 to 32.

**The confirmed example in the brief.** The index rule is real (bugs 59 and 60), and two further routes to a `---` title were found (bugs 17 and 25). The related claim that such a note can be renamed to `---.md` was **not reproduced**: an unclosed block makes rename on leave return early (`EditorHost`, around line 757), and with a valid properties block the stored title `---` does not match the file name, so no rename happens.

## 4. Areas not covered

- The GUI was never launched or driven, and end-to-end tests were not run. Every "needs app check" item is unconfirmed on screen.
- Harness reproductions used stand-ins (fake DOM, headless ProseMirror, mocked child components), so focus, timing and rendering can differ in the app.
- `src/shared/ipc/contracts.ts` and `src/shared/ipc/index.ts` were not read in full. Handler, preload and validator wiring was checked for the channels reviewed; the only mismatch found was the root order key in bug 33.
- `MainWindow` and `EditorHost` are large and were not read line by line in every part; in `MainWindow` roughly lines 1390 to 1861 and 2620 onward got only partial reading.
- Not reviewed: `marks.ts`, the component gallery, icons, CSS and styling, motion code, most build and packaging scripts, and the packaged installer's behaviour.
- Performance, accessibility and security were not audited as such.
- Not tried: real network drives, sync clients, very large vaults, or non-Latin input methods.

## 5. Unverified ideas

SPECULATIVE. These are not counted as bugs.

- Escape in a note or folder rename field might still commit through `onBlur` (`FolderTree.tsx:599-606`).
- A save after a read failure other than "not found" might rewrite a file without its BOM or CRLF (`svc/note-service.ts:62-66`).
- Pop-out and capture windows of another vault send rename, move and delete to the active vault (`svc/window-service.ts`, around 571-598).
- CRLF multi-line paragraphs keep `\r` in editor text, so typing at a line end might create a lone CR.
- A paste with no keydown after a shifted keystroke might be treated as plain text (`ext/paste-handler.ts`, around 154-170).
- Pasting from Excel or Word might insert a picture instead of text (`paste-handler.ts`, around 173-176).
- Wikilink suggestions use titles, so titles containing `#`, `|` or `]` might make broken links.
- After an outside click, the wikilink popup's plugin might stay open and swallow Enter.
- The properties line click might fire both its callback and a window event.
- Two overlapping saves of different attachments with the same name might overwrite (`svc/attachment-service.ts`, around 221-233).
- Interrupted jobs for a vault switched to during a session might wait until a later launch (`svc/window-service.ts`, around 852-892 and 961-963).
- `saveSettings` is not serialized (`app-data-store.ts`, around 277-286), and the jobs store updates are not locked (`jobs-store.ts`, around 69-86).
- Index channels use the active vault, so suggestions in a capture or pop-out window might come from another vault (`svc/window-service.ts`, around 695-724).
- A HEIC file with the `mif1` brand might be detected as AVIF (`domain/attachments.ts`, around 390).
- Quick capture also names files from the first line (`svc/capture-service.ts`, around 398) and may share the title problems above.
- Renaming a folder twice before the first link pass finishes might leave stale job paths.
- The search-result context menu appears to assume a note is not pinned (`MainWindow`, around 2246-2252).
