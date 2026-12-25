import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import {
  backupObjectKey,
  labelFold,
  planApply,
  publishPlanned,
  restoreVerificationStamp,
  recompute,
  restoredErrorsJudgedAt,
  restoreErrorsJudged,
  restoreRows,
  type ApplyContext,
  type LabelApplyBackup,
} from "@/lib/services/labels/apply-session";
import { buildAppliedRows, expectedStats } from "@/lib/services/labels/apply";
import { writeLabelSessionComplete } from "@/lib/services/labels/session-status-session";
import type { AdminClient } from "@/lib/supabase/admin";
import type { LabelPoint } from "@/lib/services/labels/session";
import {
  FIXTURE_POINT_IDS,
  labelSessionFixture,
} from "./fixtures/label-session";

/** "Mark complete" publishes; these are the refusals that come before any write. */

/** A client that fails the test on any use: refusals touch nothing. */
const UNTOUCHED = new Proxy(
  {},
  {
    get() {
      throw new Error("the database was touched before a refusal");
    },
  },
) as Parameters<typeof publishPlanned>[0]["db"];

const CONTEXT = {
  session: { id: "s1", matchId: "m1", jobId: "j1" },
  beside: { vendor: [], startTimeSeconds: 0, bestOf: 3 },
} as unknown as ApplyContext;

function plan(
  fields: Partial<{
    problems: string[];
    points: number;
    /** How many of `points` are replayed lets (`let_replayed`). */
    lets: number;
    mismatch: boolean;
  }>,
): ReturnType<typeof planApply> {
  return {
    built: {
      problems: fields.problems ?? [],
      warnings: [],
      letsKept: 0,
      droppedBeforeServe: 0,
      points: Array.from({ length: fields.points ?? 1 }, (_, i) => ({
        point_number: i + 1,
        flags: i < (fields.lets ?? 0) ? ["hand_labelled", "let_replayed"] : [],
        shots: [],
      })),
    },
    sets: [],
    entered: null,
    mismatch: fields.mismatch
      ? { setNumber: 1, labelled: "4–5", entered: "3–6", reasons: [] }
      : null,
    stats: {},
  } as unknown as ReturnType<typeof planApply>;
}

test("a score mismatch not accepted, or no points: refused, nothing touched", async () => {
  const refuse = async (p: ReturnType<typeof planApply>, acceptScore = false) =>
    publishPlanned({ db: UNTOUCHED, context: CONTEXT, plan: p, acceptScore });

  const mismatch = await refuse(plan({ mismatch: true }));
  expect(mismatch).toEqual({
    ok: false,
    error:
      "Not published: Set 1: labelled 4–5, entered 3–6. Fix the set, mark the video as ending early, or correct the match record.",
  });

  expect(await refuse(plan({ points: 0 }))).toEqual({
    ok: false,
    error: "Not published: there are no points to write.",
  });
  // Replayed lets alone are no points either.
  expect(await refuse(plan({ points: 2, lets: 2 }))).toEqual({
    ok: false,
    error: "Not published: there are no points to write.",
  });
});

test("a build problem no longer refuses: the publish goes on past it", async () => {
  // With no job the publish stops at the backup — after the problems, which
  // it reaches and passes; a problem used to stop it first.
  const jobless = {
    ...CONTEXT,
    session: { ...CONTEXT.session, jobId: null },
  } as ApplyContext;
  const result = await publishPlanned({
    db: UNTOUCHED,
    context: jobless,
    plan: plan({ problems: ["Point 4 has no winner"] }),
    acceptScore: true,
  });
  expect(result).toEqual({
    ok: false,
    error:
      "Not published: the match's video job is gone, so the backup would have nowhere to be recorded.",
  });
});

test("a session whose job is gone is refused before anything is stored", async () => {
  const jobless = {
    ...CONTEXT,
    session: { ...CONTEXT.session, jobId: null },
  } as ApplyContext;
  const result = await publishPlanned({
    db: UNTOUCHED,
    context: jobless,
    plan: plan({}),
    acceptScore: false,
  });
  expect(result).toEqual({
    ok: false,
    error:
      "Not published: the match's video job is gone, so the backup would have nowhere to be recorded.",
  });
});

test("backups are keyed match first, so the match purge accepts them as its own", () => {
  const backup = {
    createdAt: "2026-10-10T19:00:00.000Z",
    sessionId: "s1",
    matchId: "m1",
  } as LabelApplyBackup;
  expect(backupObjectKey(backup)).toBe(
    "label-backups/m1/s1/2026-10-10T19-00-00-000Z.json",
  );
  expect(backupObjectKey(backup).startsWith("label-backups/m1/")).toBe(true);
});

// ── The judged marker ────────────────────────────────────────────────────────

/**
 * The fixture session with its one error (point 1, Lee's forehand out)
 * marked `kind`, or left unmarked with null. Point 4 settles no ending and is
 * left out of the publish; point 3 is deleted.
 */
