import { expect, test } from "@playwright/test";

import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";
import { toLabelPoints } from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import {
  addShotRows,
  callShotRows,
  checkPointRows,
  deleteShotRows,
  insertPointRows,
  splitRows,
} from "@/components/dashboard/matches/match-detail/film/clean/use-clean-session";
import { buildAppliedRows, pointInsertRow } from "@/lib/services/labels/apply";
import {
  isEmptyPlan,
  MATCH_CHANGED,
  planCleanSave,
  undoCleanSave,
  writeCleanSave,
} from "@/lib/services/labels/clean-save";
import type { AdminClient } from "@/lib/supabase/admin";
import { packRows, unpackRows } from "@/lib/services/labels/clean-save-wire";
import { applyLabelPointPatch } from "@/lib/services/labels/edit";
import type {
  LabelPoint,
  LabelStartScore,
} from "@/lib/services/labels/session";

import { pt } from "./fixtures/film-point";

/**
 * Saving a cleaning writes only what the cleaning changed: the stored rows
 * keep their ids and everything a label row never carried.
 */

type Row = Record<string, unknown>;
const MATCH = "m1";

function shot(
  id: string,
  n: number,
  isPlayer1: boolean,
  shotType: string,
  result: string,
  videoTime: number,
): MatchShot {
  return {
    id,
    shotNumber: n,
    isPlayer1,
    shotType,
    spinType: "Topspin",
    zone: null,
    result,
    videoTime,
    bounceVideoTime: null,
    contactX: isPlayer1 ? 1 : -1,
    contactY: isPlayer1 ? 0.5 : 23,
    landingX: isPlayer1 ? -2 : 2,
    landingY: isPlayer1 ? 20 : 4,
  };
}

/** Four points of one game: p1 serves and wins each with a forehand winner. */
function match(): MatchPoint[] {
  return [1, 2, 3, 4].map((n) =>
    pt({
      id: `p${n}`,
      pointNumber: n,
      videoTime: n * 100,
      serverIsPlayer1: true,
      wonByPlayer1: true,
      resultType: "Forehand Winner",
      shots: [
        shot(`p${n}s1`, 1, true, "First Serve", "In", n * 100),
        shot(`p${n}s2`, 2, false, "Backhand", "In", n * 100 + 2),
        shot(`p${n}s3`, 3, true, "Forehand", "In", n * 100 + 4),
      ],
    }),
  );
}

/** The match as stored: what a publish of these rows wrote, plus what a label row never carries. */
function stored(
  before: readonly LabelPoint[],
  adScoring = true,
  flags = ["winner_guessed"],
) {
  const built = buildAppliedRows({
    points: before,
    adScoring,
    bestOf: 3,
  });
  const points: Row[] = built.points.map((p) => ({
    id: p.labelPointId,
    ...pointInsertRow(MATCH, p),
    flags,
  }));
  const shots: Row[] = built.points.flatMap((p) =>
    p.shots.map((s, i) => ({
      id: p.shotIds[i],
      point_id: p.labelPointId,
      ...s,
      speed_mph: 88,
      bounce_video_time: 1.5,
    })),
  );
  return { points, shots };
}

function plan(edit: (rows: LabelPoint[]) => LabelPoint[]) {
  const before = toLabelPoints(match());
  let n = 0;
  return planCleanSave({
    matchId: MATCH,
    published: stored(before),
    before,
    after: edit(before),
    adScoring: true,
    bestOf: 3,
    start: null,
    newId: () => `new${(n += 1)}`,
  });
}
const rows = (r: LabelPoint[] | { error: string }) => {
  if ("error" in r) throw new Error(r.error);
  return r;
};

test("nothing edited, nothing written", () => {
  const p = plan((r) => r);
  expect(p.problems).toEqual([]);
  expect(isEmptyPlan(p)).toBe(true);
  expect(p.changed).toBe(0);
});

test("a checked point is flagged and loses its guess, and nothing else moves", () => {
  const p = plan((r) =>
    r.map((x) => (x.id === "p2" ? { ...x, checkedAt: "now" } : x)),
  );
  expect(p.updatePoints).toEqual([
    { id: "p2", patch: { flags: ["self_cleaned"] } },
  ]);
  expect(p.updateShots).toEqual([]);
  expect(p.changed).toBe(0);
  expect(p.cleaned).toBe(1);
  expect(p.moved).toBe(false);
});

/** The match with `p2` netted by p1 at the end, and no ending stored for it. */
function planUnended(
  edit: (rows: LabelPoint[]) => LabelPoint[],
  cleaned = false,
) {
  const source = match().map((p) =>
    p.id === "p2"
      ? {
          ...p,
          resultType: "",
          wonByPlayer1: false,
          cleaned,
          shots: p.shots!.map((s, i) =>
            i === 2 ? { ...s, result: "Net" } : s,
          ),
        }
      : p,
  );
  const before = toLabelPoints(source);
  const published = stored(before);
  const row = published.points.find((p) => p.id === "p2")!;
  row.result_type = null;
  row.flags = ["result_type_unknown", ...(cleaned ? ["self_cleaned"] : [])];
  return planCleanSave({
    matchId: MATCH,
    published,
    before,
    after: edit(before),
    adScoring: true,
    bestOf: 3,
    start: null,
    newId: () => "new",
  });
}

