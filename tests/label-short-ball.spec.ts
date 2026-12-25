import { expect, test } from "@playwright/test";
import {
  endingCheck,
  checkQuestion,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-checks";
import type { LabelMarks } from "@/lib/services/labels/marks";
import { markHover } from "@/lib/services/labels/marks-copy";
import {
  lastBallAgainstGame,
  lastCallAnswer,
  pointRowMarkList,
} from "@/lib/services/labels/marks-state";
import { planPointCombine } from "@/lib/services/labels/point-combine";
import { missCall } from "@/lib/services/labels/shot-derived";
import { labelPoint, labelShot } from "./fixtures/label-session";

// A ball that came down before the net never crossed it, so every question
// that offers to call it a miss offers Net, never Out (shot-derived.ts
// `missCall`).

const NAMES = { p1: "Lee", p2: "Vargas" };
/** Hit from behind the near baseline; 11.885 is the net. */
const ball = (landingY: number) => ({
  contactX: -1,
  contactY: -1.5,
  landingX: 0.7,
  landingY,
});
const SHORT = 11;
const LONG = 25;

/** Vargas serves, Lee's backhand is the last ball, stored in: Lee's point. */
const backhandWinner = (landingY: number) =>
  labelPoint("a", 0, {
    winner: "p1",
    ending: "winner",
    endedBy: "p1",
    shots: [
      labelShot("s1", "a", {
        hitter: "p2",
        stroke: "first_serve",
        result: "in",
        videoTime: 1,
        eventId: 1,
      }),
      labelShot("s2", "a", {
        hitter: "p1",
        stroke: "backhand",
        result: "in",
        videoTime: 2,
        eventId: 2,
        ...ball(landingY),
        seed: { result: "in" } as never,
      }),
    ],
  });

test("missCall: net on the hitter's own side, out past it or unplaced", () => {
  expect(missCall(ball(SHORT))).toBe("net");
  expect(missCall({ ...ball(13), contactY: 25 })).toBe("net");
  expect(missCall(ball(LONG))).toBe("out");
  expect(missCall({ ...ball(SHORT), landingY: null })).toBe("out");
});

test("a game that does not add up asks net of a short ball, out of a long one", () => {
  const call = (y: number) =>
    lastBallAgainstGame(backhandWinner(y), "p2", true)?.params.call;
  expect(call(SHORT)).toBe("net");
  expect(call(LONG)).toBe("out");
  const mark = lastBallAgainstGame(backhandWinner(SHORT), "p2", true)!;
  expect(markHover(mark, NAMES)).toBe(
    "It came down before the net. For this game to add up, Vargas should win this point.",
  );
});

test("the vendor's out on a short ball is asked, and answered, as net", () => {
  const marks = {
    points: {
      a: [
        {
          code: "last_call_overruled",
          tier: "count",
          scope: "point",
          params: { vendorCall: "out", eventId: 2 },
        },
      ],
    },
    shots: {},
  } as unknown as LabelMarks;
  const asked = (y: number) => {
    const point = backhandWinner(y);
    return lastCallAnswer(point, pointRowMarkList(point, marks).count, true)!
      .mark;
  };
  expect(asked(SHORT).params.vendorCall).toBe("net");
  expect(markHover(asked(SHORT), NAMES)).toContain("before the net");
  expect(asked(LONG).params).toEqual({ vendorCall: "out", eventId: 2 });
});

test("Fault on a serve that came down before the net calls it net", () => {
  const serve = (id: string, index: number, landingY: number) =>
    labelPoint(id, index, {
      shots: [
        labelShot(`${id}-s`, id, {
          hitter: "p1",
          stroke: "first_serve",
          result: "in",
          videoTime: index * 10,
          ...ball(landingY),
        }),
      ],
    });
  const called = (y: number) => {
    const plan = planPointCombine(
      [serve("a", 0, y), serve("b", 1, 15)],
      "a",
      "below",
      "out",
    );
    if ("error" in plan) throw new Error(plan.error);
    return plan.write.retyped.find((r) => r.shotId === "a-s")?.patch.result;
  };
  expect(called(SHORT)).toBe("net");
  expect(called(20)).toBe("out");
});

test("Check match asks the same way", () => {
  const check = endingCheck(backhandWinner(SHORT), { s2: "out" })!;
  expect(check).toMatchObject({ kind: "last_ball", call: "net", short: true });
  expect(checkQuestion(check, NAMES)).toBe("Was the last ball in the net?");
  expect(endingCheck(backhandWinner(LONG), { s2: "out" })).toMatchObject({
    call: "out",
    short: false,
  });
});
