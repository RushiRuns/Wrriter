// Reads the fuses back out of the built app and fails when one is not as decided.
//
//   node scripts/check-fuses.mjs [path to the built .exe]     (runs at the end of npm run build:win)
//
// electron-builder flips the fuses named in electron-builder.yml. This looks at the result, and also at the
// fuses the config does not name, so a fuse added by an Electron upgrade is noticed and decided on.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fuses from '@electron/fuses';

const ON = 49; // '1'
const OFF = 48; // '0'

/** Every fuse of Electron 42, by its position in the fuse wire */
export const EXPECTED_FUSES = [
  { index: 0, name: 'RunAsNode', state: OFF },
  { index: 1, name: 'EnableCookieEncryption', state: ON },
  { index: 2, name: 'EnableNodeOptionsEnvironmentVariable', state: OFF },
  { index: 3, name: 'EnableNodeCliInspectArguments', state: OFF },
  { index: 4, name: 'EnableEmbeddedAsarIntegrityValidation', state: ON },
  { index: 5, name: 'OnlyLoadAppFromAsar', state: ON },
  { index: 6, name: 'LoadBrowserProcessSpecificV8Snapshot', state: OFF },
  { index: 7, name: 'GrantFileProtocolExtraPrivileges', state: OFF },
  // Left on (decided 3 Dec 2026): it is how WebAssembly memory stays checked quickly, not an extra power,
  // and the windows cannot compile WebAssembly at all (script-src 'self'). docs/electron-security-checklist.md
  { index: 8, name: 'WasmTrapHandlers', state: ON }
];

/** What is wrong with a fuse wire (as getCurrentFuseWire returns it); empty when all is as decided */
export function fuseProblems(wire) {
  const problems = [];
  for (const { index, name, state } of EXPECTED_FUSES) {
    const actual = wire[index];
    if (actual !== state) {
      const word = actual === ON ? 'on' : actual === OFF ? 'off' : actual === undefined ? 'missing' : 'unreadable';
      problems.push(`${name} is ${word}, it should be ${state === ON ? 'on' : 'off'}`);
    }
  }
  for (const key of Object.keys(wire)) {
    const index = Number(key);
    if (Number.isInteger(index) && index >= EXPECTED_FUSES.length) {
      problems.push(`there is a fuse at position ${index} that nothing here decides on (a newer Electron?)`);
    }
  }
  return problems;
}

async function main() {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const exe = process.argv[2] ?? path.join(root, 'dist', 'win-unpacked', `${JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).productName}.exe`);
  if (!fs.existsSync(exe)) {
    console.error(`No built app at ${exe}. Build it first: npm run build:win`);
    process.exit(1);
  }
  const wire = await fuses.getCurrentFuseWire(exe);
  const problems = fuseProblems(wire);
  if (problems.length > 0) {
    console.error(`Fuses of ${exe} are not as decided:\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
  console.log(`All ${EXPECTED_FUSES.length} fuses of ${path.basename(exe)} are as decided.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main();
}
