/**
 * When to give up on a cut that has gone quiet. Pure, so the rule is testable
 * without a browser.
 *
 * The cut runs in a worker, and the page used to wait for its answer with no
 * limit. On 2026-12-05 every upload on the live site sat on "Starting…", for
 * up to thirteen minutes: the deployed build's video library failed as it
 * loaded in the worker (next.config.ts, `turbopackScopeHoisting`), so the
 * worker never ran a line of ours. A failed load there is a promise
 * rejection inside the worker, which raises no `error` on the page: no mode,
 * no percentage, no error, nothing in analytics, and Cancel waited on the same
 * silent worker.
 *
 * A worker that says nothing for too long is now stopped and the upload goes
 * on as for any other cut that could not be made (trim-plan.ts): the original
 * goes up and the vendor is sent the window. The worker names each step as it
 * starts it (`TrimStage`), so the report says where it stopped, and how long
 * it may stay quiet depends on the step (`stallLimitMs`).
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
 * Silence that ends a cut once the worker has started. A working cut reports
 * progress many times a second; the quiet steps around it took under a second
 * on a 10.5 GB file.
 */
export const TRIM_STALL_MS = 120_000;

/**
 * Silence that ends a cut whose worker has said nothing at all. A worker
 * names its first step as soon as it is asked to start, about a second after
 * it is created; one that has not by now failed to load. Short, because this
 * is the failure that reached production, and the wait is the uploader's.
 */
export const TRIM_START_MS = 30_000;

/**
 * Silence allowed while the file's length is read. A container with no index
 * (some MKV and WebM) is read end to end for it before anything else is said,
 * which on a full match is minutes, not seconds.
 */
export const TRIM_READING_STALL_MS = 600_000;

/** How long the worker may stay quiet in the step it last named. */
export function stallLimitMs(stage: TrimStage | "starting"): number {
  if (stage === "starting") return TRIM_START_MS;
  if (stage === "reading") return TRIM_READING_STALL_MS;
  return TRIM_STALL_MS;
}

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
  /** A check. True when the worker has been silent for `limitMs`. */
  tick(now: number, limitMs: number): boolean;
}

/**
 * Tracks the worker's silence, as the checks saw it.
 *
 * A check counts at most three intervals of silence, however late it
 * arrives. A sleeping computer delivers one check hours late, and that gap is
 * not the worker's silence. A hidden tab's timers are held to about one a
 * minute, and there the worker may really be silent: each late check still
 * adds its share, so the limit is reached, only later (a `TRIM_STALL_MS`
 * stall in about eight minutes, a `TRIM_START_MS` one in two). Restarting the
 * clock on every late check instead would have left a hidden tab waiting
 * forever, which is the wait this exists to end.
 */
export function createStallWatch(
  now: number,
  { intervalMs = TRIM_WATCH_INTERVAL_MS }: { intervalMs?: number } = {},
): StallWatch {
  let silentMs = 0;
  let lastMark = now;
  return {
    heard(at) {
      silentMs = 0;
      lastMark = at;
    },
    tick(at, limitMs) {
      silentMs += Math.min(Math.max(0, at - lastMark), intervalMs * 3);
      lastMark = at;
      return silentMs >= limitMs;
    },
  };
}
