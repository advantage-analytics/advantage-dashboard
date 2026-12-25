/**
 * A made-up three-game stretch for `/design/admin-cleaning/fewer-flags`: 14
 * points, 6 with a question that moves the winner or the ending, 4 with a
 * smaller one, 4 with none. Deterministic.
 */
import type { LabelMark, LabelMarks } from "@/lib/services/labels/marks";
import type {
  LabelEnding,
  LabelPoint,
  LabelShot,
  LabelSide,
} from "@/lib/services/labels/session";

type Ball = [LabelShot["stroke"], LabelShot["result"], number, number];

const other = (side: LabelSide): LabelSide => (side === "p1" ? "p2" : "p1");

let event = 0;
function point(
  index: number,
  game: number,
  winner: LabelSide,
  ending: LabelEnding,
  balls: Ball[],
  sameSide = false,
): LabelPoint {
  const id = `ff-${index}`;
  const server: LabelSide = game === 2 ? "p2" : "p1";
  const start = 610 + index * 9;
  const inGame = index - [0, 0, 5, 10][game];
  const serveSide =
    (inGame - (sameSide ? 1 : 0)) % 2 === 0
      ? ("deuce" as const)
      : ("ad" as const);
  // Game 2 is served from the far end.
  const nearFirst = game !== 2;
  let hitter = server;
  const shots = balls.map(([stroke, result, x, depth], i) => {
    if (i > 0 && stroke !== "second_serve") hitter = other(hitter);
    const near = (hitter === server) === nearFirst;
    const serve = stroke === "first_serve" || stroke === "second_serve";
    const wide = serveSide === "deuce" ? 0.9 : -0.9;
    const contactX = serve ? (near ? wide : -wide) : i % 2 ? 2.4 : -2.1;
    event += 1;
    const values = {
      hitter,
      stroke,
      result,
      spin: null,
      contact_x: contactX,
      contact_y: near ? (serve ? -0.2 : -0.9) : serve ? 24 : 24.7,
      landing_x: x,
      landing_y: near ? 11.9 + depth : 11.9 - depth,
      video_time: start + i * 1.3,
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
      contactX: values.contact_x,
      contactY: values.contact_y,
      landingX: values.landing_x,
      landingY: values.landing_y,
      videoTime: values.video_time,
      unclear: [],
      tags: [],
      siteRemoval: null,
      siteRemovalRestoredAt: null,
      seed: values,
    } as unknown as LabelShot;
  });
  const endedBy = hitter;
  return {
    id,
    pointIndex: index,
    vendorRallyIds: [index],
    setNumber: 1,
    gameNumber: game,
    server,
    serveSide,
    winner,
    ending,
    endedBy,
    errorKind: null,
    gameType: "game",
    status: "unchanged",
    statusBeforeDelete: null,
    checkedAt: index === 0 ? "2026-12-20T18:00:00Z" : null,
    note: null,
    dismissed: [],
    gameStartLocked: false,
    seed: {
      set_number: 1,
      game_number: game,
      server,
      serve_side: serveSide,
      winner,
      ending,
      ended_by: endedBy,
    },
    shots,
  } as LabelPoint;
}

export function busyMatch(): LabelPoint[] {
  event = 0;
  return [
    point(0, 1, "p1", "winner", [
      ["first_serve", "in", -2.9, 5.1],
      ["backhand", "in", 1.2, 6.4],
      ["forehand", "in", 3.4, 9.2],
    ]),
    point(1, 1, "p1", "error", [
      ["first_serve", "in", 0.6, 5.6],
      ["backhand", "in", -1.4, 7.2],
      ["forehand", "net", 2.6, 0.4],
    ]),
    point(2, 1, "p2", "winner", [
      ["first_serve", "in", -3.1, 5.2],
      ["forehand", "in", 2.2, 8.8],
      ["backhand", "in", -2.4, 7.1],
      ["forehand", "in", 3.9, 11.6],
    ]),
    point(3, 1, "p1", "ace", [["first_serve", "in", 3.6, 5.8]]),
    point(4, 1, "p1", "error", [
      ["first_serve", "in", -0.7, 5.9],
      ["backhand", "out", 1.1, 12.8],
    ]),
    point(5, 2, "p2", "winner", [
      ["first_serve", "net", 1.6, 0.2],
      ["second_serve", "in", 1.9, 6.3],
      ["forehand", "in", -1.2, 7.4],
      ["forehand", "in", -3.7, 8.6],
    ]),
    point(
      6,
      2,
      "p1",
      "winner",
      [
        ["first_serve", "out", -1.6, 7.1],
        ["second_serve", "in", -2.2, 6.3],
        ["forehand", "in", 2.8, 6.6],
      ],
      true,
    ),
    point(7, 2, "p2", "ace", [["first_serve", "in", 0.4, 5.5]]),
    point(8, 2, "p2", "error", [
      ["first_serve", "in", 3.3, 5.4],
      ["backhand", "in", -1.9, 8.1],
      ["forehand", "in", 2.1, 7.7],
      ["backhand", "out", 4.9, 9.3],
    ]),
    point(9, 2, "p2", "winner", [
      ["first_serve", "in", -0.5, 5.7],
      ["backhand", "in", 1.4, 5.1],
      ["backhand", "in", -3.4, 9.4],
    ]),
    point(10, 3, "p1", "winner", [
      ["first_serve", "in", 2.8, 5.0],
      ["forehand", "in", 0.8, 6.9],
      ["forehand", "in", -3.2, 8.4],
      ["backhand", "in", 1.6, 7.0],
      ["forehand", "in", 3.5, 9.9],
    ]),
    point(11, 3, "p2", "error", [
      ["first_serve", "in", -0.4, 5.6],
      ["forehand", "in", -2.0, 8.3],
      ["backhand", "out", 1.5, 12.7],
    ]),
    point(12, 3, "p1", "winner", [
      ["first_serve", "in", 3.0, 5.3],
      ["backhand", "in", -1.1, 8.7],
      ["forehand", "in", 2.3, 6.2],
      ["backhand", "in", 0.4, 5.9],
    ]),
    point(13, 3, "p1", "error", [
      ["first_serve", "in", -2.7, 5.5],
      ["forehand", "net", 1.8, 0.3],
    ]),
  ];
}

