import { readFileSync } from "node:fs";
import { nextHistoryStep } from "@/lib/services/labels/undo-queue";
import { expect, test } from "@playwright/test";
import { readLabelPointsByIds } from "@/lib/data/labels-server";
import {
  pointsToRead,
  redoLabelOp,
  undoLabelOp,
} from "@/lib/services/labels/undo-session";
import type { AdminClient } from "@/lib/supabase/admin";
import { newestLabelOp } from "@/lib/services/labels/joined-op";
import { opHeaders, withLabelOp } from "@/lib/supabase/op-context";
import { writeLabelPointEdit } from "@/lib/services/labels/edit-session";
import { applyLabelPointPatch } from "@/lib/services/labels/edit";
import {
  LABEL_POINT_COLUMNS,
  toLabelPoint,
  type LabelPointRow,
} from "@/lib/services/labels/rows";
import type { LabelPoint } from "@/lib/services/labels/session";
import {
  applyUndoDiff,
  changedRows,
  editedShotId,
  rowsAhead,
  rowsAnswered,
  shotToLandOn,
  undoLanding,
} from "@/lib/services/labels/undo-diff";
import {
  fakeLabelClient,
  labelPoint,
  labelSessionFixture,
  labelShotRow,
} from "./fixtures/label-session";

/**
 * The console's Undo, server side (undo-session.ts): the admin gate, the one
 * RPC, and the touched rows read back. The rewind itself is `undo_label_op`,
 * in the migrations `label_row_history_undo` and `undo_label_op_returns_rows`.
 */
const SESSION = "aa7b743e-c1cc-4784-b920-8e5b27c620fa";

function fakeDb(answer: {
  data?: unknown;
  error?: { code: string; message: string };
}) {
  const calls: unknown[][] = [];
  const db = {
    rpc: async (...args: unknown[]) => {
      calls.push(args);
      return { data: answer.data ?? null, error: answer.error ?? null };
    },
  } as unknown as AdminClient;
  return { calls, db };
}

test("refused without an admin, before a client is built; a bad id reads nothing", async () => {
  let built = 0;
  const deps = {
    requireLabelActor: async () => null,
    createAdminClient: () => {
      built += 1;
      return {} as AdminClient;
    },
    readPoints: async () => [],
  };
  expect(await undoLabelOp(SESSION, deps)).toEqual({
    error: "You don't have access to this session.",
  });
  expect(
    await undoLabelOp("nope", {
      ...deps,
      requireLabelActor: async () => ({ id: "a", kind: "admin" as const }),
    }),
  ).toEqual({ error: "No such session." });
  expect(built).toBe(0);
});

test("one RPC, then only the touched points read back, as a diff", async () => {
  const { calls, db } = fakeDb({
    data: {
      undone: "Split point",
      remaining: 3,
      points: ["p1"],
      shots: ["s1", "s2"],
      deleted_points: ["p9"],
      deleted_shots: [],
      shot_points: ["p1", "p2"],
    },
  });
  const changed = [{ id: "p1" }, { id: "p2" }] as never;
  const asked: unknown[] = [];
  const result = await undoLabelOp(SESSION, {
    requireLabelActor: async () => ({ id: "admin", kind: "admin" as const }),
    createAdminClient: () => db,
    readPoints: async (_db, sessionId, pointIds) => {
      asked.push([sessionId, pointIds]);
      return changed;
    },
  });
  expect(calls).toEqual([["undo_label_op", { p_session_id: SESSION }]]);
  // The touched points and the touched shots' owners, folded, less the
  // deleted — which the console drops rather than reads.
  expect(asked).toEqual([[SESSION, ["p1", "p2"]]]);
  expect(result).toEqual({
    ok: true,
    undone: "Split point",
    remaining: 3,
    // The old function says nothing of redo: none.
    redoable: 0,
    changed,
    removedPointIds: ["p9"],
  });
});

