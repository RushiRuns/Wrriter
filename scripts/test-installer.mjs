// Installs the built installer on this PC, checks what it did, starts the installed app, uninstalls it and
// checks what is left. Twice: with the desktop shortcut and without.
//
//   npm run build:win
//   npm run test:installer
//
// It stops before doing anything when a Wrriter made by this installer is already installed. It backs up
// %APPDATA%\wrriter and a desktop "Wrriter" icon of another program (and puts the icon back), installs
// into a temporary folder, and uninstalls silently, which keeps settings. The installed app is started with
// a data folder of its own. The installer pages themselves (the checkbox, the question at uninstall) are
// only seen by running the installer by hand.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { version, productName: name } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const installer = path.join(root, 'dist', `${name} Setup ${version}.exe`);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const run = (file, args) => spawnSync(file, args, { encoding: 'utf8' });
const ps = (command) => run('powershell', ['-NoProfile', '-NonInteractive', '-Command', command]).stdout.trim();

const desktop = ps("[Environment]::GetFolderPath('Desktop')");
const programs = ps("[Environment]::GetFolderPath('Programs')");
const desktopLink = path.join(desktop, `${name}.lnk`);
const startLink = path.join(programs, `${name}.lnk`);
const quickLink = path.join(programs, `${name} Quick Note.lnk`);

const KEYS = {
  openWith: `HKCU\\Software\\Classes\\SystemFileAssociations\\.md\\shell\\OpenWith${name}\\command`,
  application: `HKCU\\Software\\Classes\\Applications\\${name}.exe\\shell\\open\\command`
};
const keyExists = (key) => run('reg', ['query', key]).status === 0;
const defaultOfMd = () => run('reg', ['query', 'HKCU\\Software\\Classes\\.md', '/ve']).stdout.replace(/\s+/g, ' ').trim();
// Entries made by this installer (it names its uninstaller "Uninstall Wrriter.exe"). Another program called
// wrriter, with another kind of installer, is not counted.
const uninstallEntries = (hive) =>
  ps(
    `@(Get-ItemProperty '${hive}:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*' -ErrorAction SilentlyContinue | Where-Object { $_.UninstallString -like '*Uninstall ${name}.exe*' }).Count`
  ) !== '0';
const shortcut = (file) =>
  JSON.parse(ps(`$s=(New-Object -ComObject WScript.Shell).CreateShortcut('${file.replace(/'/g, "''")}'); @{target=$s.TargetPath; args=$s.Arguments} | ConvertTo-Json -Compress`));

/** The full form of a path: the temporary folder can come in its short form (HP12D5~1), a shortcut holds the long one */
const full = (file) => (fs.existsSync(file) ? fs.realpathSync.native(file) : path.resolve(file)).toLowerCase();

