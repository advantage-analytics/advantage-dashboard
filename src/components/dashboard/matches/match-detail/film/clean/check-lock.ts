/**
 * Which tab a match's kept check belongs to. The browser holds the lock for
 * the tab, and lets it go when the tab is closed, reloaded or crashes, which
 * no code of ours runs for: a copy whose lock is free was left behind, and
 * one whose lock is taken is still being worked on in another tab.
 */

interface Hold {
  uses: number;
  waits: boolean;
  /** Whether the lock is this tab's; null until the browser has said. */
  got: boolean | null;
  answer: Promise<boolean>;
  end(): void;
}

/** One per match: a page left and the next one opened on it share it. */
const holds = new Map<string, Hold>();
/** The last request for each match, which the next one queues behind. */
const asked = new Map<string, Promise<unknown>>();

function take(matchId: string, waits: boolean): Hold {
  const over = new AbortController();
  let answered!: (got: boolean) => void;
  let release!: () => void;
  const until = new Promise<void>((done) => (release = done));
  const hold: Hold = {
    uses: 0,
    waits,
    got: null,
    answer: new Promise((done) => (answered = done)),
    end() {
      over.abort();
      release();
    },
  };
  const say = (got: boolean) => {
    hold.got = got;
    answered(got);
  };
  // No locks in this browser: nothing tells its tabs apart, so a copy is
  // sent rather than left.
  if (typeof navigator === "undefined" || !navigator.locks) {
    say(true);
    return hold;
  }
  const request = Promise.resolve(asked.get(matchId))
    .then(() =>
      navigator.locks.request(
        `check-match:${matchId}`,
        waits ? { signal: over.signal } : { ifAvailable: true },
        (lock) => {
          say(lock !== null);
          return lock ? until : undefined;
        },
      ),
    )
    .catch(() => say(!over.signal.aborted))
    .finally(() => {
      if (asked.get(matchId) === request) asked.delete(matchId);
    });
  asked.set(matchId, request);
  return hold;
}

/**
 * Hold the match's check for this tab until the answer is called. `waits`: the
 * check is open here, so it is this tab's as soon as another lets it go;
 * otherwise it is only taken if no tab has it.
 */
export function holdCheck(
  matchId: string,
  waits: boolean,
  told?: (got: boolean) => void,
): () => void {
  let hold = holds.get(matchId);
  if (!hold || hold.got === false || (waits && !hold.waits && !hold.got)) {
    hold?.end();
    hold = take(matchId, waits);
    holds.set(matchId, hold);
  }
  const mine = hold;
  mine.uses += 1;
  let done = false;
  void mine.answer.then((got) => {
    if (!done) told?.(got);
  });
  return () => {
    if (done) return;
    done = true;
    mine.uses -= 1;
    // After whoever takes it over in the same breath.
    queueMicrotask(() => {
      if (mine.uses > 0) return;
      mine.end();
      if (holds.get(matchId) === mine) holds.delete(matchId);
    });
  };
}
