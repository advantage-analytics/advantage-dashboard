import { expect, test } from "@playwright/test";

import {
  deriveEnding,
  endingContradictsServer,
  endingContradictsWinner,
  endingPatchForShotChange,
  allErrorsJudged,
  isMarkableError,
  publishesAsError,
  unmarkableErrors,
  winnerContradicted,
} from "@/lib/services/labels/ending-derived";
import { endingStale } from "@/lib/services/labels/marks-state";
import type {
  LabelEnding,
  LabelPoint,
  LabelShot,
  LabelSide,
} from "@/lib/services/labels/session";
import { labelShot } from "./fixtures/label-session";

let clock = 0;
function shot(fields: Partial<LabelShot>): LabelShot {
  clock += 1;
  return labelShot(`s-${clock}`, "p-1", {
    eventId: clock,
    stroke: "forehand",
    result: "in",
    videoTime: clock,
    ...fields,
  });
}

const serve = (fields: Partial<LabelShot> = {}) =>
  shot({ hitter: "p1", stroke: "first_serve", ...fields });
const p1 = (fields: Partial<LabelShot> = {}) =>
  shot({ hitter: "p1", ...fields });
const p2 = (fields: Partial<LabelShot> = {}) =>
  shot({ hitter: "p2", ...fields });

function point(
  shots: LabelShot[],
  winner: LabelSide | null = null,
  ending: LabelEnding | null = null,
  endedBy: LabelSide | null = null,
): Pick<LabelPoint, "winner" | "shots" | "ending" | "endedBy"> {
  return { winner, shots, ending, endedBy };
}

/** A session with marks on: a site-removed stroke is a ghost, not a stroke. */
const GHOSTS = true;

/** A swing the site removed after a faulted serve, never put back. */
const ghost = (fields: Partial<LabelShot> = {}) =>
  shot({
    hitter: "p2",
    stroke: "backhand",
    result: null,
    siteRemoval: "hit_after_fault",
    ...fields,
  });