test("redo: one RPC to redo_label_op, the touched points read back the same way", async () => {
  const { calls, db } = fakeDb({
    data: {
      redone: "Combine points",
      remaining: 1,
      points: ["p1"],
      shots: ["s1"],
      deleted_points: [],
      deleted_shots: [],
      shot_points: ["p1", "p2"],
    },
  });
  const changed = [{ id: "p1" }, { id: "p2" }] as never;
  const result = await redoLabelOp(SESSION, {
    requireLabelActor: async () => ({ id: "admin", kind: "admin" as const }),
    createAdminClient: () => db,
    readPoints: async () => changed,
  });
  expect(calls).toEqual([["redo_label_op", { p_session_id: SESSION }]]);
  expect(result).toEqual({
    ok: true,
    redone: "Combine points",
    remaining: 1,
    changed,
    removedPointIds: [],
  });
  // The undo's count of what is left to redo comes through.
  const undone = await undoLabelOp(SESSION, {
    requireLabelActor: async () => ({ id: "admin", kind: "admin" as const }),
    createAdminClient: () =>
      fakeDb({ data: { undone: "Edit", remaining: 0, redoable: 2 } }).db,
    readPoints: async () => [],
  });
  expect(undone).toMatchObject({ ok: true, redoable: 2 });
});

test("redo refuses and reports like undo", async () => {
  expect(
    await redoLabelOp(SESSION, {
      requireLabelActor: async () => null,
      createAdminClient: () => ({}) as AdminClient,
      readPoints: async () => [],
    }),
  ).toEqual({ error: "You don't have access to this session." });
  const log = console.error;
  console.error = () => {};
  try {
    expect(
      await redoLabelOp(SESSION, {
        requireLabelActor: async () => ({
          id: "admin",
          kind: "admin" as const,
        }),
        createAdminClient: () =>
          fakeDb({ error: { code: "42883", message: "nope" } }).db,
        readPoints: async () => [],
      }),
    ).toEqual({ error: "Could not redo. Nothing was changed." });
  } finally {
    console.error = log;
  }
});

test("the ids to read: touched points and shot owners, never a deleted point", () => {
  expect(
    pointsToRead({
      points: ["a", "b", "a"],
      shot_points: ["b", "c", "gone"],
      deleted_points: ["gone", "gone"],
    }),
  ).toEqual({ pointIds: ["a", "b", "c"], removedPointIds: ["gone"] });
  // The old function's answer, and an empty journal: nothing to read.
  expect(pointsToRead({ undone: null, remaining: 0 })).toEqual({
    pointIds: [],
    removedPointIds: [],
  });
});

