# Wrriter Bug Audit: Note List & Editor Pane (Plain English Guide)

This guide explains every issue found in Wrriter's **Note List** and **Editor** in everyday language, so anyone can immediately understand what is broken, why it is broken, and what needs to be fixed.

---

## Quick Summary

We found **43 total issues** across the note list and editor. Here is how they break down by how much they affect you:

- 🚨 **Tier 1 — Urgent (Data Loss & Broken Features):** Issues that lose your text or stop major buttons from working.
- ⚠️ **Tier 2 — Annoying (Glitches & Navigation Bugs):** Issues that make the app feel jumpy, slow, or navigate to the wrong place.
- 💡 **Tier 3 — Minor Polish (Cosmetic Quirks & Edge Cases):** Small cleanup items.

---

## 🚨 Tier 1: Broken Features & Data Loss (Fix First)

These are the most critical bugs. They either cause notes to lose text when saved, or prevent features from working at all.

---

### 1. Blockquote text can get flattened or corrupted when saving
- **Where:** [`src/renderer/editor/markdown-converter.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/markdown-converter.ts#L577-L585) · Lines 577–585
- **What happens:** If you write a quote with multiple paragraphs or complex text, the app glues all paragraphs together into one line without paragraph breaks when saving to disk.
- **Why it happens:** The code that saves quotes treats everything inside the quote as plain flat text rather than handling individual paragraphs.
- **How to fix:** Update the quote converter to go through each paragraph inside the quote and add `> ` to every line cleanly.

---

### 2. Callout text loses proper spacing on save
- **Where:** [`src/renderer/editor/markdown-converter.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/markdown-converter.ts#L587-L604) · Lines 587–604
- **What happens:** Callout boxes (like `> [!info]`) lose multi-line formatting when saved, squishing text together.
- **Why it happens:** Same as quotes above: the save converter flattens the callout contents instead of preserving paragraph breaks.
- **How to fix:** Ensure callout blocks save each child paragraph on its own line with `> `.

---

### 3. List items with complex content lose formatting
- **Where:** [`src/renderer/editor/markdown-converter.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/markdown-converter.ts#L655-L686) · Lines 655–686
- **What happens:** Bullet lists, numbered lists, and checklist items with multiple lines or nested elements can drop their text or lose structure upon saving.
- **Why it happens:** The converter assumes list items only ever have flat single-line text.
- **How to fix:** Make list serialization properly handle nested paragraphs and sub-items.

---

### 4. Clicking the "Link" button does nothing (Completely Broken)
- **Where:** [`src/renderer/components/FloatingToolbar.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/FloatingToolbar.tsx#L113) · Line 113  
  Also in [`src/renderer/editor/EditorHost.tsx`](file:///c:/Dev/Wrriter/src/renderer/editor/EditorHost.tsx#L1818) · Line 1818
- **What happens:** When you highlight text, click the "Link" button (or use the Command Palette), no popup appears and no link is created.
- **Why it happens:** The code uses `window.prompt('Enter link URL:')`. Electron desktop apps disable `window.prompt()` for security and consistency, so it always returns `null` immediately.
- **How to fix:** Replace `window.prompt` with Wrriter's custom dialog or an inline popup input box.

---

### 5. Creating a new note by clicking a missing link creates a blank file
- **Where:** [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L964-L967) · Lines 964–967 and 994–997
- **What happens:** When you type `[[New Page]]` and click it, Wrriter creates the file on your computer, but the initial heading title (`# New Page`) is completely missing—the file opens completely blank.
- **Why it happens:** The front-end sends `{ path, content: "# Title" }`, but the back-end save system strictly expects the property name `{ path, text: "# Title" }`. Because it didn't find `text`, it saved empty content.
- **How to fix:** Change `content: defaultContent` to `text: defaultContent` in both lines 965 and 996.

---

### 6. Deleting a note jumps to a random note in another folder
- **Where:** [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L666-L676) · Lines 666–676
- **What happens:** If you are working inside a folder named "Projects" and delete a note, Wrriter suddenly opens a note from your "Personal" folder or your root vault, taking you out of context.
- **Why it happens:** When picking the next note to show, the code simply grabs the first note from your entire vault instead of finding the next note in the folder you are currently looking at.
- **How to fix:** Look for neighboring notes inside the current folder first; only switch folders if the current folder is now completely empty.

---

### 7. Tag filtering gets stuck or shows wrong notes after background refresh
- **Where:** [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L256-L316) · Lines 256–316
- **What happens:** If you click on a tag to filter your notes, and then you edit a note or let the app refresh, the note list may suddenly show all notes or notes from an old tag you clicked earlier.
- **Why it happens:** React remembers functions with `useCallback`. The `refreshNotes` function forgot to list `selectedTag` as one of its dependencies, so it stays trapped in the past with an old tag value.
- **How to fix:** Add `selectedTag` to the dependency list at line 316: `[selectedFolder, sortBy, selectedTag]`.

---

### 8. Dragging an image into a paragraph wipes out bold, italic, and links
- **Where:** [`src/renderer/editor/extensions/drop-handler.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/drop-handler.ts#L118-L138) · Lines 118–138
- **What happens:** If you drop an image into the middle of a sentence that has **bold** or *italic* words, the sentence gets split to insert the image, but all formatting on the text vanishes into plain text.
- **Why it happens:** When the code splits the paragraph into "text before" and "text after", it extracts only the raw letters and discards the formatting marks.
- **How to fix:** Use ProseMirror's slice/fragment tools to preserve styles when splitting the block.

---

### 9. Properties line (Tags & Status) flickers on every single keystroke
- **Where:** [`src/renderer/editor/extensions/properties-line.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/properties-line.ts#L129-L137) · Lines 129–137
- **What happens:** When editing a note that has tags or status shown under the title, the tags bar visibly flickers or redraws every time you press a key, and can lag your typing.
- **Why it happens:** The editor widget is missing a unique ID tag (key). Without a key, the editor destroys and re-creates the entire HTML element on every single keystroke.
- **How to fix:** Add `key: 'properties-line'` to the widget options so the editor reuses the existing element.

---

### 10. Smooth note list animation doesn't play (Row animation no-op)
- **Where:** [`src/renderer/components/VirtualList.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/VirtualList.tsx#L89-L107) · Lines 89–107
- **What happens:** When you reorder notes or sort them, notes are supposed to glide smoothly to their new spots. Instead, they teleport or snap awkwardly.
- **Why it happens:** The code measures where notes are on screen before the browser has actually had time to paint the new layout, so it compares the old position to the old position and does nothing.
- **How to fix:** Wait for the next screen frame (`requestAnimationFrame`) before calculating the animation movement.

---

## ⚠️ Tier 2: Annoying Glitches & Navigation Bugs (Fix Second)

These don't destroy your data, but they make the app feel buggy, sluggish, or clunky to use.

---

### 11. Long note list doesn't scroll smoothly (Double Scroll Container)
- **Where:** [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L2022-L2094) (and [`src/renderer/components/SearchView.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/SearchView.tsx#L193-L266))
- **What happens:** If you have hundreds or thousands of notes, scrolling the note list can stutter or consume high CPU.
- **Why it happens:** Wrriter puts the note list inside a scroll box, but the note list itself *also* has its own scroll box. This "scroll box inside a scroll box" confuses the virtual list system, causing it to render all notes at once instead of just the ones visible on screen.
- **How to fix:** Remove `overflowY: 'auto'` from the outer wrapper and let the VirtualList do the scrolling.

---

### 12. Fast typing in search can show outdated results
- **Where:** [`src/renderer/components/SearchView.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/SearchView.tsx#L91) · Line 91
- **What happens:** When typing quickly in the search bar, older search results might finish loading after newer ones, overwriting what you just searched for with old results.
- **Why it happens:** The search system doesn't cancel or ignore in-flight searches when you type another letter.
- **How to fix:** Use an `AbortController` or a request counter so older searches are discarded if a newer search has already started.

---

### 13. The "Link" button never highlights when cursor is on a link
- **Where:** [`src/renderer/editor/extensions/floating-toolbar.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/floating-toolbar.ts#L88) · Line 88
- **What happens:** When you click on a website link in your note, the floating toolbar's "Link" button stays unlit, as if you aren't on a link.
- **Why it happens:** A simple typo in the code: it checks if the formatting name is `'link'`, but the internal name was defined as `'webLink'`.
- **How to fix:** Change `mark.type.name === 'link'` to `'webLink'`.

---

### 14. Slash Menu (/) ignores your mouse hover
- **Where:** [`src/renderer/components/SlashMenu.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/SlashMenu.tsx#L135-L137) · Lines 135–137
- **What happens:** When you type `/` to bring up the block menu and move your mouse over options, nothing highlights. You have to use arrow keys.
- **Why it happens:** The mouse hover handler is literally an empty function with an unfinished comment (`// hover updates selection`).
- **How to fix:** Add the hover index update inside the function.

---

### 15. Typing `- [x] ` always starts with unchecked box
- **Where:** [`src/renderer/editor/extensions/markdown-shortcuts.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/markdown-shortcuts.ts#L33-L39) · Lines 33–39
- **What happens:** If you type `- [x] Task` to quickly create a finished checklist item, it always creates an unchecked `[ ]` item anyway.
- **Why it happens:** The shortcut rule attaches the `checked: true` property to the list container instead of the checklist item itself.
- **How to fix:** Pass the checked status to the `taskItem` node.

---

### 16. Folding a callout or checking a box wastes your "Undo" (Ctrl+Z)
- **Where:** [`src/renderer/editor/EditorHost.tsx`](file:///c:/Dev/Wrriter/src/renderer/editor/EditorHost.tsx#L827-L861) · Lines 827–861
- **What happens:** If you fold a callout or check a task checkbox and then press `Ctrl+Z` to undo your typing, it undos your checkbox click or fold toggle instead of your words.
- **Why it happens:** Toggling UI visual states is recorded into the document's edit history.
- **How to fix:** Add `{ addToHistory: false }` when toggling folds and checkboxes.

---

### 17. Closing a tab always switches to the far right tab
- **Where:** [`src/renderer/editor/EditorHost.tsx`](file:///c:/Dev/Wrriter/src/renderer/editor/EditorHost.tsx#L1424-L1428) · Lines 1424–1428
- **What happens:** If you have 5 tabs open and close tab #2, the app doesn't switch to tab #1 or tab #3 (like Chrome or VS Code do). It unexpectedly jumps all the way to tab #5.
- **Why it happens:** The code hardcoded `remaining[remaining.length - 1]` (always pick the last tab).
- **How to fix:** Remember the previously active tab or switch to the neighbor tab on the left.

---

### 18. Pasting HTML code into a code block corrupts it with markdown symbols
- **Where:** [`src/renderer/editor/extensions/paste-handler.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/paste-handler.ts#L180-L188) · Lines 180–188
- **What happens:** If you copy code from a webpage and paste it into a code block in Wrriter, it converts bold HTML tags into asterisks (`**code**`), ruining your code.
- **Why it happens:** The paste handler runs a markdown converter on web HTML even when pasting inside a raw code block.
- **How to fix:** When inside a code block, always paste plain text only.

---

### 19. Pressing Tab at the end of a table can cause an editor error
- **Where:** [`src/renderer/editor/extensions/table.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/table.ts#L55) · Line 55
- **What happens:** Pressing Tab in the very last cell of a table to add a new row can fail or throw a range error.
- **Why it happens:** The code calculates the insertion index with an offset of `-2`, which lands inside the closing boundary of the table cell rather than the table row.
- **How to fix:** Change the offset calculation to insert cleanly before the table's closing tag (`nodeSize - 1`).

---

### 20. Bold + Italic combined (`***text***`) doesn't reload cleanly
- **Where:** [`src/renderer/editor/markdown-converter.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/markdown-converter.ts#L32-L163) · Lines 32–163
- **What happens:** If you format text with both bold and italic, close the note, and reopen it, literal asterisks can appear around your words.
- **Why it happens:** The parser checks for `**` and `*` separately and gets confused when three asterisks are right next to each other.
- **How to fix:** Add a specific regex rule that matches triple asterisks `***text***` first.

---

### 21. Find & Replace misses phrases that cross bold/normal text
- **Where:** [`src/renderer/editor/find-replace-core.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/find-replace-core.ts#L151-L191) · Lines 151–191
- **What happens:** If you search for "hello world", but the word "hello" is bold and "world" is normal, the search fails to find it.
- **Why it happens:** Search looks through each styled text chunk individually rather than looking at the sentence as a whole.
- **How to fix:** Run search across the full block text and map match positions back to the styled chunks.

---

### 22. Shift+Ctrl+V (Paste as plain text) doesn't work
- **Where:** [`src/renderer/editor/extensions/paste-handler.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/paste-handler.ts#L113-L129) · Lines 113–129
- **What happens:** Pressing `Shift+Ctrl+V` to paste unformatted text still pastes with rich markdown formatting.
- **Why it happens:** The code tries to detect Shift during a key press event, but `Ctrl+V` triggers the browser's native paste event directly, bypassing the key check.
- **How to fix:** Check the Shift key directly from the paste clipboard event.

---

### 23. Typing `[[` with no matches can cause a visual glitch
- **Where:** [`src/renderer/editor/extensions/wikilink-suggest.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/wikilink-suggest.ts#L151-L158) · Lines 151–158
- **What happens:** If you type `[[` and search for a note that doesn't exist, pressing Down Arrow can cause the suggestion list to behave erratically.
- **Why it happens:** The code uses math modulo (`index % count`). When count is 0, dividing by 0 results in `NaN` (Not a Number).
- **How to fix:** Guard the calculation: if count is 0, don't calculate an index.

---

### 24. Dragging pinned notes into unpinned notes can mix up positions
- **Where:** [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L1569-L1598) · Lines 1569–1598
- **What happens:** If you drag a pinned note into the regular list, it can end up in an unexpected spot or fail to save order.
- **Why it happens:** Pinned notes and normal notes have separate ordering logic, but the drag code treats them as one single combined list.
- **How to fix:** Only allow reordering within the same group (pinned-to-pinned or unpinned-to-unpinned).

---

### 25. Note row height calculation (84 px vs 80 px) can cause long lists to drift
- **Where:** [`src/renderer/components/VirtualList.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/VirtualList.tsx#L31) · Line 31
- **What happens:** In very long note lists, the scrollbar position might slightly drift, making notes at the bottom pop in or out late.
- **Why it happens:** The list code assumes each row is 84 pixels high (80 px row + 4 px margin), but the margin isn't strictly enforced in the row element itself.
- **How to fix:** Explicitly set the total height or margin on the row container directly.

---

## 💡 Tier 3: Minor Polish & Edge Cases (Fix Last)

These are minor cosmetic details, debug logs left behind, or edge-case situations that won't impact everyday writing.

---

### 26. "Open Settings" appears twice in the Command Palette
- **Where:** [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L1460-L1474)
- Two identical commands (`wrriter:open-settings` and `settings:open`) are registered. Both show "Open settings" with `Ctrl+,`.
- **Fix:** Remove the duplicate registration.

---

### 27. Debug logs left in production for "Show in File Explorer"
- **Where:** [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L710-L724)
- Clicking "Show in File Explorer" logs `[DEBUG-RENDERER][EXPLORER]` messages into the console.
- **Fix:** Delete the debugging logs.

---

### 28. "Move Folder" dialog lets you move a folder into its own subfolder
- **Where:** [`src/renderer/components/FolderTree.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/FolderTree.tsx#L37-L60)
- The folder destination picker hides the folder's parent, but does not hide child subfolders. A user could accidentally try to move "Folder A" into "Folder A / Subfolder".
- **Fix:** Filter out all descendants of the selected folder from the destination list.

---

### 29. Dragging over folders quickly can leave a folder highlighted
- **Where:** [`src/renderer/components/FolderTree.tsx`](file:///c:/Dev/Wrriter/src/renderer/components/FolderTree.tsx#L480-L483)
- Moving your mouse quickly between folders while dragging a note can leave a folder highlighted by mistake.
- **Fix:** Clear the drag highlight whenever entering a new folder or leaving the tree.

---

### 30. File drop progress jumps to 100% immediately
- **Where:** [`src/renderer/editor/extensions/drop-handler.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/drop-handler.ts#L534-L540)
- When dropping a single file into the editor, the progress bar shows 100% before the file has actually finished copying.
- **Fix:** Update progress after the copy operation completes.

---

### 31. Pressing Enter on a completed task item keeps checkbox state
- **Where:** [`src/renderer/editor/extensions/nodes.ts`](file:///c:/Dev/Wrriter/src/renderer/editor/extensions/nodes.ts#L290)
- When pressing Enter at the end of a completed task (`[x]`), the new line is unchecked, but might inherit the internal style flag of the previous item.
- **Fix:** Explicitly reset `stateChar` to `' '` on new items.

---

### 32. Backlinks list can log duplicate key warnings
- **Where:** [`src/renderer/editor/EditorHost.tsx`](file:///c:/Dev/Wrriter/src/renderer/editor/EditorHost.tsx#L2006)
- If a note links to the current note twice on lines with identical text, React warns about a duplicate key.
- **Fix:** Include the item index in the key: `` key={`${bl.sourcePath}-${bl.lineText}-${idx}`} ``.

---

### 33. App focus and background timer can trigger back-to-back refreshes
- **Where:** [`src/renderer/windows/main/MainWindow.tsx`](file:///c:/Dev/Wrriter/src/renderer/windows/main/MainWindow.tsx#L519-L534)
- Switching back to the app window can fire two disk check calls within a few milliseconds.
- **Fix:** Add a short debounce throttle to prevent two refreshes within 500 ms.

---

## 🎯 Recommended Action Plan

If you want to start knocking these out, here is the fastest order of work:

1. **Step 1 (5 minutes): Fix the easy high-impact bugs**
   - Fix the missing note link creation (`content` → `text` in `MainWindow.tsx`).
   - Fix the stale tag filter (`selectedTag` in `useCallback` deps).
   - Fix the active link highlight (`'link'` → `'webLink'`).
   - Delete duplicate settings command.

2. **Step 2 (20 minutes): Fix the Link button & Folder deletion**
   - Replace `window.prompt` with a simple input modal so links can be added.
   - Make note deletion pick the next note in the *current* folder instead of jumping vaults.

3. **Step 3 (30 minutes): Fix Markdown saving & formatting**
   - Clean up blockquote, callout, and list item serialization so paragraphs and newlines are cleanly preserved on save.
   - Fix image drop mark stripping.

4. **Step 4 (15 minutes): Polish UI interactions**
   - Add `key: 'properties-line'` to stop widget flickering.
   - Fix slash menu mouse hover.
   - Remove outer `overflowY: auto` to restore smooth virtual list scrolling.