test.describe("deriveEnding", () => {
  test("a ghost is no stroke: two faulted serves around ghosts are a double fault", () => {
    // Rudy v Aidan 83: first serve out, a swing the site removed, the second
    // serve typed as a first and out, another removed swing. The rows end on
    // the server's second fault — not on the ghost's hitter.
    const rows = [
      serve({ result: "out" }),
      ghost(),
      serve({ result: "out" }),
      ghost(),
    ];
    expect(deriveEnding(point(rows), GHOSTS)).toEqual({
      ending: "double_fault",
      endedBy: "p1",
      winner: "p2",
    });
    // Labelled without marks, the removed swings are strokes of the rally:
    // the last one, with no result, is read as its hitter's winner.
    expect(deriveEnding(point(rows), false)).toEqual({
      ending: "winner",
      endedBy: "p2",
      winner: null,
    });
    // A ghost put back is a stroke in either session.
    const restored = { ...rows[3], siteRemovalRestoredAt: "2026-10-07" };
    expect(
      deriveEnding(point([...rows.slice(0, 3), restored]), GHOSTS)?.endedBy,
    ).toBe("p2");
  });

  test("the patch reads ghosts the same way", () => {
    const before = [serve({ result: "out" }), ghost(), serve({ result: null })];
    const after = before.map((s, i) =>
      i === 2 ? { ...s, result: "out" as const } : s,
    );
    expect(
      endingPatchForShotChange(point(before), point(after), GHOSTS),
    ).toEqual({ ending: "double_fault", ended_by: "p1", winner: "p2" });
    // With the ghost a live stroke, the last stroke is still the serve.
    expect(
      endingPatchForShotChange(point(before), point(after), false),
    ).toEqual({ ending: "double_fault", ended_by: "p1", winner: "p2" });
    const trailing = [...after, ghost()];
    expect(
      endingPatchForShotChange(point(after), point(trailing), false)?.ending,
    ).toBe("winner");
    expect(
      endingPatchForShotChange(point(after), point(trailing), GHOSTS),
    ).toBeNull();
  });

  test("no live stroke says nothing", () => {
    expect(deriveEnding(point([]), GHOSTS)).toBeNull();
    expect(
      deriveEnding(point([serve({ status: "deleted" })]), GHOSTS),
    ).toBeNull();
  });

  test("an unreturned serve is an ace, won by the server", () => {
    expect(deriveEnding(point([serve()], "p1"), GHOSTS)).toEqual({
      ending: "ace",
      endedBy: "p1",
      winner: "p1",
    });
    // The rows settle it whoever the point names.
    expect(deriveEnding(point([serve()], "p2"), GHOSTS)?.winner).toBe("p1");
    // A serve with no result yet reads the same ending, but settles no winner.
    expect(
      deriveEnding(point([serve({ result: null })], "p2"), GHOSTS),
    ).toEqual({
      ending: "ace",
      endedBy: "p1",
      winner: null,
    });
    // A second serve that stayed in, after a fault.
    expect(
      deriveEnding(
        point([serve({ result: "net" }), serve({ stroke: "second_serve" })]),
        GHOSTS,
      )?.ending,
    ).toBe("ace");
  });

  test("a return into the net is a service winner", () => {
    // The return missed, so the server won.
    expect(
      deriveEnding(point([serve(), p2({ result: "net" })], "p1"), GHOSTS),
    ).toEqual({ ending: "service_winner", endedBy: "p2", winner: "p1" });
    expect(
      deriveEnding(point([serve(), p2({ result: "out" })]), GHOSTS)?.ending,
    ).toBe("service_winner");
  });

  test("the server's own miss right after their serve is an error", () => {
    // The return between is missing: nobody missed one.
    expect(
      deriveEnding(
        point([serve(), serve({ stroke: "forehand", result: "out" })]),
        GHOSTS,
      ),
    ).toEqual({ ending: "error", endedBy: "p1", winner: "p2" });
  });

  test("a second serve out is a double fault", () => {
    expect(
      deriveEnding(
        point(
          [
            serve({ result: "net" }),
            serve({ stroke: "second_serve", result: "out" }),
          ],
          "p2",
        ),
        GHOSTS,
      ),
    ).toEqual({ ending: "double_fault", endedBy: "p1", winner: "p2" });
    // A lone missed second serve, the first never recorded.
    expect(
      deriveEnding(
        point([serve({ stroke: "second_serve", result: "net" })]),
        GHOSTS,
      )?.ending,
    ).toBe("double_fault");
    // Two faults both typed as first serves: the earlier serve decides.
    expect(
      deriveEnding(
        point([serve({ result: "out" }), serve({ result: "out" })]),
        GHOSTS,
      )?.ending,
    ).toBe("double_fault");
  });

  test("a lone faulted first serve says nothing", () => {
    expect(deriveEnding(point([serve({ result: "out" })]), GHOSTS)).toBeNull();
    expect(deriveEnding(point([serve({ result: "net" })]), GHOSTS)).toBeNull();
    // A deleted earlier serve is not an earlier serve.
    expect(
      deriveEnding(
        point([serve({ status: "deleted" }), serve({ result: "out" })]),
        GHOSTS,
      ),
    ).toBeNull();
  });

  test("the last rally ball out is an error", () => {
    expect(
      deriveEnding(point([serve(), p2(), p1({ result: "out" })], "p2"), GHOSTS),
    ).toEqual({ ending: "error", endedBy: "p1", winner: "p2" });
    const netted = deriveEnding(
      point([serve(), p2(), p1(), p2({ result: "net" })]),
      GHOSTS,
    );
    expect(netted?.ending).toBe("error");
    expect(netted?.winner).toBe("p1");
  });

  test("the last ball in is a winner, won by its hitter", () => {
    expect(deriveEnding(point([serve(), p2(), p1()], "p1"), GHOSTS)).toEqual({
      ending: "winner",
      endedBy: "p1",
      winner: "p1",
    });
    // No winner labelled: the same.
    expect(deriveEnding(point([serve(), p2()]), GHOSTS)).toEqual({
      ending: "winner",
      endedBy: "p2",
      winner: "p2",
    });
  });

  test("the last ball in, by the point's labelled loser, is still its hitter's winner", () => {
    expect(deriveEnding(point([serve(), p2(), p1()], "p2"), GHOSTS)).toEqual({
      ending: "winner",
      endedBy: "p1",
      winner: "p1",
    });
  });

  test("a last ball with no result yet reads the labelled winner and settles none", () => {
    // By the labelled winner (or with none labelled): a winner.
    expect(
      deriveEnding(point([serve(), p2({ result: null })], "p2"), GHOSTS),
    ).toEqual({
      ending: "winner",
      endedBy: "p2",
      winner: null,
    });
    expect(
      deriveEnding(point([serve(), p2({ result: null })]), GHOSTS)?.ending,
    ).toBe("winner");
    // By the labelled loser: an error.
    expect(
      deriveEnding(point([serve(), p2(), p1({ result: null })], "p2"), GHOSTS),
    ).toEqual({ ending: "error", endedBy: "p1", winner: null });
  });

  test("a deleted trailing stroke is ignored", () => {
    expect(
      deriveEnding(
        point(
          [serve(), p2({ result: "net" }), p1({ status: "deleted" })],
          "p1",
        ),
        GHOSTS,
      ),
    ).toEqual({ ending: "service_winner", endedBy: "p2", winner: "p1" });
  });

  test("the last stroke is the last on the video, whatever order the rows come in", () => {
    const first = serve();
    const second = p2();
    const third = p1({ result: "out" });
    expect(deriveEnding(point([third, first, second]), GHOSTS)).toEqual({
      ending: "error",
      endedBy: "p1",
      winner: "p2",
    });
  });

  test("a stroke with no hitter names no winner", () => {
    expect(
      deriveEnding(point([serve(), p2(), p1({ hitter: null })]), GHOSTS)
        ?.winner,
    ).toBeNull();
    expect(
      deriveEnding(
        point([serve(), p2(), p1({ hitter: null, result: "out" })]),
        GHOSTS,
      )?.winner,
    ).toBeNull();
  });
});