test("a check saves the ending the analysis never stored", () => {
  const p = planUnended((r) => rows(checkPointRows(r, "p2", "now")));
  expect(p.problems).toEqual([]);
  expect(p.updatePoints).toEqual([
    {
      id: "p2",
      patch: {
        result_type: "Forehand Unforced Error",
        flags: ["self_cleaned"],
      },
    },
  ]);
  // A statistic reads it, so the stats are rebuilt.
  expect(p.moved).toBe(true);
});

test("an ending said without a tick is saved as an edit", () => {
  const p = planUnended((r) =>
    r.map((x) =>
      x.id === "p2"
        ? applyLabelPointPatch(x, { ending: "error", ended_by: "p1" })
        : x,
    ),
  );
  expect(p.updatePoints).toEqual([
    {
      id: "p2",
      patch: { result_type: "Forehand Unforced Error", flags: ["self_edited"] },
    },
  ]);
});

test("a point with no ending, left alone, keeps its unknown mark", () => {
  expect(isEmptyPlan(planUnended((r) => r))).toBe(true);
});

test("a point checked before its ending was saved gets it with the next save", () => {
  const p = planUnended((r) => r, true);
  expect(p.updatePoints).toEqual([
    {
      id: "p2",
      patch: {
        result_type: "Forehand Unforced Error",
        flags: ["self_cleaned"],
      },
    },
  ]);
});

/** `p2` as one serve nothing came back from, stored as the analysis files it. */
function planAce(edit: (rows: LabelPoint[]) => LabelPoint[], cleaned = false) {
  const source = match().map((p) =>
    p.id === "p2"
      ? {
          ...p,
          resultType: "Service Winner",
          cleaned,
          shots: p.shots!.slice(0, 1),
        }
      : p,
  );
  const before = toLabelPoints(source);
  const published = stored(before, true, []);
  const row = published.points.find((p) => p.id === "p2")!;
  row.result_type = "Service Winner";
  if (cleaned) row.flags = ["self_cleaned"];
  return planCleanSave({
    matchId: MATCH,
    published,
    before,
    after: edit(before),
    adScoring: true,
    bestOf: 3,
    start: null,
    newId: () => "new",
  });
}

test("a checked ace is saved as one, not as the analysis's service winner", () => {
  const p = planAce((r) => rows(checkPointRows(r, "p2", "now")));
  expect(p.updatePoints).toEqual([
    { id: "p2", patch: { result_type: "Ace", flags: ["self_cleaned"] } },
  ]);
  expect(p.moved).toBe(true);
});

test("an ace checked before that was saved gets it with the next save", () => {
  expect(planAce((r) => r, true).updatePoints).toEqual([
    { id: "p2", patch: { result_type: "Ace" } },
  ]);
});

test("a serve nobody checked stays a service winner: a return may be missing", () => {
  expect(isEmptyPlan(planAce((r) => r))).toBe(true);
});

test("a point unticked after an earlier save is no longer checked", () => {
  const before = toLabelPoints(match()).map((x) =>
    x.id === "p2" || x.id === "p3" ? { ...x, checkedAt: "earlier" } : x,
  );
  const published = stored(before);
  published.points[1].flags = ["self_cleaned"];
  published.points[2].flags = ["self_cleaned", "self_edited"];
  const p = planCleanSave({
    matchId: MATCH,
    published,
    before,
    after: before.map((x) =>
      x.id === "p2" || x.id === "p3" ? { ...x, checkedAt: null } : x,
    ),
    adScoring: true,
    bestOf: 3,
    start: null,
    newId: () => "n",
  });
  expect(p.problems).toEqual([]);
  // The edit an earlier save made is still an edit: only the check goes.
  expect(p.updatePoints).toEqual([
    { id: "p2", patch: { flags: [] } },
    { id: "p3", patch: { flags: ["self_edited"] } },
  ]);
  expect(p.cleaned).toBe(0);
  expect(p.moved).toBe(false);
});

test("a checked point that has a score loses its unread-score mark with its guess", () => {
  const before = toLabelPoints(match());
  const published = stored(before);
  published.points[0].flags = ["score_frozen", "winner_guessed"];
  const p = planCleanSave({
    matchId: MATCH,
    published,
    before,
    after: before.map((x) => (x.id === "p1" ? { ...x, checkedAt: "now" } : x)),
    adScoring: true,
    bestOf: 3,
    start: null,
    newId: () => "n",
  });
  // It has a score, so the mark goes with the guess.
  expect(p.updatePoints).toEqual([
    { id: "p1", patch: { flags: ["self_cleaned"] } },
  ]);
});

