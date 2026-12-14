# M4 report: Capture and files

Written 14 December 2026, after the work, from the code, the tests and `npm run perf`. No report was sent when M4 ended, and no "go" from Krishna is recorded.

## What works

- The tray, the hotkey, one running copy, quick capture, pop-out windows, the Quick Note start, attachments, drag and drop, and import.
- Quick capture is well inside 300 ms with both approaches.

## What does not, or is not proven

- From the tray, the window is ready in under 0.2 s but the notes take about 2 s to appear, because the saved list is not shown.
- Memory in the tray is over 200 MB as the app counts it.

## Krishna's choices still open

- **Quick capture:** a window kept ready (shows in about 10 ms, holds memory all the time) or made at the shortcut (about 140 ms, holds none). The setting is "made at the shortcut".
- **Index worker while in the tray:** kept (more memory) or shut down (less memory, starts again in under 1 s when the window opens). The setting is "kept".

Quick capture is timed from the request reaching the app to the window being visible. The cursor is live from that first frame, and the window finishes fading in 120 ms later.

## Numbers

Causes and first fixes are in [speed-report.md](speed-report.md).

| Row | Limit | Median | p95 | Runs | Result |
|---|---|---|---|---|---|
| Import 5,000 notes | 60 s | 25.8 s |  | 1 | Pass |
| Quick capture, window made at the shortcut | 300 ms | 140 ms | 155 ms | 20 | Pass |
| Quick capture, window kept ready | 300 ms | 9 ms | 10 ms | 20 | Pass |
| Quick Note start, app closed | none | 390 ms | 407 ms | 20 | Report |
| Memory in the tray, index kept, capture at shortcut (355 MB in Task Manager) | 200 MB | 618 MB | 709 MB | 10 | **Miss** |
| Open from the tray to notes, index kept, capture at shortcut | 500 ms | 1.88 s | 2.03 s | 10 | **Miss** |
| Memory in the tray, index kept, capture ready (361 MB in Task Manager) | 200 MB | 694 MB | 744 MB | 10 | **Miss** |
| Open from the tray to notes, index kept, capture ready | 500 ms | 1.88 s | 1.93 s | 10 | **Miss** |
| Memory in the tray, index shut down, capture at shortcut (129 MB in Task Manager) | 200 MB | 313 MB | 399 MB | 10 | **Miss** |
| Open from the tray to notes, index shut down, capture at shortcut | 500 ms | 1.94 s | 2.16 s | 10 | **Miss** |
| Memory in the tray, index shut down, capture ready (158 MB in Task Manager) | 200 MB | 411 MB | 550 MB | 10 | **Miss** |
| Open from the tray to notes, index shut down, capture ready | 500 ms | 1.92 s | 2.03 s | 10 | **Miss** |
| Open from the tray, window ready | 500 ms | 175 ms | 201 ms | 10 | Pass |
| Index worker start after a shut down | none | 774 ms | 793 ms | 10 | Report |