function sessionContext(kind: LabelPoint["errorKind"]): ApplyContext {
  const session = labelSessionFixture();
  session.points = session.points.map((p) =>
    p.id === FIXTURE_POINT_IDS.P1 ? { ...p, errorKind: kind } : p,
  );
  return {
    session,
    beside: { vendor: [], startTimeSeconds: 0, bestOf: 3 },
  } as unknown as ApplyContext;
}

test("planApply: errorsJudged is T12's gate, and the error's result_type carries the mark", () => {
  const forced = planApply(sessionContext("forced"));
  expect(forced.errorsJudged).toBe(true);
  const one = forced.built.points.find((p) => p.pointIndex === 0)!;
  expect(one.result_type).toBe("Forehand Forced Error");
  expect(one.errorKind).toBe("forced");
  // The preview counts it apart, as calculate_match_stats will.
  expect(forced.stats.p1.forcedErrors).toBe(1);
  expect(forced.stats.p1.unforcedErrors).toBe(0);

  expect(planApply(sessionContext("unforced")).errorsJudged).toBe(true);

  const unmarked = planApply(sessionContext(null));
  expect(unmarked.errorsJudged).toBe(false);
  expect(
    unmarked.built.points.find((p) => p.pointIndex === 0)!.result_type,
  ).toBe("Forehand Unforced Error");
  expect(unmarked.stats.p1.forcedErrors).toBe(0);
  expect(unmarked.stats.p1.unforcedErrors).toBe(1);
});

test("planApply: a video that starts in set 2 publishes as set 2, when the score has set 1", () => {
  const context = sessionContext("forced");
  const start = {
    sets: [1, 0] as [number, number],
    games: [0, 0] as [number, number],
    points: [0, 0] as [number, number],
    server: "p1" as const,
  };
  const publish = (score: { player1: number[]; player2: number[] }) => {
    const plan = planApply({
      ...context,
      session: { ...context.session, startScore: start, matchScore: score },
    });
    return {
      sets: [...new Set(plan.built.points.map((p) => p.set_number))],
      mismatch: plan.mismatch?.setNumber ?? null,
    };
  };
  // Held to the record's second set, not its first.
  expect(publish({ player1: [6, 6], player2: [4, 3] })).toEqual({
    sets: [2],
    mismatch: 2,
  });
  // The record holds the video's own set alone: the number stays.
  expect(publish({ player1: [6], player2: [3] })).toEqual({
    sets: [1],
    mismatch: 1,
  });
});

interface Recorded {
  table: string;
  op: string;
  values?: unknown;
}

/**
 * A database for one publish, modelled where the marker matters:
 * `calculate_match_stats` counts `forced_errors` only once
 * `matches.errors_judged_at` is set (T1), and `verify_match` stamps it on
 * `p_errors_judged` and runs the stat function again (the T11 migration).
 * Every other call answers empty and is recorded.
 */