test("the fake client is asked for exactly the listed ids, each point whole with its shots", async () => {
  const { calls, supabase } = fakeLabelClient((call) => {
    if (call.op === "rpc") {
      return {
        data: {
          undone: "Combine points",
          remaining: 1,
          points: ["p-b"],
          shots: ["s-2"],
          deleted_points: [],
          deleted_shots: [],
          shot_points: ["p-a", "p-b"],
        },
        error: null,
      };
    }
    if (call.table === "label_points") {
      return {
        data: [
          {
            id: "p-b",
            point_index: 1,
            vendor_rally_ids: null,
            set_number: 1,
            game_number: 1,
            server: "p1",
            serve_side: "deuce",
            winner: null,
            ending: null,
            ended_by: null,
            game_type: "game",
            status: "edited",
            status_before_delete: null,
            checked_at: null,
            note: null,
            dismissed: null,
            game_start_locked: false,
            seed: null,
          },
          {
            id: "p-a",
            point_index: 0,
            vendor_rally_ids: [1001],
            set_number: 1,
            game_number: 1,
            server: "p1",
            serve_side: "deuce",
            winner: null,
            ending: null,
            ended_by: null,
            game_type: "game",
            status: "unchanged",
            status_before_delete: null,
            checked_at: null,
            note: null,
            dismissed: null,
            game_start_locked: false,
            seed: null,
          },
        ],
        error: null,
      };
    }
    if (call.table === "label_shots") {
      return {
        data: [
          labelShotRow("s-2", "p-b", { event_id: 2 }),
          labelShotRow("s-1", "p-a", { event_id: 1 }),
        ],
        error: null,
      };
    }
    return undefined;
  });
  const result = await undoLabelOp(SESSION, {
    requireLabelActor: async () => ({ id: "admin", kind: "admin" as const }),
    createAdminClient: () => supabase,
    readPoints: readLabelPointsByIds,
  });
  const reads = calls.filter((call) => call.op === "select");
  expect(reads.map((call) => [call.table, call.filters, call.in])).toEqual([
    ["label_points", { session_id: SESSION }, { id: ["p-b", "p-a"] }],
    [
      "label_shots",
      { session_id: SESSION },
      { label_point_id: ["p-b", "p-a"] },
    ],
  ]);
  expect("ok" in result && result.ok).toBe(true);
  if (!("ok" in result)) return;
  // Both owners of the moved stroke, in rail order, each with its own shots.
  expect(
    result.changed.map((p) => [p.id, p.pointIndex, p.shots.map((s) => s.id)]),
  ).toEqual([
    ["p-a", 0, ["s-1"]],
    ["p-b", 1, ["s-2"]],
  ]);
  expect(result.removedPointIds).toEqual([]);
});

test("a read-back that fails is reported, not thrown: the rewind is committed", async () => {
  const log = console.error;
  console.error = () => {};
  try {
    const result = await undoLabelOp(SESSION, {
      requireLabelActor: async () => ({ id: "admin", kind: "admin" as const }),
      createAdminClient: () =>
        fakeDb({ data: { undone: "Edit", remaining: 0, points: ["p1"] } }).db,
      readPoints: async () => {
        throw new Error("Could not read label points");
      },
    });
    expect(result).toEqual({
      error: "Undone, but the rows could not be read. Reload.",
    });
  } finally {
    console.error = log;
  }
});

test("the function's own refusal is shown; any other failure is not", async () => {
  const run = (error: { code: string; message: string }) =>
    undoLabelOp(SESSION, {
      requireLabelActor: async () => ({ id: "admin", kind: "admin" as const }),
      createAdminClient: () => fakeDb({ error }).db,
      readPoints: async () => [],
    });
  const log = console.error;
  console.error = () => {};
  try {
    expect(
      await run({
        code: "P0001",
        message: "This session is not open for labelling.",
      }),
    ).toEqual({ error: "This session is not open for labelling." });
    expect(
      await run({ code: "42883", message: "function does not exist" }),
    ).toEqual({
      error: "Could not undo. Nothing was changed.",
    });
  } finally {
    console.error = log;
  }
});

test("an action's requests carry one op id and its name; outside one, nothing", async () => {
  expect(opHeaders()).toBeUndefined();
  const seen: (Record<string, string> | undefined)[] = [];
  await withLabelOp("Split point", async () => {
    seen.push(opHeaders());
    await Promise.resolve();
    seen.push(opHeaders());
  });
  expect(seen[0]).toEqual(seen[1]);
  expect(seen[0]?.["x-label-action"]).toBe("Split point");
  expect(seen[0]?.["x-label-op"]).toMatch(/^[0-9a-f-]{36}$/);
  // A second action is a second step.
  let other: string | undefined;
  await withLabelOp("Edit shot", async () => {
    other = opHeaders()?.["x-label-op"];
  });
  expect(other).not.toBe(seen[0]?.["x-label-op"]);
  expect(opHeaders()).toBeUndefined();
});

