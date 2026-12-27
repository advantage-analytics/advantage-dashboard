/**
 * The label console's held saves. Pure: no React, no server.
 *
 * A plain edit (a stroke's field, a point's field, a point's check) is drawn
 * at once, kept in this browser, and sent with the others as ONE request: a
 * minute after the last edit, five minutes after the first if they never
 * pause, and at once when anything needs them on the server (Publish, a row
 * added, deleted, split or moved, leaving the page, hiding the tab). Each edit
 * is still its own step on the server's journal, in the order it was made, so
 * Undo takes them back one at a time as it always did. One not sent yet is
 * taken back here (`takeBack`), and the server never hears of it.
 *
 * An edit's answer arrives when its request does, so what the server alone
 * settles (a shot's status, a refused write put back) shows then.
 */
import type { LabelPointPatch, LabelShotPatch } from "./edit";

/** After the last edit: idle, not between two edits. */
export const HELD_PAUSE_MS = 60_000;
/** Edits that never pause are sent this long after the first all the same. */
export const HELD_LONGEST_MS = 300_000;
/** One request carries at most this many; the rest follow in the next. */
export const HELD_AT_ONCE = 100;
/** The first wait before trying a failed send again; it doubles. */
export const HELD_RETRY_MS = 4_000;
export const HELD_RETRY_MAX_MS = 60_000;

export type HeldWrite =
  | { kind: "shot"; shotId: string; patch: LabelShotPatch }
  /** A click's linked writes: one undo step, as `updateLabelShots` saves it. */
  | { kind: "shots"; writes: { shotId: string; patch: LabelShotPatch }[] }
  | { kind: "point"; pointId: string; patch: LabelPointPatch }
  | { kind: "checked"; pointId: string; value: boolean };

/** What stood in the way of a save that was waited on. */
export const HELD_UNSENT =
  "Your earlier changes could not be saved. Check your connection and try again.";
/** The answer of a write Undo took back before it was sent. */
export const HELD_TAKEN_BACK = "Taken back before it was sent.";
const HELD_REFUSED = "Could not save that change.";

/** Where the unsent writes are kept between page loads. */
export interface HeldStore {
  write: (writes: readonly HeldWrite[]) => void;
}

export interface HeldClock {
  set: (run: () => void, ms: number) => unknown;
  clear: (timer: unknown) => void;
}

export interface HeldState {
  /** Writes kept here and not yet answered. */
  held: number;
  /** A request is out. */
  sending: boolean;
}

export interface HeldWrites {
  /** Keep one write; resolves with its own answer once it has been sent. */
  hold: <Answer>(write: HeldWrite) => Promise<Answer>;
  /**
   * Send everything kept so far, now. True once it is all answered; false
   * when the request could not be made (the writes stay, and are tried again).
   */
  flush: () => Promise<boolean>;
  state: () => HeldState;
  /** The newest write, while it has never been sent; null otherwise. */
  newest: () => HeldWrite | null;
  /** How many saves the console has open for what is kept: one a stroke. */
  saves: () => number;
  /** Take `newest` out, answered `HELD_TAKEN_BACK`. */
  takeBack: () => void;
  /** Give up what is kept: each write is answered as refused, and none is sent. */
  drop: (error: string) => void;
  /** Stop the timers. What is kept stays in the store. */
  stop: () => void;
}

interface Item {
  write: HeldWrite;
  /** Its place in the order the edits were made. */
  seq: number;
  /** It has been in a request, whether or not that arrived. */
  sent: boolean;
  resolve: (answer: unknown) => void;
}

/** One answer per write, in order; throws when the request did not arrive. */
export type SendHeldWrites = (writes: HeldWrite[]) => Promise<unknown[]>;

/** A linked click reads one answer per stroke, whatever came back. */
function answerFor(write: HeldWrite, answer: unknown): unknown {
  if (write.kind !== "shots" || Array.isArray(answer)) return answer;
  return write.writes.map(() => answer);
}

/** The saves one held write stands for: each of a `shots` write's is one. */
export const savesOf = (write: HeldWrite): number =>
  write.kind === "shots" ? write.writes.length : 1;

