import { expect, test } from "@playwright/test";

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
  NO_ENDING_STOP,
  roomMarks,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-flags";
import { toLabelPoints } from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import {
  cleanHints,
  volleyKeyAction,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-point-list";
import { nextCall } from "@/components/dashboard/matches/match-detail/film/clean/clean-rail";
import { patchShotRows } from "@/components/dashboard/matches/match-detail/film/clean/use-clean-session";
import { labelScores } from "@/lib/services/labels/score";
import type { LabelPoint } from "@/lib/services/labels/session";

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
