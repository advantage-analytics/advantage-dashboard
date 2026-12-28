"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createHeldWrites,
  HELD_AT_ONCE,
  HELD_LEFT_OUT,
  HELD_SWITCHED,
  HELD_UNSENT,
  readHeldWrites,
  type HeldEdit,
  type HeldWrite,
  type HeldWrites,
} from "@/lib/services/labels/held-writes";
import type { HeldWritesAnswer } from "@/lib/services/labels/held-writes-session";
import {
  isHeldOperation,
  isStep,
  type HeldOperationName,
} from "@/lib/services/labels/held-operations";
import type { LabelPoint } from "@/lib/services/labels/session";
import type { LabelConsole } from "./label-console";

type ConsoleProps = React.ComponentProps<typeof LabelConsole>;
type Operations = NonNullable<ConsoleProps["operations"]>;
type SaveShot = NonNullable<ConsoleProps["onSaveShot"]>;
type SaveShots = NonNullable<ConsoleProps["onSaveShots"]>;
type SavePoint = NonNullable<ConsoleProps["onSavePoint"]>;

/** The page's one request for many held edits (`saveHeldLabelWritesAction`). */
export type SaveHeldWrites = (
  writes: HeldWrite[],
  sessionId: string,
  /** Every row back, not only those these touched. */
  whole?: boolean,
) => Promise<HeldWritesAnswer>;

/**
 * A kept edit's answer, at once: drawn, in this browser, and as good as saved
 * for whatever comes after it. What the server makes of it comes to
 * `HeldListener.sent`.
 */
export const KEPT = { ok: true, kept: true } as const;
export const isKept = (answer: object | null): boolean =>
  answer !== null && "kept" in answer && answer.kept === true;

/** What one request came back with. */
export interface HeldSent {
  /** What was refused, in words; null when everything was saved. */
  refused: string | null;
  /**
   * The rows as they stand on the server: every one of them (`whole`), or the
   * points the request touched. Null when they could not be read, or when
   * more edits were already kept behind these.
   */
  rows: { points: LabelPoint[]; whole: boolean } | null;
  /** Whether each change to the session's own fields was saved, in order. */
  fields: boolean[];
}

/** The console's side of the queue: told as things happen, not by a render. */
export interface HeldListener {
  /**
   * An edit is kept at `place`; answers the id of the Undo step it belongs to
   * when it is not one of its own.
   */
  kept: (place: number, op: string) => string | null;
  /** A request goes out with everything kept: the rows it answers for. */
  sending: () => void;
  /** False when a point changed meanwhile and did not take the server's. */
  sent: (answer: HeldSent) => boolean;
}

/** The kept edits as Undo takes them back and Redo makes them again. */
export interface UnsentEdits {
  /** Null, and nothing taken, once any of them has been in a request. */
  take: HeldWrites["take"];
  /** Keep these again, in order: their new places. */
  putBack: (writes: readonly HeldWrite[]) => number[];
}

/**
 * Asked for by the console alone, and never a change to the rows: they go
 * as they always did, and nothing kept is sent for them.
 */
const BESIDE_THE_ROWS = new Set<string>(["recordWorkBeat", "recordOpenCounts"]);

/** Where an operation takes the session whose newest step it joins. */
const JOINS_AT: Partial<Record<HeldOperationName, number>> = {
  setGameServer: 3,
  setGameServers: 2,
  shiftGameOverflow: 2,
  pullGamePoints: 2,
  cutSet: 2,
  switchPlayersByEnd: 2,
};

/** They wait for what is kept, and stop when some of it was refused. */
const PUBLISHES = new Set<string>(["completeSession", "submitSession"]);

/**
 * Each open console's queue, by the token its hook made. Not a ref: the saves
 * handed to the console are built while rendering and read it only when called.
 */
const QUEUES = new WeakMap<object, HeldWrites>();
/** And what its console is told of them. */
const LISTENERS = new WeakMap<object, HeldListener>();
/** What the next console mounted here has to say: this one is going. */
const NOTICES = new WeakMap<object, string>();

const PREFIX = "label-held:v1:";
const keyFor = (sessionId: string, tabId: string) =>
  `${PREFIX}${sessionId}:${tabId}`;

