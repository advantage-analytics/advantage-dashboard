import { expect, test } from "@playwright/test";

import {
  createHeldWrites,
  HELD_AT_ONCE,
  HELD_LONGEST_MS,
  HELD_PAUSE_MS,
  HELD_RETRY_MS,
  HELD_TAKEN_BACK,
  isHeldWrite,
  readHeldWrites,
  type HeldClock,
  type HeldWrite,
} from "@/lib/services/labels/held-writes";
import {
  saveHeldLabelWrites,
  type HeldWritesDependencies,
} from "@/lib/services/labels/held-writes-session";
import { HELD_OPERATIONS } from "@/lib/services/labels/held-operations";
import { ACTOR_REQUIRED } from "@/lib/services/labels/edit-session";

/** The console's held saves: the queue, and the one request that writes it. */

const shot = (id: string): HeldWrite => ({
  kind: "shot",
  shotId: id,
  patch: { spin: "flat" },
});

/** Timers run by hand. */
function fakeClock() {
  let now = 0;
  let next = 1;
  const timers = new Map<number, { at: number; run: () => void }>();
  const clock: HeldClock = {
    set: (run, ms) => {
      timers.set(next, { at: now + ms, run });
      return next++;
    },
    clear: (id) => void timers.delete(id as number),
  };
  const advance = async (ms: number) => {
    now += ms;
    for (const [id, timer] of [...timers]) {
      if (timer.at <= now && timers.delete(id)) timer.run();
    }
    await new Promise((done) => setTimeout(done, 0));
  };
  return { clock, advance };
}

function queueWith(answer?: (write: HeldWrite) => unknown) {
  const sent: HeldWrite[][] = [];
  const stored: HeldWrite[][] = [];
  const net = { down: false };
  const { clock, advance } = fakeClock();
  const held = createHeldWrites({
    send: async (writes) => {
      if (net.down) throw new Error("offline");
      sent.push(writes);
      return writes.map((write) => answer?.(write) ?? { ok: true });
    },
    store: { write: (writes) => stored.push([...writes]) },
    clock,
  });
  return { held, sent, stored, net, advance };
}

test.describe("the queue", () => {
  test("keeps an edit until a minute after the last one", async () => {
    const { held, sent, advance } = queueWith();
    void held.hold(shot("a"));
    await advance(HELD_PAUSE_MS - 1);
    void held.hold(shot("b"));
    await advance(HELD_PAUSE_MS - 1);
    expect(sent).toEqual([]);
    await advance(1);
    expect(sent).toEqual([[shot("a"), shot("b")]]);
  });

  test("edits that never pause go five minutes after the first", async () => {
    const { held, sent, advance } = queueWith();
    for (let at = 0; at < HELD_LONGEST_MS; at += 30_000) {
      void held.hold(shot(`s${at}`));
      await advance(30_000);
    }
    expect(sent).toHaveLength(1);
    expect(sent[0]).toHaveLength(10);
    // The next edit starts its own five minutes.
    void held.hold(shot("next"));
    await advance(HELD_PAUSE_MS);
    expect(sent).toHaveLength(2);
  });

  test("each write gets its own answer, in the order they were made", async () => {
    const { held, sent } = queueWith((write) =>
      write.kind === "shot" ? { ok: true, id: write.shotId } : { ok: true },
    );
    const a = held.hold(shot("a"));
    const b = held.hold(shot("b"));
    expect(await held.flush()).toBe(true);
    expect(await a).toEqual({ ok: true, id: "a" });
    expect(await b).toEqual({ ok: true, id: "b" });
    expect(sent).toEqual([[shot("a"), shot("b")]]);
    expect(held.state()).toEqual({ held: 0, sending: false });
  });

  test("a flush sends what was made before it, not what was made while it was out", async () => {
    const { held, sent } = queueWith();
    void held.hold(shot("before"));
    const flushed = held.flush();
    void held.hold(shot("during"));
    expect(await flushed).toBe(true);
    expect(sent).toEqual([[shot("before")]]);
    expect(held.state().held).toBe(1);
    expect(await held.flush()).toBe(true);
    expect(sent[1]).toEqual([shot("during")]);
  });

  test("more than one request's worth goes as several, oldest first", async () => {
    const { held, sent } = queueWith();
    for (let i = 0; i < HELD_AT_ONCE + 5; i += 1) void held.hold(shot(`s${i}`));
    expect(await held.flush()).toBe(true);
    expect(sent.map((batch) => batch.length)).toEqual([HELD_AT_ONCE, 5]);
    expect(sent[1][0]).toEqual(shot(`s${HELD_AT_ONCE}`));
  });

  test("a request that does not arrive loses nothing and is tried again", async () => {
    const { held, sent, stored, net, advance } = queueWith();
    net.down = true;
    let answered = false;
    void held.hold(shot("a")).then(() => (answered = true));
    expect(await held.flush()).toBe(false);
    expect(answered).toBe(false);
    expect(held.state().held).toBe(1);
    expect(stored.at(-1)).toEqual([shot("a")]);
    net.down = false;
    await advance(HELD_RETRY_MS);
    expect(sent).toEqual([[shot("a")]]);
    expect(answered).toBe(true);
    expect(stored.at(-1)).toEqual([]);
  });

  test("the store always holds exactly what is unsent", async () => {
    const { held, stored } = queueWith();
    void held.hold(shot("a"));
    void held.hold(shot("b"));
    expect(stored.at(-1)).toEqual([shot("a"), shot("b")]);
    await held.flush();
    expect(stored.at(-1)).toEqual([]);
  });

  test("a linked click reads one answer per stroke, even when refused whole", async () => {
    const { held } = queueWith(() => ({ error: "no" }));
    const linked = held.hold({
      kind: "shots",
      writes: [
        { shotId: "a", patch: {} },
        { shotId: "b", patch: {} },
      ],
    });
    await held.flush();
    expect(await linked).toEqual([{ error: "no" }, { error: "no" }]);
  });

  test("dropped writes are answered as refused and never sent", async () => {
    const { held, sent, stored, advance } = queueWith();
    const a = held.hold(shot("a"));
    held.drop("switched");
    expect(await a).toEqual({ error: "switched" });
    await advance(HELD_LONGEST_MS);
    expect(sent).toEqual([]);
    expect(stored.at(-1)).toEqual([]);
  });

  test("a stored list reads back only what could have been kept", () => {
    const good = [shot("a"), { kind: "checked", pointId: "p", value: true }];
    expect(
      readHeldWrites(
        JSON.stringify([...good, { kind: "undo" }, null, { kind: "shot" }]),
      ),
    ).toEqual(good);
    expect(readHeldWrites("not json")).toEqual([]);
    expect(readHeldWrites(null)).toEqual([]);
  });
});

