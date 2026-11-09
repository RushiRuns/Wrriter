# ADR-W11: Worker Type for Index and Job Workers

Status: Accepted  
Decided: Day-One Check (M1 Setup)

## Context
Wrriter runs computationally intensive and synchronous operations in workers to protect the main process from being blocked for more than 50 ms (ARCHITECTURE.md rule 20).
Specifically:
1. `better-sqlite3` runs synchronously in the index worker.
2. The job worker executes multi-file batch writes (`SafeWriter`).

Two worker candidates were evaluated:
- **Node `worker_threads`**: Runs in the same operating system process with separate V8 isolates. Lower IPC latency, but shares the OS process memory space. If a native module crashes or encounters a fatal fault, the entire application crashes.
- **Electron `utilityProcess`**: Runs in an isolated separate operating system process with independent memory and event loop, communicating via `MessagePort` / parentPort.

## Empirical Check Results
In the packaged Electron 39.8.10 application on Windows:
- `better-sqlite3` installed and operated cleanly in both `worker_threads` and `utilityProcess`.
- Queries executed successfully in both environments without compilation requirements or errors.

## Decision
Adopt **Electron `utilityProcess`** for the Index Worker. The job runner is covered by the Amendment at the end of this record:
1. **True Process Isolation**: A SQLite crash or heavy garbage collection event in the worker will never destabilize the main Electron process or freeze UI windows.
2. **Architecture Compliance**: Fulfills ARCHITECTURE.md ("Electron runs Wrriter as separate processes. Each one has one job.").
3. **Memory Lifecycle**: An idle `utilityProcess` can be shut down cleanly to reclaim memory when idle in the tray, and spawned on demand.

## Consequences
- Communications across process boundaries use explicit, structured IPC messages through `parentPort`.
- Zero main process blocking during SQLite indexing.

## Amendment: the job runner stays in the main process
Amended: 2026-11-09  
Status: Accepted (replaces the "Job Worker in a `utilityProcess`" part of the Decision above)

### Why this changes
The first version of this record put the job runner in its own `utilityProcess`. That was never built. `src/workers/jobs/index.ts` is an empty placeholder, and `JobRunner` (`src/workers/jobs/job-runner.ts`) has always run inside the main process, started by `JobService`. This amendment records that as the decision instead of leaving the record and the code in disagreement.

### Reasoning
- The reason for a worker is rule 20: nothing may block the main process for more than 50 ms. `better-sqlite3` is synchronous and can block, so the index stays in a `utilityProcess`.
- The job runner does not block. It reads and writes files with asynchronous calls through `SafeWriter`, about 4 to 8 files at a time, and awaits each one. The main process keeps handling input between files.
- The one synchronous file call in the runner (`existsSync`) has been replaced by an asynchronous check.
- The runner never imports `better-sqlite3` or any native module, so the crash-isolation argument for a separate process does not apply to it.
- A separate process would add a process to start, stop and keep in step with the tray idle state, and every job would need its file handlers and parameters sent across the process boundary. That cost buys nothing while the work is non-blocking.
- Jobs are still saved to the jobs store before the first file is touched and are still resumed on the next start, so the safety rules for jobs are unchanged.

### What stays true
- The runner writes only through `SafeWriter`, and never touches the index database. Index updates go to the index worker through `IndexClient`.
- Jobs run one at a time.
- The word "job worker" in ARCHITECTURE.md means the job runner described here, running in the main process.

### Condition to revisit
Move the runner into a `utilityProcess` if a measurement on the packaged app shows the main process blocked for more than 50 ms while a job runs. The per-file work done by the handlers (finding and rewriting links or tags in note text) is the part to watch on very large notes.
