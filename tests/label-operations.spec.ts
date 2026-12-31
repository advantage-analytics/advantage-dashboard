import { pointEndedEarly } from "@/lib/services/labels/marks-state";
import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import {
  DEAD_BALLS_REMOVED_WITH_MISS,
  LABEL_DELETE_REASONS,
  applyPointDelete,
  applyPointRestore,
  applyShotDelete,
  applyShotRestore,
  applyShotsRemoved,
  applyShotsRestored,
  deadBallReason,
  deadBallRun,
  deadBallsAfterMiss,
  shotsRemovedAfter,
  destinationServerIn,
  gameServer,
  applyPointMove,
  liveShotsAfter,
  moveNeedsServerSwitch,
  gameInSetOf,
  neighbourGames,
  planAddedShot,
  ADD_SHOT_AT_START,
  planPointChecked,
  planPointDelete,
  planPointMove,
  planPointRestore,
  planShotDelete,
  planShotRestore,
  suggestedDeleteReason,
  hitterAfter,
  switchedHitter,
} from "@/lib/services/labels/operations";
import { endingPatchForShotChange } from "@/lib/services/labels/ending-derived";
import type { LabelActorTarget } from "@/lib/services/labels/label-actor";
import {
  addLabelShot,
  deleteLabelPoint,
  deleteLabelShot,
  gated,
  markLabelPointChecked,
  moveLabelPoint,
  moveLabelPoints,
  removeLabelShotsAfter,
  restoreLabelPoint,
  restoreLabelShot,
  restoreLabelShots,
  unmarkLabelPointChecked,
  writeLabelPointMove,
  writeLabelPointsMove,
  writeLabelShotAdd,
  writeLabelShotDelete,
  writeLabelShotRestore,
  writeLabelShotsRemoveAfter,
  writeLabelShotsRestore,
} from "@/lib/services/labels/operations-session";
import { orderLabelShots, type LabelShot } from "@/lib/services/labels/session";
import {
  FIXTURE_POINT_IDS,
  POINT_1_SHOTS,
  POINT_4_SHOTS,
  appliedOps,
  fakeLabelClient,
  labelPoint,
  labelSessionFixture,
  labelShot,
  labelShotRow,
} from "./fixtures/label-session";

// Row operations: delete and Undo, add a stroke, move a point, mark it checked
// — the pure rules and the admin-gated services over a fake client.

const SHOT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const POINT_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OTHER_SHOT = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const SESSION_ID = "11111111-1111-4111-8111-111111111111";

function fixtureShot(id: string): LabelShot {
  const shot = POINT_1_SHOTS.find((s) => s.id === id);
  if (!shot) throw new Error(id);
  return shot;
}

// ── Delete and Undo ────────────────────────────────────────────────────────

test.describe("delete and Undo", () => {
  test("a shot delete→restore returns the status it had: kept, edited or added", () => {
    for (const [status, eventId] of [
      ["kept", 101],
      ["edited", 102],
      ["added", null],
    ] as const) {
      const deleted = planShotDelete({ status }, "duplicate");
      expect(deleted).toEqual({
        ok: true,
        write: {
          status: "deleted",
          status_before_delete: status,
          delete_reason: "duplicate",
        },
      });
      const write = (
        deleted as { write: { status_before_delete: typeof status } }
      ).write;
      const restored = planShotRestore({
        status: "deleted",
        status_before_delete: write.status_before_delete,
        event_id: eventId,
      });
      expect(restored).toEqual({
        ok: true,
        write: { status, status_before_delete: null, delete_reason: null },
      });
    }
  });

  test("a shot delete needs a reason from the vocabulary", () => {
    expect([...LABEL_DELETE_REASONS]).toEqual([
      "dead_ball_after_fault",
      "dead_ball_after_point",
      "not_a_stroke",
      "duplicate",
      "other",
    ]);
    for (const bad of [undefined, null, "", "Duplicate", "phantom", 3]) {
      expect(
        planShotDelete({ status: "kept" }, bad),
        String(bad),
      ).toHaveProperty("error");
    }
    expect(planShotDelete({ status: "deleted" }, "other")).toHaveProperty(
      "error",
    );
    expect(
      planShotRestore({
        status: "kept",
        status_before_delete: null,
        event_id: 1,
      }),
    ).toHaveProperty("error");
  });

  test("without a remembered status, only 'added' is read off the row", () => {
    expect(
      planShotRestore({
        status: "deleted",
        status_before_delete: null,
        event_id: null,
      }),
    ).toMatchObject({ write: { status: "added" } });
    expect(
      planShotRestore({
        status: "deleted",
        status_before_delete: null,
        event_id: 7,
      }),
    ).toMatchObject({ write: { status: "kept" } });
  });

  test("a point delete→restore returns unchanged, edited or added", () => {
    for (const status of ["unchanged", "edited", "added"] as const) {
      const deleted = planPointDelete({ status });
      expect(deleted).toEqual({
        ok: true,
        write: { status: "deleted", status_before_delete: status },
      });
      expect(
        planPointRestore({ status: "deleted", status_before_delete: status }),
      ).toEqual({
        ok: true,
        write: { status, status_before_delete: null },
      });
    }
    expect(planPointDelete({ status: "deleted" })).toHaveProperty("error");
    expect(
      planPointRestore({ status: "edited", status_before_delete: null }),
    ).toHaveProperty("error");
  });

  test("the console's rows round-trip the same way", () => {
    const edited = fixtureShot("s-return");
    const gone = applyShotDelete(edited, "not_a_stroke");
    expect(gone).toMatchObject({
      status: "deleted",
      statusBeforeDelete: "edited",
      deleteReason: "not_a_stroke",
    });
    expect(applyShotRestore(gone)).toEqual(edited);

    const added = fixtureShot("s-added");
    expect(applyShotRestore(applyShotDelete(added, "duplicate"))).toEqual(
      added,
    );

    const point = labelSessionFixture().points[0];
    expect(point.status).toBe("edited");
    const deletedPoint = applyPointDelete(point);
    expect(deletedPoint).toMatchObject({
      status: "deleted",
      statusBeforeDelete: "edited",
    });
    expect(applyPointRestore(deletedPoint)).toEqual(point);
  });
});

// ── Add a stroke ────────────────────────────────────────────────────────────

// ── Dead balls after the point ─────────────────────────────────────────────