const results = [];
function check(what, ok, detail = '') {
  results.push({ what, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${!ok && detail ? `  (${detail})` : ''}`);
}

/** The bytes of a file, or null when it is not there */
const bytes = (file) => (fs.existsSync(file) ? fs.readFileSync(file) : null);
const same = (a, b) => (a === null ? b === null : b !== null && a.equals(b));

/** Every file under a folder, to see that nothing was removed from it */
function listing(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(dir, path.join(e.parentPath, e.name)))
    .sort();
}

async function waitFor(condition, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await condition()) return true;
    await sleep(500);
  }
  return false;
}

/** Starts the installed app with a data folder of its own and reads the address of its window */
async function startInstalled(exe, dataDir) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ version: 1, settings: { keepRunningInBackground: false } }));
  const port = 9300 + Math.floor(Math.random() * 500);
  const child = spawn(exe, [`--user-data-dir=${dataDir}`, `--remote-debugging-port=${port}`], { stdio: 'ignore' });
  let address = '';
  await waitFor(async () => {
    try {
      const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      address = pages.find((p) => p.type === 'page')?.url ?? '';
      return address !== '';
    } catch {
      return false;
    }
  }, 40_000);
  run('taskkill', ['/PID', String(child.pid), '/T', '/F']);
  await sleep(1500);
  return address;
}

async function installAndUninstall(label, extraArgs, wantsDesktop, scratch, iconBefore) {
  console.log(`\n--- ${label}`);
  const dir = path.join(scratch, label.replace(/\W+/g, '-'));
  const exe = path.join(dir, `${name}.exe`);
  const mdBefore = defaultOfMd();

  // /D has to be last and without quotes, even when the path has a space in it
  const install = spawnSync(installer, ['/S', ...extraArgs, `/D=${dir}`], { windowsVerbatimArguments: true });
  check('the silent installer ends without an error, without administrator rights', install.status === 0, `exit ${install.status}`);
  check('the app is in the folder asked for', await waitFor(() => fs.existsSync(exe), 60_000));
  check('it is registered for the current user only', uninstallEntries('HKCU') && !uninstallEntries('HKLM'));
  check('Start menu entry', fs.existsSync(startLink));
  check('Quick Note entry in the Start menu, started with --quick-note', fs.existsSync(quickLink) && shortcut(quickLink).args === '--quick-note');
  if (wantsDesktop) {
    const target = fs.existsSync(desktopLink) ? shortcut(desktopLink).target : '';
    check('desktop shortcut created, opening the installed app', target !== '' && full(target) === full(exe), target || 'no shortcut');
  } else {
    check('no desktop shortcut made, and any other "Wrriter" icon is left as it was', same(iconBefore, bytes(desktopLink)));
  }
  check('"Open with Wrriter" is registered', keyExists(KEYS.openWith) && keyExists(KEYS.application));
  check('Wrriter did not become the default app for .md files', defaultOfMd() === mdBefore, defaultOfMd());

  const address = await startInstalled(exe, path.join(scratch, `data-${label.replace(/\W+/g, '-')}`));
  check('the installed app starts and loads its window from the app address', address.startsWith('wrriter-app://app/'), address || 'no window');

  const uninstaller = path.join(dir, `Uninstall ${name}.exe`);
  check('there is an uninstaller', fs.existsSync(uninstaller));
  spawnSync(uninstaller, ['/S', '/currentuser'], { windowsVerbatimArguments: true });
  const removed = await waitFor(() => !fs.existsSync(exe) && !uninstallEntries('HKCU'), 90_000);
  check('the app is removed', removed, `app file there: ${fs.existsSync(exe)}, still registered: ${uninstallEntries('HKCU')}, files left: ${listing(dir).slice(0, 5).join(', ')}`);
  await sleep(2000);
  check('Start menu shortcuts are removed', !fs.existsSync(startLink) && !fs.existsSync(quickLink));
  if (wantsDesktop) check('the desktop shortcut it made is removed', !fs.existsSync(desktopLink));
  else check('a "Wrriter" icon it did not make is still there, unchanged', same(iconBefore, bytes(desktopLink)));
  check('"Open with" keys are removed', !keyExists(KEYS.openWith) && !keyExists(KEYS.application));
}

async function main() {
  if (!fs.existsSync(installer)) {
    console.error(`No installer at ${installer}. Build it first: npm run build:win`);
    process.exit(1);
  }
  const already = uninstallEntries('HKCU') || uninstallEntries('HKLM') || [startLink, quickLink].some((f) => fs.existsSync(f));
  if (already) {
    console.error('A Wrriter made by this installer is already installed (or its Start menu entry exists). Nothing was done.');
    process.exit(1);
  }

  // The installer closes a running Wrriter.exe by its name, whichever program it belongs to, and a running
  // one holds files of the settings folder open
  if (ps(`@(Get-Process -Name wrriter, ${name} -ErrorAction SilentlyContinue).Count`) !== '0') {
    console.error('A program called wrriter is running. Close it (also in the tray) and run this again. Nothing was done.');
    process.exit(1);
  }

  const settings = path.join(process.env.APPDATA, name);
  const otherApp = path.join(process.env.LOCALAPPDATA, 'wrriter');
  const iconBefore = bytes(desktopLink);
  const backup = `${settings}-backup-installer-test-${Date.now()}`;
  fs.mkdirSync(backup, { recursive: true });
  if (fs.existsSync(settings)) fs.cpSync(settings, path.join(backup, 'settings'), { recursive: true });
  if (iconBefore) fs.writeFileSync(path.join(backup, 'Wrriter.lnk'), iconBefore);
  console.log(`Backed up to ${backup}`);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-installer-test-'));
  const vault = path.join(scratch, 'vault');
  fs.mkdirSync(vault);
  fs.writeFileSync(path.join(vault, 'Keep me.md'), '# Keep me\n');
  const settingsBefore = listing(settings);
  const otherBefore = listing(otherApp);

  try {
    // Without first: the desktop is as it was found
    await installAndUninstall('without desktop shortcut', ['--no-desktop-shortcut'], false, scratch, iconBefore);
    await installAndUninstall('with desktop shortcut', [], true, scratch, iconBefore);
    if (iconBefore) fs.writeFileSync(desktopLink, iconBefore);
    console.log('\n--- what must be left alone');
    const after = new Set(listing(settings));
    const gone = settingsBefore.filter((f) => !after.has(f));
    check('a silent uninstall keeps the settings folder', gone.length === 0, `${gone.length} files gone, for example ${gone[0]}`);
    const otherAfter = new Set(listing(otherApp));
    check(
      `the folder %LOCALAPPDATA%\\wrriter, which is not ours, is untouched (${otherBefore.length} files)`,
      otherBefore.every((f) => otherAfter.has(f))
    );
    check('the desktop "Wrriter" icon is as it was found', same(iconBefore, bytes(desktopLink)));
    check('a vault is untouched', fs.readFileSync(path.join(vault, 'Keep me.md'), 'utf8') === '# Keep me\n');
  } finally {
    // Whatever happened above, another program's icon goes back
    if (iconBefore && !same(iconBefore, bytes(desktopLink))) fs.writeFileSync(desktopLink, iconBefore);
    try {
      fs.rmSync(scratch, { recursive: true, force: true });
    } catch {
      console.log(`Could not remove ${scratch}`);
    }
  }

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed} of ${results.length} checks passed.`);
  console.log(`The backup is kept at ${backup}`);
  process.exit(failed ? 1 : 0);
}

await main();