test("a cleaned point the analysis read no score for takes the counted one", () => {
  const before = toLabelPoints(match());
  const published = stored(before);
  // Points 1 and 2 were played before the score stream began.
  for (const p of published.points.slice(0, 2)) {
    p.point_score = null;
    p.game_score = null;
    p.flags = ["score_frozen"];
  }
  const p = planCleanSave({
    matchId: MATCH,
    published,
    before,
    // Point 1 is checked; point 2 is left alone.
    after: before.map((x) => (x.id === "p1" ? { ...x, checkedAt: "now" } : x)),
    adScoring: true,
    bestOf: 3,
    start: null,
    newId: () => "n",
  });
  expect(p.updatePoints).toEqual([
    {
      id: "p1",
      patch: { point_score: "0-0", game_score: "0-0", flags: ["self_cleaned"] },
    },
  ]);
  // A score is something a statistic reads, so the stats are rebuilt.
  expect(p.moved).toBe(true);
});

test("a ball called out changes its own point, and the score after it", () => {
  // p2's last ball, p1's forehand, is out: p2 wins the point.
  const p = plan((r) => callShotRows(r, "p2s3", { result: "out" }));
  expect(p.problems).toEqual([]);
  expect(p.insertPoints).toEqual([]);
  expect(p.deletePoints).toEqual([]);
  expect(p.updateShots).toEqual([{ id: "p2s3", patch: { result: "Out" } }]);
  const p2 = p.updatePoints.find((u) => u.id === "p2")!;
  expect(p2.patch).toMatchObject({
    won_by_player1: false,
    result_type: "Forehand Unforced Error",
    flags: ["self_edited"],
  });
  // Never a column the cleaning did not move.
  expect(p2.patch).not.toHaveProperty("video_time");
  expect(p2.patch).not.toHaveProperty("server_is_player1");
  // The points after it start from a different score; the one before does not.
  expect(p.updatePoints.find((u) => u.id === "p1")).toBeUndefined();
  const p3 = p.updatePoints.find((u) => u.id === "p3")!.patch;
  expect(p3).toHaveProperty("point_score");
  // Its score moved; it was not edited, so it is not flagged.
  expect(p3).not.toHaveProperty("flags");
  expect(p.changed).toBe(1);
  expect(p.moved).toBe(true);
  // No shot write carries speed or bounce time.
  for (const u of p.updateShots) {
    expect(u.patch).not.toHaveProperty("speed_mph");
    expect(u.patch).not.toHaveProperty("bounce_video_time");
  }
});

test("a deleted shot is deleted, by id", () => {
  const p = plan((r) => deleteShotRows(r, "p1s3"));
  expect(p.deleteShots).toEqual(["p1s3"]);
  expect(p.deletePoints).toEqual([]);
  expect(p.updatePoints.find((u) => u.id === "p1")!.patch).toMatchObject({
    flags: ["self_edited"],
  });
});

test("an added shot is inserted on its point", () => {
  const p = plan((r) => {
    const added = rows(addShotRows(r, "p1", "p1s3", "x1"));
    return added.map((pt) =>
      pt.id !== "p1"
        ? pt
        : {
            ...pt,
            shots: pt.shots.map((s) =>
              s.id === "x1"
                ? { ...s, stroke: "backhand" as const, result: "in" as const }
                : s,
            ),
          },
    );
  });
  expect(p.problems).toEqual([]);
  expect(p.insertShots).toHaveLength(1);
  expect(p.insertShots[0]).toMatchObject({
    id: "new1",
    point_id: "p1",
    shot_type: "Backhand",
    speed_mph: null,
  });
});

test("a split keeps the first half's id and moves the second half's shots", () => {
  const p = plan((r) => rows(splitRows(r, "p2", "p2s3", "half")));
  expect(p.problems).toEqual([]);
  expect(p.insertPoints).toHaveLength(1);
  const made = p.insertPoints[0];
  expect(made).toMatchObject({
    match_id: MATCH,
    point_number: 3,
    flags: ["self_edited"],
    derived: true,
  });
  // The shot went with it: moved, not deleted and made again.
  expect(p.deleteShots).toEqual([]);
  expect(p.updateShots.find((u) => u.id === "p2s3")!.patch).toMatchObject({
    point_id: made.id,
    shot_number: 1,
  });
  // Every point after it is one later in the match.
  expect(p.updatePoints.find((u) => u.id === "p3")!.patch).toMatchObject({
    point_number: 4,
  });
  expect(p.updatePoints.find((u) => u.id === "p4")!.patch).toMatchObject({
    point_number: 5,
  });
});