test("a fix of the console's own is filed under the edit it follows from", async () => {
  const session = "11111111-1111-4111-8111-111111111111";
  const asked: string[] = [];
  const client = (data: unknown, error: unknown = null) =>
    (() => {
      const query = {
        select: () => query,
        eq: (_column: string, id: string) => (asked.push(id), query),
        order: () => query,
        limit: () => query,
        maybeSingle: async () => ({ data, error }),
      };
      return { from: () => query };
    }) as unknown as () => AdminClient;
  const step = await newestLabelOp(
    session,
    { sessionId: session },
    client({ op_id: "op-1", action: "Edit shot" }),
  );
  expect(asked).toEqual([session]);
  await withLabelOp(
    "Set server",
    async () => {
      expect(opHeaders()).toEqual({
        "x-label-op": "op-1",
        "x-label-action": "Edit shot",
      });
    },
    step,
  );
  // Nothing to join, or nothing readable: a step of its own.
  expect(
    await newestLabelOp(session, { sessionId: session }, client(null)),
  ).toBeNull();
  expect(
    await newestLabelOp(session, { sessionId: session }, client(null, {})),
  ).toBeNull();
  expect(
    await newestLabelOp("nope", { sessionId: session }, client({})),
  ).toBeNull();
  expect(
    await newestLabelOp(undefined, { sessionId: session }, client({})),
  ).toBeNull();
  // Another session's id, or a shot of another session, joins nothing.
  const other = "22222222-2222-4222-8222-222222222222";
  const step1 = client({ op_id: "op-1", action: "Edit shot" });
  expect(await newestLabelOp(session, { sessionId: other }, step1)).toBeNull();
  const shotIn = (owner: string) => () =>
    ({
      from: (table: string) =>
        table === "label_shots"
          ? {
              select: () => ({
                in: async () => ({
                  data: [{ session_id: owner }],
                  error: null,
                }),
              }),
            }
          : (step1() as unknown as { from: () => unknown }).from(),
    }) as unknown as AdminClient;
  const shot = { shotId: "33333333-3333-4333-8333-333333333333" };
  expect(await newestLabelOp(session, shot, shotIn(other))).toBeNull();
  expect(await newestLabelOp(session, shot, shotIn(session))).toEqual({
    id: "op-1",
    action: "Edit shot",
  });
});

// ── error_kind round trip: patch, undo, redo ───────────────────────────────

const ERROR_POINT = "e0000000-0000-4000-8000-000000000001";

/**
 * One `label_points` row behind the three calls the console makes: the point
 * write (`writeLabelPointEdit`), `undo_label_op` and `redo_label_op`. The
 * journal is modelled on `label_row_history_capture`: every UPDATE keeps the
 * WHOLE old row (`to_jsonb(old)`), and the undo writes every column of it
 * back — so a column joins undo and redo without a migration, as long as the
 * row the console reads back carries it.
 */
function journaledPoint(initial: LabelPointRow) {
  let row: LabelPointRow & { updated_at: string; session_id: string } = {
    ...initial,
    session_id: SESSION,
    updated_at: "t0",
  };
  let tick = 0;
  const undo: (typeof row)[] = [];
  const redo: (typeof row)[] = [];
  const client = {
    rpc: async (fn: string) => {
      const [from, to] = fn === "undo_label_op" ? [undo, redo] : [redo, undo];
      const image = from.pop();
      if (!image) return { data: { points: [] }, error: null };
      to.push(row);
      row = image;
      return {
        data: { undone: "Edit", redone: "Edit", points: [row.id] },
        error: null,
      };
    },
    from(table: string) {
      let values: Record<string, unknown> | null = null;
      const filters: Record<string, unknown> = {};
      const answer = () => {
        if (table === "label_sessions") {
          return {
            data: { status: "labelling", marks_enabled: false },
            error: null,
          };
        }
        if (!values) return { data: row, error: null };
        if (filters.updated_at !== row.updated_at) {
          return { data: [], error: null };
        }
        undo.push(row);
        redo.length = 0;
        tick += 1;
        row = { ...row, ...values, updated_at: `t${tick}` };
        return { data: [{ id: row.id }], error: null };
      };
      const builder = {
        select: () => builder,
        update: (v: Record<string, unknown>) => {
          values = v;
          return builder;
        },
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return builder;
        },
        maybeSingle: async () => answer(),
        then: (
          resolve: (v: unknown) => unknown,
          reject?: (e: unknown) => unknown,
        ) => Promise.resolve(answer()).then(resolve, reject),
      };
      return builder;
    },
  } as unknown as AdminClient;
  const deps = {
    requireLabelActor: async () => ({ id: "admin", kind: "admin" as const }),
    createAdminClient: () => client,
    // The read-back maps through rows.ts, as `readLabelPointsByIds` does.
    readPoints: async () => [toLabelPoint(row)],
  };
  return { client, deps, current: () => row };
}

