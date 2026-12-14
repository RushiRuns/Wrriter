import { describe, it, expect, vi } from 'vitest';
import { IndexClient } from '../../src/main/services/index-client';

const made = vi.hoisted(() => ({ workers: [] as { sent: string[]; stopped: boolean }[] }));

// Outside Electron the client makes a worker thread. This one records what it is sent and answers it
vi.mock('electron', () => ({ utilityProcess: undefined }));
vi.mock('worker_threads', () => ({
  Worker: class {
    sent: string[] = [];
    stopped = false;
    private listener: (message: unknown) => void = () => undefined;
    constructor() {
      made.workers.push(this);
    }
    on(_event: string, listener: (message: unknown) => void) {
      this.listener = listener;
    }
    postMessage(message: { id: string; type: string }) {
      this.sent.push(message.type);
      setImmediate(() => this.listener({ id: message.id, ok: true, data: [] }));
    }
    terminate() {
      this.stopped = true;
    }
  }
}));

describe('the index client makes one worker', () => {
  it('for requests that arrive while it is being made, and tells it the vault first', async () => {
    made.workers.length = 0;
    const client = new IndexClient({ workerScriptPath: 'worker.js' });

    // As at start-up: the start, then at once the window asking for its list
    const results = await Promise.all([client.start('v', '/vault', '/data'), client.getNotes(), client.getFolderCounts()]);

    expect(results.every((r) => r.ok)).toBe(true);
    expect(made.workers).toHaveLength(1);
    expect(made.workers[0]!.sent).toEqual(['init', 'query.getNotes', 'query.getFolderCounts']);
  });

  it('closes the worker even when the close arrives while it is being made', async () => {
    made.workers.length = 0;
    const client = new IndexClient({ workerScriptPath: 'worker.js' });

    const started = client.start('v', '/vault', '/data');
    await client.close();
    await started;

    expect(made.workers).toHaveLength(1);
    expect(made.workers[0]!.stopped).toBe(true);
  });
});