test("not a point removes it, and the points after move up", () => {
  const p = plan((r) =>
    r.map((x) =>
      x.id === "p2" ? applyLabelPointPatch(x, { ending: "not_a_point" }) : x,
    ),
  );
  expect(p.problems).toEqual([]);
  expect(p.deletePoints).toEqual(["p2"]);
  expect(p.updatePoints.find((u) => u.id === "p2")).toBeUndefined();
  // Nothing left was edited, so the first point says the match was cleaned.
  expect(p.updatePoints.find((u) => u.id === "p1")!.patch.flags).toEqual([
    "self_edited",
  ]);
  expect(p.updatePoints.find((u) => u.id === "p3")!.patch).toMatchObject({
    point_number: 2,
  });
});

test("a point left without a winner refuses the save, it is never deleted", () => {
  const p = plan((r) =>
    r.map((x) => (x.id === "p3" ? { ...x, winner: null } : x)),
  );
  expect(p.deletePoints).toEqual([]);
  // Named by where the list shows it, never by a number it does not print.
  expect(p.problems[0]).toMatch(
    /^The point at \S+ in Set \d+, Game \d+ isn't saved\. Choose how it ended\./,
  );
  expect(p.problems[0]).not.toMatch(/Point \d/);
  expect(p.problemPointIds).toEqual(["p3"]);
});

test("an added point is saved once it has a winner, and refuses the save before", () => {
  const unfinished = plan((r) =>
    rows(insertPointRows(r, "p2", "after", "made", "made-serve")),
  );
  expect(unfinished.problems[0]).toContain("Choose how it ended");
  // Its serve called in and unreturned: an ace, the server's point.
  const done = plan((r) => {
    const added = rows(insertPointRows(r, "p2", "after", "made", "made-serve"));
    return callShotRows(added, "made-serve", {
      result: "in",
      result_called: true,
    }).map((p) => (p.id === "made" ? { ...p, checkedAt: "now" } : p));
  });
  expect(done.problems).toEqual([]);
  expect(done.insertPoints).toHaveLength(1);
  expect(done.insertPoints[0]).toMatchObject({
    point_number: 3,
    won_by_player1: true,
    flags: ["self_edited", "self_cleaned"],
  });
  expect(done.insertShots).toHaveLength(1);
  expect(done.insertShots[0]).toMatchObject({
    point_id: done.insertPoints[0].id,
    shot_type: "First Serve",
  });
});

test("a stored point called a let is flagged as one, so nothing counts it", () => {
  const before = toLabelPoints(match());
  const published = stored(before);
  const plan = (points = published.points) =>
    planCleanSave({
      matchId: MATCH,
      published: { ...published, points },
      before,
      after: before.map((x) =>
        x.id === "p1" ? applyLabelPointPatch(x, { ending: "let_replayed" }) : x,
      ),
      adScoring: true,
      bestOf: 3,
      start: null,
      newId: () => "n",
    });
  const first = plan().updatePoints.find((u) => u.id === "p1")!.patch;
  expect(first).toMatchObject({ result_type: "Let" });
  expect(first.flags).toContain("let_replayed");
  expect(plan().moved).toBe(true);

  // Saved before the flag was written: opened as a let, healed by a save.
  const opened = toLabelPoints(
    match().map((p) => (p.id === "p1" ? { ...p, resultType: "Let" } : p)),
  );
  expect(opened.find((p) => p.id === "p1")!.ending).toBe("let_replayed");
  const healed = planCleanSave({
    matchId: MATCH,
    published: stored(opened),
    before: opened,
    after: opened,
    adScoring: true,
    bestOf: 3,
    start: null,
    newId: () => "n",
  });
  expect(healed.updatePoints).toEqual([
    { id: "p1", patch: { flags: ["winner_guessed", "let_replayed"] } },
  ]);
  expect(healed.moved).toBe(true);
});

test("a stored point the cleaning never held keeps its place", () => {
  const before = toLabelPoints(match());
  const published = stored(before);
  // A replayed let between points 2 and 3, which the room never listed.
  published.points.splice(2, 0, {
    id: "let",
    match_id: MATCH,
    point_number: 3,
    flags: ["let_replayed"],
  });
  published.points.forEach((p, i) => (p.point_number = i + 1));
  const p = planCleanSave({
    matchId: MATCH,
    published,
    before,
    after: before.map((x) =>
      x.id === "p1" ? applyLabelPointPatch(x, { ending: "not_a_point" }) : x,
    ),
    adScoring: true,
    bestOf: 3,
    start: null,
    newId: () => "n",
  });
  expect(p.deletePoints).toEqual(["p1"]);
  const number = (id: string) =>
    p.updatePoints.find((u) => u.id === id)?.patch.point_number;
  expect([number("p2"), number("let"), number("p3"), number("p4")]).toEqual([
    1, 2, 3, 4,
  ]);
});