test("error_kind: forced, then unforced, then undo restores forced and redo re-applies unforced", async () => {
  const seeded = labelPoint(ERROR_POINT, 0, { ending: "error", endedBy: "p2" });
  const db = journaledPoint({
    id: ERROR_POINT,
    point_index: 0,
    vendor_rally_ids: [1001],
    set_number: 1,
    game_number: 1,
    server: "p1",
    serve_side: "deuce",
    winner: "p1",
    ending: "error",
    ended_by: "p2",
    error_kind: null,
    game_type: "game",
    status: "unchanged",
    status_before_delete: null,
    checked_at: null,
    note: null,
    dismissed: null,
    game_start_locked: false,
    seed: null,
  });
  let rows: LabelPoint[] = [{ ...seeded, winner: "p1" }];
  expect(rows[0].errorKind).toBeNull();

  // Each edit as the console makes it: the server write, then the patch on
  // the console's own row.
  for (const kind of ["forced", "unforced"] as const) {
    expect(
      await writeLabelPointEdit({
        supabase: db.client,
        pointId: ERROR_POINT,
        patch: { error_kind: kind },
      }),
    ).toEqual({ ok: true, status: "unchanged" });
    expect(db.current().error_kind).toBe(kind);
    rows = rows.map((p) => applyLabelPointPatch(p, { error_kind: kind }));
    expect(rows[0].errorKind).toBe(kind);
  }

  const undone = await undoLabelOp(SESSION, db.deps);
  if (!("ok" in undone)) throw new Error(undone.error);
  rows = applyUndoDiff(rows, undone.changed, undone.removedPointIds);
  expect(db.current().error_kind).toBe("forced");
  expect(rows[0].errorKind).toBe("forced");
  // Marking the kind never made the point edited, on either side.
  expect(rows[0].status).toBe("unchanged");

  const redone = await redoLabelOp(SESSION, db.deps);
  if (!("ok" in redone)) throw new Error(redone.error);
  rows = applyUndoDiff(rows, redone.changed, redone.removedPointIds);
  expect(db.current().error_kind).toBe("unforced");
  expect(rows[0].errorKind).toBe("unforced");

  // Two undos go back to unmarked: null is the baseline.
  for (const expected of ["forced", null]) {
    const back = await undoLabelOp(SESSION, db.deps);
    if (!("ok" in back)) throw new Error(back.error);
    rows = applyUndoDiff(rows, back.changed, back.removedPointIds);
    expect(rows[0].errorKind).toBe(expected);
  }
});

test("the point read-back carries error_kind, null when the column is unset", () => {
  const base = {
    id: ERROR_POINT,
    point_index: 0,
    vendor_rally_ids: null,
    set_number: 1,
    game_number: 1,
    server: "p1",
    serve_side: "deuce",
    winner: null,
    ending: "error",
    ended_by: "p2",
    game_type: "game",
    status: "unchanged",
    status_before_delete: null,
    checked_at: null,
    note: null,
    dismissed: null,
    game_start_locked: false,
  } satisfies Omit<LabelPointRow, "error_kind">;
  // The loader and the undo read-back both select it.
  expect(LABEL_POINT_COLUMNS.split(", ")).toContain("error_kind");
  expect(toLabelPoint(base).errorKind).toBeNull();
  expect(toLabelPoint({ ...base, error_kind: null }).errorKind).toBeNull();
  expect(toLabelPoint({ ...base, error_kind: "forced" }).errorKind).toBe(
    "forced",
  );
});

