"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createHeldWrites,
  HELD_AT_ONCE,
  HELD_UNSENT,
  readHeldWrites,
  type HeldWrite,
  type HeldWrites,
} from "@/lib/services/labels/held-writes";
import type { LabelConsole } from "./label-console";

type ConsoleProps = React.ComponentProps<typeof LabelConsole>;
type Operations = NonNullable<ConsoleProps["operations"]>;
type SaveShot = NonNullable<ConsoleProps["onSaveShot"]>;
type SaveShots = NonNullable<ConsoleProps["onSaveShots"]>;
type SavePoint = NonNullable<ConsoleProps["onSavePoint"]>;

/** The page's one request for many held edits (`saveHeldLabelWritesAction`). */
export type SaveHeldWrites = (writes: HeldWrite[]) => Promise<unknown[]>;

/** The kept edits as Undo reads them (`HeldWrites`). */
export type UnsentEdits = Pick<HeldWrites, "newest" | "saves" | "takeBack">;

/**
 * Asked for by the console alone, and never a change to the rows: they go
 * as they always did, and nothing kept is sent for them.
 */
const BESIDE_THE_ROWS = new Set<string>(["recordWorkBeat", "recordOpenCounts"]);

/** Edits made the old way round are not sent once the players are switched. */
export const HELD_SWITCHED =
  "The players were switched, so that change was not saved.";

/**
 * Each open console's queue, by the token its hook made. Not a ref: the saves
 * handed to the console are built while rendering and read it only when called.
 */
const QUEUES = new WeakMap<object, HeldWrites>();

const PREFIX = "label-held:v1:";
const keyFor = (sessionId: string, tabId: string) =>
  `${PREFIX}${sessionId}:${tabId}`;

/** Web Locks say whether the tab that kept some edits is still open. */
const locks = () =>
  typeof navigator !== "undefined" && "locks" in navigator
    ? navigator.locks
    : null;

