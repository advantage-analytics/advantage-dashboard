import { expect, test } from "@playwright/test";

import { volleyKeyAction } from "@/components/admin/labels/label-black-mark";
import { answersOf } from "@/components/dashboard/matches/match-detail/film/clean/clean-question";
import {
  checkQuestion,
  endingCheck,
  settledEnding,
  VOLLEY_QUESTION,
  volleyCheck,
  winnerMovedByCheck,
  winnerMovedWords,
  type VendorCalls,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-checks";
import {
  cleanGuide,
  GUESSED_STOP,
  NO_ENDING_STOP,
  roomMarks,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-flags";
import {
  toLabelPoints,
  toMatchPoints,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import { cleanHints } from "@/components/dashboard/matches/match-detail/film/clean/clean-point-list";
import { nextCall } from "@/components/dashboard/matches/match-detail/film/clean/next-call";
import {
  callShotRows,
  deleteShotRows,
  patchShotRows,
  placeShotRows,
} from "@/components/dashboard/matches/match-detail/film/clean/use-clean-session";
import { readVendorCalls } from "@/lib/services/labels/vendor-calls";
import { labelScores } from "@/lib/services/labels/score";
import type { LabelPoint } from "@/lib/services/labels/session";
import { isSuggestionKey } from "@/lib/services/labels/suggestions";

import { pt } from "./fixtures/film-point";

/** The checks that find a wrong winner whose game still adds up. */

type Spec = [type: string, p1: boolean, result: string, landingY?: number];

function point(
  shots: Spec[],
  over: Partial<LabelPoint> = {},
  p1Won = true,
): LabelPoint {
  const [p] = toLabelPoints([
    pt({
      id: "m",
      wonByPlayer1: p1Won,
      resultType: "Winner",
      shots: shots.map(([shotType, isPlayer1, result, landingY], i) => ({
        id: `s${i + 1}`,
        shotNumber: i + 1,
        isPlayer1,
        shotType,
        spinType: null,
        zone: null,
        result,
        videoTime: i,
        bounceVideoTime: null,
        contactX: null,
        contactY: null,
        landingX: landingY === undefined ? null : 0,
        landingY: landingY ?? null,
      })),
    }),
  ]);
  return { ...p, ...over };
}
const SERVES: Spec[] = [
  ["First Serve", false, "Net"],
  ["Second Serve", false, "In"],
];
const kind = (p: LabelPoint, calls: VendorCalls = {}) =>
  endingCheck(p, calls)?.kind ?? null;

test("a second serve called out with one swing after it: double fault?", () => {
  const swung = point([...SERVES, ["Backhand", true, "Out"]], {}, false);
  expect(kind(swung)).toBeNull();
  expect(kind(swung, { s2: "out" })).toBe("double_fault");
  const played = point(
    [
      ...SERVES,
      ["Backhand", true, "In"],
      ["Forehand", false, "In"],
      ["Forehand", true, "In"],
    ],
    {},
  );
  expect(kind(played, { s2: "out" })).toBeNull();
});

test("a winner straight off a second serve is asked about, whatever its call", () => {
  const winner = point([...SERVES, ["Backhand", true, "In"]]);
  expect(endingCheck(winner, { s2: "in" })).toMatchObject({
    kind: "double_fault",
    shotId: "s2",
    call: "out",
  });
});

test("a last ball first called out, or that landed well out", () => {
  const rally: Spec[] = [
    ["First Serve", true, "In"],
    ["Backhand", false, "In"],
    ["Forehand", true, "In"],
  ];
  expect(kind(point(rally))).toBeNull();
  expect(endingCheck(point(rally), { s3: "net" })).toMatchObject({
    kind: "last_ball",
    call: "net",
  });
  const long = (y: number) =>
    point([...rally.slice(0, 2), ["Forehand", true, "In", y]]);
  expect(endingCheck(long(27.4), {})).toMatchObject({ kind: "last_ball" });
  expect(kind(long(24.2))).toBeNull();
  // Once the cleaner has called it, it is settled.
  const called = point(rally);
  called.shots[2] = { ...called.shots[2], resultCalled: true };
  expect(kind(called, { s3: "out" })).toBeNull();
});

test.describe("a ball placed inside the court answers for itself", () => {
  /** Hit from the near end, so where it lands says in or out. */
  const from = (p: LabelPoint, id: string, contactY: number): LabelPoint => ({
    ...p,
    shots: p.shots.map((s) =>
      s.id === id ? { ...s, contactX: 1, contactY } : s,
    ),
  });
  const place = (p: LabelPoint, id: string, x: number, y: number) =>
    placeShotRows([p], id, "landing", { x, y })[0];
  /** A second serve the point was played on from. */
  const served: Spec[] = [
    SERVES[0],
    ["Second Serve", false, "In", 17],
    ["Backhand", true, "In", 4],
  ];
  /** A last ball from the near end, landing where the analysis had it in. */
  const rallied = from(
    point([
      ["First Serve", true, "In", 17],
      ["Backhand", false, "In", 4],
      ["Forehand", true, "In", 20],
    ]),
    "s3",
    1,
  );

  test("a second serve placed in is no double fault", () => {
    const winner = from(point(served), "s2", 0);
    expect(kind(winner)).toBe("double_fault");
    expect(kind(place(winner, "s2", -2.5, 16.5))).toBeNull();
    // Put back where the analysis had it, it says nothing again.
    const back = place(place(winner, "s2", -2.5, 16.5), "s2", 0, 17);
    expect(kind(back)).toBe("double_fault");
    // Placed long, it is the fault it says.
    expect(place(winner, "s2", -2.5, 20).shots[1].result).toBe("out");
  });

  test("a second serve with no hit position: in the box answers, long does not", () => {
    const winner = point(served);
    expect(kind(winner)).toBe("double_fault");
    expect(kind(place(winner, "s2", 2, 16))).toBeNull();
    expect(kind(place(winner, "s2", 2, 20))).toBe("double_fault");
  });

  test("a last ball placed in is not asked about", () => {
    expect(kind(rallied, { s3: "out" })).toBe("last_ball");
    expect(kind(place(rallied, "s3", 2, 19), { s3: "out" })).toBeNull();
  });

  test("a landing worked out for a direction picked answers nothing", () => {
    const [turned] = patchShotRows([rallied], "s3", {
      landing_x: -3,
      landing_y: 20,
      result: "in",
      result_called: false,
    });
    expect(turned.shots[2].landingX).toBe(-3);
    expect(kind(turned, { s3: "out" })).toBe("last_ball");
  });

  test("a last ball with no hit position is in where it is placed in", () => {
    const rally = point(
      [
        ["First Serve", true, "In"],
        ["Backhand", false, "In"],
        ["Forehand", true, ""],
      ],
      { ending: null },
      false,
    );
    expect(kind(rally)).toBe("last_shot");
    const placed = place(rally, "s3", 2, 19);
    expect(placed.shots[2]).toMatchObject({ result: "in", resultCalled: true });
    expect(placed.winner).toBe("p1");
    expect(kind(placed)).toBeNull();
    // Moved again, the last place is what counts: long, or never across.
    const long = place(placed, "s3", 0, 25);
    expect(long.shots[2].result).toBe("out");
    expect(long.winner).toBe("p2");
    const short = place(placed, "s3", 0, 5);
    expect(short.shots[2].result).toBe("net");
    expect(short.winner).toBe("p2");
    expect(place(long, "s3", 2, 19)).toMatchObject({ winner: "p1" });
    // An in picked from the menu gives way to the first drag, not the second.
    const [called] = callShotRows([rally], "s3", {
      result: "in",
      result_called: true,
    });
    expect(called.winner).toBe("p1");
    const dragged = place(called, "s3", 0, 25);
    expect(dragged.shots[2].result).toBe("out");
    expect(dragged.winner).toBe("p2");
    // Past the line it is still a question, as it was.
    expect(place(rally, "s3", 7, 19).shots[2].result).toBeNull();
    // On its own hitter's side it never crossed.
    const near = from(rally, "s1", 0);
    expect(place(near, "s3", 2, 5).shots[2].result).toBeNull();
  });
});

test("a ball missed by the player given the point", () => {
  const rally: Spec[] = [
    ["First Serve", true, "In"],
    ["Backhand", false, "In"],
    ["Forehand", true, "Net"],
  ];
  const check = endingCheck(point(rally), {});
  expect(check?.kind).toBe("missed_but_won");
  expect(checkQuestion(check!, { p1: "Lee", p2: "Kim" })).toBe(
    "Did Lee miss this?",
  );
  expect(kind(point(rally, {}, false))).toBeNull();
});

test("no is an answer, and a let or not a point asks nothing", () => {
  const p = point([...SERVES, ["Backhand", true, "In"]]);
  expect(
    kind({ ...p, dismissed: ["hint:second_serve_called_out"] }),
  ).toBeNull();
  expect(kind({ ...p, ending: "let_replayed" })).toBeNull();
});

test.describe("a point with no ending", () => {
  const names = { p1: "Johnson", p2: "Hong" };
  const none = { ending: null };
  const rally = (last: Spec): Spec[] => [
    ["First Serve", true, "In"],
    ["Backhand", false, "In"],
    last,
  ];
  const lands = (result: string, p1Won: boolean) =>
    point(rally(["Forehand", true, result]), none, p1Won);

  test("a miss settles it, whoever had the point", () => {
    for (const won of [true, false]) {
      expect(settledEnding(lands("Out", won))).toMatchObject({
        ending: "error",
        endedBy: "p1",
        winner: "p2",
      });
      expect(kind(lands("Out", won))).not.toBe("last_shot");
    }
  });

  test("a ball in settles it only where the winner agrees", () => {
    expect(settledEnding(lands("In", true))).toMatchObject({
      ending: "winner",
      winner: "p1",
    });
    expect(settledEnding(lands("In", false))).toBeNull();
    const check = endingCheck(lands("In", false), { s3: "out" });
    expect(check).toMatchObject({ kind: "last_shot", shotId: "s3" });
    expect(checkQuestion(check!, names)).toBe("Was Johnson’s last shot in?");
    // Called in by a person, it stands.
    const called = lands("In", false);
    called.shots[2] = { ...called.shots[2], resultCalled: true };
    expect(settledEnding(called)).toMatchObject({ winner: "p1" });
  });

  test("a last ball with no call is asked about, a serve too", () => {
    expect(kind(lands("", true))).toBe("last_shot");
    const serve = point([["First Serve", true, ""]], none);
    expect(settledEnding(serve)).toBeNull();
    expect(kind(serve)).toBe("last_shot");
  });

  test("an ending already there is never asked for", () => {
    expect(kind({ ...lands("In", false), ending: "winner" })).toBeNull();
  });

  test("it is counted to check until it is ticked", () => {
    const stops = (p: LabelPoint) =>
      cleanGuide(
        {
          rows: [p],
          scores: labelScores([p], true, null),
          marks: roomMarks([p]),
          adScoring: true,
          startScore: null,
          calls: {},
        },
        null,
        names,
        null,
      ).stops.map((stop) => ("label" in stop ? stop.label : null));
    const bare = lands("In", true);
    expect(stops(bare)).toContain(NO_ENDING_STOP);
    expect(stops({ ...bare, checkedAt: "now" })).toEqual([]);
    expect(stops({ ...bare, ending: "winner" })).not.toContain(NO_ENDING_STOP);
    expect(stops({ ...bare, ending: "let_replayed" })).toEqual([]);
    // Off the video: no stroke there could say how it ended.
    expect(stops({ ...bare, shots: [] })).toEqual([]);
    // One question a point: the one its check waits on.
    expect(stops(lands("In", false))[0]).toBe("Was Johnson’s last shot in?");
    expect(stops(lands("In", false))).not.toContain(NO_ENDING_STOP);
  });

  test("the line says a check moved the winner, and only then", () => {
    const was = point(rally(["Volley", false, "Net"]), none, false);
    const now = {
      ...was,
      ending: "error" as const,
      endedBy: "p2" as const,
      winner: "p1" as const,
      checkedAt: "now",
    };
    expect(winnerMovedByCheck([was], [now])).toBe(now);
    expect(winnerMovedWords(now, names)).toBe(
      "Volley error by Hong. Now Johnson’s point.",
    );
    // The same winner, only the ending filled in.
    expect(winnerMovedByCheck([{ ...was, winner: "p1" }], [now])).toBeNull();
    // Answered in the same step: they know.
    const answered = {
      ...now,
      shots: now.shots.map((s, i) =>
        i === 2 ? { ...s, resultCalled: true } : s,
      ),
    };
    expect(winnerMovedByCheck([was], [answered])).toBeNull();
    // Unticked.
    expect(winnerMovedByCheck([now], [{ ...was, winner: "p2" }])).toBeNull();
  });
});

test("C goes round: in, out, net", () => {
  expect(nextCall("in")).toBe("out");
  expect(nextCall("out")).toBe("net");
  expect(nextCall("net")).toBe("in");
  expect(nextCall(null)).toBe("in");
});

/* ── Volley? ────────────────────────────────────────────────── */

/** A rally whose third shot, a forehand, was hit `fromNet` metres from the net. */
function atNet(fromNet: number, bounced = true): LabelPoint[] {
  const types = ["First Serve", "Backhand", "Forehand", "Backhand"];
  return toLabelPoints([
    pt({
      id: "v",
      videoTime: 1,
      serverIsPlayer1: true,
      wonByPlayer1: false,
      resultType: "Backhand Winner",
      shots: types.map((shotType, i) => ({
        id: `v${i + 1}`,
        shotNumber: i + 1,
        isPlayer1: i % 2 === 0,
        shotType,
        spinType: null,
        zone: null,
        result: "In",
        videoTime: i + 1,
        bounceVideoTime: null,
        contactX: 0,
        contactY: i === 2 ? 11.885 - fromNet : i % 2 === 0 ? 0 : 23,
        landingX: i === 1 && !bounced ? null : 0,
        landingY: i === 1 && !bounced ? null : i % 2 === 0 ? 18 : 5,
      })),
    }),
  ]);
}
const volleyStops = (rows: LabelPoint[]) =>
  cleanGuide(
    {
      rows,
      scores: labelScores(rows, true, null),
      marks: roomMarks(rows),
      adScoring: true,
      startScore: null,
      calls: {},
    },
    null,
    { p1: "Lee", p2: "Kim" },
    null,
  ).stops.filter((stop) => "label" in stop && stop.label === VOLLEY_QUESTION);

test("a groundstroke hit at the net is asked about, one from the back is not", () => {
  expect(volleyCheck(atNet(4)[0])).toMatchObject({
    shotId: "v3",
    stroke: "forehand",
  });
  expect(volleyCheck(atNet(9)[0])).toBeNull();
  // Further back, but the ball before it was never seen to bounce.
  expect(volleyCheck(atNet(9, false)[0])).toMatchObject({ noBounce: true });
});

test("the volley question is a point to check until a no, a volley or a tick", () => {
  const rows = atNet(4);
  expect(volleyStops(rows)).toHaveLength(1);
  const { dismissKey } = volleyCheck(rows[0])!;
  expect(volleyStops([{ ...rows[0], dismissed: [dismissKey] }])).toEqual([]);
  expect(volleyStops([{ ...rows[0], checkedAt: "now" }])).toEqual([]);
  expect(
    volleyStops(patchShotRows(rows, "v3", { stroke: "forehand_volley" })),
  ).toEqual([]);
  // Either side answers it, and so does O.
  for (const stroke of ["backhand_volley", "overhead"] as const) {
    expect(volleyStops(patchShotRows(rows, "v3", { stroke }))).toEqual([]);
  }
});

test("the open point asks it, and its answers are the two volleys", () => {
  const rows = atNet(4);
  const patches: unknown[] = [];
  const hint = cleanHints(rows[0], roomMarks(rows), { p1: "Lee", p2: "Kim" }, {
    calls: {},
    onPatchPoint: () => {},
    onPatchShot: (...args: unknown[]) => patches.push(args),
    operations: {},
    onEndPointAt: () => {},
    onCallShot: () => {},
    onSettlePoint: () => {},
  } as unknown as Parameters<typeof cleanHints>[3]).find(
    (h) => h.label === VOLLEY_QUESTION,
  )!;
  expect(hint).toMatchObject({ afterShotId: "v3", dismissKey: "volley:v3" });
  expect(answersOf(hint).map((a) => [a.words, a.letter])).toEqual([
    ["Forehand volley", "F"],
    ["Backhand volley", "B"],
  ]);
  expect(hint.actions.map((a) => a.label)).toEqual([
    "Forehand volley",
    "Backhand volley",
  ]);
  // Y keeps the side the analysis read; F and B say which.
  hint.actions[0].run();
  volleyKeyAction(hint, "b", null)!.run();
  volleyKeyAction(hint, "f", "v3")!.run();
  expect(patches).toEqual([
    ["v3", { stroke: "forehand_volley" }],
    ["v3", { stroke: "backhand_volley" }],
    ["v3", { stroke: "forehand_volley" }],
  ]);
  // On another picked shot they are that shot's own keys.
  expect(volleyKeyAction(hint, "f", "v4")).toBeNull();
  expect(volleyKeyAction(null, "f", null)).toBeNull();
});

test.describe("a guessed winner is settled by the last ball", () => {
  // The analysis guessed p2 (the last hitter) had it, its ball in at 5 m.
  const rally: Spec[] = [
    ["First Serve", true, "In", 17],
    ["Backhand", false, "In", 5],
  ];
  // Hit from the far baseline: a placed landing needs both ends to be called.
  const hit = (p: LabelPoint): LabelPoint => ({
    ...p,
    shots: p.shots.map((s) =>
      s.id === "s2" ? { ...s, contactX: 0, contactY: 22 } : s,
    ),
  });
  const guessed = hit(point(rally, {}, false));
  const asks = (p: LabelPoint) =>
    cleanGuide(
      {
        rows: [p],
        scores: labelScores([p], true, null),
        marks: roomMarks([guessed]),
        adScoring: true,
        startScore: null,
        calls: {},
        source: [{ id: "m", winnerGuessed: true }] as never,
      },
      null,
      { p1: "Johnson", p2: "Hong" },
      null,
    ).stops.some((stop) => "label" in stop && stop.label === GUESSED_STOP);

  test("asked while it is only the analysis's word", () => {
    expect(asks(guessed)).toBe(true);
    // A nudge that stays in says nothing new.
    const [nudged] = placeShotRows([guessed], "s2", "landing", { x: 1, y: 6 });
    expect(nudged.shots[1].result).toBe("in");
    expect(asks(nudged)).toBe(true);
  });

  test("a landing placed out gives the point, and nothing is asked", () => {
    const [out] = placeShotRows([guessed], "s2", "landing", { x: 0, y: -1.5 });
    expect(out.shots[1].result).toBe("out");
    expect(out.winner).toBe("p1");
    expect(asks(out)).toBe(false);
    // Nor does its row still say "Winner estimated".
    const film = pt({ id: "m", shots: [], winnerGuessed: true });
    const guess = (p: LabelPoint) =>
      toMatchPoints([p], [guessed], [film])[0].winnerGuessed;
    expect(guess({ ...guessed })).toBe(true);
    expect(guess(out)).toBe(false);
    expect(guess({ ...guessed, checkedAt: "now" })).toBe(false);
  });

  test("so does a call, in or missed", () => {
    for (const result of ["in", "net"] as const) {
      const [called] = callShotRows([guessed], "s2", {
        result,
        result_called: true,
      });
      expect(asks(called), result).toBe(false);
    }
  });

  test("a miss placed again, still a miss; not one only turned with the ends", () => {
    const missed = hit(
      point([rally[0], ["Backhand", false, "Out", -2]], {}, true),
    );
    expect(asks(missed)).toBe(true);
    const [again] = placeShotRows([missed], "s2", "landing", { x: 0, y: -3 });
    expect(asks(again)).toBe(false);
    const turned = {
      ...missed,
      shots: missed.shots.map((s) =>
        s.id === "s2" ? { ...s, landingY: 25.77 } : s,
      ),
    };
    expect(asks(turned)).toBe(true);
  });
});

test.describe("a last shot with no ball behind it", () => {
  const names = { p1: "Lee", p2: "Kim" };
  const rally: Spec[] = [
    ["First Serve", true, "In"],
    ["Backhand", false, "In"],
    ["Forehand", true, "Out"],
    ["Backhand", false, "In"],
  ];
  const calls: VendorCalls = { s4: "untracked_in" };
  const stops = (p: LabelPoint) =>
    cleanGuide(
      {
        rows: [p],
        scores: labelScores([p], true, null),
        marks: roomMarks([p]),
        adScoring: true,
        startScore: null,
        calls,
      },
      null,
      names,
      null,
    ).stops.map((stop) => ("label" in stop ? stop.label : null));
  const hintsOf = (p: LabelPoint, deleted: unknown[] = []) =>
    cleanHints(p, roomMarks([p]), names, {
      calls,
      onPatchPoint: () => {},
      onPatchShot: () => {},
      operations: { onAskDeleteShot: (id: string) => deleted.push(id) },
      onEndPointAt: () => {},
      onCallShot: () => {},
      onSettlePoint: () => {},
    } as unknown as Parameters<typeof cleanHints>[3]);

  test("is a point to check, asked under that shot", () => {
    const p = point(rally, {}, false);
    expect(endingCheck(p, calls)).toEqual({ kind: "extra_shot", shotId: "s4" });
    expect(stops(p)).toContain("Extra shot at the end?");
    expect(stops({ ...p, checkedAt: "now" })).toEqual([]);
    // The one question: "Was this shot out?" would take the same shot away.
    expect(hintsOf(p).map((h) => h.label)).toEqual(["Extra shot at the end?"]);
  });

  test("Yes takes the shot out and the ending is read off the one before", () => {
    const p = point(rally, {}, false);
    const deleted: string[] = [];
    const hint = hintsOf(p, deleted)[0];
    expect(answersOf(hint).map((a) => [a.words, a.letter])).toEqual([
      ["Yes", "Y"],
    ]);
    hint.actions[0].run();
    expect(deleted).toEqual(["s4"]);
    const [after] = deleteShotRows([p], "s4");
    expect(after).toMatchObject({ winner: "p2", ending: "error" });
    expect(kind(after, calls)).toBeNull();
    // The shot before had no ball either: not asked, or the rally goes too.
    expect(kind(after, { ...calls, s3: "untracked_in" })).toBeNull();
  });

  test("No, or a call on the ball, settles it", () => {
    const p = point(rally, {}, false);
    const { dismissKey } = hintsOf(p)[0];
    expect(isSuggestionKey(dismissKey)).toBe(true);
    expect(kind({ ...p, dismissed: [dismissKey!] }, calls)).toBeNull();
    const [called] = callShotRows([p], "s4", {
      result: "in",
      result_called: true,
    });
    expect(kind(called, calls)).toBeNull();
  });

  test("a landing placed by hand settles it, in or out", () => {
    const p = point(rally, {}, false);
    const put = (from: LabelPoint, y: number) =>
      placeShotRows([from], "s4", "landing", { x: 1, y })[0];
    expect(kind(put(p, 18), calls)).toBeNull();
    expect(kind(put(p, 18), { s4: "untracked_out" })).toBeNull();
    const [hit] = placeShotRows([p], "s4", "contact", { x: 1, y: 0 });
    expect(kind(put(hit, 18), calls)).toBeNull();
    expect(kind(put(hit, 24.1), calls)).toBeNull();
    expect(put(hit, 24.1).shots[3].result).toBe("out");
    // Just long with no hit position calls nothing, so it is still asked.
    const long = put(p, 24.1);
    expect(kind(long, calls)).toBe("extra_shot");
    expect(kind(long)).toBe("last_ball");
  });

  test("the file's own call on it is asked about once it is a real shot", () => {
    const p = point(rally, {}, false);
    const out: VendorCalls = { s4: "untracked_out" };
    expect(kind(p, out)).toBe("extra_shot");
    const { dismissKey } = hintsOf(p)[0];
    expect(endingCheck({ ...p, dismissed: [dismissKey!] }, out)).toMatchObject({
      kind: "last_ball",
      shotId: "s4",
      call: "out",
    });
    const net: VendorCalls = { s4: "untracked_net" };
    expect(endingCheck({ ...p, dismissed: [dismissKey!] }, net)).toMatchObject({
      kind: "last_ball",
      call: "net",
    });
  });

  test("never a serve, a tracked ball or one in mid-rally", () => {
    const p = point(rally, {}, false);
    expect(kind(p, {})).toBeNull();
    expect(kind(p, { s2: "untracked_in" })).toBeNull();
    const ace = point([["First Serve", true, "In"]]);
    expect(kind(ace, { s1: "untracked_in" })).toBeNull();
  });

  test("is read off the results file as the analyst's console reads it", async () => {
    const stroke = (time: number, over: Record<string, unknown> = {}) => ({
      time,
      in: false,
      net_hit: false,
      stroke_type: "groundstroke",
      ...over,
    });
    const lost = { ball_fit_ok: false, bounce_source: "None" };
    const file = [
      stroke(1, { ...lost, stroke_type: "serve" }),
      stroke(2, { ball_fit_ok: false, bounce_source: "detected" }),
      stroke(3, lost),
      stroke(4),
    ];
    const query = (data: unknown) => {
      const q: Record<string, unknown> = {
        then: (ok: (v: unknown) => unknown) => ok({ data, error: null }),
      };
      for (const name of [
        "select",
        "eq",
        "not",
        "order",
        "limit",
        "range",
        "returns",
        "maybeSingle",
      ]) {
        q[name] = () => q;
      }
      return q;
    };
    const db = {
      from: (table: string) =>
        query(
          table === "shots"
            ? file.map((s, i) => ({ id: `s${i + 1}`, video_time: s.time }))
            : { results_object_key: "k", start_time_seconds: 0 },
        ),
      storage: {
        from: () => ({
          download: async () => ({
            data: new Blob([JSON.stringify(file)]),
            error: null,
          }),
        }),
      },
    } as unknown as Parameters<typeof readVendorCalls>[0];
    expect(await readVendorCalls(db, "m")).toEqual({
      s1: "out",
      s2: "out",
      s3: "untracked_out",
      s4: "out",
    });
  });
});