test.describe("endingPatchForShotChange", () => {
  const rally = [serve(), p2(), p1()];
  const flip = (result: LabelShot["result"]) =>
    rally.map((s, i) => (i === 2 ? { ...s, result } : s));

  test("a change that moves the derived ending sends it", () => {
    expect(
      endingPatchForShotChange(
        point(rally, "p1", "winner", "p1"),
        point(flip("out"), "p1", "winner", "p1"),
        GHOSTS,
      ),
    ).toEqual({ ending: "error", ended_by: "p1", winner: "p2" });
  });

  test("flipping the last stroke from out to in hands the point to its hitter", () => {
    // The point says Vargas (p2) won on Lee's missed ball; the ball is now in.
    const patch = endingPatchForShotChange(
      point(flip("out"), "p2", "error", "p1"),
      point(rally, "p2", "error", "p1"),
      GHOSTS,
    );
    expect(patch).toEqual({ ending: "winner", ended_by: "p1", winner: "p1" });
  });

  test("deleting a trailing stroke so the new last one is in by the labelled loser hands it the point", () => {
    // Lee (p1) won on his last ball; delete it and Vargas's return, which
    // stayed in, is the last stroke.
    const deleted = rally.map((s, i) =>
      i === 2 ? { ...s, status: "deleted" as const } : s,
    );
    expect(
      endingPatchForShotChange(
        point(rally, "p1", "winner", "p1"),
        point(deleted, "p1", "winner", "p1"),
        GHOSTS,
      ),
    ).toEqual({ ending: "winner", ended_by: "p2", winner: "p2" });
  });

  test("a flip to out when the labelled winner is already the opponent leaves the winner alone", () => {
    expect(
      endingPatchForShotChange(
        point(rally, "p2", "error", "p1"),
        point(flip("out"), "p2", "error", "p1"),
        GHOSTS,
      ),
    ).toBeNull();
    const patch = endingPatchForShotChange(
      point(rally, "p2", "winner", "p1"),
      point(flip("out"), "p2", "winner", "p1"),
      GHOSTS,
    );
    expect(patch).toEqual({ ending: "error", ended_by: "p1" });
    expect(patch).not.toHaveProperty("winner");
  });

  test("the winner follows in two steps: delete the last stroke, then mark the new last out", () => {
    // Vargas (p2) won the point on Lee's last ball, which stayed in.
    const live = [serve(), p2(), p1()];
    const deleted = live.map((s, i) =>
      i === 2 ? { ...s, status: "deleted" as const } : s,
    );
    // Step 1: the rows now end on Vargas's ball, in: the ending moves to it,
    // and the point already names Vargas, so no winner is sent.
    const step1 = endingPatchForShotChange(
      point(live, "p2", "error", "p1"),
      point(deleted, "p2", "error", "p1"),
      GHOSTS,
    );
    expect(step1).toEqual({ ending: "winner", ended_by: "p2" });
    expect(step1).not.toHaveProperty("winner");

    // Step 2: the new last stroke, Vargas's return, is marked out. The rows now
    // say Lee won, so the patch carries it.
    const marked = deleted.map((s, i) =>
      i === 1 ? { ...s, result: "out" as const } : s,
    );
    expect(
      endingPatchForShotChange(
        point(deleted, "p2", "winner", "p2"),
        point(marked, "p2", "winner", "p2"),
        GHOSTS,
      ),
    ).toEqual({ ending: "service_winner", ended_by: "p2", winner: "p1" });
  });

  test("a change that leaves it the same sends nothing, so a hand-set ending survives", () => {
    const spun = rally.map((s) => ({ ...s, spin: "topspin" as const }));
    expect(
      endingPatchForShotChange(
        point(rally, "p1", "error", "p2"),
        point(spun, "p1", "error", "p2"),
        GHOSTS,
      ),
    ).toBeNull();
  });

  test("nothing when the point already holds the new ending and winner, or the rows now say nothing", () => {
    expect(
      endingPatchForShotChange(
        point(rally, "p2", "error", "p1"),
        point(flip("out"), "p2", "error", "p1"),
        GHOSTS,
      ),
    ).toBeNull();
    const lone = serve();
    expect(
      endingPatchForShotChange(
        point([lone], "p1", "ace", "p1"),
        point([{ ...lone, result: "out" }], "p1", "ace", "p1"),
        GHOSTS,
      ),
    ).toBeNull();
  });

  test("the ending already right but the winner wrong: only the winner is sent", () => {
    expect(
      endingPatchForShotChange(
        point(rally, "p1", "error", "p1"),
        point(flip("out"), "p1", "error", "p1"),
        GHOSTS,
      ),
    ).toEqual({ winner: "p2" });
  });

  test("a let or a non-point is never rewritten", () => {
    for (const held of ["let_replayed", "not_a_point"] as const) {
      expect(
        endingPatchForShotChange(
          point(rally, "p1", held),
          point(flip("out"), "p1", held),
          GHOSTS,
        ),
      ).toBeNull();
    }
  });
});

