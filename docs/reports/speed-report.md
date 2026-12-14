# Speed report, Version 1

Written 14 December 2026. Packaged installer builds of branch `m5/close-v1-gaps`, the 50,000-note test vault, the reference machine in `PERFORMANCE.md` (now Windows build 26300), Windows Defender on, a 120 Hz screen. Made with `npm run perf`. The numbers are in `docs/perf/2026-12-14.json`, each with the run it came from. Several runs were made during the day; each row is the newest good one. The start-up, long-job and tray rows are from the evening, with the two fixes listed at the end. The other rows are from earlier in the day, before them.

**No target was changed.** A miss stays a miss until Krishna decides otherwise.

## Every row

p95 is the time 19 runs in 20 stayed under; for typing it is the 99th percentile. A row with one run is a long job. "Report" means the target table gives no number.

| Row | Limit | Median | p95 | Runs | Result |
|---|---|---|---|---|---|
| Start to the first notes, warm (the saved first page; the whole list follows) | 2 s | 490 ms | 524 ms | 20 | Pass |
| Frames: panes hiding and showing | none lost | 7 lost |  | 10 | **Miss** |
| Back to the list of all 50,000 notes | 100 ms | 554 ms | 565 ms | 20 | **Miss** |
| Open a 10 KB note | 50 ms | 74 ms | 89 ms | 20 | **Miss** |
| Open a 1 MB note | 150 ms | 287 ms | 305 ms | 20 | **Miss** |
| Switch tab | 50 ms | 110 ms | 113 ms | 20 | **Miss** |
| Key press to letter, 1 MB, all animations (102 letters; p95 column is the 99th percentile) | 8 ms, 99th 16 ms | 33 ms | 41 ms | 102 | **Miss** |
| Key press to letter, 1 MB, normal (200 letters; p95 column is the 99th percentile) | 8 ms, 99th 16 ms | 31 ms | 39 ms | 200 | **Miss** |
| Replace all 5,000 matches, 1 MB | 1 s | 366 ms | 403 ms | 20 | Pass |
| Frames: command palette | none lost | 8 lost |  | 10 | **Miss** |
| Frames: find bar | none lost | 1 lost |  | 10 | **Miss** |
| Frames: switching tabs | none lost | 28 lost |  | 10 | **Miss** |
| First search results | 200 ms | 63 ms | 76 ms | 20 | Pass |
| Quick switcher | 30 ms | 13 ms | 17 ms | 20 | Pass |
| Frames: quick switcher | none lost | 15 lost |  | 10 | **Miss** |
| First index (other runs today: 124 to 146 s) | 2 min | 124.7 s |  | 1 | **Miss** |
| Relaunch, index up to date | 3 s | 13.3 s | 14.4 s | 20 | **Miss** |
| Rename a note with 5,000 links (other runs today: 37 to 54 s) | 30 s | 34.7 s |  | 1 | **Miss** |
| Move a folder of 5,000 notes, links done (asked as the rename ended: control back after 2.4 s, against under 0.1 s when idle; other runs today: 41 to 66 s) | 30 s | 51 s |  | 1 | **Miss** |
| Links left wrong after that move | 0 | 0 |  | 1 | Pass |
| Import 5,000 notes | 60 s | 19.8 s |  | 1 | Pass |
| Quick capture, window made at the shortcut | 300 ms | 140 ms | 155 ms | 20 | Pass |
| Quick capture, window kept ready | 300 ms | 9 ms | 10 ms | 20 | Pass |
| Quick Note start, app closed | none | 390 ms | 407 ms | 20 | Report |
| Memory in the tray, index kept, capture at shortcut (301 MB in Task Manager) | 200 MB | 553 MB | 635 MB | 10 | **Miss** |
| Open from the tray to notes, index kept, capture at shortcut (the saved first page) | 500 ms | 322 ms | 336 ms | 10 | Pass |
| Memory in the tray, index kept, capture ready (342 MB in Task Manager) | 200 MB | 682 MB | 822 MB | 10 | **Miss** |
| Open from the tray to notes, index kept, capture ready (the saved first page) | 500 ms | 318 ms | 344 ms | 10 | Pass |
| Memory in the tray, index shut down, capture at shortcut (236 MB in Task Manager) | 200 MB | 429 MB | 464 MB | 10 | **Miss** |
| Open from the tray to notes, index shut down, capture at shortcut (the saved first page) | 500 ms | 306 ms | 352 ms | 10 | Pass |
| Memory in the tray, index shut down, capture ready (257 MB in Task Manager) | 200 MB | 515 MB | 561 MB | 10 | **Miss** |
| Open from the tray to notes, index shut down, capture ready (the saved first page) | 500 ms | 308 ms | 4.15 s | 10 | Pass |
| Open from the tray, window ready | 500 ms | 176 ms | 186 ms | 10 | Pass |
| Index worker start after a shut down | none | 792 ms | 812 ms | 10 | Report |
| Memory, window open on 50,000 notes (302 MB in Task Manager) | 600 MB | 638 MB |  | 1 | **Miss** |
| Installer size | 120 MB | 103.14 MB |  | 1 | Pass |
| Main process blocked over 50 ms (one run of every row; longest 399 ms, 523 ms in another run) | never | 199 times |  | 1 | **Miss** |

