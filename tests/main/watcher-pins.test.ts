import { describe, it, expect, vi, afterEach } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { WatcherAdapter } from '../../src/main/services/watcher-adapter';
import { SafeWriter } from '../../src/main/services/safe-writer';

describe('A pin made on another device', () => {
  let vault = '';
  let watcher: WatcherAdapter | undefined;

  afterEach(async () => {
    await watcher?.stop();
    fs.rmSync(vault, { recursive: true, force: true });
  });

  it('is noticed when pins.json is written by something else, and is not taken for a note or folder', async () => {
    vault = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'wrriter-pins-')));
    fs.mkdirSync(path.join(vault, '.wrriter'));
    const onPinsChanged = vi.fn();
    const onEvents = vi.fn();
    watcher = new WatcherAdapter(vault, new SafeWriter(), { onEvents, onPinsChanged, onRescanNeeded: vi.fn() }, 10);
    await watcher.start();

    // As a sync tool does it: a temporary file, then a rename onto the real name
    const temporary = path.join(vault, '.wrriter', '.syncthing.pins.json.tmp');
    fs.writeFileSync(temporary, '{"version":1,"pins":["a.md"]}');
    fs.renameSync(temporary, path.join(vault, '.wrriter', 'pins.json'));

    await vi.waitFor(() => expect(onPinsChanged).toHaveBeenCalled(), { timeout: 5000 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(onEvents).not.toHaveBeenCalled();
  });
});
