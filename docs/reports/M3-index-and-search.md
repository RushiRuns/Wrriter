# M3 report: Index and search

Written 14 December 2026, after the work, from the code, the tests and `npm run perf`. No report was sent when M3 ended, and no "go" from Krishna is recorded.

## What works

- The index, search, the quick switcher, tags, properties, wikilinks, backlinks and the jobs that keep links working.
- The index now starts before the note list is read. Before this fix, on 50,000 notes, search had nothing to search until every file had been read: the first index took 403 s and a relaunch 57 s.
- After the 5,000-note folder move, no link pointed at the old folder.
- The app was killed in the middle of each job (rename with 5,000 links, move of 5,000 notes, tag rename on 5,000 notes, batch move) and every link was right after the restart.
- Found and fixed while measuring: a folder move asked for right after a large rename was refused, because the index was still reading the notes.
- Found and fixed in this round: a quit between renaming a note or folder and saving its job left the links broken for good.

## What does not, or is not proven

- The kills in the middle of a job were run 3 times each at full size and 8 times each at 200 files, not the 100 the plan asks for.
- First index, relaunch, rename and folder move are over their limits.

## Numbers

Causes and first fixes are in [speed-report.md](speed-report.md).

| Row | Limit | Median | p95 | Runs | Result |
|---|---|---|---|---|---|
| First search results | 200 ms | 63 ms | 76 ms | 20 | Pass |
| Quick switcher | 30 ms | 13 ms | 17 ms | 20 | Pass |
| Frames: quick switcher | none lost | 15 lost |  | 10 | **Miss** |
| First index (other runs today: 124 to 146 s) | 2 min | 124.7 s |  | 1 | **Miss** |
| Relaunch, index up to date | 3 s | 13.3 s | 14.4 s | 20 | **Miss** |
| Rename a note with 5,000 links (other runs today: 37 to 54 s) | 30 s | 34.7 s |  | 1 | **Miss** |
| Move a folder of 5,000 notes, links done (asked as the rename ended: control back after 2.4 s, against under 0.1 s when idle; other runs today: 41 to 66 s) | 30 s | 51 s |  | 1 | **Miss** |
| Links left wrong after that move | 0 | 0 |  | 1 | Pass |