function fakeDatabase(
  options: {
    /** A marker already on the match: a reopened match's earlier publish. */
    errorsJudgedAt?: string;
    failMarker?: boolean;
    failVerify?: boolean;
    failUnverify?: boolean;
    failInsights?: boolean;
    /** The match is Verified by Advantage before the publish. */
    verified?: boolean;
    /** The first insert of points fails (the write is rolled back). */
    failFirstInsert?: boolean;
    /** The match's derived points and playlist items before the publish. */
    published?: {
      points: Record<string, unknown>[];
      playlistItems: Record<string, unknown>[];
      errorTags?: Record<string, unknown>[];
    };
  } = {},
) {
  const calls: Recorded[] = [];
  const state = {
    points: [] as Record<string, unknown>[],
    errorsJudgedAt: options.errorsJudgedAt ?? (null as string | null),
    stats: null as { forced_errors: number | null } | null,
    /** What the stat function saw of the marker, each time it ran. */
    statsRuns: [] as boolean[],
    stamp: options.verified
      ? {
          verified: true as boolean,
          verified_at: "2026-11-13T19:08:51+00:00" as string | null,
          verified_by: "55555555-5555-4555-8555-555555555555" as string | null,
          verified_review_id: null as string | null,
        }
      : {
          verified: false as boolean,
          verified_at: null as string | null,
          verified_by: null as string | null,
          verified_review_id: null as string | null,
        },
    insertsFailed: 0,
  };
  const calculateMatchStats = () => {
    const judged = state.errorsJudgedAt !== null;
    state.statsRuns.push(judged);
    state.stats = {
      forced_errors: judged
        ? state.points.filter((p) => {
            const t = String(p.result_type ?? "");
            return t.includes("Forced Error") && !t.includes("Unforced");
          }).length
        : null,
    };
  };
  const client = {
    async rpc(fn: string, args: Record<string, unknown>) {
      calls.push({ table: fn, op: "rpc", values: args });
      switch (fn) {
        case "claim_label_publish_lease":
          return { data: "2026-10-29T20:00:00.000000+00:00", error: null };
        case "append_label_backup_key":
          return { data: true, error: null };
        case "calculate_match_stats":
          calculateMatchStats();
          return { data: null, error: null };
        case "unverify_match":
          if (options.failUnverify) {
            return { data: null, error: { message: "unverify refused" } };
          }
          state.stamp = {
            verified: false,
            verified_at: null,
            verified_by: null,
            verified_review_id: null,
          };
          return { data: null, error: null };
        case "verify_match":
          if (options.failVerify) {
            return { data: null, error: { message: "verify refused" } };
          }
          if (args.p_errors_judged === true) {
            state.errorsJudgedAt = "2026-10-29T20:00:01+00:00";
            calculateMatchStats();
          }
          return { data: "2026-10-29T20:00:01+00:00", error: null };
        default:
          return { data: null, error: null };
      }
    },
    storage: {
      from: () => ({ upload: async () => ({ error: null }) }),
    },
    functions: {
      invoke: async (name: string) => {
        calls.push({ table: name, op: "invoke" });
        return { error: options.failInsights ? { message: "down" } : null };
      },
    },
    from(table: string) {
      const call: Recorded = { table, op: "select" };
      calls.push(call);
      const answer = () => {
        if (table === "label_sessions" && call.op === "select") {
          return {
            data: {
              status: "labelling",
              marks_enabled: true,
              match_id: "33333333-3333-4333-8333-333333333333",
            },
            error: null,
          };
        }
        if (call.op === "insert" && table === "points") {
          if (options.failFirstInsert && state.insertsFailed === 0) {
            state.insertsFailed += 1;
            return { data: null, error: { message: "insert refused" } };
          }
          const rows = call.values as Record<string, unknown>[];
          state.points.push(...rows);
          return {
            data: rows.map((r) => ({
              id: `pt-${r.point_number}`,
              point_number: r.point_number,
            })),
            error: null,
          };
        }
        if (call.op === "select" && table === "matches") {
          return {
            data: { errors_judged_at: state.errorsJudgedAt, ...state.stamp },
            error: null,
          };
        }
        if (
          call.op === "update" &&
          table === "matches" &&
          "verified" in (call.values as object)
        ) {
          state.stamp = call.values as typeof state.stamp;
          return { data: null, error: null };
        }
        if (call.op === "update" && table === "matches") {
          if (options.failMarker) {
            return { data: null, error: { message: "marker refused" } };
          }
          state.errorsJudgedAt = (
            call.values as { errors_judged_at: string | null }
          ).errors_judged_at;
          return { data: null, error: null };
        }
        if (call.op === "update") return { data: [{ id: "s" }], error: null };
        if (table === "match_stats") {
          return { data: state.stats ? [state.stats] : [], error: null };
        }
        if (call.op === "select" && options.published) {
          if (table === "points") {
            return { data: options.published.points, error: null, count: 0 };
          }
          if (table === "match_playlist_items") {
            return { data: options.published.playlistItems, error: null };
          }
          if (table === "point_error_tags") {
            return { data: options.published.errorTags ?? [], error: null };
          }
        }
        return { data: [], error: null, count: 0 };
      };
      const builder: Record<string, unknown> = {};
      for (const op of ["insert", "update", "upsert", "delete"]) {
        builder[op] = (values?: unknown) => {
          call.op = op;
          call.values = values;
          return builder;
        };
      }
      for (const pass of ["select", "eq", "in", "order"]) {
        builder[pass] = () => builder;
      }
      builder.range = async () => answer();
      builder.maybeSingle = async () => answer();
      builder.then = (
        resolve: (v: unknown) => unknown,
        reject?: (e: unknown) => unknown,
      ) => Promise.resolve(answer()).then(resolve, reject);
      return builder;
    },
  };
  return { calls, state, db: client as unknown as AdminClient };
}

/** Mark complete over the fake: the real publish, then the real verify step. */
async function markComplete(
  kind: LabelPoint["errorKind"] | ApplyContext,
  options: Parameters<typeof fakeDatabase>[0] = {},
) {
  const fake = fakeDatabase(options);
  const context =
    kind !== null && typeof kind === "object" ? kind : sessionContext(kind);
  const result = await writeLabelSessionComplete({
    supabase: fake.db,
    sessionId: context.session.id,
    actorId: "44444444-4444-4444-8444-444444444444",
    publish: (db) =>
      publishPlanned({
        db,
        context,
        plan: planApply(context),
        acceptScore: true,
        deferInsights: true,
      }),
  });
  return { ...fake, result };
}

const MATCH = "33333333-3333-4333-8333-333333333333";