test.describe("deriveEnding · a let serve is replayed, never played", () => {
  test("a point whose last live stroke is a let derives nothing, not an ace", () => {
    expect(deriveEnding(point([serve({ result: "let" })]), GHOSTS)).toBeNull();
    // A let after a fault (the second serve clipped the net) is no double
    // fault either: the rows end on the lone first-serve fault.
    expect(
      deriveEnding(
        point([
          serve({ result: "out" }),
          serve({ stroke: "second_serve", result: "let" }),
        ]),
        GHOSTS,
      ),
    ).toBeNull();
  });

  test("a missed first serve after a let alone is one fault: nothing, not a double fault", () => {
    expect(
      deriveEnding(
        point([serve({ result: "let" }), serve({ result: "out" })]),
        GHOSTS,
      ),
    ).toBeNull();
    expect(
      deriveEnding(
        point([serve({ result: "let" }), serve({ result: "net" })]),
        GHOSTS,
      ),
    ).toBeNull();
  });

  test("the serve after a let reads as if the let were not there", () => {
    expect(
      deriveEnding(
        point([serve({ result: "let" }), serve({ result: "in" })]),
        GHOSTS,
      ),
    ).toEqual({ ending: "ace", endedBy: "p1", winner: "p1" });
    expect(
      deriveEnding(
        point([
          serve({ result: "let" }),
          serve({ result: "in" }),
          p2({ result: "out" }),
        ]),
        GHOSTS,
      ),
    ).toEqual({ ending: "service_winner", endedBy: "p2", winner: "p1" });
    expect(
      deriveEnding(
        point([
          serve({ result: "let" }),
          serve({ result: "out" }),
          serve({ stroke: "second_serve", result: "out" }),
        ]),
        GHOSTS,
      ),
    ).toEqual({ ending: "double_fault", endedBy: "p1", winner: "p2" });
  });
});