/** Web Locks say whether the tab that kept some edits is still open. */
const locks = () =>
  typeof navigator !== "undefined" && "locks" in navigator
    ? navigator.locks
    : null;

/**
 * The console's saves, held (`held-writes.ts`): every edit is kept in this
 * browser and sent with the others, a minute after the last one, at least
 * every five, and at once when the tab is hidden or left, or when something
 * reads the server's answer (Publish, an Undo of a step already sent). The
 * console is told it is kept (`KEPT`) and goes on; what came of it arrives at
 * `listener`.
 *
 * What is kept is also in `localStorage` under this tab's own key, and the tab
 * holds a lock of the same name for as long as it is open. A key whose lock is
 * free is a tab that closed, crashed or reloaded with edits unsent: the next
 * console opened on the session sends them and reads the match again
 * (`onRecovered`). Without Web Locks nothing is held: every save goes at once.
 *
 * Only when `send` is given; without it the three saves and the operations
 * come back as they were passed.
 */
export function useHeldSaves({
  sessionId,
  send,
  onSaveShot,
  onSaveShots,
  onSavePoint,
  operations,
  switched,
  onRecovered,
}: {
  sessionId: string;
  /** Whether the players on screen are switched: each edit says so. */
  switched?: boolean;
  send: SaveHeldWrites | undefined;
  onSaveShot: SaveShot | undefined;
  onSaveShots: SaveShots | undefined;
  onSavePoint: SavePoint | undefined;
  operations: Operations | undefined;
  /** The rows here are not the server's any more: read the match again. */
  onRecovered: () => void;
}) {
  const [tabId] = useState(() =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : String(Math.random()).slice(2),
  );
  // What names this console's queue (`QUEUES`).
  const [token] = useState(() => ({}));
  const [state, setState] = useState<"none" | "waiting" | "sending">("none");
  const latest = useRef({ send, onRecovered });
  useEffect(() => {
    latest.current = { send, onRecovered };
  });
  // Linked strokes are held as one write, which needs the batch save.
  const enabled = Boolean(send && onSaveShots && locks());

  useEffect(() => {
    const lockManager = locks();
    if (!enabled || !lockManager) return;
    const key = keyFor(sessionId, tabId);
    const sendNow = (writes: HeldWrite[], whole?: boolean) => {
      const { send } = latest.current;
      if (!send) throw new Error("no held save");
      return send(writes, sessionId, whole);
    };
    // A request that left edits behind it, or whose rows could not be read:
    // the next one asks for them all.
    let owed = false;
    const queue: HeldWrites = createHeldWrites({
      send: async (writes) => {
        const all = queue.state().held === writes.length;
        if (all) LISTENERS.get(token)?.sending();
        const { answers, changed, points } = await sendNow(
          writes,
          owed || undefined,
        );
        const refused = refusalsIn(answers);
        const words = refused.length > 0 ? refused.join(" ") : null;
        // Made for other rows than these: the switched ones are not this
        // screen's to draw.
        const rows = refused.includes(HELD_SWITCHED)
          ? undefined
          : (points ?? changed);
        const settled = LISTENERS.get(token)?.sent({
          refused: words,
          rows: all && rows ? { points: rows, whole: Boolean(points) } : null,
          fields: writes.flatMap((write, i) =>
            write.kind === "op" && write.name === "updateSessionFields"
              ? [!("error" in answers[i])]
              : [],
          ),
        });
        owed = !all || !rows || settled === false;
        // Refused, with no rows to put in their place.
        if (words !== null && !rows) {
          NOTICES.set(token, words);
          latest.current.onRecovered();
        }
        return answers;
      },
      store: {
        write: (writes) => {
          if (writes.length === 0) window.localStorage.removeItem(key);
          else window.localStorage.setItem(key, JSON.stringify(writes));
        },
      },
      onChange: ({ held, sending }) =>
        setState(sending ? "sending" : held > 0 ? "waiting" : "none"),
    });
    QUEUES.set(token, queue);

    // This tab's lock, for as long as the console is open.
    let unlock: (() => void) | null = null;
    let closed = false;
    const release = () => {
      closed = true;
      unlock?.();
    };
    void lockManager
      .request(
        key,
        () =>
          new Promise<void>((done) => {
            if (closed) done();
            else unlock = done;
          }),
      )
      .catch(() => {});

    // What a tab that is gone left unsent.
    let gone = false;
    void (async () => {
      let recovered = false;
      const refused = new Set<string>();
      for (const other of leftBehind(sessionId, key)) {
        await lockManager
          .request(other, { ifAvailable: true }, async (lock) => {
            if (!lock) return;
            const writes = readHeldWrites(window.localStorage.getItem(other));
            // Marked before they go: this tab may close on them as well.
            window.localStorage.setItem(
              other,
              JSON.stringify(writes.map((w) => ({ ...w, again: true }))),
            );
            for (let i = 0; i < writes.length; i += HELD_AT_ONCE) {
              const { answers } = await sendNow(
                writes.slice(i, i + HELD_AT_ONCE),
              );
              recovered = true;
              for (const words of refusalsIn(answers)) refused.add(words);
            }
            window.localStorage.removeItem(other);
          })
          // Not sent: it stays for the next console opened here.
          .catch(() => {});
      }
      if (!recovered || gone) return;
      await queue.flush();
      if (gone) return;
      if (refused.size > 0) {
        // Said here, and again by the console the match read afresh mounts.
        const words = [...refused].join(" ");
        LISTENERS.get(token)?.sent({ refused: words, rows: null, fields: [] });
        NOTICES.set(token, words);
      }
      latest.current.onRecovered();
    })();

    const onHidden = () => {
      if (document.visibilityState === "hidden") void queue.flush();
    };
    const onLeave = () => void queue.flush();
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onLeave);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onLeave);
      // The console is going: what is kept goes now, and whatever does not
      // arrive is still in the store for the next one.
      void queue.flush().finally(release);
      queue.stop();
      QUEUES.delete(token);
      setState("none");
    };
  }, [enabled, sessionId, tabId, token]);

  /** Everything kept so far, sent; false when it could not be. */
  const saveNow = useCallback(
    () => QUEUES.get(token)?.flush() ?? Promise.resolve(true),
    [token],
  );
  /** The players were switched: what is kept was made the old way round. */
  const dropHeld = useCallback(() => {
    const queue = QUEUES.get(token);
    if (!queue || queue.state().held === 0) return;
    NOTICES.set(token, HELD_SWITCHED);
    queue.drop(HELD_SWITCHED);
  }, [token]);

  /** What Undo can take back here, before it is sent. */
  const unsent = useMemo<UnsentEdits>(
    () => ({
      take: (places) => QUEUES.get(token)?.take(places) ?? null,
      putBack: (writes) =>
        writes.map((write) => {
          const queue = QUEUES.get(token);
          void queue?.hold(write);
          return queue?.place() ?? 0;
        }),
    }),
    [token],
  );
  const kept = useCallback(
    (place: number, op: string) =>
      LISTENERS.get(token)?.kept(place, op) ?? null,
    [token],
  );

  /** The console says who to tell; null as it goes. */
  const listen = useCallback(
    (listener: HeldListener | null) => {
      if (!listener) {
        LISTENERS.delete(token);
        return;
      }
      LISTENERS.set(token, listener);
      const notice = NOTICES.get(token);
      NOTICES.delete(token);
      if (notice) listener.sent({ refused: notice, rows: null, fields: [] });
    },
    [token],
  );
  const queueNow = useCallback(() => QUEUES.get(token) ?? null, [token]);
  const saves = useMemo(
    () =>
      enabled
        ? heldSaves(queueNow, kept, switched, {
            onSaveShot,
            onSaveShots,
            onSavePoint,
            operations,
          })
        : { onSaveShot, onSaveShots, onSavePoint, operations },
    [
      enabled,
      queueNow,
      kept,
      switched,
      onSaveShot,
      onSaveShots,
      onSavePoint,
      operations,
    ],
  );

  return {
    ...saves,
    /** Absent when nothing is held, so the console waits as it always did. */
    saveNow: enabled ? saveNow : undefined,
    unsent: enabled ? unsent : undefined,
    dropHeld,
    listen: enabled ? listen : undefined,
    /** Edits are kept here, or on their way. */
    state,
  };
}

