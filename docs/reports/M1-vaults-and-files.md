# M1 report: Vaults and files

Written 14 December 2026, after the work, from the code, the tests and `npm run perf`. No report was sent when M1 ended, and no "go" from Krishna is recorded.

## What works

- A folder opens as a vault and nothing in it changes except the new `.wrriter` folder. Several vaults, the folder tree, pins, manual and sorted order, and delete to the Recycle Bin work.
- A kill in the middle of saving a 1 MB note, 100 times with LF line endings and 100 times with CRLF and a byte order mark, left the old or the new version every time (`npm run test:stress`).
- 50,000 files created while Wrriter was watching were all indexed. The slowest answer from the window during it took about 1 s.
- The lint and build checks run and pass.
- Found and fixed while measuring: a view with no notes (an emptied Inbox, an empty folder) took 14 s to open on 50,000 notes. It takes 2 ms now.

## What does not, or is not proven

- **The saved first page of the note list is never shown.** It is written at every run and used only for tab titles, so the list is empty until the whole list has been read.
- The lag monitor records how long a block lasted, not where it came from.
- The window checks and reduced motion are not run on Windows 10 (not tested in Version 1) or on a clean Windows 11 (`docs/release-checklist.md`).
- A kill in the middle of a save can leave a hidden temporary file (`.<name>.md.*.tmp`) beside the note. The note is not damaged, and nothing removes the file.

## Numbers

Causes and first fixes are in [speed-report.md](speed-report.md).

| Row | Limit | Median | p95 | Runs | Result |
|---|---|---|---|---|---|
| Start to the first notes, warm | 2 s | 2.13 s | 2.29 s | 20 | **Miss** |
| Frames: panes hiding and showing | none lost | 7 lost |  | 10 | **Miss** |
| Back to the list of all 50,000 notes | 100 ms | 554 ms | 565 ms | 20 | **Miss** |
