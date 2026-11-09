import { app } from 'electron';
import * as fs from 'fs';
import * as path from 'path';

/**
 * The performance log: real timings and memory written by the running app, one line each, in
 * logs/performance.log (Settings, Open log folder). It is how a packaged build is measured against
 * PERFORMANCE.md, instead of numbers typed into a test.
 */

/** Adds one line, with the time of day in front. Never throws: a missing log must not matter to the user. */
export async function appendPerformanceLine(logsDir: string, text: string): Promise<void> {
  try {
    await fs.promises.mkdir(logsDir, { recursive: true });
    await fs.promises.appendFile(path.join(logsDir, 'performance.log'), `${new Date().toISOString()} ${text}\n`);
  } catch {
    // Not written; nothing else depends on it
  }
}

/**
 * The memory all of Wrriter's processes use together, in MB, as Electron reports it (the working
 * set of the main process, the windows and the helpers). Null if Electron cannot say.
 */
export function wrriterMemoryMb(): number | null {
  try {
    const metrics = app.getAppMetrics();
    const kilobytes = metrics.reduce((sum, m) => sum + (m.memory?.workingSetSize ?? 0), 0);
    return Math.round(kilobytes / 1024);
  } catch {
    return null;
  }
}

/** "; Wrriter uses 212 MB in total", or nothing if the memory is not known */
export function memorySuffix(): string {
  const mb = wrriterMemoryMb();
  return mb === null ? '' : `; Wrriter uses ${mb} MB in total`;
}