test.describe("the request that writes them", () => {
  function deps() {
    const ops: string[] = [];
    const asked: unknown[] = [];
    let made = 0;
    const dependencies: HeldWritesDependencies = {
      write: () => {
        made += 1;
        return {
          requireLabelActor: async (target) => {
            asked.push(target);
            // Nobody with access to the row.
            return null;
          },
          createAdminClient: () => {
            throw new Error("nothing is written for a caller with no access");
          },
        };
      },
      asOp: (action, run) => {
        ops.push(action);
        return run();
      },
    };
    return { dependencies, ops, asked, made: () => made };
  }

  test("each write is its own undo step, gated on its own row, in order", async () => {
    const { dependencies, ops, asked, made } = deps();
    const { answers } = await saveHeldLabelWrites(
      [
        shot("A1"),
        { kind: "point", pointId: "p1", patch: { note: "x" } },
        { kind: "checked", pointId: "p1", value: true },
        { kind: "checked", pointId: "p1", value: false },
      ],
      {},
      dependencies,
    );
    expect(ops).toEqual([
      "Edit shot",
      "Edit point",
      "Check point",
      "Uncheck point",
    ]);
    expect(asked).toHaveLength(4);
    // One set of dependencies, so one sign-in check, for all four.
    expect(made()).toBe(1);
    // Nobody with access: each is refused by its own gate, none written.
    expect(answers).toEqual(ops.map(() => ({ error: ACTOR_REQUIRED })));
  });

  test("something that is not a kept write is refused, and the rest still go", async () => {
    const { dependencies, ops } = deps();
    const { answers } = await saveHeldLabelWrites(
      [{ kind: "undo" }, shot("a")],
      {},
      dependencies,
    );
    expect(answers).toHaveLength(2);
    expect(answers[0]).toEqual({ error: "Could not save that change." });
    expect(ops).toEqual(["Edit shot"]);
  });

  test("no list, an empty one or too many: nothing is read", async () => {
    const { dependencies, made } = deps();
    for (const writes of [
      null,
      [],
      Array.from({ length: HELD_AT_ONCE + 1 }, (_, i) => shot(`s${i}`)),
    ]) {
      expect(await saveHeldLabelWrites(writes, {}, dependencies)).toEqual({
        answers: [{ error: "Could not save that change." }],
      });
    }
    expect(made()).toBe(0);
  });

  test("from /label an admin's field is refused before anything is read", async () => {
    const { dependencies, asked } = deps();
    const { answers } = await saveHeldLabelWrites(
      [
        { kind: "shot", shotId: "a", patch: { tags: ["lob"] } },
        {
          kind: "shots",
          writes: [
            { shotId: "a", patch: { spin: "flat" } },
            { shotId: "b", patch: { tags: [] } },
          ],
        },
      ],
      { labeller: true },
      dependencies,
    );
    expect(asked).toEqual([]);
    expect(answers[0]).toHaveProperty("error");
    expect(answers[1]).toHaveLength(2);
    expect((answers[1] as object[])[0]).toEqual(answers[0]);
  });
});