// Verified by Advantage comes off just before the old points go and only
// verify_match puts it back, so a publish that stops part-way — a failed
// rebuild, a failed verify, a crash — never leaves it on unchecked points.
test("Mark complete's publish takes the badge off before the delete; verify puts it back after", async () => {
  const { calls, result } = await markComplete("forced");
  expect(result).toMatchObject({ ok: true, status: "complete" });
  const unverify = calls.findIndex((c) => c.table === "unverify_match");
  const firstDelete = calls.findIndex((c) => c.op === "delete");
  expect(unverify).toBeGreaterThan(-1);
  expect(firstDelete).toBeGreaterThan(unverify);
  expect(calls.findIndex((c) => c.table === "verify_match")).toBeGreaterThan(
    firstDelete,
  );
  expect(calls[unverify].values).toEqual({
    p_match_id: "33333333-3333-4333-8333-333333333333",
  });
});

test("a failed rebuild after the write leaves the badge off: no verify", async () => {
  const { calls, result } = await markComplete("forced", { failMarker: true });
  expect(result).toMatchObject({
    error: expect.stringContaining("statistics could not be rebuilt"),
  });
  expect(calls.some((c) => c.table === "unverify_match")).toBe(true);
  expect(calls.some((c) => c.table === "verify_match")).toBe(false);
});

test("a badge that will not come off stops the publish before anything is written", async () => {
  const { calls, state, result } = await markComplete("forced", {
    failUnverify: true,
  });
  expect(result).toEqual({
    error:
      "Not published — Verified by Advantage could not be taken off the match first, so nothing was written: unverify refused",
  });
  expect(calls.some((c) => c.op === "delete" || c.op === "insert")).toBe(false);
  expect(state.points).toEqual([]);
  expect(calls.some((c) => c.table === "verify_match")).toBe(false);
});

test("a write that is rolled back puts the earlier stamp back with the points", async () => {
  const { state, result } = await markComplete("forced", {
    verified: true,
    failFirstInsert: true,
  });
  expect(result).toMatchObject({
    error: expect.stringContaining(
      "the previous version was put back, Verified by Advantage with it",
    ),
  });
  // The same stamp as before, not a new one: the old points are the ones it verified.
  expect(state.stamp).toEqual({
    verified: true,
    verified_at: "2026-11-13T19:08:51+00:00",
    verified_by: "55555555-5555-4555-8555-555555555555",
    verified_review_id: null,
  });
});

test("a rolled-back write on a match that was never verified leaves it unverified", async () => {
  const { state, result } = await markComplete("forced", {
    failFirstInsert: true,
  });
  expect(result).toMatchObject({
    error: expect.stringContaining(
      "Not published — the write failed and the previous version was put back: ",
    ),
  });
  expect(state.stamp.verified).toBe(false);
});

test("a verified match republished: badge off during the write, re-granted by verify_match", async () => {
  const { calls, state, result } = await markComplete("forced", {
    verified: true,
  });
  expect(result).toMatchObject({ ok: true, status: "complete" });
  expect(calls.some((c) => c.table === "unverify_match")).toBe(true);
  // The fake's verify_match does not write the stamp; the unverify did run.
  expect(state.stamp.verified).toBe(false);
  expect(calls.some((c) => c.table === "verify_match")).toBe(true);
});

test("a published result says whether the badge came off", async () => {
  for (const verified of [true, false]) {
    const fake = fakeDatabase({ verified });
    const context = sessionContext("forced");
    const result = await publishPlanned({
      db: fake.db,
      context,
      plan: planApply(context),
      acceptScore: true,
      deferInsights: true,
    });
    expect(result).toMatchObject({ ok: true, badgeRemoved: verified });
  }
});

test("restoreVerificationStamp: puts a verified stamp back, and says when it cannot", async () => {
  const stamp = {
    verified: true,
    verified_at: "2026-11-13T19:08:51+00:00",
    verified_by: "55555555-5555-4555-8555-555555555555",
    verified_review_id: null,
  };
  const fake = fakeDatabase({});
  expect(await restoreVerificationStamp(fake.db, MATCH, stamp)).toBe(
    "restored",
  );
  expect(fake.state.stamp).toEqual(stamp);
  expect(await restoreVerificationStamp(fake.db, MATCH, undefined)).toBe(
    "unknown",
  );
  expect(
    await restoreVerificationStamp(fake.db, MATCH, {
      verified: false,
      verified_at: null,
      verified_by: null,
      verified_review_id: null,
    }),
  ).toBe("none");
});

test("a refusal before the write never touches the badge", async () => {
  const context = sessionContext("forced");
  context.session.points = [];
  const { calls, result } = await markComplete(context);
  expect(result).toMatchObject({
    error: expect.stringContaining("there are no points to write"),
  });
  expect(calls.some((c) => c.table === "unverify_match")).toBe(false);
});

