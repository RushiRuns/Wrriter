import * as fs from 'node:fs';
import * as path from 'node:path';

/** Whether something is at this path, asked without blocking the main process */
export function pathExists(fullPath: string): Promise<boolean> {
  return fs.promises.access(fullPath).then(
    () => true,
    () => false
  );
}

/**
 * Runs a pure plan that asks whether files of a vault exist. The plan cannot wait for an answer, so
 * it is run again until every path it asked about has been looked up. A path not looked up yet is
 * answered "no", and that run's result is thrown away.
 */
export async function planWithExists<T>(
  vaultRoot: string,
  plan: (exists: (relPath: string) => boolean) => T
): Promise<T> {
  const known = new Map<string, boolean>();
  for (;;) {
    const asked = new Set<string>();
    const result = plan((relPath) => {
      const answer = known.get(relPath);
      if (answer === undefined) asked.add(relPath);
      return answer ?? false;
    });
    if (asked.size === 0) return result;
    await Promise.all(
      [...asked].map(async (relPath) => {
        known.set(relPath, await pathExists(path.join(vaultRoot, relPath)));
      })
    );
  }
}
