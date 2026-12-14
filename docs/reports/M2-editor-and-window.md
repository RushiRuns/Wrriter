# M2 report: Editor and window

Written 14 December 2026, after the work, from the code, the tests and `npm run perf`. No report was sent when M2 ended, and no "go" from Krishna is recorded.

## What works

- Writing with autosave, the round-trip check on every build, find and replace, tabs with history, the command palette, settings, the slash menu, block dragging and folding.
- Highlight and text colour controls were added on 14 December 2026. The design hand-off does not draw them, so Krishna has not seen them against it.
- Folds happen at once, without animation (audit issue 50).

## What does not, or is not proven

- Typing in a 1 MB note, opening a note and switching tabs are over their limits.
- Animations are not steady at 60 frames a second, and Krishna has not reviewed them.
- The end-to-end typing test on a 1 MB note failed once before any change in this round, at 156 ms against its own limit of 150 ms (`docs/verification/baseline-2026-12-14.md`).

## Numbers

Causes and first fixes are in [speed-report.md](speed-report.md). Dropped frames are counted against 60 a second over ten runs of each animation.

| Row | Limit | Median | p95 | Runs | Result |
|---|---|---|---|---|---|
| Open a 10 KB note | 50 ms | 74 ms | 89 ms | 20 | **Miss** |
| Open a 1 MB note | 150 ms | 287 ms | 305 ms | 20 | **Miss** |
| Switch tab | 50 ms | 110 ms | 113 ms | 20 | **Miss** |
| Key press to letter, 1 MB, all animations (102 letters; p95 column is the 99th percentile) | 8 ms, 99th 16 ms | 33 ms | 41 ms | 102 | **Miss** |
| Key press to letter, 1 MB, normal (200 letters; p95 column is the 99th percentile) | 8 ms, 99th 16 ms | 31 ms | 39 ms | 200 | **Miss** |
| Replace all 5,000 matches, 1 MB | 1 s | 366 ms | 403 ms | 20 | Pass |
| Frames: command palette | none lost | 8 lost |  | 10 | **Miss** |
| Frames: find bar | none lost | 1 lost |  | 10 | **Miss** |
| Frames: switching tabs | none lost | 28 lost |  | 10 | **Miss** |
