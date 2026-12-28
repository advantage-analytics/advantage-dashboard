import { expect, test } from "@playwright/test";

import { publishEnding } from "@/lib/services/labels/ending-derived";
import type { LabelPoint, LabelShot } from "@/lib/services/labels/session";
import {
  canSeePoint,
  isUnseen,
  isUnseenGame,
  planSeen,
  planUnseen,
} from "@/lib/services/labels/unseen";
import { writeLabelPointsUnseen } from "@/lib/services/labels/unseen-session";
import {
  FIXTURE_POINT_IDS,
  appliedOps,
  fakeLabelClient,
  labelSessionFixture,
  labelShot,
} from "./fixtures/label-session";

/**
 * "Can't see this point" and "Can't see this game" in the label console: the
 * strokes leave, the winner stays, and both come back.
 */
const SESSION = "aa7b743e-c1cc-4784-b920-8e5b27c620fa";
const AT = "2026-12-24T10:00:00.000Z";
const uuid = (n: number) =>
  `${String(n).padStart(8, "0")}-1111-4111-8111-111111111111`;

function point(n: number, over: Partial<LabelPoint> = {}): LabelPoint {
  const base = labelSessionFixture().points.find(
    (p) => p.id === FIXTURE_POINT_IDS.P4,
  )!;
  const id = uuid(n);
  const shot = (k: number, fields: Partial<LabelShot>) =>
    labelShot(uuid(n * 10 + k), id, { eventId: n * 10 + k, ...fields });
  return {
    ...base,
    id,
    server: "p1",
    winner: "p1",
    ending: "service_winner",
    endedBy: "p2",
    status: "unchanged",
    checkedAt: null,
    shots: [
      shot(1, {
        hitter: "p1",
        stroke: "first_serve",
        result: "in",
        videoTime: 1,
      }),
      shot(2, {
        hitter: "p2",
        stroke: "backhand",
        result: "out",
        videoTime: 2,
        status: "edited",
      }),
      shot(3, {
        hitter: "p1",
        stroke: "forehand",
        videoTime: 3,
        status: "deleted",
        statusBeforeDelete: "kept",
        deleteReason: "after_point_end",
      }),
    ],
    ...over,
  };
}

test("a point nobody can see keeps its winner and publishes as score only", () => {
  const [now] = planUnseen([point(1)], AT);
  expect(isUnseen(now)).toBe(true);
  expect(now).toMatchObject({
    winner: "p1",
    ending: null,
    endedBy: null,
    status: "edited",
    checkedAt: AT,
  });
  expect(now.shots.every((s) => s.status === "deleted")).toBe(true);
  expect(publishEnding(now).kind).toBe("off_video");
});

test("taken off again: its strokes and ending are back, to check once more", () => {
  const was = point(1);
  const [back] = planSeen(planUnseen([was], AT), true);
  expect(back).toMatchObject({
    winner: "p1",
    ending: "service_winner",
    endedBy: "p2",
    checkedAt: null,
  });
  // The stroke deleted for its own reason before stays deleted.
  expect(back.shots.map((s) => s.status)).toEqual([
    "kept",
    "edited",
    "deleted",
  ]);
  expect(canSeePoint(back)).toBe(false);
});

test("a game: a let stays a let, and a point with no winner goes the game's way", () => {
  const rows = [
    point(1),
    point(2, { ending: "let_replayed" }),
    point(3, { winner: null, ending: null }),
    point(4, { winner: "p2" }),
  ];
  const now = planUnseen(rows, AT);
  expect(now[1].ending).toBe("let_replayed");
  expect(now[1].shots).toBe(rows[1].shots);
  expect(now[2].winner).toBe("p2");
  expect(isUnseenGame(now)).toBe(true);
  expect(now.every((p) => p.checkedAt === AT)).toBe(true);
});

test.describe("the write", () => {
  const client = (status = "labelling") =>
    fakeLabelClient((call) =>
      call.table === "label_sessions"
        ? { data: { status, marks_enabled: true }, error: null }
        : undefined,
    );
  const run = (
    supabase: ReturnType<typeof client>["supabase"],
    rows: LabelPoint[],
    over: object = {},
  ) =>
    writeLabelPointsUnseen({
      supabase,
      sessionId: SESSION,
      pointIds: rows.map((p) => p.id),
      unseen: true,
      now: new Date(AT),
      readPoints: async () => rows,
      ...over,
    });

  test("one transaction: the point, then its strokes by the status they were read with", async () => {
    const { calls, supabase } = client();
    const row = point(1);
    expect(await run(supabase, [row])).toMatchObject({ ok: true });
    expect(calls.filter((c) => c.op === "rpc")).toHaveLength(1);
    const gone = (before: string) => ({
      status: "deleted",
      status_before_delete: before,
      delete_reason: "other",
    });
    expect(appliedOps(calls)).toEqual([
      {
        op: "update",
        table: "label_points",
        ids: [row.id],
        set: {
          winner: "p1",
          ending: null,
          ended_by: null,
          error_kind: null,
          status: "edited",
          checked_at: AT,
        },
        expect_status: "unchanged",
      },
      {
        op: "update",
        table: "label_shots",
        ids: [row.shots[0].id],
        set: gone("kept"),
        expect_status: "kept",
      },
      {
        op: "update",
        table: "label_shots",
        ids: [row.shots[1].id],
        set: gone("edited"),
        expect_status: "edited",
      },
    ]);
  });

  test("refused: a finished session, no winner, a point elsewhere, bad ids", async () => {
    const refused = async (
      rows: LabelPoint[],
      over: object = {},
      status?: string,
    ) => {
      const { calls, supabase } = client(status);
      const result = await run(supabase, rows, over);
      expect(result).toHaveProperty("error");
      expect(calls.some((c) => c.op === "rpc")).toBe(false);
    };
    await refused([point(1)], {}, "complete");
    await refused([point(1, { winner: null, ending: null })]);
    await refused([point(1)], { readPoints: async () => [] });
    await refused([point(1)], { pointIds: ["nope"] });
    await refused([point(1)], { pointIds: [] });
    await refused([point(1)], { unseen: "yes" });
  });
});