test("publish with every error marked: points, stats, then verify with p_errors_judged — forced_errors counted", async () => {
  const { calls, state, result } = await markComplete("forced");
  expect(result).toMatchObject({ ok: true, status: "complete" });

  // The order the task fixes: the points are written, calculate_match_stats
  // runs, and only then verify_match — which carries the publish's word.
  const at = (table: string, op = "rpc") =>
    calls.findIndex((c) => c.table === table && c.op === op);
  expect(at("points", "insert")).toBeGreaterThan(-1);
  expect(at("points", "insert")).toBeLessThan(at("calculate_match_stats"));
  expect(at("calculate_match_stats")).toBeLessThan(at("verify_match"));
  expect(calls[at("verify_match")].values).toEqual({
    p_match_id: "33333333-3333-4333-8333-333333333333",
    p_actor: "44444444-4444-4444-8444-444444444444",
    p_errors_judged: true,
  });

  // The publish stamps the marker before its own recompute, so forced_errors
  // is a number from the first run; verify_match's run gives the same answer.
  expect(state.statsRuns).toEqual([true, true]);
  expect(state.errorsJudgedAt).not.toBeNull();
  expect(state.stats?.forced_errors).toBe(1);
});

test("publish with an unmarked error (a stale client): p_errors_judged false, the column stays null", async () => {
  const { calls, state, result } = await markComplete(null);
  expect(result).toMatchObject({ ok: true, status: "complete" });
  const verify = calls.find((c) => c.table === "verify_match");
  expect(verify?.values).toMatchObject({ p_errors_judged: false });
  expect(state.statsRuns).toEqual([false]);
  expect(state.errorsJudgedAt).toBeNull();
  expect(state.stats?.forced_errors).toBeNull();
  // The unmarked error still publishes, as unforced.
  expect(state.points.map((p) => p.result_type)).toContain(
    "Forehand Unforced Error",
  );
});

/** Two errors, both by Lee: point 1 marked `kind`, and point 2 stored as an error, unmarked. */
function partlyMarkedContext(kind: LabelPoint["errorKind"]): ApplyContext {
  const context = sessionContext(kind);
  context.session.points = context.session.points.map((p) =>
    p.id === FIXTURE_POINT_IDS.P2
      ? { ...p, ending: "error" as const, endedBy: "p1" as const }
      : p,
  );
  return context;
}

const at = (calls: Recorded[], table: string, op = "rpc") =>
  calls.findIndex((c) => c.table === table && c.op === op);

test("planApply: a partly marked session plans only Unforced strings, and the overview keeps the labeller's forced count", () => {
  const context = partlyMarkedContext("forced");
  const plan = planApply(context);
  expect(plan.errorsJudged).toBe(false);
  const errors = plan.built.points.filter((p) =>
    p.result_type?.endsWith("Error"),
  );
  expect(errors).toHaveLength(2);
  expect(errors.every((p) => p.result_type?.endsWith("Unforced Error"))).toBe(
    true,
  );
  // What the publish will count, as the script's preview prints it.
  expect(plan.stats.p1.forcedErrors).toBe(0);
  expect(plan.stats.p1.unforcedErrors).toBe(2);
  // The mark stays beside the row, and the overview's reading counts it.
  expect(errors.find((p) => p.pointIndex === 0)?.errorKind).toBe("forced");
  const overview = expectedStats(
    buildAppliedRows({
      points: context.session.points,
      adScoring: context.session.adScoring,
      bestOf: 3,
    }).points,
    { labellerMarks: true },
  );
  expect(overview.p1.forcedErrors).toBe(1);
  expect(overview.p1.unforcedErrors).toBe(1);
});

test("a partly marked publish writes only Unforced strings and clears a stale marker before the stats run", async () => {
  const { calls, state, result } = await markComplete(
    partlyMarkedContext("forced"),
    { errorsJudgedAt: "2026-10-01T00:00:00+00:00" },
  );
  expect(result).toMatchObject({ ok: true, status: "complete" });
  const types = state.points.map((p) => String(p.result_type));
  expect(types.filter((t) => t.endsWith("Error"))).toHaveLength(2);
  expect(types.filter((t) => t.includes("Forced"))).toEqual([]);
  // Cleared, and the stat function saw it cleared on its one run.
  const updates = calls.filter(
    (c) => c.table === "matches" && c.op === "update",
  );
  // A publish replaces the points, so a cleaning's "Cleaned by…" goes first.
  expect(updates.map((c) => c.values)).toEqual([
    { cleaned_by: null, cleaned_by_name: null, cleaned_at: null },
    { errors_judged_at: null },
  ]);
  expect(state.errorsJudgedAt).toBeNull();
  expect(state.statsRuns).toEqual([false]);
  expect(calls.find((c) => c.table === "verify_match")?.values).toMatchObject({
    p_errors_judged: false,
  });
});

test("a fully marked publish stamps the marker before calculate_match_stats and writes Forced strings", async () => {
  const { calls, state, result } = await markComplete("forced");
  expect(result).toMatchObject({ ok: true, status: "complete" });
  expect(at(calls, "points", "insert")).toBeLessThan(
    at(calls, "matches", "update"),
  );
  expect(at(calls, "matches", "update")).toBeLessThan(
    at(calls, "calculate_match_stats"),
  );
  expect(state.statsRuns[0]).toBe(true);
  expect(state.points.map((p) => p.result_type)).toContain(
    "Forehand Forced Error",
  );
});