## Not measured

- **Cold start and first start after install:** both need a reboot on a clean PC (`docs/release-checklist.md`).
- **Slow disk** (USB hard drive) for rename, move and import: none available.
- **Memory after 8 hours of use:** not run yet. `npm run perf -- --soak=8`, with the PC left alone.

## The tray rows

- The times are 10 reopens for each setting. With the index worker shut down and the capture window kept ready, one of the 10 took 4.2 s. A second run of that row had no such case (worst 0.59 s). The cause is not traced.
- That second run was made with the PC on battery and was slower, so its times are not used. From a click on the tray icon it took 376 to 460 ms at the middle, still under 500 ms. Starting Wrriter again from its shortcut took 494 to 623 ms, over 500 ms in three settings of four.
- The memory figures are from that second run, the only one with a memory reading. Task Manager's figure moves a lot between runs: one setting read 236 MB, and 164 MB a little later on the same build. The build from before the two fixes, run alongside, read the same or more, so the fixes did not add memory.

## Misses: cause and first fix

"Traced" means the cause was measured or seen in the code. "Not traced" means it is not known yet, and the first fix is to find out.

| Miss | Cause | First fix |
|---|---|---|
| Back to the list of all 50,000 notes (100 ms) | Partly traced. The app asks for every row at once: the request alone takes 0.43 s | Ask for a first page, show it, then ask for the rest |
| Relaunch, index up to date (3 s) | Traced. With nothing changed, the index still looks at every file, one at a time: 2.9 to 6.4 s on its own, 11 to 13 s inside the app. Search works from about 1.4 s | Look at many files at once: eight at a time took 0.8 s outside the app. Not tried inside it |
| First index (2 minutes) | Likely. While the index is empty, the window reads every file for the list while the index reads them too. Indexing took 44 s under the old start order, where it began after that read | Read no files for the list during the first index: show the saved page and what the index holds so far |
| Rename a note with 5,000 links (30 s) | Partly traced. The job reads every note in the vault to find the linking ones, then rewrites 5,000. How the time splits between the two was not measured | Ask the index which notes link there, and read only those |
| Move a folder of 5,000 notes, links updated (30 s) | Partly traced, the same. Asked the moment a large rename has ended, control also takes 2.4 s to come back; why was not traced | The same |
| Main process blocked (never over 50 ms) | Not traced. Most blocks are during the rename, move and import jobs. The monitor records only how long each lasted | Make the monitor record what was running, then fix the longest |
| Open a 10 KB note (50 ms) and a 1 MB note (150 ms) | Not traced | Record a trace of one open in the packaged app and start with the largest part |
| Switch tab (50 ms) | Not traced | The same, for one tab switch |
| Frames (steady 60 a second) | Not traced. Switching tabs loses the most | The tab switch trace covers the worst one |
| Key press to letter (median 8 ms, 99th 16 ms) | Partly the method: it waits for the second screen frame after the change, about 17 ms on this screen. The rest is not traced | Record a trace of typing in the 1 MB note, and decide how this number is measured |
| Memory, tray (200 MB) | Measured by process. The graphics, main and network processes stay in the tray; when the index worker is kept, it is the largest | Shut the index worker down while in the tray (a setting, off now), and decide which memory figure counts |
| Memory, window open (600 MB) | Not traced. The window and the index worker are the largest parts | Decide which memory figure counts |

## Two ways to count memory

The memory rows add up the working set of every Wrriter process, as the app's own log does. Memory that processes share is counted once for each of them that way. Task Manager's Memory column shows the private working set, which is much lower; the rows give both. Which one counts is Krishna's decision, and until then the higher one is used. By Task Manager's figure the tray rows in the table are 236 to 342 MB, so they miss that way too. With the index worker shut down it has been read at 129 to 257 MB on this day, so it sits near the limit.

## Faults found while measuring

1. **The lag monitor does not say where a block came from.** The M1 plan and `PERFORMANCE.md` say it does.

## Fixed during this work

- **A folder move was refused right after a large rename**, for up to 27 s, with `EPERM: operation not permitted`. The index was still re-reading the rewritten notes. It now stops reading while a folder is renamed, and the move goes through. If Windows still refuses, the message says that the folder is in use.
- **The saved first page of the note list was never shown.** It is now drawn at start-up and from the tray, when the same list opens in the same order. Start-up to the first notes went from 2.1 s to 0.5 s, and opening from the tray from 1.9 s to 0.3 s.
- **A view with no notes took 14 s to open.** On 50,000 notes, an emptied Inbox, Archive before anything was archived, or a folder holding only folders made the app read every file in the vault. It now reads that folder alone: 2 ms. Going back to the list of all notes right after such a view also dropped from 2.0 s to 0.55 s.
- **Start-up order.** The index now starts before the note list is read. On 50,000 notes the first index went from 403 s to about 2 minutes, and a relaunch from 57 s to 13.5 s. Requests arriving together could also start two index workers; now one.

## Numbers that were wrong earlier in this work

Three rows were first measured badly and are corrected above: start-up was timed to a window with no notes in it (0.7 s), the first page of the list was timed with the previous list still on screen (13 ms), and the two tray settings were both measured with the index worker kept.