test("an undo lands on the point the action was made on, not one its fixes touched", () => {
  const row = (id: string, pointIndex: number, checkedAt: string | null) =>
    ({ id, pointIndex, checkedAt, status: "unchanged" }) as LabelPoint;
  const before = [row("a", 0, "x"), row("b", 1, null), row("c", 2, null)];
  const undone = [row("b", 1, null), row("a", 0, null)];
  // Edited b, then a; a's tick switched b's server and moved on to c.
  const b = { pointId: "b", shotId: "b2" };
  const a = { pointId: "a", shotId: "a3" };
  expect(undoLanding([b, a], before, undone, "c")).toEqual({
    ...a,
    trail: [b],
  });
  // After a reload: the point whose tick moved, even with b open.
  expect(undoLanding([], before, undone, "b").pointId).toBe("a");
  // No tick moved: the open point where it was touched, else the first.
  const plain = [row("c", 2, null), row("b", 1, null)];
  expect(undoLanding([], before, plain, "c").pointId).toBe("c");
  expect(undoLanding([], before, plain, "a").pointId).toBe("b");
  // Nothing left to go to: stay, and keep the trail.
  expect(undoLanding([{ pointId: "z" }], before, [], "a")).toEqual({
    pointId: null,
    trail: [{ pointId: "z" }],
  });
});

test("an undo lands on the shot that was edited, or the one before it", () => {
  const shot = (id: string, videoTime: number, over = {}) =>
    ({ id, videoTime, eventId: null, status: "unchanged", ...over }) as never;
  const point = (shots: never[], server = "p1") =>
    ({ id: "a", server, shots }) as unknown as LabelPoint;
  const plain = point([shot("s1", 1), shot("s2", 2), shot("s3", 3)]);
  // Shot 2 marked out took shot 3 with it: the first one changed.
  const out = point([
    shot("s1", 1),
    shot("s2", 2, { result: "out" }),
    shot("s3", 3, { status: "deleted" }),
  ]);
  expect(editedShotId(out, plain)).toBe("s2");
  // A volley's hit moves the landing before it: the selected one is the edit.
  const linked = point([
    shot("s1", 1),
    shot("s2", 2, { landingY: 1 }),
    shot("s3", 3, { contactY: 1 }),
  ]);
  expect(editedShotId(linked, plain, "s3")).toBe("s3");
  // A selected shot the edit left alone is not it; nor is any with the server.
  expect(editedShotId(out, plain, "s1")).toBe("s2");
  expect(editedShotId(plain, plain, "s1")).toBeNull();
  const served = point([shot("s1", 1, { hitter: "p2" })], "p2");
  expect(editedShotId(plain, served)).toBeNull();

  expect(shotToLandOn(out, plain, "s2")).toBe("s2");
  // An added shot taken back, or a delete brought back: the one before it.
  const added = point([shot("s1", 1), shot("new", 1.5), shot("s2", 2)]);
  expect(shotToLandOn(added, plain, editedShotId(added, plain))).toBe("s1");
  expect(shotToLandOn(plain, out, "s3")).toBe("s2");
  expect(shotToLandOn(plain, plain, null)).toBeNull();
});

test.describe("an undo pressed while a change is still saving", () => {
  const now = { allowed: true, failed: false, undoEmpty: false, redoable: 0 };

  test("runs once the save lands, in the order pressed", () => {
    expect(nextHistoryStep(["undo", "redo"], now)).toBe("undo");
    expect(nextHistoryStep(["redo"], { ...now, redoable: 1 })).toBe("redo");
  });

  test("is dropped when the change was refused, or nothing is left", () => {
    expect(nextHistoryStep([], now)).toBeNull();
    // The refused change is already put back: this would undo the one before.
    expect(nextHistoryStep(["undo"], { ...now, failed: true })).toBeNull();
    expect(nextHistoryStep(["undo"], { ...now, undoEmpty: true })).toBeNull();
    expect(nextHistoryStep(["redo"], now)).toBeNull();
    expect(nextHistoryStep(["undo"], { ...now, allowed: false })).toBeNull();
  });
});