test.describe("a winner the strokes contradict", () => {
  // Quan v Harazaki, point 16: a rally ending on p1's ball out, stored as
  // "error by p1" with p1 still the winner — left by a write from before the
  // winner was kept in step with the ending.
  const rally = () => [
    serve({ hitter: "p2" }),
    p1(),
    p2(),
    p1({ result: "out" }),
  ];

  test("re-saving the stroke puts the winner right", () => {
    const shots = rally();
    const stored = point(shots, "p1", "error", "p1");
    // The rows say the same thing before and after: only the winner is off.
    expect(endingPatchForShotChange(stored, stored, GHOSTS)).toEqual({
      winner: "p2",
    });
    // Already right: nothing to write.
    const right = point(shots, "p2", "error", "p1");
    expect(endingPatchForShotChange(right, right, GHOSTS)).toBeNull();
    // No winner labelled yet is not a contradiction.
    const unset = point(shots, null, "error", "p1");
    expect(endingPatchForShotChange(unset, unset, GHOSTS)).toBeNull();
  });

  // Gimena v Hooker, point 5: seeded "winner by p2" on p2's return into the net.
  // Placing that ball moved the winner alone, and "Forehand winner by Hooker"
  // sat under Gimena and published as Gimena's winner.
  test("the ending moves with the winner when both are wrong", () => {
    const replaced = (result: LabelShot["result"], hitter: "p1" | "p2") => [
      serve(),
      (hitter === "p1" ? p1 : p2)({ result, landingY: 12 }),
    ];
    const missedReturn = replaced("net", "p2");
    expect(
      endingPatchForShotChange(
        point(
          missedReturn.map((shot, i) =>
            i === 1 ? { ...shot, landingY: 15 } : shot,
          ),
          "p2",
          "winner",
          "p2",
        ),
        point(missedReturn, "p2", "winner", "p2"),
        GHOSTS,
      ),
    ).toEqual({ ending: "service_winner", ended_by: "p2", winner: "p1" });

    const missedRally = rally();
    expect(
      endingPatchForShotChange(
        point(missedRally, "p1", "winner", "p1"),
        point(missedRally, "p1", "winner", "p1"),
        GHOSTS,
      ),
    ).toEqual({ ending: "error", ended_by: "p1", winner: "p2" });

    const inRally = [serve({ hitter: "p2" }), p1(), p2(), p1({ result: "in" })];
    expect(
      endingPatchForShotChange(
        point(inRally, "p2", "error", "p1"),
        point(inRally, "p2", "error", "p1"),
        GHOSTS,
      ),
    ).toEqual({ ending: "winner", ended_by: "p1", winner: "p1" });
  });

  test("a stored ending that cannot be true of its winner is told apart", () => {
    const of = (
      ending: LabelPoint["ending"],
      endedBy: LabelPoint["endedBy"],
      winner: LabelPoint["winner"],
    ) => endingContradictsWinner({ ending, endedBy, winner });
    expect(of("winner", "p2", "p1")).toBe(true);
    expect(of("error", "p1", "p1")).toBe(true);
    expect(of("winner", "p1", "p1")).toBe(false);
    expect(of("error", "p2", "p1")).toBe(false);
    // Nobody named, or an ending the winner's side does not decide this way.
    expect(of("winner", null, "p1")).toBe(false);
    expect(of("winner", "p2", null)).toBe(false);
    expect(of("double_fault", "p1", "p2")).toBe(false);
    expect(of("service_winner", "p2", "p1")).toBe(false);
  });

  test("a server's ending cannot go to the wrong side of the serve", () => {
    const of = (
      ending: LabelPoint["ending"],
      server: LabelPoint["server"],
      winner: LabelPoint["winner"],
    ) => endingContradictsServer({ ending, server, winner });
    expect(of("ace", "p1", "p2")).toBe(true);
    expect(of("service_winner", "p1", "p2")).toBe(true);
    expect(of("double_fault", "p1", "p1")).toBe(true);
    expect(of("ace", "p1", "p1")).toBe(false);
    expect(of("service_winner", "p1", "p1")).toBe(false);
    expect(of("double_fault", "p1", "p2")).toBe(false);
    // Nobody labelled, or an ending the serve does not decide.
    expect(of("ace", null, "p2")).toBe(false);
    expect(of("double_fault", "p1", null)).toBe(false);
    expect(of("winner", "p1", "p2")).toBe(false);
    expect(of("error", "p1", "p1")).toBe(false);
    expect(of(null, "p1", "p2")).toBe(false);
  });

  test("an edit further back in the rally leaves a winner set by hand alone", () => {
    const shots = rally();
    const stored = point(shots, "p1", "error", "p1");
    const edited = point(
      shots.map((shot, i) =>
        i === 1 ? { ...shot, stroke: "backhand" } : shot,
      ),
      "p1",
      "error",
      "p1",
    );
    expect(endingPatchForShotChange(stored, edited, GHOSTS)).toBeNull();
    // A placement alone is an edit too.
    const moved = point(
      shots.map((shot, i) => (i === 1 ? { ...shot, landingX: 1.25 } : shot)),
      "p1",
      "error",
      "p1",
    );
    expect(endingPatchForShotChange(stored, moved, GHOSTS)).toBeNull();
  });

  test("it is a contradiction only when the rows settle who won", () => {
    const missed = deriveEnding(point(rally(), "p1"), GHOSTS);
    expect(winnerContradicted({ winner: "p1" }, missed)).toBe(true);
    expect(winnerContradicted({ winner: "p2" }, missed)).toBe(false);
    expect(winnerContradicted({ winner: null }, missed)).toBe(false);
    // A last stroke with no result yet settles nothing.
    const open = deriveEnding(
      point([serve({ hitter: "p2" }), p1({ result: null })], "p2"),
      GHOSTS,
    );
    expect(winnerContradicted({ winner: "p2" }, open)).toBe(false);
    expect(winnerContradicted({ winner: "p1" }, null)).toBe(false);
  });

  test("“Different ending?” is raised for it, with the winner the rows settle", () => {
    const stored = point(rally(), "p1", "error", "p1");
    expect(endingStale(stored, GHOSTS)).toMatchObject({
      code: "ending_stale",
      params: { ending: "error", endedBy: "p1", winner: "p2" },
    });
    // The same point with its winner right raises nothing.
    expect(endingStale(point(rally(), "p2", "error", "p1"), GHOSTS)).toBeNull();
  });
});