test.describe("dead balls after a ball marked out", () => {
  const shots = orderLabelShots(POINT_1_SHOTS);
  const back = shots.find((s) => s.id === "s-return")!;

  test("the delete dialog opens on the reason the strokes before it give", () => {
    const row = (
      id: string,
      videoTime: number,
      stroke: LabelShot["stroke"],
      result: LabelShot["result"],
    ): LabelShot => ({
      ...POINT_1_SHOTS[0],
      id,
      videoTime,
      stroke,
      result,
      status: "kept",
      siteRemoval: null,
    });
    const rally = (results: LabelShot["result"][]) => [
      row("serve", 1, "first_serve", results[0]),
      row("second", 2, "second_serve", results[1]),
      row("ball", 3, "forehand", results[2]),
      row("dead", 4, "backhand", "in"),
    ];
    // After a rally ball out: the point had ended.
    expect(
      suggestedDeleteReason(rally(["net", "in", "out"]), "dead", true),
    ).toBe("dead_ball_after_point");
    // After a second serve out: a double fault.
    expect(
      suggestedDeleteReason(rally(["net", "out", "in"]), "ball", true),
    ).toBe("dead_ball_after_fault");
    // Straight after a faulted first serve: the returner swung at it.
    expect(
      suggestedDeleteReason(rally(["out", "in", "in"]), "second", true),
    ).toBe("dead_ball_after_fault");
    // Nothing before it says the ball was dead: the labeller picks.
    expect(
      suggestedDeleteReason(rally(["net", "in", "in"]), "dead", true),
    ).toBeNull();
    expect(
      suggestedDeleteReason(rally(["in", "in", "in"]), "nope", true),
    ).toBeNull();
    // A miss the vendor's bounce read further back, with the rally carrying
    // on after it, says nothing: only the ball straight before, or one the
    // labeller called.
    const long = [
      row("serve", 1, "first_serve", "in"),
      row("stale", 2, "forehand", "out"),
      row("on", 3, "backhand", "in"),
      row("dead", 4, "forehand", "in"),
    ];
    expect(suggestedDeleteReason(long, "dead", true)).toBeNull();
    expect(
      suggestedDeleteReason(
        long.map((s) => (s.id === "stale" ? { ...s, resultCalled: true } : s)),
        "dead",
        true,
      ),
    ).toBe("dead_ball_after_point");
  });

  test("the strokes a miss call took, to put back when the call is taken back", () => {
    const row = (
      id: string,
      videoTime: number,
      over: Partial<LabelShot> = {},
    ): LabelShot => ({
      ...POINT_1_SHOTS[0],
      id,
      videoTime,
      status: "kept",
      siteRemoval: null,
      deleteReason: null,
      ...over,
    });
    const dead = (id: string, t: number, reason = "dead_ball_after_point") =>
      row(id, t, {
        status: "deleted",
        deleteReason: reason as LabelShot["deleteReason"],
      });
    // Everything after the ball is a dead-ball tombstone: all of it.
    expect(
      deadBallRun(
        [row("a", 1), row("b", 2), dead("c", 3), dead("d", 4)],
        "b",
        true,
      ),
    ).toEqual(["c", "d"]);
    // A live stroke after it, or one deleted for another reason: nothing —
    // what follows was not that call's alone.
    expect(
      deadBallRun(
        [row("a", 1), row("b", 2), dead("c", 3), row("d", 4)],
        "b",
        true,
      ),
    ).toEqual([]);
    expect(
      deadBallRun(
        [row("a", 1), row("b", 2), dead("c", 3, "not_a_stroke")],
        "b",
        true,
      ),
    ).toEqual([]);
    // The last stroke, or one not in the point: nothing to put back.
    expect(deadBallRun([row("a", 1), row("b", 2)], "b", true)).toEqual([]);
    expect(deadBallRun([row("a", 1)], "nope", true)).toEqual([]);
    // A ghost the site removed is no stroke with marks on: it neither blocks
    // the run nor comes back with it. With marks off it is a live stroke.
    const ghost = row("g", 5, {
      siteRemoval: "hit_after_fault" as LabelShot["siteRemoval"],
      siteRemovalRestoredAt: null,
    });
    const withGhost = [row("a", 1), row("b", 2), dead("c", 3), ghost];
    expect(deadBallRun(withGhost, "b", true)).toEqual(["c"]);
    expect(deadBallRun(withGhost, "b", false)).toEqual([]);
  });

  test("the live strokes after one, in video order; a tombstone or an unknown stroke counts for nothing", () => {
    // Serve, return, the deleted phantom, the added forehand.
    expect(liveShotsAfter(shots, "s-serve", true).map((s) => s.id)).toEqual([
      "s-return",
      "s-added",
    ]);
    expect(liveShotsAfter(shots, "s-return", true).map((s) => s.id)).toEqual([
      "s-added",
    ]);
    expect(liveShotsAfter(shots, "s-added", true)).toEqual([]);
    expect(liveShotsAfter(shots, "nope", true)).toEqual([]);
    // A ghost is no stroke with marks on, and one with them off.
    expect(
      liveShotsAfter(POINT_4_SHOTS, "s-p4-fault", true).map((s) => s.id),
    ).toEqual(["s-p4-serve"]);
    expect(
      liveShotsAfter(POINT_4_SHOTS, "s-p4-fault", false).map((s) => s.id),
    ).toEqual(["s-p4-ghost", "s-p4-serve"]);
  });

  test("a rally ball newly out or in the net takes one or two strokes after it, never a serve's, never three", () => {
    const out = { result: "out" as const };
    expect(
      deadBallsAfterMiss(shots, "s-return", back, out, true).map((s) => s.id),
    ).toEqual(["s-added"]);
    expect(
      deadBallsAfterMiss(shots, "s-return", back, { result: "net" }, true),
    ).toHaveLength(1);
    // Already a miss, a patch with no result, or a serve: nothing.
    expect(
      deadBallsAfterMiss(shots, "s-return", { result: "out" }, out, true),
    ).toEqual([]);
    expect(
      deadBallsAfterMiss(shots, "s-return", back, { spin: "flat" }, true),
    ).toEqual([]);
    expect(
      deadBallsAfterMiss(shots, "s-serve", { result: "in" }, out, true),
    ).toEqual([]);
    // Two go; three stay.
    const more = (n: number) => [
      ...shots,
      ...Array.from({ length: n }, (_, i) =>
        labelShot(`s-more-${i}`, "p-0001", { videoTime: 2480 + i }),
      ),
    ];
    expect(
      deadBallsAfterMiss(more(1), "s-return", back, out, true),
    ).toHaveLength(DEAD_BALLS_REMOVED_WITH_MISS);
    expect(deadBallsAfterMiss(more(2), "s-return", back, out, true)).toEqual(
      [],
    );
    // The labeller's own call (N, a Result override, a hint's yes) ends the
    // point there: every stroke after it goes, however many.
    const called = { result: "net" as const, result_called: true };
    expect(
      deadBallsAfterMiss(more(2), "s-return", back, called, true),
    ).toHaveLength(3);
    expect(
      deadBallsAfterMiss(more(5), "s-return", back, called, true),
    ).toHaveLength(6);
    // Still nothing after a first serve.
    expect(
      deadBallsAfterMiss(more(5), "s-serve", { result: "in" }, called, true),
    ).toEqual([]);
    expect(
      deadBallsAfterMiss(more(5), "s-serve", { result: "out" }, called, true),
    ).toEqual([]);
    // The analysis had it out and the labeller calls it: the same answer.
    expect(
      deadBallsAfterMiss(more(5), "s-return", { result: "out" }, called, true),
    ).toHaveLength(6);
    // Their own call changed from out to net: what is still there they kept.
    expect(
      deadBallsAfterMiss(
        more(5),
        "s-return",
        { result: "out", resultCalled: true },
        called,
        true,
      ),
    ).toEqual([]);
  });

  test("a let, or a first serve newly faulted, takes the swings before the next serve, and only those", () => {
    const P = "p-0001";
    const rows = [
      labelShot("l-1", P, {
        hitter: "p1",
        stroke: "first_serve",
        result: "in",
        videoTime: 10,
      }),
      labelShot("l-2", P, { hitter: "p2", stroke: "backhand", videoTime: 11 }),
      labelShot("l-3", P, { hitter: "p1", stroke: "forehand", videoTime: 12 }),
      labelShot("l-4", P, {
        hitter: "p1",
        stroke: "first_serve",
        result: "in",
        videoTime: 30,
      }),
      labelShot("l-5", P, { hitter: "p2", stroke: "forehand", videoTime: 31 }),
    ];
    const was = { result: "in" as const };
    const marked = (result: "let" | "out") =>
      rows.map((r) => (r.id === "l-1" ? { ...r, result } : r));
    const ids = (shots: LabelShot[]) => shots.map((s) => s.id);
    // L on the serve: the backhand and forehand go; the replay and its return stay.
    expect(
      ids(
        deadBallsAfterMiss(marked("let"), "l-1", was, { result: "let" }, true),
      ),
    ).toEqual(["l-2", "l-3"]);
    // A first serve marked out does the same.
    expect(
      ids(
        deadBallsAfterMiss(marked("out"), "l-1", was, { result: "out" }, true),
      ),
    ).toEqual(["l-2", "l-3"]);
    // Already a let, or no serve after it yet: nothing.
    expect(
      deadBallsAfterMiss(
        marked("let"),
        "l-1",
        { result: "let" },
        { result: "let" },
        true,
      ),
    ).toEqual([]);
    expect(
      deadBallsAfterMiss(
        marked("let").slice(0, 3),
        "l-1",
        was,
        { result: "let" },
        true,
      ),
    ).toEqual([]);
    // "Remove N" after a let stops at the replay; after a rally ball it takes everything.
    expect(ids(shotsRemovedAfter(marked("let"), "l-1", true))).toEqual([
      "l-2",
      "l-3",
    ]);
    expect(ids(shotsRemovedAfter(rows, "l-2", true))).toEqual([
      "l-3",
      "l-4",
      "l-5",
    ]);
    // They go as hit after a fault.
    expect(deadBallReason("first_serve")).toBe("dead_ball_after_fault");

    // Taking the let back puts back exactly what it took: the run stops at
    // the replay, and only while every stroke before it is a fault tombstone.
    const removed = marked("let").map((r) =>
      r.id === "l-2" || r.id === "l-3"
        ? {
            ...r,
            status: "deleted" as const,
            statusBeforeDelete: "kept" as const,
            deleteReason: "dead_ball_after_fault" as const,
          }
        : r,
    );
    expect(deadBallRun(removed, "l-1", true)).toEqual(["l-2", "l-3"]);
    // A stroke deleted for another reason, or one still live: nothing.
    expect(
      deadBallRun(
        removed.map((r) =>
          r.id === "l-3" ? { ...r, deleteReason: "not_a_stroke" as const } : r,
        ),
        "l-1",
        true,
      ),
    ).toEqual([]);
    expect(
      deadBallRun(
        removed.map((r) => (r.id === "l-3" ? rows[2] : r)),
        "l-1",
        true,
      ),
    ).toEqual([]);
  });

  test("a second serve newly out or in the net is a double fault: the strokes after it go and the ending follows; a first serve's fault takes nothing", () => {
    const P = "p-0001";
    const rally = [
      labelShot("df-1", P, {
        hitter: "p1",
        stroke: "first_serve",
        result: "out",
        videoTime: 10,
      }),
      labelShot("df-2", P, {
        hitter: "p1",
        stroke: "second_serve",
        result: "in",
        videoTime: 14,
      }),
      labelShot("df-3", P, {
        hitter: "p2",
        stroke: "forehand",
        result: "in",
        videoTime: 15,
      }),
    ];
    const marked = (result: "out" | "net") =>
      rally.map((s) => (s.id === "df-2" ? { ...s, result } : s));
    const was = { result: "in" as const };
    for (const result of ["out", "net"] as const) {
      expect(
        deadBallsAfterMiss(marked(result), "df-2", was, { result }, true).map(
          (s) => s.id,
        ),
      ).toEqual(["df-3"]);
    }
    // They go as hit after the fault; a rally ball's as hit after the point.
    expect(deadBallReason("second_serve")).toBe("dead_ball_after_fault");
    expect(deadBallReason("forehand")).toBe("dead_ball_after_point");
    expect(deadBallReason(undefined)).toBe("dead_ball_after_point");
    expect(
      applyShotsRemoved(
        marked("out"),
        [{ id: "df-3", statusBeforeDelete: "kept" }],
        deadBallReason("second_serve"),
      ).at(-1)?.deleteReason,
    ).toBe("dead_ball_after_fault");
    // A first serve's fault: the second serve follows it, nothing goes.
    expect(
      deadBallsAfterMiss(rally, "df-1", was, { result: "out" }, true),
    ).toEqual([]);
    // Two after a double fault go; three stay, as for a rally ball.
    const tail = (n: number) => [
      ...marked("out"),
      ...Array.from({ length: n }, (_, i) =>
        labelShot(`df-more-${i}`, P, { videoTime: 16 + i }),
      ),
    ];
    expect(
      deadBallsAfterMiss(tail(1), "df-2", was, { result: "out" }, true),
    ).toHaveLength(2);
    expect(
      deadBallsAfterMiss(tail(2), "df-2", was, { result: "out" }, true),
    ).toEqual([]);
    // Nor when the labeller calls it (C, the Result menu): a rally that long
    // is not a double fault, so the hint asks instead.
    const called = { result: "out" as const, result_called: true };
    expect(deadBallsAfterMiss(tail(1), "df-2", was, called, true)).toHaveLength(
      2,
    );
    expect(deadBallsAfterMiss(tail(2), "df-2", was, called, true)).toEqual([]);
    const played = {
      shots: tail(2).map((s) =>
        s.id === "df-2" ? { ...s, resultCalled: true } : s,
      ),
    };
    expect(pointEndedEarly(played, true)?.params).toMatchObject({
      shotId: "df-2",
      after: ["df-3", "df-more-0", "df-more-1"],
    });

    // With the return gone, the rows read a double fault and the receiver
    // wins: the patch the server's ending sync writes, so the score moves.
    const after = marked("out").map((s) =>
      s.id === "df-3"
        ? {
            ...s,
            status: "deleted" as const,
            statusBeforeDelete: "kept" as const,
          }
        : s,
    );
    expect(
      endingPatchForShotChange(
        { winner: "p2", shots: rally },
        { winner: "p2", ending: "error", endedBy: "p2", shots: after },
        true,
      ),
    ).toEqual({ ending: "double_fault", ended_by: "p1" });
    expect(
      endingPatchForShotChange(
        { winner: "p1", shots: rally },
        { winner: "p1", ending: "winner", endedBy: "p2", shots: after },
        true,
      ),
    ).toEqual({ ending: "double_fault", ended_by: "p1", winner: "p2" });
  });

  test("the console's rows take the server's tombstones and restores as written", () => {
    const removed = applyShotsRemoved(shots, [
      { id: "s-added", statusBeforeDelete: "added" },
    ]);
    expect(removed.find((s) => s.id === "s-added")).toMatchObject({
      status: "deleted",
      statusBeforeDelete: "added",
      deleteReason: "dead_ball_after_point",
    });
    expect(removed.filter((s) => s.id !== "s-added")).toEqual(
      shots.filter((s) => s.id !== "s-added"),
    );
    expect(
      applyShotsRestored(removed, [{ id: "s-added", status: "added" }]),
    ).toEqual(shots);
  });
});

