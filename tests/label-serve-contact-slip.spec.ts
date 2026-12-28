/**
 * Serves whose landing reads wrong only for their contact
 * (serve-contact-slip.ts): the score names the box, and the game's other
 * serves have to bear the score out.
 */

import { expect, test } from "@playwright/test";
import {
  landedBoxSide,
  scoreServeSide,
  scoreServeSideAt,
  serveContactSlips,
} from "@/lib/services/labels/serve-contact-slip";
import { buildAppliedRows } from "@/lib/services/labels/apply";
import { openFlags } from "@/lib/services/labels/flag-nav";
import type { LabelMarks } from "@/lib/services/labels/marks";
import { withLiveScoreMarks } from "@/lib/services/labels/score-marks";
import type { LabelPoint, LabelShot } from "@/lib/services/labels/session";
import { labelPoint, labelShot } from "./fixtures/label-session";

type Over = Partial<LabelShot>;

/** A shot whose seed is what it holds. */
function seeded(id: string, pointId: string, over: Over): LabelShot {
  const shot = labelShot(id, pointId, { eventId: 1, ...over });
  return {
    ...shot,
    seed: {
      hitter: shot.hitter,
      stroke: shot.stroke,
      result: shot.result,
      spin: shot.spin,
      contact_x: shot.contactX,
      contact_y: shot.contactY,
      landing_x: shot.landingX,
      landing_y: shot.landingY,
      video_time: shot.videoTime,
    },
  };
}

/** p1 serves from the near end: deuce lands at −x, ad at +x. */
function served(i: number, over: Over = {}, point: Partial<LabelPoint> = {}) {
  const id = `p${i}`;
  const deuce = i % 2 === 0;
  return labelPoint(id, i, {
    setNumber: 1,
    gameNumber: 1,
    server: "p1",
    winner: "p1",
    ending: "error",
    endedBy: "p2",
    checkedAt: "2026-11-29T00:00:00.000Z",
    shots: [
      seeded(`s${i}`, id, {
        hitter: "p1",
        stroke: "first_serve",
        result: "in",
        contactX: deuce ? 0.5 : -0.5,
        contactY: 0,
        landingX: deuce ? -2 : 2,
        landingY: 16,
        videoTime: i * 30,
        ...over,
      }),
      seeded(`r${i}`, id, {
        hitter: "p2",
        stroke: "forehand",
        result: "out",
        contactX: 0,
        contactY: 23,
        landingX: 0,
        landingY: -2,
        videoTime: i * 30 + 1,
      }),
    ],
    ...point,
  });
}

/** A love game whose second point's contact is 7 cm over the centre mark. */
const SLIP: Over = { contactX: 0.07 };
const game = (over: Over = SLIP, point: Partial<LabelPoint> = {}) => [
  served(0),
  served(1, over, point),
  served(2),
  served(3),
];
const slipsOf = (points: LabelPoint[]) =>
  Object.keys(serveContactSlips(points, true));

test("the side the score puts the server on", () => {
  const side = (p1: number, p2: number, ad = true) =>
    scoreServeSide({ p1, p2 }, "game", false, ad);
  expect(side(0, 0)).toBe("deuce");
  expect(side(1, 0)).toBe("ad");
  expect(side(3, 3)).toBe("deuce");
  expect(side(3, 3, false)).toBeNull();
  expect(scoreServeSide({ p1: 4, p2: 0 }, "game", true, true)).toBeNull();
  expect(scoreServeSide({ p1: 3, p2: 3 }, "tiebreak", false, false)).toBe(
    "deuce",
  );
});

test("the box a serve landed in, whatever side its contact is on", () => {
  const at = (contactY: number, landingX: number, landingY: number) =>
    landedBoxSide({ contactY, landingX, landingY });
  expect(at(0, -2, 16)).toBe("deuce");
  expect(at(0, 2, 16)).toBe("ad");
  expect(at(26, 2, 8)).toBe("deuce");
  expect(at(26, -2, 8)).toBe("ad");
  // Long, wide, not over the net, on the centre line.
  expect(at(0, -2, 19)).toBeNull();
  expect(at(0, -4.5, 16)).toBeNull();
  expect(at(0, -2, 8)).toBeNull();
  expect(at(0, 0, 16)).toBeNull();
});