/**
 * The console's saves, held (`held-writes.ts`): a plain edit is kept in this
 * browser and sent with the others, a minute after the last one, at least
 * every five, and at once when the tab is hidden or left, or when anything
 * else the console does needs the rows as the labeller left them.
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
  onRecovered,
}: {
  sessionId: string;
  send: SaveHeldWrites | undefined;
  onSaveShot: SaveShot | undefined;
  onSaveShots: SaveShots | undefined;
  onSavePoint: SavePoint | undefined;
  operations: Operations | undefined;
  /** Edits another tab left behind are on the server now. */
  onRecovered: () => void;
}) {
  const [tabId] = useState(() =>
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : String(Math.random()).slice(2),
  );
  // What names this console's queue (`QUEUES`).
  const [token] = useState(() => ({}));
  const [waiting, setWaiting] = useState(false);
  const latest = useRef({ send, onRecovered });
  useEffect(() => {
    latest.current = { send, onRecovered };
  });
  // Linked strokes are held as one write, which needs the batch save.
  const enabled = Boolean(send && onSaveShots);

  useEffect(() => {
    const lockManager = locks();
    if (!enabled || !lockManager) return;
    const key = keyFor(sessionId, tabId);
    const sendNow = (writes: HeldWrite[]) => {
      const { send } = latest.current;
      if (!send) throw new Error("no held save");
      return send(writes);
    };
    const queue = createHeldWrites({
      send: sendNow,
      store: {
        write: (writes) => {
          if (writes.length === 0) window.localStorage.removeItem(key);
          else window.localStorage.setItem(key, JSON.stringify(writes));
        },
      },
      onChange: ({ held, sending }) => setWaiting(held > 0 && !sending),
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
      for (const other of leftBehind(sessionId, key)) {
        await lockManager
          .request(other, { ifAvailable: true }, async (lock) => {
            if (!lock) return;
            const writes = readHeldWrites(window.localStorage.getItem(other));
            for (let i = 0; i < writes.length; i += HELD_AT_ONCE) {
              await sendNow(writes.slice(i, i + HELD_AT_ONCE));
              recovered = true;
            }
            window.localStorage.removeItem(other);
          })
          // Not sent: it stays for the next console opened here.
          .catch(() => {});
      }
      if (!recovered || gone) return;
      await queue.flush();
      if (!gone) latest.current.onRecovered();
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
      setWaiting(false);
    };
  }, [enabled, sessionId, tabId, token]);

  /** Everything kept so far, sent; false when it could not be. */
  const saveNow = useCallback(
    () => QUEUES.get(token)?.flush() ?? Promise.resolve(true),
    [token],
  );
  /** The players were switched: what is kept was made the old way round. */
  const dropHeld = useCallback(
    () => QUEUES.get(token)?.drop(HELD_SWITCHED),
    [token],
  );

  /** What Undo can take back here, before it is sent. */
  const unsent = useMemo<UnsentEdits>(
    () => ({
      newest: () => QUEUES.get(token)?.newest() ?? null,
      saves: () => QUEUES.get(token)?.saves() ?? 0,
      takeBack: () => QUEUES.get(token)?.takeBack(),
    }),
    [token],
  );

  const queueNow = useCallback(() => QUEUES.get(token) ?? null, [token]);
  const saves = useMemo(
    () =>
      enabled
        ? heldSaves(queueNow, {
            onSaveShot,
            onSaveShots,
            onSavePoint,
            operations,
          })
        : { onSaveShot, onSaveShots, onSavePoint, operations },
    [enabled, queueNow, onSaveShot, onSaveShots, onSavePoint, operations],
  );

  return {
    ...saves,
    /** Absent when nothing is held, so the console waits as it always did. */
    saveNow: enabled ? saveNow : undefined,
    unsent: enabled ? unsent : undefined,
    dropHeld,
    /** Edits are kept here and not yet on their way. */
    waiting,
  };
}

interface Saves {
  onSaveShot: SaveShot | undefined;
  onSaveShots: SaveShots | undefined;
  onSavePoint: SavePoint | undefined;
  operations: Operations | undefined;
}

/**
 * The console's saves over the queue `queueNow` answers: the plain edits and
 * a point's check are kept, and everything else waits for what is kept. With
 * no queue (before the console's first effect, or without Web Locks) each goes
 * as it was passed.
 */
function heldSaves(
  queueNow: () => HeldWrites | null,
  { onSaveShot, onSaveShots, onSavePoint, operations }: Saves,
): Saves {
  const hold = <Answer>(
    write: HeldWrite,
    direct: () => Promise<Answer>,
  ): Promise<Answer> => queueNow()?.hold<Answer>(write) ?? direct();
  /** After everything kept; refused when that could not be sent. */
  const after =
    <Args extends unknown[], Answer>(run: (...args: Args) => Promise<Answer>) =>
    async (...args: Args): Promise<Answer> => {
      const queue = queueNow();
      if (queue && !(await queue.flush())) {
        return { error: HELD_UNSENT } as Answer;
      }
      return run(...args);
    };
  return {
    onSaveShot:
      onSaveShot &&
      ((shotId, patch, joins) =>
        // The console's own fix joins a step that must already be saved.
        joins
          ? after(onSaveShot)(shotId, patch, joins)
          : hold({ kind: "shot", shotId, patch }, () =>
              onSaveShot(shotId, patch),
            )),
    onSaveShots:
      onSaveShots &&
      ((writes) => hold({ kind: "shots", writes }, () => onSaveShots(writes))),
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
            typeof run !== "function" || BESIDE_THE_ROWS.has(name)
              ? run
              : after(run as (...args: unknown[]) => Promise<unknown>),
          ]),
        ),
        setChecked: (pointId: string, value: boolean) =>
          hold({ kind: "checked", pointId, value }, () =>
            operations.setChecked(pointId, value),
          ),
      } as unknown as Operations),
  };
}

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