test.describe("add shot", () => {
  const point = labelSessionFixture().points[0];

  test("after a vendor stroke: event_id null, after_event_id its id, status added", () => {
    const plan = planAddedShot(point, "s-serve");
    expect(plan).toEqual({
      ok: true,
      write: {
        event_id: null,
        after_event_id: 101,
        status: "added",
        // The serve was Lee's (p1); the return is the opponent's.
        hitter: "p2",
        // Midway between the serve (2472.0) and the return (2473.1).
        video_time: 2472.55,
      },
    });
  });

  test("after an added stroke it inherits the nearest vendor stroke before it", () => {
    // s-added (no event id) follows event 102; the tombstone between is skipped.
    const plan = planAddedShot(point, "s-added");
    expect(plan).toMatchObject({
      ok: true,
      write: {
        event_id: null,
        after_event_id: 102,
        status: "added",
        hitter: "p2",
        // The rally's last stroke: no neighbour to sit between, so it is
        // timed half a second after s-added (2474.4) and sorts after it.
        video_time: 2474.9,
      },
    });
  });

  test("two strokes added in a row at the end keep the order they were added in", () => {
    const first = planAddedShot(point, "s-added");
    if (!("ok" in first)) throw new Error("plan refused");
    const added = {
      id: "s-added-2",
      eventId: null,
      afterEventId: first.write.after_event_id,
      status: "added" as const,
      hitter: first.write.hitter,
      videoTime: first.write.video_time,
    };
    const second = planAddedShot(
      { ...point, shots: [...point.shots, { ...point.shots[0], ...added }] },
      "s-added-2",
    );
    if (!("ok" in second)) throw new Error("plan refused");
    expect(second.write.video_time).toBeGreaterThan(first.write.video_time!);
  });

  test("with no stroke named it goes at the end of the rally", () => {
    expect(planAddedShot(point, null)).toEqual(planAddedShot(point, "s-added"));
  });

  test("after a missed first serve or a let it is the server's again", () => {
    const [serve, ...rest] = point.shots;
    for (const result of ["out", "net", "let"] as const) {
      const shots = [
        { ...serve, stroke: "first_serve" as const, result },
        ...rest,
      ];
      // Lee (p1) serves; the return would be p2's.
      expect(planAddedShot({ ...point, shots }, "s-serve")).toMatchObject({
        ok: true,
        write: { hitter: "p1" },
      });
    }
  });

  test("after a double fault it is still the opponent's", () => {
    const [serve, ...rest] = point.shots;
    const shots = [
      { ...serve, stroke: "second_serve" as const, result: "out" as const },
      ...rest,
    ];
    expect(planAddedShot({ ...point, shots }, "s-serve")).toMatchObject({
      ok: true,
      write: { hitter: "p2" },
    });
  });

  test("an empty rally's first stroke is the server's, after nothing", () => {
    const empty = { ...labelSessionFixture().points[3], shots: [] };
    expect(planAddedShot(empty, null)).toEqual({
      ok: true,
      write: {
        event_id: null,
        after_event_id: null,
        status: "added",
        hitter: "p2",
        video_time: null,
      },
    });
  });

  test("at the start it is the server's, half a second before the first stroke", () => {
    expect(planAddedShot(point, ADD_SHOT_AT_START)).toEqual({
      ok: true,
      write: {
        event_id: null,
        after_event_id: null,
        status: "added",
        // Lee (p1) serves the point.
        hitter: "p1",
        // The serve, s-serve, is at 2472.0.
        video_time: 2471.5,
      },
    });
  });

  test("refuses the start when the first stroke has no time", () => {
    const untimed = {
      ...point,
      shots: point.shots.map((s) =>
        s.id === "s-serve" ? { ...s, videoTime: null } : s,
      ),
    };
    expect(planAddedShot(untimed, ADD_SHOT_AT_START)).toHaveProperty("error");
  });

  test("at the start of an untimed rally it takes the film's time, so it sorts first", () => {
    const untimed = {
      ...point,
      shots: point.shots.map((s) => ({ ...s, videoTime: null })),
    };
    expect(planAddedShot(untimed, ADD_SHOT_AT_START, 2468.234)).toMatchObject({
      ok: true,
      write: { hitter: "p1", video_time: 2468.23 },
    });
    // The film's time is read for that case alone.
    expect(planAddedShot(point, ADD_SHOT_AT_START, 99)).toEqual(
      planAddedShot(point, ADD_SHOT_AT_START),
    );
    expect(planAddedShot(point, "s-serve", 99)).toEqual(
      planAddedShot(point, "s-serve"),
    );
  });

  test("refuses a tombstone, a stroke from elsewhere and a deleted point", () => {
    expect(planAddedShot(point, "s-phantom")).toHaveProperty("error");
    expect(planAddedShot(point, "s-ace")).toHaveProperty("error");
    expect(
      planAddedShot({ ...point, status: "deleted" }, "s-serve"),
    ).toHaveProperty("error");
  });
});

// ── Move a point ────────────────────────────────────────────────────────────

test.describe("the hitter H gives (switchedHitter)", () => {
  const rally = (hitter: "p1" | "p2" | null) => ({
    hitter,
    stroke: "forehand" as const,
    result: "in" as const,
  });
  const fault = (hitter: "p1" | "p2" | null) => ({
    hitter,
    stroke: "first_serve" as const,
    result: "net" as const,
  });

  test("a stroke with a hitter goes to the other player", () => {
    expect(switchedHitter({ hitter: "p1" }, rally("p1"), "p1")).toBe("p2");
    expect(switchedHitter({ hitter: "p2" }, null, "p2")).toBe("p1");
  });

  test("a stroke with none takes what an added stroke would", () => {
    // The opponent of the stroke before it.
    expect(switchedHitter({ hitter: null }, rally("p1"), "p1")).toBe("p2");
    // The rally's first: the point's server.
    expect(switchedHitter({ hitter: null }, null, "p2")).toBe("p2");
    // The stroke before has no hitter either: nothing to give.
    expect(switchedHitter({ hitter: null }, rally(null), "p1")).toBeNull();
    expect(switchedHitter({ hitter: null }, null, null)).toBeNull();
    // After a missed first serve: the server again, even one not named on it.
    expect(switchedHitter({ hitter: null }, fault("p1"), "p1")).toBe("p1");
    expect(switchedHitter({ hitter: null }, fault(null), "p2")).toBe("p2");
  });

  test("one rule with the add: planAddedShot seeds through hitterAfter", () => {
    expect(hitterAfter(rally("p2"), "p2")).toBe("p1");
    expect(hitterAfter(null, "p1")).toBe("p1");
    expect(hitterAfter(rally(null), "p1")).toBeNull();
  });
});