const mark = (
  code: LabelMark["code"],
  params: object = {},
  scope: "point" | "shot" = "point",
) => ({ code, tier: "count", scope, params }) as unknown as LabelMark;
const disputed = (score: LabelSide) =>
  mark("winner_disputed", {
    scoreWinner: score,
    lastStrokeWinner: other(score),
  });

/** What today's console flags on it, as the export did on real matches. */
export function busyMarks(points: LabelPoint[]): LabelMarks {
  return {
    points: {
      "ff-1": [disputed("p1"), mark("result_type_unknown")],
      "ff-2": [
        disputed("p2"),
        mark("last_call_overruled", { vendorCall: "out", eventId: 10 }),
        mark("ending_suspect_line"),
      ],
      "ff-4": [mark("ending_suspect_line")],
      "ff-5": [mark("second_serve_called_out")],
      "ff-6": [disputed("p1")],
      "ff-9": [mark("same_player_consecutive", { hitter: "p2" })],
      "ff-10": [mark("winner_guessed"), disputed("p1")],
      "ff-12": [
        disputed("p1"),
        mark("result_type_unknown"),
        mark("last_shot_untracked", {
          eventId: points.find((p) => p.id === "ff-12")?.shots.at(-1)?.eventId,
        }),
      ],
      "ff-13": [mark("ending_suspect_line")],
    },
    shots: {},
    suggestions: [],
    serveSides: Object.fromEntries(
      points.flatMap((p) => (p.serveSide ? [[p.id, p.serveSide]] : [])),
    ),
    netHeights: { "ff-7-1": 0.94 },
  };
}

export interface Answer {
  label: string;
  winner: LabelSide;
  ending: LabelEnding;
  /** The last ball's call, when the answer sets it. */
  result?: LabelShot["result"];
  /** The point joins the one before it, and its row goes. */
  joins?: true;
}
export interface Question {
  pointId: string;
  /** The words in the list and over the answers. */
  asks: string;
  /** Why it is asked, in one short line. */
  because: string;
  /** First is Y, second is ⇧Y. */
  answers: readonly [Answer, Answer];
}

/** One question a point: the first list. */
export const TO_FIX: readonly Question[] = [
  {
    pointId: "ff-1",
    asks: "Did Okafor miss this?",
    because: "The last ball is in the net, but Okafor has the point",
    answers: [
      { label: "Yes, missed", winner: "p2", ending: "error", result: "net" },
      { label: "No, went in", winner: "p1", ending: "winner", result: "in" },
    ],
  },
  {
    pointId: "ff-2",
    asks: "Was the last ball out?",
    because: "It landed close to the baseline",
    answers: [
      { label: "Yes, out", winner: "p1", ending: "error", result: "out" },
      { label: "No, in", winner: "p2", ending: "winner", result: "in" },
    ],
  },
  {
    pointId: "ff-6",
    asks: "Same point as the one before?",
    because: "Vargas served from the same side twice",
    answers: [
      { label: "Yes, join them", winner: "p1", ending: "winner", joins: true },
      { label: "No, one is missing", winner: "p1", ending: "winner" },
    ],
  },
  {
    pointId: "ff-7",
    asks: "Let or fault?",
    because: "Vargas served again 9 seconds later",
    answers: [
      { label: "Let", winner: "p2", ending: "let_replayed" },
      { label: "Fault", winner: "p2", ending: "ace", result: "out" },
    ],
  },
  {
    pointId: "ff-10",
    asks: "Who won this point?",
    because: "The score and the last ball disagree",
    answers: [
      { label: "Okafor", winner: "p1", ending: "winner" },
      { label: "Vargas", winner: "p2", ending: "error", result: "out" },
    ],
  },
  {
    pointId: "ff-12",
    asks: "How did this point end?",
    because: "The last ball was not tracked",
    answers: [
      { label: "Vargas missed", winner: "p1", ending: "error", result: "out" },
      { label: "Vargas winner", winner: "p2", ending: "winner", result: "in" },
    ],
  },
];

/** The second list: the smaller questions, by point. */
export const WORTH_A_LOOK: Readonly<Record<string, string>> = {
  "ff-4": "Last ball close to the line",
  "ff-5": "Double fault?",
  "ff-9": "Missing shot?",
  "ff-13": "Last ball close to the line",
};