test("unsent writes can be taken back, and are never sent", async () => {
  const { held, sent, advance } = queueWith();
  void held.hold(shot("a"));
  const a = held.place();
  const b = held.hold(shot("b"));
  const first = held.place();
  void held.hold(shot("c"));
  // Two of one step, whatever else was kept between them.
  expect(held.take([first, held.place()])).toEqual([shot("b"), shot("c")]);
  expect(await b).toEqual({ error: HELD_TAKEN_BACK });
  await advance(HELD_PAUSE_MS);
  expect(sent).toEqual([[shot("a")]]);
  expect(held.take([a])).toBeNull();
});

test("a step any part of which has been in a request stays whole", async () => {
  const { held, net } = queueWith();
  net.down = true;
  void held.hold(shot("a"));
  const a = held.place();
  await held.flush();
  void held.hold(shot("b"));
  expect(held.take([a, held.place()])).toBeNull();
  expect(held.state().held).toBe(2);
  held.stop();
});

test.describe("row operations in the request", () => {
  const SESSION = "11111111-1111-4111-8111-111111111111";
  const OP = "22222222-2222-4222-8222-222222222222";
  const POINT = "33333333-3333-4333-8333-333333333333";

  /** Everyone is let in, the journal holds `journal`, and rows read as ids. */
  function deps(journal: { op: string; action: string }[] = []) {
    const ops: [string, string | undefined][] = [];
    const reads: unknown[] = [];
    let asked: Record<string, string> = {};
    const query = {
      select: () => query,
      in: () => query,
      eq: (column: string, value: string) => {
        asked[column] = value;
        return query;
      },
      limit: async () => {
        const found = journal.some(
          (row) => row.op === asked.op_id && row.action === asked.action,
        );
        asked = {};
        return { data: found ? [{ id: 1 }] : [] };
      },
    };
    let first = true;
    const dependencies: HeldWritesDependencies = {
      write: () => ({
        // The session's own gate lets the reader in; the writes' do not.
        requireLabelActor: async () => {
          const actor = first ? ({} as never) : null;
          first = false;
          return actor;
        },
        createAdminClient: () => ({ from: () => query }) as never,
      }),
      asOp: (action, run, op) => {
        ops.push([action, op]);
        return run();
      },
      readBack: async (_db, _session, which) => {
        reads.push(which);
        return [];
      },
    };
    return { dependencies, ops, reads };
  }
  const switchPlayers = {
    kind: "op" as const,
    name: "switchPlayers" as const,
    args: [POINT],
    op: OP,
  };

  test("each kept operation is known, filed under the console's own step", async () => {
    const { dependencies, ops, reads } = deps();
    const writes = HELD_OPERATIONS.map((name) => ({
      kind: "op" as const,
      name,
      args: [],
      op: OP,
    }));
    const { answers, points } = await saveHeldLabelWrites(
      writes,
      { sessionId: SESSION },
      dependencies,
    );
    expect(answers).toHaveLength(HELD_OPERATIONS.length);
    expect(ops.map(([, op]) => op)).toEqual(writes.map(() => OP));
    expect(new Set(ops.map(([action]) => action)).size).toBe(ops.length);
    // Something was refused: every row comes back.
    expect(reads).toEqual(["all"]);
    expect(points).toEqual([]);
  });

  test("one whose answer was lost is not done twice", async () => {
    const { dependencies, ops, reads } = deps([
      { op: OP, action: "Switch players" },
    ]);
    const answer = await saveHeldLabelWrites(
      [switchPlayers],
      { sessionId: SESSION },
      dependencies,
    );
    expect(answer).toEqual({ answers: [{ ok: true }], changed: [] });
    expect(ops).toEqual([]);
    expect(reads).toEqual([[OP]]);
  });

  test("another write of the same step does not stand for it", async () => {
    const { dependencies, ops } = deps([{ op: OP, action: "Edit shot" }]);
    await saveHeldLabelWrites(
      [switchPlayers],
      { sessionId: SESSION },
      dependencies,
    );
    expect(ops).toEqual([["Switch players", OP]]);
  });

  test("an operation that is not kept, or not one at all, is refused", () => {
    for (const name of ["undo", "completeSession", "constructor", 3]) {
      expect(isHeldWrite({ kind: "op", name, args: [] })).toBe(false);
    }
    expect(isHeldWrite({ ...switchPlayers, op: "not an id" })).toBe(false);
    expect(isHeldWrite(switchPlayers)).toBe(true);
  });
});