export function createHeldWrites({
  send,
  store,
  clock = {
    set: (run, ms) => setTimeout(run, ms),
    clear: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  },
  onChange,
}: {
  send: SendHeldWrites;
  store?: HeldStore;
  clock?: HeldClock;
  onChange?: (state: HeldState) => void;
}): HeldWrites {
  const queue: Item[] = [];
  let seq = 0;
  let sending: Promise<boolean> | null = null;
  let pause: unknown = null;
  let longest: unknown = null;
  let retry: unknown = null;
  let retryMs = HELD_RETRY_MS;
  let stopped = false;

  const state = (): HeldState => ({
    held: queue.length,
    sending: sending !== null,
  });
  const changed = () => {
    try {
      store?.write(queue.map((item) => item.write));
    } catch {
      // A full or closed store: the writes are still sent from memory.
    }
    onChange?.(state());
  };
  const clear = (timer: unknown) => {
    if (timer !== null) clock.clear(timer);
    return null;
  };
  const clearTimers = () => {
    pause = clear(pause);
    longest = clear(longest);
    retry = clear(retry);
  };

  /** One request: the oldest writes, none made after `through`. */
  async function sendSome(through: number): Promise<boolean> {
    const batch = queue
      .filter((item) => item.seq <= through)
      .slice(0, HELD_AT_ONCE);
    for (const item of batch) item.sent = true;
    try {
      const answers = await send(batch.map((item) => item.write));
      for (const item of batch) {
        const at = queue.indexOf(item);
        if (at >= 0) queue.splice(at, 1);
      }
      const whole = Array.isArray(answers) && answers.length === batch.length;
      batch.forEach((item, i) =>
        item.resolve(
          answerFor(item.write, whole ? answers[i] : { error: HELD_REFUSED }),
        ),
      );
      retryMs = HELD_RETRY_MS;
      if (queue.length === 0) clearTimers();
      return true;
    } catch {
      // Not sent: everything stays, and goes again by itself.
      if (!stopped && retry === null) {
        retry = clock.set(() => {
          retry = null;
          void flush();
        }, retryMs);
        retryMs = Math.min(retryMs * 2, HELD_RETRY_MAX_MS);
      }
      return false;
    } finally {
      sending = null;
      changed();
    }
  }

  /**
   * Everything kept when this was called, and nothing made after it: what
   * waits on a flush (a row operation) goes to the server before any edit made
   * while it waited, as the labeller made them.
   */
  async function flush(): Promise<boolean> {
    const through = seq;
    for (;;) {
      if (sending) {
        if (!(await sending)) return false;
        continue;
      }
      if (queue.length === 0 || queue[0].seq > through) return true;
      sending = sendSome(through);
      onChange?.(state());
      if (!(await sending)) return false;
    }
  }

  function hold<Answer>(write: HeldWrite): Promise<Answer> {
    const answer = new Promise<Answer>((resolve) => {
      seq += 1;
      queue.push({
        write,
        seq,
        sent: false,
        resolve: resolve as (answer: unknown) => void,
      });
    });
    changed();
    if (!stopped) {
      pause = clear(pause);
      pause = clock.set(() => {
        pause = null;
        void flush();
      }, HELD_PAUSE_MS);
      longest ??= clock.set(() => {
        longest = null;
        void flush();
      }, HELD_LONGEST_MS);
    }
    return answer;
  }

  const newest = () => {
    const item = queue.at(-1);
    return item && !item.sent ? item : null;
  };

  return {
    hold,
    flush,
    state,
    newest: () => newest()?.write ?? null,
    saves: () => queue.reduce((sum, { write }) => sum + savesOf(write), 0),
    takeBack: () => {
      const item = newest();
      if (!item) return;
      queue.pop();
      if (queue.length === 0) clearTimers();
      changed();
      item.resolve(answerFor(item.write, { error: HELD_TAKEN_BACK }));
    },
    drop: (error) => {
      clearTimers();
      const dropped = queue.splice(0, queue.length);
      changed();
      dropped.forEach((item) => item.resolve(answerFor(item.write, { error })));
    },
    stop: () => {
      stopped = true;
      clearTimers();
    },
  };
}

/** A stored list read back: only what `hold` could have written. */
export function readHeldWrites(raw: string | null): HeldWrite[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isHeldWrite) : [];
  } catch {
    return [];
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function isHeldWrite(value: unknown): value is HeldWrite {
  if (!isRecord(value)) return false;
  switch (value.kind) {
    case "shot":
      return typeof value.shotId === "string" && isRecord(value.patch);
    case "shots":
      return (
        Array.isArray(value.writes) &&
        value.writes.length > 0 &&
        value.writes.every(
          (write) =>
            isRecord(write) &&
            typeof write.shotId === "string" &&
            isRecord(write.patch),
        )
      );
    case "point":
      return typeof value.pointId === "string" && isRecord(value.patch);
    case "checked":
      return (
        typeof value.pointId === "string" && typeof value.value === "boolean"
      );
    default:
      return false;
  }
}