interface Saves {
  onSaveShot: SaveShot | undefined;
  onSaveShots: SaveShots | undefined;
  onSavePoint: SavePoint | undefined;
  operations: Operations | undefined;
}

/**
 * The console's saves over the queue `queueNow` answers: every edit and row
 * operation is kept and answered `KEPT`, and what reads the server's answer
 * waits for what is kept. With no queue (before the console's first effect, or
 * without Web Locks) each goes as it was passed.
 */
function heldSaves(
  queueNow: () => HeldWrites | null,
  kept: (place: number, op: string) => string | null,
  switched: boolean | undefined,
  { onSaveShot, onSaveShots, onSavePoint, operations }: Saves,
): Saves {
  // Never awaits before it keeps: the console's next edit may follow in the
  // same press, and the order they are kept in is the order they are sent.
  const hold = <Answer>(
    edit: HeldEdit,
    direct: () => Promise<Answer>,
    answer: unknown = KEPT,
  ): Promise<Answer> => {
    const queue = queueNow();
    if (!queue) return direct();
    const write: HeldWrite = {
      ...edit,
      op: crypto.randomUUID(),
      id: crypto.randomUUID(),
      ...(switched === undefined ? {} : { switched }),
    };
    if (edit.kind !== "op" || isStep(edit.name)) {
      const joins = kept(queue.place() + 1, write.op!);
      if (joins !== null) write.op = joins;
    }
    // Its own answer is for `listener`, with the rest of its request.
    void queue.hold(write);
    return Promise.resolve(answer as Answer);
  };
  /**
   * After everything kept; refused when that could not be sent. `all`: also
   * when any of it was refused, which the labeller has to see first.
   */
  const after =
    <Args extends unknown[], Answer>(
      run: (...args: Args) => Promise<Answer>,
      all = false,
    ) =>
    async (...args: Args): Promise<Answer> => {
      const queue = queueNow();
      const refused = queue?.refused();
      if (queue && !(await queue.flush())) {
        return { error: HELD_UNSENT } as Answer;
      }
      if (all && queue && queue.refused() !== refused) {
        return { error: HELD_LEFT_OUT } as Answer;
      }
      return run(...args);
    };
  type Run = (...args: unknown[]) => Promise<unknown>;
  const operation = (name: string, run: Run): Run => {
    if (BESIDE_THE_ROWS.has(name)) return run;
    if (!isHeldOperation(name)) return after(run, PUBLISHES.has(name));
    const joinsAt = JOINS_AT[name];
    return (...args) =>
      hold(
        {
          kind: "op",
          name,
          // The step it joins is the console's to say (`HeldListener.kept`).
          args: args.filter((_, i) => i !== joinsAt),
        },
        () => run(...args),
      );
  };
  return {
    onSaveShot:
      onSaveShot &&
      ((shotId, patch, joins) =>
        hold({ kind: "shot", shotId, patch }, () =>
          joins ? onSaveShot(shotId, patch, joins) : onSaveShot(shotId, patch),
        )),
    onSaveShots:
      onSaveShots &&
      ((writes) =>
        hold(
          { kind: "shots", writes },
          () => onSaveShots(writes),
          writes.map(() => KEPT),
        )),
    onSavePoint:
      onSavePoint &&
      ((pointId, patch) =>
        hold({ kind: "point", pointId, patch }, () =>
          onSavePoint(pointId, patch),
        )),
    operations:
      operations &&
      ({
        ...Object.fromEntries(
          Object.entries(operations).map(([name, run]) => [
            name,
            typeof run === "function" ? operation(name, run as Run) : run,
          ]),
        ),
        setChecked: (pointId: string, value: boolean) =>
          hold({ kind: "checked", pointId, value }, () =>
            operations.setChecked(pointId, value),
          ),
      } as unknown as Operations),
  };
}

/** What was refused in one request, each reason once. */
const refusalsIn = (answers: HeldWritesAnswer["answers"]): string[] => [
  ...new Set(
    answers.flat().flatMap((answer) => ("error" in answer ? answer.error : [])),
  ),
];

/** The stored keys of this session's other tabs. */
function leftBehind(sessionId: string, own: string): string[] {
  const prefix = `${PREFIX}${sessionId}:`;
  const keys: string[] = [];
  try {
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key && key.startsWith(prefix) && key !== own) keys.push(key);
    }
  } catch {
    // No storage: nothing was kept there either.
  }
  return keys;
}
