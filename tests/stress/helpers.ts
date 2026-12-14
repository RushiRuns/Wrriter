/** Ending the app outright and looking at what it left behind */
import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import type { TestApp } from '../e2e/app';

export const RUNS = Number(process.env['STRESS_RUNS'] ?? 100);

const ended = new WeakSet<TestApp>();

/** Ends the whole process tree at once, as pulling the plug on the app would */
export async function kill(t: TestApp): Promise<void> {
  if (ended.has(t)) return;
  ended.add(t);
  const child = t.app.process();
  try {
    execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore' });
  } catch {
    // Already gone
  }
  await t.app.close().catch(() => undefined);
}

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Every note in the vault with its text. Dot files and folders are Wrriter's own. */
export function snapshot(vaultDir: string): Map<string, string> {
  const files = new Map<string, string>();
  const walk = (folder: string) => {
    for (const entry of fs.readdirSync(path.join(vaultDir, folder), { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const rel = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(rel);
      else files.set(rel, fs.readFileSync(path.join(vaultDir, rel), 'utf8'));
    }
  };
  walk('');
  return files;
}

/** Up to five ways two vaults differ, or '' when they are the same */
export function difference(actual: Map<string, string>, expected: Map<string, string>): string {
  const lines: string[] = [];
  let count = 0;
  const note = (line: string) => {
    if (++count <= 5) lines.push(line);
  };
  for (const [file, text] of expected) {
    const got = actual.get(file);
    if (got === undefined) note(`missing: ${file}`);
    else if (got !== text) note(`different: ${file}: ${JSON.stringify(got.slice(0, 160))}`);
  }
  for (const file of actual.keys()) if (!expected.has(file)) note(`extra: ${file}`);
  return count === 0 ? '' : `${count} files differ\n${lines.join('\n')}`;
}

export function savedJobs(dataDir: string): { type: string; status: string }[] {
  const dir = path.join(dataDir, 'jobs');
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((file) => file.endsWith('.json'))
    .flatMap((file) => {
      try {
        return (JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) as { jobs: { type: string; status: string }[] }).jobs;
      } catch {
        return [{ type: 'unreadable', status: 'pending' }];
      }
    });
}