test("a slip: the score's box, the point played on, the game's serves behind it", () => {
  expect(slipsOf(game())).toEqual(["s1"]);
  // Returned, or an ace; a serve nobody answered says nothing.
  const alone = { shots: game()[1].shots.slice(0, 1) };
  expect(slipsOf(game(SLIP, alone))).toEqual([]);
  expect(slipsOf(game(SLIP, { ...alone, ending: "ace" }))).toEqual(["s1"]);
});

test("not a slip", () => {
  // The score wants the other box.
  expect(slipsOf(game({ contactX: -0.07, landingX: -2 }))).toEqual([]);
  // Long, whatever the contact.
  expect(slipsOf(game({ landingY: 19 }))).toEqual([]);
  // Too far past the centre mark to be a slip.
  expect(slipsOf(game({ contactX: 1.5 }))).toEqual([]);
  // A landing the labeller moved is theirs already.
  const moved = game();
  moved[1].shots[0] = { ...moved[1].shots[0], landingX: 2.5 };
  expect(slipsOf(moved)).toEqual([]);
});

test("not while the game does not bear the score out", () => {
  // Unfinished, or with a point left over.
  expect(slipsOf(game().slice(0, 3))).toEqual([]);
  expect(slipsOf([...game(), served(4)])).toEqual([]);
  // Another serve in the wrong box for the score: a winner or a boundary is
  // off. Served −0.5 → 2 is a good ad serve, at 30–0 where deuce is due.
  const off = game();
  off[2] = served(2, { contactX: -0.5, landingX: 2 });
  expect(slipsOf(off)).toEqual([]);
  // Put right, it is a slip again.
  off[2] = served(2);
  expect(slipsOf(off)).toEqual(["s1"]);
});

test("the console does not ask, and the publish keeps the landing", () => {
  const marks: LabelMarks = {
    points: {},
    shots: {},
    suggestions: [],
    serveSides: {},
  };
  const asked = (points: LabelPoint[]) =>
    openFlags(points, withLiveScoreMarks(marks, points, true)).some((flag) =>
      flag.items.some((item) =>
        item.members.some(({ mark }) => mark.code === "serve_in_landing_out"),
      ),
    );
  const row = (points: LabelPoint[]) =>
    buildAppliedRows({ points, adScoring: true, bestOf: 3 }).points[1].shots[0];

  expect(asked(game())).toBe(false);
  expect(row(game())).toMatchObject({
    result: "In",
    landing_x: 2,
    landing_y: 16,
    contact_x: 0.07,
  });
  expect(row(game()).zone).not.toBeNull();

  // Long is still asked, and still left off.
  const long = game({ ...SLIP, landingY: 19 });
  expect(asked(long)).toBe(true);
  expect(row(long)).toMatchObject({ landing_x: null, zone: null });
});

test("a point's side off the score: the points counted before it in its game", () => {
  const row = (id: string, winner: "p1" | "p2" | null, gameNumber = 1) =>
    ({
      id,
      pointIndex: 0,
      setNumber: 1,
      gameNumber,
      gameType: "game",
      status: "labelled",
      server: "p1",
      winner,
      ending: winner ? "winner" : "let_replayed",
    }) as unknown as Parameters<typeof scoreServeSideAt>[0][number];
  const rows = [
    row("a", "p1"),
    row("let", null),
    row("b", "p1"),
    row("c", "p2"),
    row("d", "p1", 2),
  ];
  const side = (id: string, start: unknown = null) =>
    scoreServeSideAt(rows, id, true, start as never);
  expect(["a", "let", "b", "c", "d"].map((id) => side(id))).toEqual([
    "deuce",
    "ad",
    "ad",
    "deuce",
    "deuce",
  ]);
  // The video opens at 15–0: the first game's sides move, no other's.
  const start = { games: [0, 0], points: [1, 0], server: "p1" };
  expect(side("a", start)).toBe("ad");
  expect(side("d", start)).toBe("deuce");
  expect(side("gone")).toBeNull();
});
