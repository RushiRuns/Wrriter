import type { Command, CommandRegistry } from './command-registry';

/**
 * Keeps the palette commands registered once, however often the app's state changes.
 *
 * The commands need the latest state (the selected note, the list of notes, the history). Instead of
 * registering them all again at every change, they are registered once as thin commands that ask this
 * holder for the latest version when they run or when the palette asks whether they are offered.
 */
export interface LatestCommands {
  /** Replaces how the commands are built. Called at every render; nothing is built until it is needed. */
  setBuilder(build: () => readonly Command[]): void;
  /** The commands of the latest builder */
  list(): readonly Command[];
  find(id: string): Command | undefined;
}

export function createLatestCommands(): LatestCommands {
  let build: () => readonly Command[] = () => [];
  // Built when first asked for after a change, so a search does not build the list once per command
  let cached: ReadonlyMap<string, Command> | null = null;

  const current = (): ReadonlyMap<string, Command> => {
    cached ??= new Map(build().map((c) => [c.id, c] as const));
    return cached;
  };

  return {
    setBuilder(next) {
      build = next;
      cached = null;
    },
    list: () => Array.from(current().values()),
    find: (id) => current().get(id)
  };
}

/** Registers every command of the holder once; each one runs and answers with the latest version */
export function registerDelegatingCommands(registry: CommandRegistry, latest: LatestCommands): void {
  for (const command of latest.list()) {
    registry.register({
      id: command.id,
      title: command.title,
      category: command.category,
      ...(command.shortcut ? { shortcut: command.shortcut } : {}),
      ...(command.keywords ? { keywords: command.keywords } : {}),
      run: () => latest.find(command.id)?.run(),
      isEnabled: () => latest.find(command.id)?.isEnabled?.() ?? true
    });
  }
}

/**
 * Runs the callback after the first paint, when the browser is idle, so setting up the palette never
 * delays the first frame. Returns a function that cancels it.
 */
export function afterFirstPaint(callback: () => void): () => void {
  let cancelled = false;
  let idleHandle: number | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const run = (): void => {
    if (!cancelled) callback();
  };

  const frame = requestAnimationFrame(() => {
    if (cancelled) return;
    if (typeof requestIdleCallback === 'function') {
      idleHandle = requestIdleCallback(run, { timeout: 300 });
    } else {
      timer = setTimeout(run, 0);
    }
  });

  return () => {
    cancelled = true;
    cancelAnimationFrame(frame);
    if (idleHandle !== undefined && typeof cancelIdleCallback === 'function') cancelIdleCallback(idleHandle);
    if (timer !== undefined) clearTimeout(timer);
  };
}
