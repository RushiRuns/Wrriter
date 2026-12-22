# Editor problems found by testing (20 December 2026)

Areas tested: images, drag and drop, paste, find and replace, links and the `/` menu. Tested in the desktop app as it was before that day's fixes. Drops and pastes were simulated. **All 21 were fixed the same day** (not yet committed). The descriptions below say what was wrong before the fix. File paths are under `src/renderer/` unless shown otherwise.

## Serious: they damage a note

1. **Text typed after a link becomes part of the link.** Type after `[[Home]]`, or press Enter there and type: it is saved inside the link. After a web link, typed spaces also disappear. Cause: `editor/extensions/links.ts:14` and `:71`.
2. **A picture, callout or divider put in a table cell turns into plain text when the note is reopened.** Cause: a cell is saved as one line of text (`editor/markdown-converter.ts:1064`, `:1098`), but paste and `/` allow blocks.
3. **A quote loses pictures, lists, code and dividers when the note is reopened.** They become plain text. Cause: `editor/markdown-converter.ts:673`.
4. **Typing with a picture selected replaces the picture.** With a picture at the very top of a note, there is also no way to type above it. Likely cause: `editor/extensions/image.ts`.

## Features that do not work

5. Ctrl+K with nothing selected does nothing, including with the cursor inside a link (`editor/EditorHost.tsx`, `setLink`).
6. Replace does nothing when the current match is inside a `[[link]]` (`editor/extensions/find-replace-extension.ts`).
7. Find misses callout titles. A match inside a folded callout is counted but stays hidden.
8. Ctrl+Z right after clicking Replace does nothing until you click in the note.
9. Ctrl+F on a selected word jumps to the first match, not the selected one (`handleOpenFind` in `editor/EditorHost.tsx`).
10. Dropping a file on the empty space below the text does nothing (`styles/components.css`, editor height).
11. Dragging text into the middle of a sentence splits it into three lines (`editor/extensions/drop-handler.ts`).
12. Dragging a note from the list links it by title only, so two notes with the same name get mixed up. In a code box it inserts a bare word, and a title with `[ ]` makes a broken link (`editor/extensions/drop-handler.ts`).

## Paste

13. Pasting `# 5` or `1984. ` into the middle of a sentence makes a heading or a numbered list. Pasted indented code loses its shape (`editor/extensions/paste-handler.ts`).
14. Right-click then Paste, just after typing a capital letter, pastes as plain text (`editor/extensions/paste-handler.ts`). Tested with a simulated paste, not the real menu.
15. A web picture pasted along with page text shows as broken.

## Small

16. The `/` menu stays where it is when the note scrolls (`components/SlashMenu.tsx`).
17. An email address in Ctrl+K becomes a web address instead of an email link.
18. `/heading`, `/quote` and lists do nothing inside a table cell, and `/quote` does nothing on an empty list point.
19. Two files with the same contents but different names both show the first name (`src/main/services/attachment-service.ts`).
20. A picture dropped into the middle of a heading splits it into two headings.
21. Shift+Enter does not start a new line.

## How some of them were fixed

- 2: a table cell holds text, pictures and files. Lists, headings and the like pasted into a cell become lines of text. A pasted divider is left out.
- 12: no link is written for a file name with `[ ]` or `#`, or where `[[name]]` could open the wrong note. A notice says why.
- 13: indented text becomes a code block only when it is clearly code; other indented text is pasted as before.
- 15: a web picture is pasted as a link to it, not downloaded.
- 17: an email address is saved as an email link, and clicking it opens the mail app. Only the address, subject, body, cc and bcc are passed on, so a link cannot attach a file from the computer.

## Also found while fixing, and fixed

- A one-line paste lost the space at its start or end, so "hello" + " world" was saved as "helloworld".
- Typing with an attached file selected replaced it, like item 4.
- Dragging web text that had a picture in it dropped the picture alone and left out the words.
- A table, callout or divider put in from a table cell (command palette) cut the table in two. Such a change is now refused.

## Still open

- Clicking the blank space above a picture at the top of a note makes no line there (the arrow keys do).

## Not tested

- Real drags from File Explorer or a browser.
- The real clipboard, including Ctrl+Shift+V and content copied from Word or Excel.
- Very large files (over 500 MB) and cancelling a copy.
- The floating toolbar's Link and Unlink buttons.
- The quick capture window and pop-out windows.