test("a moved game renumbers the whole match, whatever the stored numbers were", () => {
  // Two games of two points; the analysis stored the second as game 5.
  const points = match().map((p, i) => ({
    ...p,
    gameNumber: i < 2 ? 1 : 2,
    serverIsPlayer1: i < 2,
  }));
  const before = toLabelPoints(points);
  const published = stored(before);
  for (const p of published.points.slice(2)) p.game_number = 5;
  const after = rows(splitRows(before, "p1", "p1s3", "half"));
  const p = planCleanSave({
    matchId: MATCH,
    published,
    before,
    after,
    adScoring: true,
    bestOf: 3,
    start: null,
    newId: () => "n",
  });
  expect(p.updatePoints.find((u) => u.id === "p3")!.patch.game_number).toBe(2);
  expect(p.updatePoints.find((u) => u.id === "p4")!.patch.game_number).toBe(2);
});

test("rows survive the trip to the server", () => {
  const before = toLabelPoints(match());
  const edited = callShotRows(before, "p2s3", { result: "out" });
  const packed = packRows(edited);
  expect(packed[0].shots[0]).not.toHaveProperty("seed");
  expect(packed[1].shots[2]).toHaveProperty("seed");
  expect(unpackRows(JSON.parse(JSON.stringify(packed)))).toEqual(edited);
});

/** A database that answers everything and notes what it was asked to do. */
function fakeDb(
  tables: Record<string, unknown[]> = {},
  backup: unknown = null,
  /** What `save_match_check` fails with, when it does. */
  refusal: string | null = null,
  /** What it answers when it does not fail. */
  outcome: "saved" | "changed" = "saved",
  /** Rows a table refuses to take back, by its error. */
  refuseRow: (table: string, row: Row) => boolean = () => false,
) {
  const calls: { name: string; args: Record<string, unknown> }[] = [];
  const removed: string[] = [];
  const builder = (table: string) => {
    const answer = {
      data:
        tables[table] ?? (table === "processing_jobs" ? [{ id: "job" }] : []),
      error: null,
    };
    const chain: Record<string, unknown> = {
      then: (ok: (value: typeof answer) => unknown) => ok(answer),
    };
    for (const op of ["select", "eq", "in", "order", "limit", "range"]) {
      chain[op] = () => chain;
    }
    chain.maybeSingle = async () => ({
      data: tables[table]?.[0] ?? null,
      error: null,
    });
    chain.upsert = async (rows: Row[]) => {
      if (rows.some((row) => refuseRow(table, row))) {
        return { error: { message: "foreign key" } };
      }
      calls.push({ name: `upsert ${table}`, args: { rows } });
      return { error: null };
    };
    chain.update = (args: Record<string, unknown>) => {
      calls.push({ name: `update ${table}`, args });
      return chain;
    };
    return chain;
  };
  const db = {
    from: builder,
    rpc: async (name: string, args: Record<string, unknown>) => {
      calls.push({ name, args });
      if (name !== "save_match_check") return { data: true, error: null };
      return refusal
        ? { data: null, error: { message: refusal } }
        : { data: { outcome }, error: null };
    },
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        download: async () =>
          backup
            ? {
                data: { text: async () => JSON.stringify(backup) },
                error: null,
              }
            : { data: null, error: { message: "gone" } },
        remove: async (keys: string[]) => {
          removed.push(...keys);
          return { error: null };
        },
      }),
    },
  };
  return { db: db as unknown as AdminClient, calls, removed };
}
const named = (calls: { name: string }[]) => calls.map((c) => c.name);
const READ = { version: 7, format: null };
/** The one write a save or an undo sends. */
const sent = (calls: { name: string; args: Row }[]) =>
  calls.find((c) => c.name === "save_match_check")!.args.p_save as Row;

test("a save is one transaction, however many rows changed", async () => {
  const before = toLabelPoints(match());
  const published = stored(before);
  // The first point lost: every later point's score moves.
  const made = planCleanSave({
    matchId: MATCH,
    published,
    before,
    after: callShotRows(before, "p1s3", { result: "out" }),
    adScoring: true,
    bestOf: 3,
    start: null,
    newId: () => "n",
  });
  expect(made.updatePoints.length).toBeGreaterThan(1);
  const { db, calls } = fakeDb();
  const result = await writeCleanSave({
    db,
    matchId: MATCH,
    plan: made,
    published: { ...published, bookmarks: [] },
    read: READ,
  });
  expect(result).toMatchObject({
    ok: true,
    statsRebuilt: true,
    summaryDue: true,
  });
  const writes = calls.filter((c) => c.name === "save_match_check");
  expect(writes).toHaveLength(1);
  expect(writes[0].args.p_match_id).toBe(MATCH);
  const args = sent(calls);
  // What the write checks the match still is.
  expect(args).toMatchObject({ version: 7, format_read: null });
  expect(args).not.toHaveProperty("format");
  // Whole rows, so the one statement can set every column it names.
  const points = args.points as Record<string, unknown>[];
  expect(points).toHaveLength(made.updatePoints.length);
  expect(points[0]).toHaveProperty("match_id", MATCH);
  expect(points[0]).toHaveProperty("video_time");
  expect((args.shots as Record<string, unknown>[])[0]).toMatchObject({
    id: "p1s3",
    result: "Out",
    speed_mph: 88,
  });
  expect(named(calls)).toContain("calculate_match_stats");
});

