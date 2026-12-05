/**
 * When to give up on a cut that has gone quiet. Pure, so the rule is testable
 * without a browser.
 *
 * The cut runs in a worker, and the page used to wait for its answer with no
 * limit. On 2026-12-05 three uploads on the live site sat on "Starting…" for
 * up to thirteen minutes in Safari: the worker never reported a mode, a
 * percentage or an error, nothing reached analytics, and Cancel waited on the
 * same silent worker. The same files cut in seconds in the same browser on
 * another origin, so the wait was on something in that page's own storage or
 * worker, and no amount of waiting ended it.
 *
 * A worker that says nothing for `TRIM_STALL_MS` is now stopped and the upload
 * goes on as for any other cut that could not be made (trim-plan.ts): the
 * original goes up and the vendor is sent the window. The worker names each
 * step as it starts it (`TrimStage`), so the report says where it stopped.
 */

/**
 * The steps of a cut, in order. Each is announced before its first await, so
 * the last one heard is the one that never finished.
 */
export type TrimStage =
  /** Reading the picked file's container for its length. */
  | "reading"
  /** Opening private storage and asking how much room is left. */
  | "storage"
  /** Reading the picture's codec and size, to decide copy or re-encode. */
  | "planning"
  /** Creating the output file and writing the cut into it. */
  | "writing"
  /** Closing the output and measuring what was written. */
  | "finishing";

/**
 * Silence that ends a cut. A working cut reports progress many times a
 * second; the quiet steps around it took under a second on a 10.5 GB file.
 * Two minutes leaves room for a container with no index, which is read end
 * to end for its length before anything else is said.
 */
export const TRIM_STALL_MS = 120_000;

/** How often the page checks on the worker. */
export const TRIM_WATCH_INTERVAL_MS = 5_000;

/**
 * How long Cancel waits for the worker to stop by itself before the page
 * stops it. A worker stuck in a step never answers.
 */
export const TRIM_CANCEL_GRACE_MS = 1_500;

export interface StallWatch {
  /** The worker said something. */
  heard(now: number): void;
  /** A check. True when the worker has been silent too long. */
  tick(now: number): boolean;
}

/**
 * Tracks the worker's silence. A check that arrives far later than it was
 * due means the page itself was paused (a sleeping computer, a background
 * tab whose timers the browser held back), and the worker with it: that gap
 * is not the worker's silence, so the clock starts again from there.
 */
export function createStallWatch(
  now: number,
  {
    stallMs = TRIM_STALL_MS,
    intervalMs = TRIM_WATCH_INTERVAL_MS,
  }: { stallMs?: number; intervalMs?: number } = {},
): StallWatch {
  let lastHeard = now;
  let lastTick = now;
  return {
    heard(at) {
      lastHeard = at;
    },
    tick(at) {
      const pausedFor = at - lastTick;
      lastTick = at;
      if (pausedFor > intervalMs * 3) {
        lastHeard = at;
        return false;
      }
      return at - lastHeard >= stallMs;
    },
  };
}