test.describe("move point", () => {
  /** A point with no strokes: a move only ever takes the server. */
  const unchangedP1 = {
    status: "unchanged" as const,
    server: "p1" as const,
    setNumber: 1,
    gameNumber: 3,
    serveSide: null,
    winner: "p1" as const,
    ending: "winner" as const,
    endedBy: "p1" as const,
    gameStartLocked: false,
    seed: null,
    shots: [],
  };
  /** The same point, seeded where it sits: set 1, game 3, p1 serving. */
  const seededP1 = {
    ...unchangedP1,
    seed: {
      set_number: 1,
      game_number: 3,
      server: "p1" as const,
      serve_side: null,
      winner: "p1" as const,
      ending: "winner" as const,
      ended_by: "p1" as const,
    },
  };

  test("moved away is edited; moved back to its seeded game is unchanged", () => {
    const away = planPointMove(
      seededP1,
      { setNumber: 1, gameNumber: 4 },
      "p1",
      false,
    );
    expect(away).toEqual({
      ok: true,
      write: { set_number: 1, game_number: 4, status: "edited" },
      shots: [],
    });
    const moved = { ...seededP1, gameNumber: 4, status: "edited" as const };
    expect(
      planPointMove(moved, { setNumber: 1, gameNumber: 3 }, "p1", false),
    ).toEqual({
      ok: true,
      write: { set_number: 1, game_number: 3, status: "unchanged" },
      shots: [],
    });
    // Back in its game but with a label still changed: stays edited.
    expect(
      planPointMove(
        { ...moved, winner: "p2" },
        { setNumber: 1, gameNumber: 3 },
        "p1",
        false,
      ),
    ).toMatchObject({ write: { status: "edited" } });
  });

  test("a server switched away and switched back counts as set back", () => {
    // Moved into game 4, whose server p2 it took on.
    const moved = {
      ...seededP1,
      gameNumber: 4,
      server: "p2" as const,
      status: "edited" as const,
    };
    expect(
      planPointMove(moved, { setNumber: 1, gameNumber: 3 }, "p1", true),
    ).toEqual({
      ok: true,
      write: {
        set_number: 1,
        game_number: 3,
        status: "unchanged",
        server: "p1",
      },
      shots: [],
    });
  });

  test("a server switch that the point's strokes contradict switches its players too", () => {
    // The fixture's P2: Lee's (p1) ace in game 1, seeded so. Game 2 is
    // Vargas's — moving there, the serve says Lee served, so every row
    // changes hands: the ace is Vargas's, and so is the point.
    const { points } = labelSessionFixture();
    const p2 = points.find((p) => p.id === FIXTURE_POINT_IDS.P2)!;
    const plan = planPointMove(p2, { setNumber: 1, gameNumber: 2 }, "p2", true);
    expect(plan).toEqual({
      ok: true,
      write: {
        set_number: 1,
        game_number: 2,
        status: "edited",
        server: "p2",
        winner: "p2",
        ended_by: "p2",
      },
      shots: [
        {
          id: "s-ace",
          hitter: "p2",
          status: "edited",
          status_before_delete: null,
          was: "kept",
        },
      ],
    });
    // Rows that already agree with the new server: the server alone.
    const agreeing = {
      ...p2,
      shots: p2.shots.map((shot) => ({ ...shot, hitter: "p2" as const })),
    };
    expect(
      planPointMove(agreeing, { setNumber: 1, gameNumber: 2 }, "p2", true),
    ).toEqual({
      ok: true,
      write: { set_number: 1, game_number: 2, status: "edited", server: "p2" },
      shots: [],
    });
    // The console's apply agrees with the plan.
    if ("error" in plan) throw new Error(plan.error);
    expect(applyPointMove(p2, plan.write)).toMatchObject({
      gameNumber: 2,
      server: "p2",
      winner: "p2",
      endedBy: "p2",
      status: "edited",
    });
  });

  test("into a game someone else serves: refused unless switchServer", () => {
    const refused = planPointMove(
      unchangedP1,
      { setNumber: 1, gameNumber: 4 },
      "p2",
      false,
    );
    expect(refused).toHaveProperty("error");

    const switched = planPointMove(
      unchangedP1,
      { setNumber: 1, gameNumber: 4 },
      "p2",
      true,
    );
    expect(switched).toEqual({
      ok: true,
      write: { set_number: 1, game_number: 4, status: "edited", server: "p2" },
      shots: [],
    });
  });

  test("a same-server move needs no confirm and leaves server alone", () => {
    expect(moveNeedsServerSwitch(unchangedP1, "p1")).toBe(false);
    expect(moveNeedsServerSwitch(unchangedP1, null)).toBe(false);
    expect(moveNeedsServerSwitch(unchangedP1, "p2")).toBe(true);
    for (const destination of ["p1", null] as const) {
      const plan = planPointMove(
        unchangedP1,
        { setNumber: 1, gameNumber: 2 },
        destination,
        false,
      );
      expect(plan).toEqual({
        ok: true,
        write: { set_number: 1, game_number: 2, status: "edited" },
        shots: [],
      });
    }
  });

  test("an edited or added point keeps its status; bad moves are refused", () => {
    expect(
      planPointMove(
        { ...unchangedP1, status: "added" },
        { setNumber: 1, gameNumber: 2 },
        "p1",
        false,
      ),
    ).toMatchObject({ write: { status: "added" } });
    expect(
      planPointMove(unchangedP1, { setNumber: 1, gameNumber: 3 }, "p1", false),
    ).toHaveProperty("error");
    expect(
      planPointMove(unchangedP1, { setNumber: 0, gameNumber: 3 }, null, false),
    ).toHaveProperty("error");
    expect(
      planPointMove(
        { ...unchangedP1, status: "deleted" },
        { setNumber: 1, gameNumber: 2 },
        null,
        false,
      ),
    ).toHaveProperty("error");
  });

  test("a game's server is its other points' majority, the earliest on a tie", () => {
    expect(gameServer([])).toBeNull();
    expect(gameServer([{ server: null, pointIndex: 0 }])).toBeNull();
    expect(
      gameServer([
        { server: "p2", pointIndex: 5 },
        { server: "p1", pointIndex: 6 },
        { server: "p2", pointIndex: 7 },
      ]),
    ).toBe("p2");
    expect(
      gameServer([
        { server: "p1", pointIndex: 9 },
        { server: "p2", pointIndex: 8 },
      ]),
    ).toBe("p2");
  });

  test("the console offers the games either side, each with its server", () => {
    const { points } = labelSessionFixture();
    const { P1, P2, P4 } = FIXTURE_POINT_IDS;
    // P1 and P2 share game 1·1; P3 is a tombstone; P4 is 1·2, Vargas serving.
    expect(neighbourGames(points, P1)).toEqual([]);
    expect(neighbourGames(points, P2)).toEqual([
      { setNumber: 1, gameNumber: 2 },
    ]);
    expect(neighbourGames(points, P4)).toEqual([
      { setNumber: 1, gameNumber: 1 },
    ]);
    expect(
      destinationServerIn(points, P2, { setNumber: 1, gameNumber: 2 }),
    ).toBe("p2");
    // The deleted P3 (also 1·1) is not asked.
    expect(
      destinationServerIn(points, P4, { setNumber: 1, gameNumber: 1 }),
    ).toBe("p1");
  });
});

test.describe("move point: the game's lock (game-boundary.ts)", () => {
  const locked = {
    status: "unchanged" as const,
    server: "p1" as const,
    setNumber: 1,
    gameNumber: 3,
    serveSide: null,
    winner: "p1" as const,
    ending: "winner" as const,
    endedBy: "p1" as const,
    gameStartLocked: true,
    seed: null,
    shots: [],
  };

  test("a move out leaves the lock behind; a move into a locked game touches nothing of it", () => {
    const out = planPointMove(
      locked,
      { setNumber: 1, gameNumber: 4 },
      "p1",
      false,
    );
    if ("error" in out) throw new Error(out.error);
    expect(out.write.game_start_locked).toBe(false);
    const moved = applyPointMove(
      { ...labelPoint(POINT_ID, 0), ...locked },
      out.write,
    );
    expect(moved.gameStartLocked).toBe(false);

    const plain = planPointMove(
      { ...locked, gameStartLocked: false },
      { setNumber: 1, gameNumber: 4 },
      "p1",
      false,
    );
    if ("error" in plain) throw new Error(plain.error);
    expect(plain.write).not.toHaveProperty("game_start_locked");
    expect(
      applyPointMove({ ...labelPoint(POINT_ID, 0), ...locked }, plain.write)
        .gameStartLocked,
    ).toBe(true);
  });
});

// ── Checked ─────────────────────────────────────────────────────────────────

test.describe("mark point checked", () => {
  const NOW = new Date("2026-09-28T12:00:00.000Z");

  test("sets checked_at to now, and Undo clears it", () => {
    expect(planPointChecked({ status: "edited" }, true, NOW)).toEqual({
      ok: true,
      write: { checked_at: "2026-09-28T12:00:00.000Z" },
    });
    expect(planPointChecked({ status: "edited" }, false, NOW)).toEqual({
      ok: true,
      write: { checked_at: null },
    });
    expect(planPointChecked({ status: "deleted" }, true, NOW)).toHaveProperty(
      "error",
    );
  });
});

// ── The services, over a fake client ───────────────────────────────────────

/** The point a shot belongs to when a test says nothing of it: blank. */
const OWNING_POINT = {
  id: POINT_ID,
  session_id: SESSION_ID,
  updated_at: "2026-10-01T10:00:00+00:00",
  status: "unchanged",
  status_before_delete: null,
  server: "p1",
  set_number: 1,
  game_number: 1,
  serve_side: null,
  winner: null,
  ending: null,
  ended_by: null,
  seed: null,
};

/**
 * A shot's row, the point's shot rows (`shots`) and the point's own row —
 * `OWNING_POINT` unless given, `null` for none. The point row takes each
 * successful `label_points` update, so the ending sync's re-read sees it.
 */