test("the shots a placed hit turns leave no trail: Undo goes back to the hit's own point", () => {
  const source = readFileSync("src/components/admin/labels/label-console.tsx", {
    encoding: "utf8",
  });
  expect(source).toContain("if (!follows) noteEdit(pointOfShot(rows, shotId)");
  const turned = source.slice(source.indexOf("...turned.map((turn, i) =>"));
  expect(turned.slice(0, turned.indexOf("]);"))).toMatch(
    /\?\? all\[0\]\),\s+true,/,
  );
});

test.describe("an Undo drawn before the server answers (rowsAhead)", () => {
  const [a, b] = labelSessionFixture().points;
  const edited = { ...a, winner: "p2" as const };
  const now = [edited, b];

  test("the rows as they stood before the newest edit", () => {
    const before = [a, b];
    expect(rowsAhead([{ pointId: a.id, before }], now)).toBe(before);
    expect(changedRows(now, before)).toEqual([a]);
  });

  test("null where they are not known, and the server is waited for", () => {
    const before = [a, b];
    expect(rowsAhead([], now)).toBeNull();
    expect(rowsAhead([{ pointId: a.id }], now)).toBeNull();
    // Several edits made from the same rows: which one goes back is not known.
    const same = { pointId: a.id, before };
    expect(rowsAhead([same, same], now)).toBeNull();
    // Nothing would change, or an id was never answered.
    expect(rowsAhead([{ pointId: a.id, before: now }], now)).toBeNull();
    const pending = [{ ...a, id: "pending-point-1" }, b];
    expect(rowsAhead([{ pointId: a.id, before: pending }], now)).toBeNull();
  });

  test("the console draws it, and the answer takes its place whole", () => {
    const source = readFileSync(
      "src/components/admin/labels/label-console.tsx",
      "utf8",
    );
    expect(source).toContain("const ahead = drawAhead(editTrail, redoTrail);");
    expect(source).toContain("const ahead = drawAhead(redoTrail, editTrail);");
    expect(source).toContain("rowsAnswered(rows, ahead, answered)");
  });

  test("a refused Undo is put back, though another point was edited since", () => {
    const before = [a, b];
    expect(rowsAnswered(before, before, now)).toBe(now);
    const editedSince = { ...b, winner: "p1" as const };
    // Refused: what the server holds is what was on screen before the press.
    expect(rowsAnswered([a, editedSince], before, now)).toEqual([
      edited,
      editedSince,
    ]);
    // Granted: the server's row stands, and so does the edit made since.
    const server = { ...a, winner: null };
    expect(rowsAnswered([a, editedSince], before, [server, b])).toEqual([
      server,
      editedSince,
    ]);
    // A point drawn ahead that the server never brought back goes again.
    expect(rowsAnswered([a, editedSince], before, [b])).toEqual([editedSince]);
  });
});

test("an action's name can always be sent as a header", async () => {
  // "Can’t see" with a curly apostrophe threw in fetch, so it never saved.
  const sent = await withLabelOp("Can’t see – 1", async () => opHeaders());
  expect(sent?.["x-label-action"]).toBe("Can't see  1");
  expect(() => new Headers(sent)).not.toThrow();
  for (const file of ["admin/labels", "label"]) {
    const source = readFileSync(`src/app/${file}/actions.ts`, "utf8");
    for (const [call] of source.matchAll(/withLabelOp\([^)]*?=>/g)) {
      expect(call).toMatch(/^[\x00-\x7f]*$/);
    }
  }
});
