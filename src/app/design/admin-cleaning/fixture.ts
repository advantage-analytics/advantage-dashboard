/**
 * One made-up game for `/design/admin-cleaning`, served by p1 from the near
 * end. Points 14 and 15 are one point the analysis cut in two after a let;
 * 17 and 18 the same after a fault. Deterministic.
 */
import type { LabelSuggestion } from "@/lib/services/labels/marks";
import type {
  LabelEnding,
  LabelPoint,
  LabelServeSide,
  LabelShot,
  LabelSide,
} from "@/lib/services/labels/session";

export const NAMES: Record<LabelSide, string> = {
  p1: "Okafor",
  p2: "Vargas",
};
export const FULL_NAMES = { p1: "Maya Okafor", p2: "Elena Vargas" };

/** The first of the made-up points, as the rail numbers them. */
export const FIRST_NUMBER = 13;

type Ends = [cx: number, cy: number, lx: number, ly: number];
type Stroke = [
  stroke: LabelShot["stroke"],
  result: LabelShot["result"],
  ends: Ends,
];

let event = 0;
function point(
  index: number,
  side: LabelServeSide,
  start: number,
  winner: LabelSide,
  ending: LabelEnding,
  strokes: Stroke[],
): LabelPoint {
  const id = `ac-${index}`;
  const shots = strokes.map(([stroke, result, [cx, cy, lx, ly]], i) => {
    const hitter: LabelSide = i % 2 === 0 ? "p1" : "p2";
    event += 1;
    const values = {
      hitter,
      stroke,
      result,
      spin: null,
      contact_x: cx,
      contact_y: cy,
      landing_x: lx,
      landing_y: ly,
      video_time: start + i * 1.4,
    };
    return {
      id: `${id}-${i + 1}`,
      labelPointId: id,
      eventId: event,
      afterEventId: null,
      status: "kept",
      statusBeforeDelete: null,
      deleteReason: null,
      hitter,
      stroke,
      result,
      resultCalled: false,
      spin: null,
      contactX: cx,
      contactY: cy,
      landingX: lx,
      landingY: ly,
      videoTime: start + i * 1.4,
      unclear: [],
      tags: [],
      siteRemoval: null,
      siteRemovalRestoredAt: null,
      seed: values,
    } as unknown as LabelShot;
  });
  const endedBy = shots[shots.length - 1].hitter;
  return {
    id,
    pointIndex: index,
    vendorRallyIds: [index],
    setNumber: 1,
    gameNumber: 3,
    server: "p1",
    serveSide: side,
    winner,
    ending,
    endedBy,
    errorKind: null,
    gameType: "game",
    status: "unchanged",
    statusBeforeDelete: null,
    checkedAt: index === FIRST_NUMBER - 1 ? "2026-12-20T18:00:00Z" : null,
    note: null,
    dismissed: [],
    gameStartLocked: false,
    seed: {
      set_number: 1,
      game_number: 3,
      server: "p1",
      serve_side: side,
      winner,
      ending,
      ended_by: endedBy,
    },
    shots,
  };
}

export function fixtureGame(): LabelPoint[] {
  event = 0;
  const n = FIRST_NUMBER - 1;
  return [
    point(n, "deuce", 612, "p1", "winner", [
      ["first_serve", "in", [0.9, -0.2, -3.1, 16.9]],
      ["backhand", "in", [-3.9, 24.6, 1.2, 6.1]],
      ["forehand", "in", [1.6, 1.4, 3.4, 20.8]],
    ]),
    point(n + 1, "ad", 641, "p1", "ace", [
      ["first_serve", "in", [-1.1, -0.2, 0.6, 17.4]],
    ]),
    point(n + 2, "ad", 652, "p2", "error", [
      ["first_serve", "in", [-1.0, -0.2, 3.2, 16.4]],
      ["backhand", "in", [4.2, 25.1, -1.4, 4.2]],
      ["forehand", "in", [-1.9, -1.6, 2.6, 19.6]],
      ["backhand", "in", [3.1, 25.9, 2.2, 3.8]],
      ["backhand", "out", [2.7, -1.1, -2.2, 24.6]],
    ]),
    point(n + 3, "deuce", 688, "p1", "error", [
      ["first_serve", "in", [1.0, -0.1, -0.5, 17.2]],
      ["forehand", "in", [-0.8, 24.9, -2.6, 5.3]],
      ["backhand", "in", [-3.0, 0.2, -3.2, 18.7]],
      ["backhand", "out", [-3.6, 26.3, 4.9, 2.6]],
    ]),
    point(n + 4, "ad", 719, "p1", "ace", [
      ["first_serve", "in", [-1.2, -0.2, 3.7, 17.9]],
    ]),
    point(n + 5, "ad", 728, "p2", "winner", [
      ["first_serve", "in", [-1.1, -0.1, 1.4, 16.1]],
      ["forehand", "in", [2.0, 23.4, -3.7, 3.1]],
    ]),
  ];
}

/** How high each lone serve crossed the net, metres: what the answer leans on. */
export const NET_HEIGHT: Record<string, number> = {
  [`ac-${FIRST_NUMBER}`]: 0.94,
  [`ac-${FIRST_NUMBER + 3}`]: 1.31,
};

/** The game with point 16's return not found, and the question it opens. */
export function missingShotGame(): {
  points: LabelPoint[];
  suggestions: LabelSuggestion[];
} {
  const id = `ac-${FIRST_NUMBER + 2}`;
  const points = fixtureGame().map((p) =>
    p.id === id
      ? { ...p, shots: p.shots.filter((s) => s.id !== `${id}-2`) }
      : p,
  );
  const [serve, next] = points.find((p) => p.id === id)!.shots;
  return {
    points,
    suggestions: [
      {
        kind: "missing_shot",
        key: `missing_shot:${serve.eventId!}`,
        pointId: id,
        afterShotId: serve.id,
        nextShotId: next.id,
        hitter: "p2",
        videoTime: (serve.videoTime! + next.videoTime!) / 2,
      },
    ],
  };
}