function fakeClient(rows: {
  shot?: Record<string, unknown> | null;
  point?: Record<string, unknown> | null;
  shots?: Record<string, unknown>[];
  gamePoints?: Record<string, unknown>[];
  sessionStatus?: string;
  marksEnabled?: boolean;
  /** The compare-and-set matched nothing — another tab got there first. */
  raced?: boolean;
}) {
  let point = rows.point === undefined ? OWNING_POINT : rows.point;
  return fakeLabelClient((call) => {
    if (call.op === "rpc") {
      return rows.raced
        ? { data: null, error: { message: "0 of 1", code: "LB409" } }
        : undefined;
    }
    if (call.op === "update") {
      if (rows.raced) return { data: [], error: null };
      if (call.table === "label_points" && point) {
        point = { ...point, ...call.values };
      }
      return undefined;
    }
    if (call.op === "insert") {
      return {
        data: { id: OTHER_SHOT, ...call.values, delete_reason: null },
        error: null,
      };
    }
    if (call.table === "label_sessions") {
      return {
        data: {
          status: rows.sessionStatus ?? "labelling",
          marks_enabled: rows.marksEnabled ?? false,
        },
        error: null,
      };
    }
    if (call.table === "label_shots") {
      // A read by id list answers with those of the point's rows.
      const ids = call.in?.id;
      if (ids) {
        return {
          data: (rows.shots ?? []).filter((s) => ids.includes(s.id)),
          error: null,
        };
      }
      return "label_point_id" in call.filters || call.in?.label_point_id
        ? { data: rows.shots ?? [], error: null }
        : { data: rows.shot ?? null, error: null };
    }
    if (call.table === "label_points") {
      if ("game_number" in call.filters) {
        return { data: rows.gamePoints ?? [], error: null };
      }
      // A move reads its points by id list.
      if (call.in?.id) return { data: point ? [point] : [], error: null };
      return { data: point, error: null };
    }
    return undefined;
  });
}

const ADMIN = {
  requireLabelActor: async () => ({ id: "admin", kind: "admin" as const }),
};
const NOBODY = { requireLabelActor: async () => null };