test.describe("isMarkableError", () => {
  test("a rally ball that missed is an error: markable", () => {
    const rally = point([serve(), p2(), p1(), p2({ result: "out" })]);
    expect(deriveEnding(rally, GHOSTS)?.ending).toBe("error");
    expect(isMarkableError(rally)).toBe(true);
  });

  test("a missed return is a service winner, not a markable error", () => {
    const missedReturn = point([serve(), p2({ result: "net" })]);
    expect(deriveEnding(missedReturn, GHOSTS)?.ending).toBe("service_winner");
    expect(isMarkableError(missedReturn)).toBe(false);
  });

  test("a double fault, an ace and a winner are not markable", () => {
    const doubleFault = point([
      serve({ result: "out" }),
      serve({ stroke: "second_serve", result: "net" }),
    ]);
    const ace = point([serve()]);
    const winner = point([serve(), p2(), p1()]);
    expect(isMarkableError(doubleFault)).toBe(false);
    expect(isMarkableError(ace)).toBe(false);
    expect(isMarkableError(winner)).toBe(false);
  });

  test("a point whose rows settle nothing is not markable", () => {
    expect(isMarkableError(point([]))).toBe(false);
    expect(isMarkableError(point([serve({ result: "out" })]))).toBe(false);
  });

  test("a last ball with no result reads the labelled winner", () => {
    // p2 hit last with no result; p1 is labelled the winner → an error by p2.
    const unresolved = point([serve(), p2({ result: null })], "p1");
    expect(isMarkableError(unresolved)).toBe(true);
    expect(isMarkableError(point([serve(), p2({ result: null })], "p2"))).toBe(
      false,
    );
  });

  test("a let or a non-point is never markable, whatever its strokes say", () => {
    const strokes = [serve(), p2(), p1({ result: "out" })];
    expect(isMarkableError(point(strokes, null, "let_replayed"))).toBe(false);
    expect(isMarkableError(point(strokes, null, "not_a_point"))).toBe(false);
  });

  test("a deleted point is not markable", () => {
    const strokes = [serve(), p2(), p1({ result: "out" })];
    expect(isMarkableError({ ...point(strokes), status: "deleted" })).toBe(
      false,
    );
    expect(isMarkableError({ ...point(strokes), status: "edited" })).toBe(true);
  });

  test("a let serve is skipped: the rally after it decides", () => {
    const afterLet = point([
      serve({ result: "let" }),
      serve(),
      p2(),
      p1({ result: "net" }),
    ]);
    expect(isMarkableError(afterLet)).toBe(true);
  });

  test("the stored ending decides, as the publish reads it", () => {
    const lastIn = [serve(), p2(), p1()];
    const lastMissed = [serve(), p2(), p1({ result: "out" })];
    expect(isMarkableError(point(lastIn, "p2", "error", "p1"))).toBe(true);
    expect(isMarkableError(point(lastMissed, "p2", "winner", "p1"))).toBe(
      false,
    );
    // A stored error with no stroke to carry the mark is not offered.
    expect(isMarkableError(point([], "p2", "error", "p1"))).toBe(false);
    expect(publishesAsError(point([], "p2", "error", "p1"))).toBe(true);
    expect(unmarkableErrors([point([], "p2", "error", "p1")])).toHaveLength(1);
    expect(unmarkableErrors([point(lastIn, "p2", "error", "p1")])).toEqual([]);
  });

  test("allErrorsJudged: only every publishing error, markable and marked", () => {
    const error = point([serve(), p2(), p1({ result: "out" })], "p2");
    const marked = { ...error, errorKind: "unforced" as const };
    const open = { ...error, errorKind: null };
    expect(allErrorsJudged([marked])).toBe(true);
    expect(allErrorsJudged([marked, open])).toBe(false);
    expect(allErrorsJudged([])).toBe(true);
    // A deleted or non-point error is not published, so it asks for nothing.
    expect(allErrorsJudged([{ ...open, status: "deleted" }])).toBe(true);
    expect(allErrorsJudged([{ ...open, ending: "not_a_point" }])).toBe(true);
    // Nor a winner holding a kind.
    const winner = point([serve(), p2(), p1()], "p1");
    expect(allErrorsJudged([{ ...winner, errorKind: null }])).toBe(true);
  });
});
