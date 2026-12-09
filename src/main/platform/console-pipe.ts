/**
 * What the main process writes to the console goes to whatever started the app. Once that is gone
 * (a closed terminal, a stopped dev server or test run) each write fails with EPIPE, and an error
 * nobody listens for is shown as "A JavaScript error occurred in the main process". The box holds
 * the app up, the lag monitor reports that, and the next box follows the last one for ever.
 */
export function ignoreBrokenConsole(
  streams: ReadonlyArray<NodeJS.EventEmitter | null | undefined> = [process.stdout, process.stderr]
): void {
  // There is nowhere to report a console that cannot be written to
  for (const stream of streams) stream?.on('error', () => {});
}