test.describe("the services", () => {
  test("every entry point refuses without an admin, before a client is built", async () => {
    let built = 0;
    const deps = {
      ...NOBODY,
      createAdminClient: () => {
        built += 1;
        return fakeClient({}).supabase;
      },
    };
    const results = await Promise.all([
      deleteLabelShot(SHOT_ID, "other", deps),
      restoreLabelShot(SHOT_ID, deps),
      removeLabelShotsAfter(SHOT_ID, deps),
      restoreLabelShots([SHOT_ID], deps),
      addLabelShot(POINT_ID, null, null, null, deps),
      deleteLabelPoint(POINT_ID, deps),
      moveLabelPoint(POINT_ID, { setNumber: 1, gameNumber: 2 }, false, deps),
      markLabelPointChecked(POINT_ID, deps),
      unmarkLabelPointChecked(POINT_ID, deps),
    ]);
    for (const result of results) {
      expect(result).toEqual({
        error: "You don't have access to this session.",
      });
    }
    expect(built).toBe(0);
  });

  test("delete writes the tombstone, compare-and-set on the status read", async () => {
    const fake = fakeClient({
      shot: {
        id: SHOT_ID,
        session_id: SESSION_ID,
        status: "edited",
        status_before_delete: null,
        event_id: 102,
      },
    });
    const result = await writeLabelShotDelete({
      supabase: fake.supabase,
      shotId: SHOT_ID,
      reason: "not_a_stroke",
    });
    expect(result).toEqual({ ok: true, status: "deleted" });
    expect(fake.calls.filter((c) => c.op === "update")).toEqual([
      {
        table: "label_shots",
        op: "update",
        values: {
          status: "deleted",
          status_before_delete: "edited",
          delete_reason: "not_a_stroke",
        },
        filters: { id: SHOT_ID, status: "edited" },
      },
    ]);
  });

  test("Undo restores the remembered status and clears the reason", async () => {
    const fake = fakeClient({
      shot: {
        id: SHOT_ID,
        session_id: SESSION_ID,
        status: "deleted",
        status_before_delete: "edited",
        event_id: 102,
      },
    });
    expect(
      await writeLabelShotRestore({ supabase: fake.supabase, shotId: SHOT_ID }),
    ).toEqual({ ok: true, status: "edited" });
    expect(fake.calls.find((c) => c.op === "update")?.values).toEqual({
      status: "edited",
      status_before_delete: null,
      delete_reason: null,
    });
  });

  test("a delete, an Undo and an add each settle the point's ending in the same call, after the stroke's own write", async () => {
    // Lee's serve, Vargas's return in, Lee's forehand out: Vargas's point on
    // Lee's error. Delete the forehand and the point ends on the return.
    const serve = labelShotRow(OTHER_SHOT, POINT_ID, {
      stroke: "first_serve",
      video_time: 1,
    });
    const back = labelShotRow(
      "cccccccc-cccc-4ccc-8ccc-000000000002",
      POINT_ID,
      {
        hitter: "p2",
        stroke: "backhand",
        video_time: 2,
      },
    );
    const last = labelShotRow(SHOT_ID, POINT_ID, {
      result: "out",
      video_time: 3,
    });
    const point = {
      ...OWNING_POINT,
      winner: "p2",
      ending: "error",
      ended_by: "p1",
    };

    const deleted = fakeClient({
      shot: { ...last, session_id: SESSION_ID },
      shots: [serve, back, last],
      point,
    });
    expect(
      await writeLabelShotDelete({
        supabase: deleted.supabase,
        shotId: SHOT_ID,
        reason: "not_a_stroke",
      }),
    ).toEqual({
      ok: true,
      status: "deleted",
      point: {
        ending: "winner",
        endedBy: "p2",
        winner: "p2",
        status: "edited",
      },
    });
    expect(
      deleted.calls
        .filter((c) => c.op === "update")
        .map((c) => [c.table, c.values]),
    ).toEqual([
      [
        "label_shots",
        {
          status: "deleted",
          status_before_delete: "kept",
          delete_reason: "not_a_stroke",
        },
      ],
      ["label_points", { ending: "winner", ended_by: "p2", status: "edited" }],
    ]);
    // Compare-and-set on the `updated_at` the point was read with.
    expect(deleted.calls.at(-1)?.filters).toEqual({
      id: POINT_ID,
      updated_at: OWNING_POINT.updated_at,
    });

    // Undo it: the forehand is the last stroke again, out, so Lee's error.
    const restored = fakeClient({
      shot: {
        ...last,
        session_id: SESSION_ID,
        status: "deleted",
        status_before_delete: "kept",
      },
      shots: [serve, back, { ...last, status: "deleted" }],
      point: { ...point, ending: "winner", ended_by: "p2" },
    });
    expect(
      await writeLabelShotRestore({
        supabase: restored.supabase,
        shotId: SHOT_ID,
      }),
    ).toEqual({
      ok: true,
      status: "kept",
      point: { ending: "error", endedBy: "p1", winner: "p2", status: "edited" },
    });

    // Add a stroke after the forehand: Vargas's, with no result yet, so the
    // rows read her as the winner of the point she holds.
    const added = fakeClient({
      point: { ...point, server: "p1" },
      shots: [serve, back, last],
    });
    const result = await writeLabelShotAdd({
      supabase: added.supabase,
      pointId: POINT_ID,
      afterShotId: null,
    });
    expect(result).toMatchObject({
      ok: true,
      shot: { hitter: "p2", status: "added" },
      point: { ending: "winner", endedBy: "p2", winner: "p2" },
    });
    // The point's rows are read alongside its session's gate.
    expect(added.calls.map((c) => [c.table, c.op])).toEqual([
      ["label_points", "select"],
      ["label_shots", "select"],
      ["label_sessions", "select"],
      ["label_shots", "insert"],
      ["label_points", "select"],
      ["label_points", "update"],
    ]);

    // A stroke change that leaves the rows saying the same thing — the serve
    // deleted, the forehand still Lee's error: the shot's write alone, and no
    // point in the answer.
    const same = fakeClient({
      shot: { ...serve, session_id: SESSION_ID },
      shots: [serve, back, last],
      point,
    });
    expect(
      await writeLabelShotDelete({
        supabase: same.supabase,
        shotId: serve.id,
        reason: "not_a_stroke",
      }),
    ).toEqual({ ok: true, status: "deleted" });
    expect(same.calls.filter((c) => c.op === "update")).toHaveLength(1);
  });

  test("Remove N tombstones every live stroke after one in a single call, then the point's ending once", async () => {
    // Lee's serve, Vargas's return out, then Lee's swing, a tombstone and
    // Vargas's edited swing: the two live ones were hit after the point.
    const AFTER_1 = "cccccccc-cccc-4ccc-8ccc-000000000011";
    const GONE = "cccccccc-cccc-4ccc-8ccc-000000000012";
    const AFTER_2 = "cccccccc-cccc-4ccc-8ccc-000000000013";
    const serve = labelShotRow(OTHER_SHOT, POINT_ID, {
      stroke: "first_serve",
      video_time: 1,
    });
    const back = labelShotRow(SHOT_ID, POINT_ID, {
      hitter: "p2",
      stroke: "backhand",
      result: "out",
      video_time: 2,
    });
    const rows = [
      serve,
      back,
      labelShotRow(AFTER_1, POINT_ID, { result: null, video_time: 3 }),
      labelShotRow(GONE, POINT_ID, {
        status: "deleted",
        status_before_delete: "kept",
        delete_reason: "other",
        video_time: 4,
      }),
      labelShotRow(AFTER_2, POINT_ID, {
        hitter: "p2",
        result: null,
        status: "edited",
        video_time: 5,
      }),
    ];
    const anchor = { ...back, session_id: SESSION_ID };
    const point = {
      ...OWNING_POINT,
      winner: "p1",
      ending: "winner",
      ended_by: "p1",
    };

    const fake = fakeClient({ shot: anchor, shots: rows, point });
    expect(
      await writeLabelShotsRemoveAfter({
        supabase: fake.supabase,
        shotId: SHOT_ID,
      }),
    ).toEqual({
      ok: true,
      removed: [
        { id: AFTER_1, statusBeforeDelete: "kept" },
        { id: AFTER_2, statusBeforeDelete: "edited" },
      ],
      // The return, out, right after the serve: a service winner.
      point: {
        ending: "service_winner",
        endedBy: "p2",
        winner: "p1",
        status: "edited",
      },
    });
    const tombstone = (id: string, was: string) => ({
      table: "label_shots",
      op: "update",
      values: {
        status: "deleted",
        status_before_delete: was,
        delete_reason: "dead_ball_after_point",
      },
      filters: { id, status: was },
    });
    expect(fake.calls.filter((c) => c.op === "update")).toEqual([
      tombstone(AFTER_1, "kept"),
      tombstone(AFTER_2, "edited"),
      {
        table: "label_points",
        op: "update",
        values: { ending: "service_winner", ended_by: "p2", status: "edited" },
        filters: { id: POINT_ID, updated_at: OWNING_POINT.updated_at },
      },
    ]);
    for (const call of fake.calls) {
      expect(call.table).toMatch(/^label_(points|shots|sessions)$/);
    }

    // Nothing live after the last stroke, a tombstone as the anchor, a
    // complete session and a race: refused, and nothing written past the
    // refusal.
    const last = { ...rows[4], session_id: SESSION_ID };
    const none = fakeClient({ shot: last, shots: rows, point });
    expect(
      await writeLabelShotsRemoveAfter({
        supabase: none.supabase,
        shotId: AFTER_2,
      }),
    ).toEqual({ error: "There is no live shot after this one to remove." });
    expect(none.calls.some((c) => c.op === "update")).toBe(false);

    const gone = fakeClient({
      shot: { ...rows[3], session_id: SESSION_ID },
      shots: rows,
      point,
    });
    expect(
      await writeLabelShotsRemoveAfter({
        supabase: gone.supabase,
        shotId: GONE,
      }),
    ).toEqual({
      error: "Restore this shot before removing the shots after it.",
    });

    const frozen = fakeClient({
      shot: anchor,
      shots: rows,
      point,
      sessionStatus: "complete",
    });
    expect(
      await writeLabelShotsRemoveAfter({
        supabase: frozen.supabase,
        shotId: SHOT_ID,
      }),
    ).toHaveProperty("error");
    expect(frozen.calls.some((c) => c.op === "update")).toBe(false);

    const raced = fakeClient({ shot: anchor, shots: rows, point, raced: true });
    expect(
      await writeLabelShotsRemoveAfter({
        supabase: raced.supabase,
        shotId: SHOT_ID,
      }),
    ).toEqual({ error: "This row changed in another tab. Reload to see it." });
    expect(raced.calls.filter((c) => c.op === "update")).toHaveLength(1);

    expect(
      await writeLabelShotsRemoveAfter({
        supabase: fake.supabase,
        shotId: "x",
      }),
    ).toEqual({ error: "Invalid shot id." });
  });

  test("Restore N puts a removal's tombstones back in a single call, every plan checked before the first write", async () => {
    const AFTER_1 = "cccccccc-cccc-4ccc-8ccc-000000000011";
    const AFTER_2 = "cccccccc-cccc-4ccc-8ccc-000000000013";
    const ELSEWHERE = "cccccccc-cccc-4ccc-8ccc-000000000099";
    const serve = labelShotRow(OTHER_SHOT, POINT_ID, {
      stroke: "first_serve",
      video_time: 1,
    });
    const back = labelShotRow(SHOT_ID, POINT_ID, {
      hitter: "p2",
      stroke: "backhand",
      result: "out",
      video_time: 2,
    });
    const dead = (id: string, was: string, fields: Record<string, unknown>) =>
      labelShotRow(id, POINT_ID, {
        status: "deleted",
        status_before_delete: was,
        delete_reason: "dead_ball_after_point",
        result: null,
        ...fields,
      });
    const rows = [
      serve,
      back,
      dead(AFTER_1, "kept", { video_time: 3 }),
      dead(AFTER_2, "edited", { hitter: "p2", video_time: 4 }),
      // A tombstone of another point: never restored with these.
      { ...dead(ELSEWHERE, "kept", {}), label_point_id: "other-point" },
    ];
    const point = {
      ...OWNING_POINT,
      winner: "p1",
      ending: "service_winner",
      ended_by: "p2",
    };

    const fake = fakeClient({ shots: rows, point });
    expect(
      await writeLabelShotsRestore({
        supabase: fake.supabase,
        shotIds: [AFTER_1, AFTER_2, AFTER_1],
      }),
    ).toEqual({
      ok: true,
      restored: [
        { id: AFTER_1, status: "kept" },
        { id: AFTER_2, status: "edited" },
      ],
      // Vargas's swing, with nothing on it, is the last stroke again: by
      // the side the point says lost, so her error.
      point: { ending: "error", endedBy: "p2", winner: "p1", status: "edited" },
    });
    const restore = (id: string, status: string) => ({
      table: "label_shots",
      op: "update",
      values: { status, status_before_delete: null, delete_reason: null },
      filters: { id, status: "deleted" },
    });
    expect(fake.calls.filter((c) => c.op === "update")).toEqual([
      restore(AFTER_1, "kept"),
      restore(AFTER_2, "edited"),
      {
        table: "label_points",
        op: "update",
        values: { ending: "error", ended_by: "p2", status: "edited" },
        filters: { id: POINT_ID, updated_at: OWNING_POINT.updated_at },
      },
    ]);
    // The rows were read by id list first, the session's gate after.
    expect(fake.calls[0]).toMatchObject({
      table: "label_shots",
      op: "select",
      in: { id: [AFTER_1, AFTER_2] },
    });
    for (const call of fake.calls) {
      expect(call.table).toMatch(/^label_(points|shots|sessions)$/);
    }

    // A live stroke among the ids, ids of two points, one not found, and a
    // list that is empty or malformed: refused before any write.
    const live = fakeClient({ shots: rows, point });
    expect(
      await writeLabelShotsRestore({
        supabase: live.supabase,
        shotIds: [AFTER_1, SHOT_ID],
      }),
    ).toEqual({ error: "This shot is not deleted." });
    expect(live.calls.some((c) => c.op === "update")).toBe(false);

    const twoPoints = fakeClient({ shots: rows, point });
    expect(
      await writeLabelShotsRestore({
        supabase: twoPoints.supabase,
        shotIds: [AFTER_1, ELSEWHERE],
      }),
    ).toEqual({ error: "The shots to restore must all be of one point." });
    expect(twoPoints.calls.some((c) => c.op === "update")).toBe(false);

    const missing = fakeClient({ shots: rows, point });
    expect(
      await writeLabelShotsRestore({
        supabase: missing.supabase,
        shotIds: [AFTER_1, "cccccccc-cccc-4ccc-8ccc-000000000077"],
      }),
    ).toEqual({ error: "Shot not found." });

    for (const bad of [[], ["x"], "not a list", [AFTER_1, 7]]) {
      expect(
        await writeLabelShotsRestore({ supabase: fake.supabase, shotIds: bad }),
      ).toEqual({ error: "Invalid shot ids." });
    }
  });

  test("a race, a complete session and a missing row are refused", async () => {
    const shot = {
      id: SHOT_ID,
      session_id: SESSION_ID,
      status: "kept",
      status_before_delete: null,
      event_id: 101,
    };
    const raced = fakeClient({ shot, raced: true });
    expect(
      await writeLabelShotDelete({
        supabase: raced.supabase,
        shotId: SHOT_ID,
        reason: "other",
      }),
    ).toEqual({ error: "This row changed in another tab. Reload to see it." });

    const frozen = fakeClient({ shot, sessionStatus: "complete" });
    expect(
      await writeLabelShotDelete({
        supabase: frozen.supabase,
        shotId: SHOT_ID,
        reason: "other",
      }),
    ).toHaveProperty("error");
    expect(frozen.calls.some((c) => c.op === "update")).toBe(false);

    const missing = fakeClient({ shot: null });
    expect(
      await writeLabelShotRestore({
        supabase: missing.supabase,
        shotId: SHOT_ID,
      }),
    ).toEqual({ error: "Shot not found." });
  });

  test("add inserts an added row after the named stroke", async () => {
    const fake = fakeClient({
      point: {
        id: POINT_ID,
        session_id: SESSION_ID,
        status: "unchanged",
        status_before_delete: null,
        server: "p1",
        set_number: 1,
        game_number: 1,
      },
      shots: [
        {
          id: SHOT_ID,
          label_point_id: POINT_ID,
          event_id: 501,
          after_event_id: null,
          status: "kept",
          status_before_delete: null,
          delete_reason: null,
          hitter: "p1",
          stroke: "first_serve",
          result: "in",
          contact_x: null,
          contact_y: null,
          landing_x: null,
          landing_y: null,
          video_time: 100,
        },
      ],
    });
    const result = await writeLabelShotAdd({
      supabase: fake.supabase,
      pointId: POINT_ID,
      afterShotId: SHOT_ID,
    });
    const insert = fake.calls.find((c) => c.op === "insert");
    expect(insert).toMatchObject({
      table: "label_shots",
      values: {
        session_id: SESSION_ID,
        label_point_id: POINT_ID,
        event_id: null,
        after_event_id: 501,
        status: "added",
        hitter: "p2",
        video_time: 100.5,
      },
    });
    expect(result).toMatchObject({
      ok: true,
      shot: {
        id: OTHER_SHOT,
        eventId: null,
        afterEventId: 501,
        status: "added",
        hitter: "p2",
      },
    });
    // The console's own id is the row's, so the row it drew is the one saved;
    // anything that is not a uuid is refused before a read.
    const named = await writeLabelShotAdd({
      supabase: fake.supabase,
      pointId: POINT_ID,
      afterShotId: SHOT_ID,
      shotId: OTHER_SHOT,
    });
    expect(named).toMatchObject({ ok: true });
    expect(
      fake.calls.filter((c) => c.op === "insert").at(-1)?.values,
    ).toMatchObject({ id: OTHER_SHOT, label_point_id: POINT_ID });
    expect(
      await writeLabelShotAdd({
        supabase: fake.supabase,
        pointId: POINT_ID,
        afterShotId: SHOT_ID,
        shotId: "not-an-id",
      }),
    ).toEqual({ error: "Invalid shot id." });
  });

  const pointRow = {
    id: POINT_ID,
    session_id: SESSION_ID,
    status: "unchanged",
    status_before_delete: null,
    server: "p1",
    set_number: 1,
    game_number: 3,
  };

  test("move refuses a server change without switchServer, writing nothing", async () => {
    const fake = fakeClient({
      point: pointRow,
      gamePoints: [{ server: "p2", point_index: 20 }],
    });
    const result = await writeLabelPointMove({
      supabase: fake.supabase,
      pointId: POINT_ID,
      to: { setNumber: 1, gameNumber: 4 },
      switchServer: false,
    });
    expect(result).toHaveProperty("error");
    expect(fake.calls.some((c) => c.op === "update" || c.op === "rpc")).toBe(
      false,
    );
    // It asked the destination game's live points (the moved ones are left
    // out of the count by id, in the plan).
    expect(
      fake.calls.find(
        (c) => c.table === "label_points" && "game_number" in c.filters,
      ),
    ).toMatchObject({
      filters: { session_id: SESSION_ID, set_number: 1, game_number: 4 },
      negated: { status: "deleted" },
    });
  });

  test("a switch the strokes contradict flips the point and its strokes in ONE transactional write, grouped — label_points and label_shots, no delete", async () => {
    const shotRow = (id: string, fields: Record<string, unknown>) =>
      labelShotRow(id, POINT_ID, fields);
    const fake = fakeClient({
      point: { ...pointRow, winner: "p1", ended_by: "p2", seed: null },
      gamePoints: [{ server: "p2", point_index: 20 }],
      shots: [
        shotRow(SHOT_ID, {
          event_id: 1,
          hitter: "p1",
          stroke: "first_serve",
          video_time: 1,
        }),
        shotRow(OTHER_SHOT, {
          event_id: 2,
          hitter: "p2",
          stroke: "backhand",
          video_time: 2,
        }),
        shotRow("dddddddd-dddd-4ddd-8ddd-dddddddddddd", {
          event_id: 3,
          hitter: "p1",
          stroke: "forehand",
          video_time: 3,
          status: "deleted",
          status_before_delete: "kept",
          delete_reason: "other",
        }),
        shotRow("eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee", {
          event_id: null,
          hitter: "p2",
          stroke: "forehand",
          video_time: 4,
          status: "added",
          seed: null,
        }),
      ],
    });
    const result = await writeLabelPointMove({
      supabase: fake.supabase,
      pointId: POINT_ID,
      to: { setNumber: 1, gameNumber: 4 },
      switchServer: true,
    });
    expect(result).toEqual({
      ok: true,
      status: "edited",
      server: "p2",
      setNumber: 1,
      gameNumber: 4,
      winner: "p2",
      endedBy: "p1",
      gameStartLocked: false,
      shots: [
        {
          id: SHOT_ID,
          hitter: "p2",
          status: "edited",
          status_before_delete: null,
          was: "kept",
        },
        {
          id: OTHER_SHOT,
          hitter: "p1",
          status: "edited",
          status_before_delete: null,
          was: "kept",
        },
        {
          id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd",
          hitter: "p2",
          status: "deleted",
          status_before_delete: "edited",
          was: "deleted",
        },
        {
          id: "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee",
          hitter: "p1",
          status: "added",
          status_before_delete: null,
          was: "added",
        },
      ],
    });
    // One transaction: the point first, guarded on the status it was read
    // with, then one write per distinct value tuple, by id list, in the order
    // the tuples first appear, each guarded on its strokes' status as read.
    // `was` itself is never a column written.
    expect(fake.calls.filter((c) => c.op === "update")).toEqual([]);
    expect(appliedOps(fake.calls)).toEqual([
      {
        op: "update",
        table: "label_points",
        ids: [POINT_ID],
        set: {
          set_number: 1,
          game_number: 4,
          status: "edited",
          server: "p2",
          winner: "p2",
          ended_by: "p1",
        },
        expect_status: "unchanged",
      },
      {
        op: "update",
        table: "label_shots",
        ids: [SHOT_ID],
        set: { hitter: "p2", status: "edited", status_before_delete: null },
        expect_status: "kept",
      },
      {
        op: "update",
        table: "label_shots",
        ids: [OTHER_SHOT],
        set: { hitter: "p1", status: "edited", status_before_delete: null },
        expect_status: "kept",
      },
      {
        op: "update",
        table: "label_shots",
        ids: ["dddddddd-dddd-4ddd-8ddd-dddddddddddd"],
        set: {
          hitter: "p2",
          status: "deleted",
          status_before_delete: "edited",
        },
        expect_status: "deleted",
      },
      {
        op: "update",
        table: "label_shots",
        ids: ["eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"],
        set: { hitter: "p1", status: "added", status_before_delete: null },
        expect_status: "added",
      },
    ]);
    for (const call of fake.calls) {
      expect(call.table).toMatch(
        /^(label_(points|shots|sessions)|label_apply_edit)$/,
      );
      expect(["select", "rpc"]).toContain(call.op);
    }
  });

  test("a point that races away is not moved, and no stroke is touched — the one write rolls back whole", async () => {
    const fake = fakeClient({
      point: pointRow,
      gamePoints: [{ server: "p2", point_index: 20 }],
      shots: [
        labelShotRow(SHOT_ID, POINT_ID, {
          stroke: "first_serve",
          video_time: 1,
          seed: null,
        }),
      ],
      raced: true,
    });
    expect(
      await writeLabelPointMove({
        supabase: fake.supabase,
        pointId: POINT_ID,
        to: { setNumber: 1, gameNumber: 4 },
        switchServer: true,
      }),
    ).toEqual({ error: "This row changed in another tab. Reload to see it." });
    expect(
      fake.calls.filter((c) => c.op !== "select").map((c) => c.op),
    ).toEqual(["rpc"]);
  });

  test("a dragged header's points move in ONE write, each counting the ones moved before it", async () => {
    const SECOND = "cccccccc-cccc-4ccc-8ccc-000000000002";
    const first = { ...pointRow, point_index: 5, winner: null, seed: null };
    const second = { ...first, id: SECOND, point_index: 6 };
    const fake = fakeLabelClient((call) => {
      if (call.op === "rpc") return undefined;
      if (call.table === "label_sessions") {
        return {
          data: { status: "labelling", marks_enabled: false },
          error: null,
        };
      }
      if (call.table === "label_shots") return { data: [], error: null };
      if ("game_number" in call.filters) {
        // Game 4 as read: one point of its own, served by p2 — the first
        // moved point joins it on p2, and the second counts both.
        return {
          data: [{ id: "x", server: "p2", point_index: 20 }],
          error: null,
        };
      }
      return { data: [second, first], error: null };
    });
    const result = await writeLabelPointsMove({
      supabase: fake.supabase,
      pointIds: [POINT_ID, SECOND],
      to: { setNumber: 1, gameNumber: 4 },
      switchServer: true,
    });
    expect(result).toMatchObject({
      ok: true,
      moves: [
        { id: POINT_ID, server: "p2", setNumber: 1, gameNumber: 4 },
        { id: SECOND, server: "p2", setNumber: 1, gameNumber: 4 },
      ],
    });
    // Reads: the points, then the gate, the game and the strokes side by
    // side; then one transaction.
    expect(fake.calls.map((c) => [c.table, c.op])).toEqual([
      ["label_points", "select"],
      ["label_sessions", "select"],
      ["label_points", "select"],
      ["label_shots", "select"],
      ["label_apply_edit", "rpc"],
    ]);
    expect(fake.calls[0].in).toEqual({ id: [POINT_ID, SECOND] });
    const ops = appliedOps(fake.calls) as {
      ids: string[];
      set: Record<string, unknown>;
      expect_status: string;
    }[];
    expect(ops.map((op) => [op.ids, op.set.server, op.expect_status])).toEqual([
      [[POINT_ID], "p2", "unchanged"],
      [[SECOND], "p2", "unchanged"],
    ]);

    // Refusals before anything is read.
    for (const pointIds of [
      [],
      "nope",
      ["bad"],
      new Array(201).fill(POINT_ID),
    ]) {
      expect(
        await writeLabelPointsMove({
          supabase: fake.supabase,
          pointIds,
          to: { setNumber: 1, gameNumber: 4 },
          switchServer: true,
        }),
      ).toHaveProperty("error");
    }
  });

  test("a dragged header's lock lands in the ONE write with the moves", async () => {
    const SECOND = "cccccccc-cccc-4ccc-8ccc-000000000002";
    const LOCK = "cccccccc-cccc-4ccc-8ccc-000000000003";
    const OLD = "cccccccc-cccc-4ccc-8ccc-000000000004";
    const first = { ...pointRow, point_index: 5, winner: null, seed: null };
    const second = { ...first, id: SECOND, point_index: 6 };
    const lockRow = { ...first, id: LOCK, point_index: 7, game_number: 4 };
    const oldRow = {
      ...first,
      id: OLD,
      point_index: 8,
      game_number: 4,
      game_start_locked: true,
    };
    const client = () =>
      fakeLabelClient((call) => {
        if (call.op === "rpc") return undefined;
        if (call.table === "label_sessions") {
          return {
            data: { status: "labelling", marks_enabled: false },
            error: null,
          };
        }
        if (call.table === "label_shots") return { data: [], error: null };
        if ("game_number" in call.filters) {
          return {
            data: [{ id: "x", server: "p1", point_index: 20 }],
            error: null,
          };
        }
        const ids = call.in?.id ?? [];
        return {
          data: [second, first, lockRow, oldRow].filter((row) =>
            ids.includes(row.id),
          ),
          error: null,
        };
      });
    type Op = {
      ids: string[];
      set: Record<string, unknown>;
      expect_status: string;
    };

    // The header moved up: the new first point is one of the moved points,
    // and takes the lock on its own write.
    const up = client();
    const moved = await writeLabelPointsMove({
      supabase: up.supabase,
      pointIds: [POINT_ID, SECOND],
      to: { setNumber: 1, gameNumber: 4 },
      switchServer: true,
      lock: { lockPointId: POINT_ID, unlockPointIds: [OLD] },
    });
    expect(moved).toMatchObject({
      ok: true,
      moves: [
        { id: POINT_ID, gameStartLocked: true },
        { id: SECOND, gameStartLocked: false },
      ],
    });
    expect(up.calls[0].in).toEqual({ id: [POINT_ID, SECOND, OLD] });
    const upOps = appliedOps(up.calls) as Op[];
    expect(
      upOps.map((op) => [op.ids, op.set.game_start_locked, op.expect_status]),
    ).toEqual([
      [[POINT_ID], true, "unchanged"],
      [[SECOND], undefined, "unchanged"],
      [[OLD], false, "unchanged"],
    ]);
    expect(upOps[0].set).toMatchObject({ set_number: 1, game_number: 4 });
    expect(up.calls.filter((c) => c.op === "rpc")).toHaveLength(1);

    // The header moved down: the new first point stays in its game, so the
    // lock is its own row in the same transaction.
    const down = client();
    await writeLabelPointsMove({
      supabase: down.supabase,
      pointIds: [POINT_ID],
      to: { setNumber: 1, gameNumber: 4 },
      switchServer: true,
      lock: { lockPointId: LOCK, unlockPointIds: [] },
    });
    const downOps = appliedOps(down.calls) as Op[];
    expect(downOps.map((op) => [op.ids, op.set])).toEqual([
      [[POINT_ID], { set_number: 1, game_number: 4, status: "edited" }],
      [[LOCK], { game_start_locked: true }],
    ]);

    // A malformed lock is refused before anything is read.
    const bad = client();
    expect(
      await writeLabelPointsMove({
        supabase: bad.supabase,
        pointIds: [POINT_ID],
        to: { setNumber: 1, gameNumber: 4 },
        switchServer: true,
        lock: { lockPointId: 7 },
      }),
    ).toHaveProperty("error");
    expect(bad.calls).toEqual([]);
  });

  test("checked sets checked_at, and unchecking clears it", async () => {
    const deps = (fake: ReturnType<typeof fakeClient>) => ({
      ...ADMIN,
      createAdminClient: () => fake.supabase,
    });
    const marking = fakeClient({ point: pointRow });
    const marked = await markLabelPointChecked(POINT_ID, deps(marking));
    expect(marked).toMatchObject({ ok: true });
    const at = (marked as { checkedAt: string }).checkedAt;
    expect(Number.isNaN(Date.parse(at))).toBe(false);
    expect(marking.calls.find((c) => c.op === "update")?.values).toEqual({
      checked_at: at,
    });

    const clearing = fakeClient({ point: pointRow });
    expect(await unmarkLabelPointChecked(POINT_ID, deps(clearing))).toEqual({
      ok: true,
      checkedAt: null,
    });
    expect(clearing.calls.find((c) => c.op === "update")?.values).toEqual({
      checked_at: null,
    });

    const tombstone = fakeClient({ point: { ...pointRow, status: "deleted" } });
    expect(
      await markLabelPointChecked(POINT_ID, deps(tombstone)),
    ).toHaveProperty("error");
  });

  test("every service call stays on label_points / label_shots / label_sessions", async () => {
    const fake = fakeClient({
      point: pointRow,
      shot: {
        id: SHOT_ID,
        session_id: SESSION_ID,
        status: "kept",
        status_before_delete: null,
        event_id: 1,
      },
    });
    const deps = { ...ADMIN, createAdminClient: () => fake.supabase };
    await deleteLabelShot(SHOT_ID, "other", deps);
    await deleteLabelPoint(POINT_ID, deps);
    await markLabelPointChecked(POINT_ID, deps);
    expect(fake.calls.length).toBeGreaterThan(0);
    for (const call of fake.calls) {
      expect(call.table).toMatch(/^label_(points|shots|sessions)$/);
      expect(["select", "update", "insert"]).toContain(call.op);
    }
  });
});

