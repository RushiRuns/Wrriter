import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { moveSettingsFromTrial, SET_ASIDE_FOLDER, MOVED_MARK } from '../../src/main/store/move-settings';

describe('Moving the settings from the trial name to Wrriter', () => {
  let appData: string;
  let userData: string;

  const put = (file: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(appData, file)), { recursive: true });
    fs.writeFileSync(path.join(appData, file), text);
  };
  const get = (file: string): string => fs.readFileSync(path.join(appData, file), 'utf8');
  const has = (file: string): boolean => fs.existsSync(path.join(appData, file));

  beforeEach(() => {
    appData = fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-move-'));
    userData = path.join(appData, 'Wrriter');
  });
  afterEach(() => fs.rmSync(appData, { recursive: true, force: true }));

  it('brings the vaults, settings and jobs across and leaves the trial folder as it was', async () => {
    put('wrriter123/vaults.json', 'trial vaults');
    put('wrriter123/settings.json', 'trial settings');
    put('wrriter123/jobs/one.json', 'a job');

    expect(await moveSettingsFromTrial(userData)).toBe(true);

    expect(get('Wrriter/vaults.json')).toBe('trial vaults');
    expect(get('Wrriter/settings.json')).toBe('trial settings');
    expect(get('Wrriter/jobs/one.json')).toBe('a job');
    expect(get('wrriter123/vaults.json')).toBe('trial vaults');
    expect(has(SET_ASIDE_FOLDER)).toBe(false);
  });

  it('keeps a copy of what an older app left under the same names before replacing it', async () => {
    put('wrriter123/vaults.json', 'trial vaults');
    put('Wrriter/vaults.json', 'old vaults');
    put('Wrriter/reminders.json', 'old reminders');
    put('Wrriter/jobs/old.json', 'old job');

    await moveSettingsFromTrial(userData);

    expect(get(`${SET_ASIDE_FOLDER}/vaults.json`)).toBe('old vaults');
    expect(get('Wrriter/reminders.json')).toBe('old reminders');
    expect(get(`${SET_ASIDE_FOLDER}/jobs/old.json`)).toBe('old job');
    expect(get('Wrriter/vaults.json')).toBe('trial vaults');
    expect(has('Wrriter/jobs/old.json')).toBe(false);
  });

  it('is made once: what is changed afterwards is not replaced', async () => {
    put('wrriter123/vaults.json', 'trial vaults');
    await moveSettingsFromTrial(userData);
    put('Wrriter/vaults.json', 'changed since');

    expect(await moveSettingsFromTrial(userData)).toBe(false);
    expect(get('Wrriter/vaults.json')).toBe('changed since');
    expect(has(`Wrriter/${MOVED_MARK}`)).toBe(true);
  });

  it('does nothing where the trial build never ran', async () => {
    put('Wrriter/vaults.json', 'own vaults');

    expect(await moveSettingsFromTrial(userData)).toBe(false);
    expect(get('Wrriter/vaults.json')).toBe('own vaults');
  });
});