test("the stat row is right when verify fails: the marker is already on", async () => {
  const { state, result } = await markComplete("forced", { failVerify: true });
  expect(result).toMatchObject({
    error: expect.stringContaining("could not be marked Verified"),
  });
  expect(state.statsRuns).toEqual([true]);
  expect(state.stats?.forced_errors).toBe(1);
});

test("a failed marker write is the failed-recompute answer: the points are in, no stats run", async () => {
  const { calls, result } = await markComplete("forced", { failMarker: true });
  expect(result).toMatchObject({
    error: expect.stringMatching(
      /^The labelled points are published, but the statistics could not be rebuilt \(Could not set errors_judged_at: marker refused\)\. Publish again to retry; /,
    ),
  });
  expect(at(calls, "calculate_match_stats")).toBe(-1);
  expect(at(calls, "verify_match")).toBe(-1);
  expect(at(calls, "generate-insights", "invoke")).toBe(-1);
});

test("Mark complete asks for the summary once, after verify_match, and reports the answer", async () => {
  const { calls, result } = await markComplete("forced");
  expect(calls.filter((c) => c.op === "invoke")).toHaveLength(1);
  expect(at(calls, "verify_match")).toBeLessThan(
    at(calls, "generate-insights", "invoke"),
  );
  expect(result).toMatchObject({
    published: { insightsRequested: true },
  });

  const failed = await markComplete("forced", { failInsights: true });
  expect(failed.result).toMatchObject({
    ok: true,
    published: { insightsRequested: false },
  });
});

test("Mark complete still asks for the summary when verify fails: the statistics are in", async () => {
  const { calls, result } = await markComplete("forced", { failVerify: true });
  expect(result).toHaveProperty("error");
  expect(calls.filter((c) => c.op === "invoke")).toHaveLength(1);
  expect(at(calls, "verify_match")).toBeLessThan(
    at(calls, "generate-insights", "invoke"),
  );
});

test("the publish Mark complete runs leaves the summary to it", () => {
  // Its path to `publishPlanned` reads the whole session, so this is read off
  // the source: without the flag the summary goes back ahead of the verify.
  const source = readFileSync(
    "src/lib/services/labels/apply-session.ts",
    "utf8",
  );
  const body = source.slice(source.indexOf("function publishLabelSession"));
  expect(body).toContain("deferInsights: true");
});

test("deferInsights: the publish writes everything and asks for nothing", async () => {
  const fake = fakeDatabase();
  const context = sessionContext("forced");
  const result = await publishPlanned({
    db: fake.db,
    context,
    plan: planApply(context),
    acceptScore: true,
    deferInsights: true,
  });
  expect(result).toMatchObject({ ok: true, insightsRequested: false });
  expect(fake.calls.filter((c) => c.op === "invoke")).toEqual([]);
  expect(at(fake.calls, "calculate_match_stats")).toBeGreaterThan(-1);
});

test("the points a publish reports leave replayed lets out", async () => {
  const fake = fakeDatabase();
  const context = sessionContext("forced");
  const plan = planApply(context);
  plan.built.points[0].flags.push("let_replayed");
  plan.stats = expectedStats(plan.built.points);
  const result = await publishPlanned({
    db: fake.db,
    context,
    plan,
    acceptScore: true,
    deferInsights: true,
  });
  expect(result).toMatchObject({
    ok: true,
    points: plan.built.points.length - 1,
  });
  // The let is still written, to be shown.
  expect(fake.state.points).toHaveLength(plan.built.points.length);
});

test("the script's publish is unchanged for the summary: asked after the stats, no verify — and it gets the marker", async () => {
  const fake = fakeDatabase();
  const context = sessionContext("forced");
  const result = await publishPlanned({
    db: fake.db,
    context,
    plan: planApply(context),
    acceptScore: true,
  });
  expect(result).toMatchObject({ ok: true, insightsRequested: true });
  expect(at(fake.calls, "backfill_returns_in_and_net_points")).toBeLessThan(
    at(fake.calls, "generate-insights", "invoke"),
  );
  expect(at(fake.calls, "verify_match")).toBe(-1);
  expect(at(fake.calls, "matches", "update")).toBeLessThan(
    at(fake.calls, "calculate_match_stats"),
  );
  expect(fake.state.errorsJudgedAt).not.toBeNull();

  const failed = fakeDatabase({ failInsights: true });
  expect(
    await publishPlanned({
      db: failed.db,
      context,
      plan: planApply(context),
      acceptScore: true,
    }),
  ).toMatchObject({ ok: true, insightsRequested: false });
});

test("a publish answers the report's fold note from the labelled score", () => {
  // Matching score, or a video marked as ending early: the note goes away.
  expect(labelFold(plan({}))).toEqual({ reconciled: true, source: "labels" });
  // A mismatch published anyway (Mark complete accepts it): the note stays.
  expect(labelFold(plan({ mismatch: true }))).toEqual({
    reconciled: false,
    source: "labels",
  });
});

