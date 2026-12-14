# M5 report: Finish

Written 14 December 2026. No "go" from Krishna is recorded.

## What works

- The installer, the release notes, the security checklist, the shortcut list.
- Built in this round: Archive, Select notes, Ctrl+D to pin, and the colour controls. An empty Archive first took 14 s to open on 50,000 notes; that is fixed.
- With all web requests blocked, the main flows work.
- The dependencies that ship in the app have no known advisories.

## What does not, or is not proven

- Not run: a clean Windows 11 PC, the cable unplugged, cold start and first start after install, a slow disk, and the 8-hour memory run.
- Windows 10 is not tested in Version 1.
- The build tools have open advisories that do not ship (`docs/verification/audit-2026-12-14.md`).
- Select notes is not drawn in the design hand-off and has not been shown to Krishna.
- `RELEASE_NOTES.md` against the numbers: the search claim (under 200 ms on 50,000 notes) holds. "Lightweight tray companion" is hard to say while Wrriter in the tray is over 200 MB. The notes are unchanged.
- No version 1.0.0, no release tag, and nothing merged or pushed. Each waits for Krishna's OK.

## Numbers

The full table, with causes and first fixes, is in [speed-report.md](speed-report.md).

| Row | Limit | Median | p95 | Runs | Result |
|---|---|---|---|---|---|
| Memory, window open on 50,000 notes (302 MB in Task Manager) | 600 MB | 638 MB |  | 1 | **Miss** |
| Installer size | 120 MB | 103.14 MB |  | 1 | Pass |
| Main process blocked over 50 ms (one run of every row; longest 399 ms, 523 ms in another run) | never | 199 times |  | 1 | **Miss** |