test("a save of checks alone rebuilds nothing and asks for no summary", async () => {
  const before = toLabelPoints(match());
  const published = stored(before);
  const made = planCleanSave({
    matchId: MATCH,
    published,
    before,
    after: before.map((x) => ({ ...x, checkedAt: "now" })),
    adScoring: true,
    bestOf: 3,
    start: null,
    newId: () => "n",
  });
  const { db, calls } = fakeDb();
  const result = await writeCleanSave({
    db,
    matchId: MATCH,
    plan: made,
    published: { ...published, bookmarks: [] },
    read: READ,
  });
  expect(result).toMatchObject({ ok: true, summaryDue: false });
  expect(named(calls)).toContain("save_match_check");
  expect(named(calls)).not.toContain("calculate_match_stats");
});

test("undo puts the last backup back and removes what the save made", async () => {
  const before = toLabelPoints(match());
  const original = stored(before);
  const key = `label-backups/${MATCH}/none/2026-12-18T00-00-00-000Z.json`;
  // As saved: point 1 edited, and a point and a shot the save made.
  const points = [
    ...original.points.map((p, i) =>
      i === 0 ? { ...p, flags: ["self_edited"], won_by_player1: false } : p,
    ),
    { id: "made", match_id: MATCH, point_number: 5, flags: ["self_edited"] },
  ];
  const shots = [...original.shots, { id: "made-shot", point_id: "made" }];
  const { db, calls, removed } = fakeDb(
    {
      processing_jobs: [{ id: "job", label_backup_keys: [key] }],
      points,
      shots,
    },
    {
      kind: "label-apply-backup",
      version: 1,
      matchId: MATCH,
      sessionId: null,
      points: original.points,
      shots: original.shots,
      bookmarks: [],
      matchStats: [],
    },
  );
  const result = await undoCleanSave({ db, matchId: MATCH });
  expect(result).toEqual({ ok: true, summaryDue: true });
  const args = sent(calls);
  expect(args.points).toEqual(original.points);
  expect(args.shots).toEqual(original.shots);
  expect(args.delete_points).toEqual(["made"]);
  expect(args.delete_shots).toEqual(["made-shot"]);
  // The backup is spent: the next undo reaches the save before it.
  expect(removed).toEqual([key]);
});

test("undo refuses a match that no longer reads as cleaned", async () => {
  const before = toLabelPoints(match());
  const original = stored(before);
  const key = `label-backups/${MATCH}/none/2026-12-18T00-00-00-000Z.json`;
  const { db, calls } = fakeDb(
    {
      processing_jobs: [{ id: "job", label_backup_keys: [key] }],
      points: original.points,
      shots: original.shots,
    },
    { kind: "label-apply-backup", matchId: MATCH, points: [], shots: [] },
  );
  const result = await undoCleanSave({ db, matchId: MATCH });
  expect(result.ok).toBe(false);
  expect(named(calls)).not.toContain("save_match_check");
});

/** Eight points of one game, to 40–40 and on: ad, filed as no-ad. */
function deuceGame() {
  const winners = [true, true, true, false, false, false, true, false];
  return winners.map((won, i) =>
    pt({
      id: `d${i + 1}`,
      pointNumber: i + 1,
      videoTime: i * 10,
      serverIsPlayer1: true,
      wonByPlayer1: won,
      resultType: "Ace",
      shots: [],
    }),
  );
}
function filedNoAd() {
  const before = toLabelPoints(deuceGame());
  const published = stored(before, false, []);
  const base = {
    matchId: MATCH,
    published,
    before,
    after: before,
    bestOf: 3,
    start: null,
    newId: () => "n",
  };
  return { points: published.points, base };
}
const NO_AD = { best_of: 3, ad_scoring: false };
const AD = { best_of: 3, ad_scoring: true, scoring_corrected: true };

test("ad instead of no-ad, and nothing else: the points past 40–40 are counted again", () => {
  const { base } = filedNoAd();
  const p = planCleanSave({ ...base, adScoring: true, adScoringBefore: false });
  expect(p.problems).toEqual([]);
  expect(p.moved).toBe(true);
  const last = p.updatePoints.find((u) => u.id === "d8")!;
  expect(last.patch.point_score).toMatch(/ad/i);
  // The score a point was played at is not an edit to the point.
  expect(p.changed).toBe(0);
  expect(p.updatePoints.map((u) => u.id)).not.toContain("d1");
  // Told only the new scoring, the plan would find nothing to write.
  expect(isEmptyPlan(planCleanSave({ ...base, adScoring: true }))).toBe(true);
});