/** A backup of `points`, as the restore path reads one. */
function backupOf(
  points: { result_type: string; won_by_player1: boolean }[],
  extra: Partial<LabelApplyBackup> = {},
): LabelApplyBackup {
  return {
    kind: "label-apply-backup",
    version: 1,
    createdAt: "2026-10-20T12:00:00.000Z",
    matchId: "33333333-3333-4333-8333-333333333333",
    sessionId: null,
    points,
    shots: [],
    bookmarks: [],
    matchStats: [],
    ...extra,
  };
}

const FORCED_POINT = {
  result_type: "Forehand Forced Error",
  won_by_player1: false,
};
const UNFORCED_POINT = {
  result_type: "Backhand Unforced Error",
  won_by_player1: false,
};

/** `--restore`'s writes, in its order (the next test pins that order). */
async function restore(
  backup: LabelApplyBackup,
  options: Parameters<typeof fakeDatabase>[0] = {},
) {
  const fake = fakeDatabase(options);
  await restoreRows(fake.db, backup);
  await restoreErrorsJudged(fake.db, backup);
  await recompute(fake.db, backup.matchId);
  return fake;
}

test("--restore sets the marker after the rows and before the stats", () => {
  const source = readFileSync("scripts/label-apply.ts", "utf8");
  const body = source.slice(source.indexOf("async function runRestore"));
  const rows = body.indexOf("await restoreRows(db, backup)");
  const marker = body.indexOf("await restoreErrorsJudged(db, backup)");
  const stats = body.indexOf("await recompute(db, backup.matchId)");
  expect(rows).toBeGreaterThan(-1);
  expect(marker).toBeGreaterThan(rows);
  expect(stats).toBeGreaterThan(marker);
});

test("a --restore takes the current badge off before the rows and puts only the backup's stamp back", () => {
  const source = readFileSync("scripts/label-apply.ts", "utf8");
  const body = source.slice(source.indexOf("async function runRestore"));
  const unverify = body.indexOf('db.rpc("unverify_match"');
  const rows = body.indexOf("await restoreRows(db, backup)");
  const restamp = body.indexOf("await restoreVerificationStamp(");
  expect(unverify).toBeGreaterThan(-1);
  expect(rows).toBeGreaterThan(unverify);
  expect(restamp).toBeGreaterThan(rows);
  expect(body.slice(restamp, restamp + 120)).toContain("backup.verification");
});

test("restoring forced strings onto a cleared marker counts them: the undercount", async () => {
  const fake = await restore(backupOf([FORCED_POINT, UNFORCED_POINT]));
  expect(fake.state.errorsJudgedAt).not.toBeNull();
  expect(fake.state.statsRuns).toEqual([true]);
  expect(fake.state.stats?.forced_errors).toBe(1);
});

test("restoring the vendor's original clears a marker the labelled publish set", async () => {
  const fake = await restore(
    backupOf([UNFORCED_POINT], { errorsJudgedAt: null }),
    { errorsJudgedAt: "2026-10-29T20:00:00+00:00" },
  );
  expect(fake.state.errorsJudgedAt).toBeNull();
  expect(fake.state.statsRuns).toEqual([false]);
  expect(fake.state.stats?.forced_errors).toBeNull();
});

test("the marker a backup recorded comes back as it was, even with no forced point", async () => {
  const judgedAt = "2026-10-15T09:00:00.000Z";
  const fake = await restore(
    backupOf([UNFORCED_POINT], { errorsJudgedAt: judgedAt }),
  );
  expect(fake.state.errorsJudgedAt).toBe(judgedAt);
  expect(fake.state.stats?.forced_errors).toBe(0);
});

test("restoredErrorsJudgedAt: a backup with no recorded marker reads its rows", () => {
  const createdAt = "2026-10-20T12:00:00.000Z";
  expect(restoredErrorsJudgedAt(backupOf([UNFORCED_POINT]))).toBeNull();
  expect(restoredErrorsJudgedAt(backupOf([FORCED_POINT]))).toBe(createdAt);
  // Forced strings under a recorded null would still undercount.
  expect(
    restoredErrorsJudgedAt(backupOf([FORCED_POINT], { errorsJudgedAt: null })),
  ).toBe(createdAt);
});

test("a publish's backup records the marker it is about to replace", async () => {
  const judgedAt = "2026-10-15T09:00:00.000Z";
  const fake = fakeDatabase({ errorsJudgedAt: judgedAt });
  const context = sessionContext("forced");
  let kept: LabelApplyBackup | undefined;
  await publishPlanned({
    db: fake.db,
    context,
    plan: planApply(context),
    acceptScore: true,
    deferInsights: true,
    onBackup: (backup) => {
      kept = backup;
    },
  });
  expect(kept?.errorsJudgedAt).toBe(judgedAt);
});

