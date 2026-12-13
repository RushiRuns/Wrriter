import * as fs from 'fs';
import * as path from 'path';

/** The settings folder of the build that was tried beside an older app also called "wrriter" */
export const TRIAL_FOLDER = 'wrriter123';
/** Where the files of that older app that are about to be replaced are kept, beside Wrriter's folder */
export const SET_ASIDE_FOLDER = 'wrriter-old-app-settings';
/** Says the move was made, so it is made once */
export const MOVED_MARK = 'moved-from-trial.json';

/** What Wrriter writes in its folder and cannot make again. The search index is rebuilt. */
const OWN = ['vaults.json', 'settings.json', 'window-state.json', 'capture-window-state.json', 'first-paint', 'jobs'];

async function exists(target: string): Promise<boolean> {
  try {
    await fs.promises.access(target);
    return true;
  } catch {
    return false;
  }
}

async function existing(folder: string, names: readonly string[]): Promise<string[]> {
  const found = await Promise.all(names.map((name) => exists(path.join(folder, name))));
  return names.filter((_, i) => found[i]);
}

async function copyEach(names: readonly string[], from: string, to: string): Promise<void> {
  await fs.promises.mkdir(to, { recursive: true });
  for (const name of names) {
    await fs.promises.cp(path.join(from, name), path.join(to, name), { recursive: true });
  }
}

async function freeName(wanted: string): Promise<string> {
  let name = wanted;
  for (let n = 2; await exists(name); n++) name = `${wanted}-${n}`;
  return name;
}

/**
 * Brings the trial build's settings into `userData`, once. Windows does not tell "Wrriter" from
 * "wrriter", so an older app of that name may have left files of the same names there: those are
 * copied aside before any is replaced, and its other files are not touched. The trial folder itself
 * is only read. Returns whether anything was moved.
 */
export async function moveSettingsFromTrial(userData: string): Promise<boolean> {
  const trial = path.join(path.dirname(userData), TRIAL_FOLDER);
  const mark = path.join(userData, MOVED_MARK);
  if (await exists(mark)) return false;
  if ((await existing(trial, ['vaults.json', 'settings.json'])).length === 0) return false;

  const older = await existing(userData, OWN);
  if (older.length > 0) {
    await copyEach(older, userData, await freeName(path.join(path.dirname(userData), SET_ASIDE_FOLDER)));
  }

  // The other app's index and jobs must not be taken for this one's
  for (const name of [...OWN, 'index']) {
    await fs.promises.rm(path.join(userData, name), { recursive: true, force: true });
  }
  await copyEach(await existing(trial, OWN), trial, userData);
  // Last, so a move that was cut off is made again at the next start
  await fs.promises.writeFile(mark, JSON.stringify({ from: trial, at: new Date().toISOString() }, null, 2));
  return true;
}