test("a change of scoring and a check that fills an ending are saved together", () => {
  const { base } = filedNoAd();
  const published = structuredClone(base.published);
  published.points.find((p) => p.id === "d8")!.result_type = null;
  const before = base.before.map((p) =>
    p.id === "d8" ? { ...p, ending: null } : p,
  );
  const after = before.map((p) =>
    p.id === "d8" ? { ...p, ending: "ace" as const, checkedAt: "now" } : p,
  );
  const p = planCleanSave({
    ...base,
    published,
    before,
    after,
    adScoring: true,
    adScoringBefore: false,
  });
  expect(p.problems).toEqual([]);
  const { patch } = p.updatePoints.find((u) => u.id === "d8")!;
  expect(patch.result_type).toBe("Ace");
  expect(patch.point_score).toMatch(/ad/i);
  expect(patch.flags).toEqual(["self_cleaned", "self_edited"]);
});

test("the scoring is written in the points' own transaction", async () => {
  const { points, base } = filedNoAd();
  const save = (db: AdminClient) =>
    writeCleanSave({
      db,
      matchId: MATCH,
      plan: planCleanSave({ ...base, adScoring: true, adScoringBefore: false }),
      published: { points, shots: [], bookmarks: [] },
      read: { version: 7, format: NO_AD },
      format: AD,
    });
  const good = fakeDb();
  expect((await save(good.db)).ok).toBe(true);
  expect(sent(good.calls)).toMatchObject({ format_read: NO_AD, format: AD });
  // Nothing on the match is written beside it, the entered score least of all.
  expect(named(good.calls)).not.toContain("update matches");
  expect(sent(good.calls)).not.toHaveProperty("score");

  const bad = fakeDb({}, null, "timed out");
  const refused = await save(bad.db);
  expect(refused.ok).toBe(false);
  // There is nothing to put back, and the backup of no save is gone.
  expect(named(bad.calls)).not.toContain("update matches");
  expect(bad.removed).toHaveLength(1);
});

test("a save of a match that moved since it was read writes nothing and says so", async () => {
  const { points, base } = filedNoAd();
  const { db, calls, removed } = fakeDb({}, null, null, "changed");
  const result = await writeCleanSave({
    db,
    matchId: MATCH,
    plan: planCleanSave({ ...base, adScoring: true, adScoringBefore: false }),
    published: { points, shots: [], bookmarks: [] },
    read: { version: 7, format: NO_AD },
    format: AD,
  });
  expect(result).toEqual({ ok: false, error: MATCH_CHANGED });
  expect(removed).toHaveLength(1);
  expect(named(calls)).not.toContain("calculate_match_stats");
});

test("a save backs up the notes and tags on its points; undo returns a removed point's, dates and all", async () => {
  const before = toLabelPoints(match());
  const original = stored(before);
  const key = `label-backups/${MATCH}/none/2026-12-23T00-00-00-000Z.json`;
  const note = (id: string, point_id: string) => ({
    id,
    point_id,
    author_id: "u1",
    body: "split-step earlier",
    created_at: "2026-11-02T10:00:00+00:00",
    edited_at: "2026-11-03T10:00:00+00:00",
  });
  const tag = (tag_id: string, point_id: string) => ({ tag_id, point_id });
  // The save removed the last point; the others still stand, edited.
  const now = original.points
    .slice(0, 3)
    .map((p) => ({ ...p, flags: ["self_edited"] }));
  const { db, calls } = fakeDb(
    {
      processing_jobs: [{ id: "job", label_backup_keys: [key] }],
      points: now,
      match_points_versions: [{ version: 9 }],
    },
    {
      kind: "label-apply-backup",
      version: 1,
      matchId: MATCH,
      sessionId: null,
      points: original.points,
      shots: original.shots,
      bookmarks: [],
      matchStats: [],
      notes: [note("n1", "p1"), note("n4", "p4")],
      tagLinks: [tag("kept", "p4"), tag("deleted", "p4"), tag("kept", "p2")],
    },
    null,
    "saved",
    // One of the two tags was deleted from the workspace since.
    (table, row) => table === "point_tag_links" && row.tag_id === "deleted",
  );
  expect((await undoCleanSave({ db, matchId: MATCH })).ok).toBe(true);
  expect(sent(calls).version).toBe(9);
  const put = (table: string) =>
    calls
      .filter((c) => c.name === `upsert ${table}`)
      .flatMap((c) => c.args.rows as Row[]);
  // A note somebody took off a point that was there all along stays off.
  expect(put("point_notes")).toEqual([note("n4", "p4")]);
  expect(put("point_tag_links")).toEqual([tag("kept", "p4")]);
});

test("a save that only said a game is right can be undone", async () => {
  const before = toLabelPoints(match());
  const original = stored(before);
  const key = `label-backups/${MATCH}/none/2026-12-23T00-00-00-000Z.json`;
  const { db } = fakeDb(
    {
      processing_jobs: [{ id: "job", label_backup_keys: [key] }],
      points: original.points.map((p, i) =>
        i === 0 ? { ...p, flags: ["game_settled"] } : p,
      ),
      match_points_versions: [{ version: 9 }],
    },
    {
      kind: "label-apply-backup",
      version: 1,
      matchId: MATCH,
      sessionId: null,
      points: original.points,
      shots: original.shots,
      bookmarks: [],
      matchStats: [],
    },
    null,
    "saved",
  );
  expect((await undoCleanSave({ db, matchId: MATCH })).ok).toBe(true);
});