test("a playlist item survives a publish: backed up, then re-linked to the nearest new point", async () => {
  const PLAYLIST = "66666666-6666-4666-8666-666666666666";
  const COACH = "77777777-7777-4777-8777-777777777777";
  const item = {
    playlist_id: PLAYLIST,
    point_id: "old-pt-2",
    added_by: COACH,
    added_at: "2026-12-01T10:00:00+00:00",
  };
  const fake = fakeDatabase({
    published: {
      // Old point 2 sits 0.6 s from new point 2 (video_time 2490.2), far
      // from new point 1 (2472).
      points: [
        { id: "old-pt-1", point_number: 1, video_time: 2471.5 },
        { id: "old-pt-2", point_number: 2, video_time: 2489.6 },
      ],
      playlistItems: [item],
    },
  });
  const context = sessionContext("forced");
  let kept: LabelApplyBackup | undefined;
  const result = await publishPlanned({
    db: fake.db,
    context,
    plan: planApply(context),
    acceptScore: true,
    deferInsights: true,
    onBackup: (backup) => {
      kept = backup;
    },
  });
  expect(result).toMatchObject({ ok: true, playlistItemsRelinked: 1 });
  expect(kept?.playlistItems).toEqual([item]);
  const relink = fake.calls.find(
    (c) => c.table === "match_playlist_items" && c.op === "upsert",
  );
  // Who added it, and when, ride along; only the point changes.
  expect(relink?.values).toEqual([{ ...item, point_id: "pt-2" }]);
  // After the new points are in: the old ones (and their items) are gone first.
  const firstDelete = fake.calls.findIndex((c) => c.op === "delete");
  expect(fake.calls.indexOf(relink!)).toBeGreaterThan(firstDelete);
});

test("a forced/unforced tag survives a publish onto a point that is still an error", async () => {
  const tag = {
    point_id: "old-pt-2",
    kind: "unforced",
    tagged_by: "77777777-7777-4777-8777-777777777777",
    tagged_at: "2026-12-22T10:00:00+00:00",
  };
  const run = async (
    errorTags: Record<string, unknown>[],
    morePoints: Record<string, unknown>[] = [],
  ) => {
    const fake = fakeDatabase({
      published: {
        points: [
          { id: "old-pt-1", point_number: 1, video_time: 2471.5 },
          { id: "old-pt-2", point_number: 2, video_time: 2489.6 },
          ...morePoints,
        ],
        playlistItems: [],
        errorTags,
      },
    });
    const context = sessionContext("forced");
    let kept: LabelApplyBackup | undefined;
    const result = await publishPlanned({
      db: fake.db,
      context,
      plan: planApply(context),
      acceptScore: true,
      deferInsights: true,
      onBackup: (backup) => {
        kept = backup;
      },
    });
    const relink = fake.calls.find(
      (c) => c.table === "point_error_tags" && c.op === "upsert",
    );
    return { result, kept, relink };
  };
  // The fixture's first point ends on an error, its second on a winner.
  const onError = { ...tag, point_id: "old-pt-1" };
  const both = await run([onError, tag]);
  expect(both.kept?.errorTags).toEqual([onError, tag]);
  expect(both.result).toMatchObject({ ok: true, errorTagsRelinked: 1 });
  // Who set it, and when, ride along; the tag whose point is now a winner
  // is dropped, since a tag on a winner says nothing.
  expect(both.relink?.values).toEqual([{ ...onError, point_id: "pt-1" }]);
  // Two old tags landing on one new point: it takes one.
  const two = await run([onError, { ...onError, kind: "forced" }]);
  expect(two.relink?.values).toEqual([{ ...onError, point_id: "pt-1" }]);
  // A tag whose point is gone does not travel to an error far from it:
  // old point 3 stood over a minute before the error the publish wrote,
  // which is still the point nearest to it.
  const far = await run(
    [{ ...onError, point_id: "old-pt-3" }],
    [{ id: "old-pt-3", point_number: 3, video_time: 2400 }],
  );
  expect(far.relink).toBeUndefined();
  expect(far.result).toMatchObject({ ok: true, errorTagsRelinked: 0 });
  // No tags: nothing is written.
  const none = await run([]);
  expect(none.relink).toBeUndefined();
  expect(none.result).toMatchObject({ ok: true, errorTagsRelinked: 0 });
});

test("restoreRows puts a backup's playlist items back; an older backup without them still restores", async () => {
  const item = { playlist_id: "pl-1", point_id: "old-pt-1" };
  const withItems = fakeDatabase();
  await restoreRows(
    withItems.db,
    backupOf([UNFORCED_POINT], { playlistItems: [item] }),
  );
  expect(
    withItems.calls.find(
      (c) => c.table === "match_playlist_items" && c.op === "upsert",
    )?.values,
  ).toEqual([item]);

  const older = fakeDatabase();
  await restoreRows(older.db, backupOf([UNFORCED_POINT]));
  expect(older.calls.some((c) => c.table === "match_playlist_items")).toBe(
    false,
  );
});
