# M4 report: Capture and files

Written 14 December 2026, after the work, from the code, the tests and `npm run perf`. No report was sent when M4 ended, and no "go" from Krishna is recorded.

## What works

- The tray, the hotkey, one running copy, quick capture, pop-out windows, the Quick Note start, attachments, drag and drop, and import.
- Quick capture is well inside 300 ms with both approaches.
- From a click on the tray icon the notes are on screen in about 0.3 s, and in about 0.4 s when Wrriter is started again from its shortcut.

## What does not, or is not proven

- Memory in the tray is over 200 MB as the app counts it.
- One reopen in ten took 4.2 s in one setting. It was not seen again and its cause is not traced.
- On battery, starting Wrriter again from its shortcut took 0.5 to 0.6 s.

## Krishna's choices still open

- **Quick capture:** a window kept ready (shows in about 10 ms, holds memory all the time) or made at the shortcut (about 140 ms, holds none). The setting is "made at the shortcut".
- **Index worker while in the tray:** kept (more memory) or shut down (less memory, starts again in about 0.8 s when the window opens, 1.4 s on battery). The setting is "kept".

Quick capture is timed from the request reaching the app to the window being visible. The cursor is live from that first frame, and the window finishes fading in 120 ms later.

## Numbers

Causes and first fixes are in [speed-report.md](speed-report.md).

| Row | Limit | Median | p95 | Runs | Result |
|---|---|---|---|---|---|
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