test("an undo of a match that moved meanwhile keeps its backup", async () => {
  const { points } = filedNoAd();
  const { db, removed } = scoringSaved(points, points, "changed");
  expect((await undoCleanSave({ db, matchId: MATCH })).ok).toBe(false);
  expect(removed).toEqual([]);
});

/** A match whose one save changed the scoring, its points as `now`. */
function scoringSaved(
  points: Row[],
  now: Row[],
  outcome: "saved" | "changed" = "saved",
) {
  const key = `label-backups/${MATCH}/none/2026-12-22T00-00-00-000Z.json`;
  return fakeDb(
    {
      processing_jobs: [{ id: "job", label_backup_keys: [key] }],
      points: now,
      shots: [],
      matches: [{ format: AD }],
    },
    {
      kind: "label-apply-backup",
      version: 1,
      matchId: MATCH,
      sessionId: null,
      points,
      shots: [],
      bookmarks: [],
      matchStats: [],
      format: NO_AD,
    },
    null,
    outcome,
  );
}

test("undo puts the scoring back with the points", async () => {
  const { points } = filedNoAd();
  const { db, calls } = scoringSaved(points, points);
  // No point reads as cleaned: the save changed the scoring alone.
  expect((await undoCleanSave({ db, matchId: MATCH })).ok).toBe(true);
  expect(sent(calls)).toMatchObject({ format_read: AD, format: NO_AD });
});

test("undo never puts a scoring change's points over ones rebuilt since", async () => {
  const { points } = filedNoAd();
  const rebuilt = points.map((p) => ({ ...p, id: `new-${p.id}` }));
  const { db, calls } = scoringSaved(points, rebuilt);
  expect((await undoCleanSave({ db, matchId: MATCH })).ok).toBe(false);
  expect(named(calls)).not.toContain("save_match_check");
});

/**
 * Game 1 stops at 30–40 with the receiver winning its last point, then a
 * second game: the games before game 2 are 0–1 by the last point.
 */
function shortGame() {
  const won = [true, true, false, false, false, true, true];
  const before = toLabelPoints(
    won.map((wonByPlayer1, i) =>
      pt({
        id: `s${i + 1}`,
        pointNumber: i + 1,
        videoTime: (i + 1) * 100,
        gameNumber: i < 5 ? 1 : 2,
        serverIsPlayer1: i < 5,
        wonByPlayer1,
        resultType: "Winner",
        shots: [],
      }),
    ),
  );
  const published = stored(before);
  return { before, published };
}

test("a save replaces the games an earlier check counted wrong", () => {
  const { before, published } = shortGame();
  const second = published.points.filter((p) => p.game_number === 2);
  const right = second[0].game_score;
  expect(right).toBe("1-0"); // the server of game 2 is player 2
  // As an earlier save left it, when game 1 was nobody's.
  for (const p of second) p.game_score = "0-0";
  const save = (corrected: string, start: LabelStartScore | null = null) =>
    planCleanSave({
      matchId: MATCH,
      published,
      before,
      after: before.map((x) =>
        x.id === corrected ? { ...x, winner: "p2" as const } : x,
      ),
      adScoring: true,
      bestOf: 3,
      start,
      newId: () => "n",
    });
  const scoreOf = (p: ReturnType<typeof save>, id: string) =>
    p.updatePoints.find((u) => u.id === id)?.patch.game_score;
  // Never checked before: the stored score is the analysis's own, and stands.
  expect(scoreOf(save("s7"), "s6")).toBeUndefined();
  // Only ticked before: that save wrote no score.
  published.points[0].flags = ["self_cleaned"];
  expect(scoreOf(save("s7"), "s6")).toBeUndefined();
  // Edited before: it is that check's count, and is counted again.
  published.points[0].flags = ["self_edited"];
  expect(scoreOf(save("s7"), "s6")).toBe(right);
  // A film that begins at 3–2 is never counted again from nothing...
  for (const p of published.points) p.game_score = "3-2";
  expect(scoreOf(save("s7"), "s6")).toBeUndefined();
  // ...only from where somebody said it starts.
  const from: LabelStartScore = {
    sets: [0, 0],
    games: [3, 2],
    points: [0, 0],
    server: "p1",
  };
  expect(scoreOf(save("s7", from), "s6")).toBe("3-3");
});

test("a guess its last ball's call settles is no longer saved as one", () => {
  const p = plan((r) =>
    r.map((x) => {
      const last = x.shots.at(-1)!;
      return x.id === "p1"
        ? {
            ...x,
            shots: x.shots.map((s) =>
              s === last ? { ...s, resultCalled: true } : s,
            ),
          }
        : x;
    }),
  );
  expect(p.updatePoints).toEqual([
    { id: "p1", patch: { flags: ["self_edited"] } },
  ]);
});