test("no operation issues a SQL DELETE on a label_* row", () => {
  for (const file of [
    "src/lib/services/labels/operations.ts",
    "src/lib/services/labels/operations-session.ts",
    "src/lib/services/labels/edit-session.ts",
    "src/lib/services/labels/reset.ts",
    "src/lib/services/labels/reset-session.ts",
    "src/lib/services/labels/site-removal.ts",
    "src/lib/services/labels/site-removal-session.ts",
    "src/lib/services/labels/suggestions.ts",
    "src/lib/services/labels/suggestions-session.ts",
    "src/lib/services/labels/point-insert.ts",
    "src/lib/services/labels/point-insert-session.ts",
    "src/lib/services/labels/game-shift.ts",
    "src/lib/services/labels/game-shift-session.ts",
    "src/lib/services/labels/session-fields.ts",
    "src/lib/services/labels/session-fields-session.ts",
    "src/lib/services/labels/point-split.ts",
    "src/lib/services/labels/point-split-session.ts",
    "src/lib/services/labels/point-combine.ts",
    "src/lib/services/labels/point-combine-session.ts",
    "src/lib/services/labels/player-swap.ts",
    "src/lib/services/labels/player-swap-session.ts",
    "src/app/admin/labels/actions.ts",
  ]) {
    const source = readFileSync(path.resolve(file), "utf8");
    expect(source, file).not.toMatch(/\.delete\s*\(/);
  }
});

test("a game is named by its place in its set, not the match's count", () => {
  let row = 0;
  const at = (setNumber: number, gameNumber: number) => ({
    status: "unchanged" as const,
    setNumber,
    gameNumber,
    pointIndex: row++,
  });
  const points = [at(1, 1), at(1, 12), at(2, 13), at(2, 14), at(2, 23)];
  expect(gameInSetOf(points, { setNumber: 1, gameNumber: 12 })).toBe(2);
  expect(gameInSetOf(points, { setNumber: 2, gameNumber: 13 })).toBe(1);
  expect(gameInSetOf(points, { setNumber: 2, gameNumber: 23 })).toBe(3);
  // A deleted point holds no game.
  expect(
    gameInSetOf([...points, { ...at(2, 20), status: "deleted" as const }], {
      setNumber: 2,
      gameNumber: 23,
    }),
  ).toBe(3);
});

test("a game's place is its row order: a started game's number is a key", () => {
  // Ivan H v Jasper Mok's set 1: games started by hand run 1, 2, 5, 3, 6, 4
  // down the rail.
  let row = 0;
  const points = [1, 2, 5, 3, 6, 4].flatMap((gameNumber) =>
    [0, 1].map(() => ({
      status: "unchanged" as const,
      setNumber: 1,
      gameNumber,
      pointIndex: row++,
    })),
  );
  const place = (gameNumber: number) =>
    gameInSetOf(points, { setNumber: 1, gameNumber });
  expect([1, 2, 5, 3, 6, 4].map(place)).toEqual([1, 2, 3, 4, 5, 6]);
  // A game with no live row comes after every game that has one.
  expect(place(7)).toBe(7);
});

// ── Who the gate is asked about ────────────────────────────────────────────

test.describe("gated", () => {
  test("hands the target to requireLabelActor and the actor, kind included, to the work", async () => {
    const seen: LabelActorTarget[] = [];
    const deps = {
      requireLabelActor: async (target: LabelActorTarget) => {
        seen.push(target);
        return { id: "lab", kind: "labeller" as const };
      },
      createAdminClient: () => fakeClient({}).supabase,
    };
    const result = await gated(
      deps,
      async (_supabase, actor) => ({ ok: true as const, actor }),
      "test",
      { pointId: POINT_ID },
    );
    expect(result).toEqual({
      ok: true,
      actor: { id: "lab", kind: "labeller" },
    });
    expect(seen).toEqual([{ pointId: POINT_ID }]);
  });

  test("every entry point names the row it writes, never the session it was told", async () => {
    const seen: LabelActorTarget[] = [];
    let built = 0;
    const deps = {
      requireLabelActor: async (target: LabelActorTarget) => {
        seen.push(target);
        return null;
      },
      createAdminClient: () => {
        built += 1;
        return fakeClient({}).supabase;
      },
    };
    await deleteLabelShot(SHOT_ID, "other", deps);
    await restoreLabelShot(SHOT_ID, deps);
    await removeLabelShotsAfter(SHOT_ID, deps);
    await restoreLabelShots([SHOT_ID, SHOT_ID.replace(/a/g, "b")], deps);
    await addLabelShot(POINT_ID, null, null, null, deps);
    await deleteLabelPoint(POINT_ID, deps);
    await restoreLabelPoint(POINT_ID, deps);
    await moveLabelPoint(
      POINT_ID,
      { setNumber: 1, gameNumber: 2 },
      false,
      deps,
    );
    await moveLabelPoints(
      [POINT_ID],
      { setNumber: 1, gameNumber: 2 },
      false,
      undefined,
      deps,
    );
    await markLabelPointChecked(POINT_ID, deps);
    await unmarkLabelPointChecked(POINT_ID, deps);
    // An id that is not a string reaches the gate as "", which it refuses.
    await deleteLabelShot(42, "other", deps);
    await restoreLabelShots("not-a-list", deps);
    expect(seen).toEqual([
      { shotId: SHOT_ID },
      { shotId: SHOT_ID },
      { shotId: SHOT_ID },
      { shotIds: [SHOT_ID, SHOT_ID.replace(/a/g, "b")] },
      { pointId: POINT_ID },
      { pointId: POINT_ID },
      { pointId: POINT_ID },
      { pointId: POINT_ID },
      { pointIds: [POINT_ID] },
      { pointId: POINT_ID },
      { pointId: POINT_ID },
      { shotId: "" },
      { shotIds: [] },
    ]);
    expect(built).toBe(0);
  });
});
