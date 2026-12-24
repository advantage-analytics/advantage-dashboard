/**
 * A made-up match for `/design/labels`: two sets of points with strokes, a
 * spread of open marks, some of it checked and some of it edited, and a
 * handful of jobs for the list. Deterministic — no clock, no randomness — so
 * the page reads the same on the server and in the browser.
 */

import type { LabelUploadInfo } from "@/lib/data/label-overview-server";
import type { LabelJobOwner } from "@/lib/data/label-overview-server";
import type {
  AdminLabelBoard,
  AdminLabelBoardRow,
} from "@/lib/data/label-queue-server";
import type { LabelMatch } from "@/lib/data/label-match-server";
import type { LabellerBoard } from "@/lib/data/label-queue-server";
import type { LabelJobRow } from "@/lib/data/labels-server";
import type { Labeller } from "@/lib/services/labels/assign-session";
import type { LabelMark, LabelMarks } from "@/lib/services/labels/marks";
import { labelMatchSummary } from "@/lib/services/labels/match-summary";
import type {
  LabelPoint,
  LabelSession,
  LabelShot,
  LabelSide,
} from "@/lib/services/labels/session";

export const NAMES: Record<LabelSide, string> = {
  p1: "Maya Okafor",
  p2: "Elena Vargas",
};

/**
 * Each game as who won it and how many points the loser took: no-ad, first to
 * four. Set 1 is 6–3 to p1; set 2 is labelled 3–6 against a record of 4–6.
 */
const GAMES: [LabelSide, number][][] = [
  [
    ["p1", 1],
    ["p2", 2],
    ["p1", 0],
    ["p2", 3],
    ["p1", 1],
    ["p1", 2],
    ["p2", 3],
    ["p1", 0],
    ["p1", 1],
  ],
  [
    ["p2", 1],
    ["p1", 2],
    ["p2", 0],
    ["p2", 3],
    ["p1", 1],
    ["p2", 2],
    ["p1", 3],
    ["p2", 0],
    ["p2", 1],
  ],
];

/** A game's points in order: the loser's spread through, the winner's last. */
function gamePoints(winner: LabelSide, loserPoints: number): LabelSide[] {
  const loser: LabelSide = winner === "p1" ? "p2" : "p1";
  const points: LabelSide[] = [];
  let lost = 0;
  for (let won = 0; won < 4; won += 1) {
    if (won > 0 && lost < loserPoints) {
      points.push(loser);
      lost += 1;
    }
    points.push(winner);
    if (won === 1) {
      while (lost < loserPoints - 1) {
        points.push(loser);
        lost += 1;
      }
    }
  }
  // Whatever is left of the loser's goes before the winning point.
  const last = points.pop() as LabelSide;
  while (lost < loserPoints) {
    points.push(loser);
    lost += 1;
  }
  points.push(last);
  return points;
}

const SETS: LabelSide[][][] = GAMES.map((set) =>
  set.map(([winner, loserPoints]) => gamePoints(winner, loserPoints)),
);

const other = (side: LabelSide): LabelSide => (side === "p1" ? "p2" : "p1");

function shot(
  id: string,
  pointId: string,
  eventId: number,
  hitter: LabelSide,
  stroke: LabelShot["stroke"],
  result: LabelShot["result"],
  videoTime: number,
  status: LabelShot["status"] = "kept",
): LabelShot {
  // Metres, near baseline at y = 0: p1 hits from the near end, p2 from the
  // far one. A serve carries no landing, so no rule reads its box.
  const near = hitter === "p1";
  const serve = stroke === "first_serve" || stroke === "second_serve";
  const landingY = serve
    ? null
    : result === "in"
      ? near
        ? 18
        : 5
      : near
        ? 25.5
        : -1.5;
  return {
    id,
    labelPointId: pointId,
    eventId,
    afterEventId: null,
    status,
    statusBeforeDelete: null,
    deleteReason: null,
    hitter,
    stroke,
    result,
    resultCalled: false,
    spin: null,
    contactX: 2,
    contactY: near ? 1 : 22.7,
    landingX: landingY === null ? null : 3,
    landingY,
    videoTime,
    unclear: [],
    tags: [],
    siteRemoval: null,
    siteRemovalRestoredAt: null,
    seed: null,
  };
}

const mark = (code: string, tier: "count" | "hint", params: object = {}) =>
  ({ code, tier, scope: "point", params }) as unknown as LabelMark;

/** The marks dealt out along the match, by the point's place in it. */
const DEALT: [number, LabelMark][] = [
  [3, mark("winner_disputed", "count")],
  [14, mark("winner_disputed", "count")],
  [14, mark("ending_suspect_line", "hint")],
  [21, mark("second_serve_called_out", "count")],
  [27, mark("winner_guessed", "count")],
  [33, mark("ending_suspect_line", "hint")],
  [38, mark("winner_disputed", "count")],
  [44, mark("result_type_unknown", "count")],
  [51, mark("ending_suspect_line", "hint")],
  [58, mark("winner_disputed", "count")],
  [63, mark("second_serve_called_out", "count")],
  [70, mark("ending_suspect_line", "hint")],
  [76, mark("winner_guessed", "count")],
];

export function fixtureMatch(): { points: LabelPoint[]; marks: LabelMarks } {
  const points: LabelPoint[] = [];
  const marks: LabelMarks = {
    points: {},
    shots: {},
    suggestions: [],
    serveSides: {},
  };
  let index = 0;
  let event = 1;
  let game = 0;
  let time = 20;
  SETS.forEach((set, s) => {
    set.forEach((winners, g) => {
      game += 1;
      const server: LabelSide = (s + g) % 2 === 0 ? "p1" : "p2";
      winners.forEach((winner, n) => {
        const id = `p-${index + 1}`;
        // The rally: a serve in, then as many strokes as the point's place
        // asks for, the last one in (a winner) or out (an error).
        const rally = 1 + ((index * 3) % 5);
        const ace = rally === 1 && winner === server;
        const shots: LabelShot[] = [
          shot(`${id}-1`, id, event++, server, "first_serve", "in", time),
        ];
        let hitter = other(server);
        for (let k = 1; k < rally; k += 1) {
          shots.push(
            shot(
              `${id}-${k + 1}`,
              id,
              event++,
              hitter,
              k % 2 === 0 ? "forehand" : "backhand",
              "in",
              time + k * 1.4,
            ),
          );
          hitter = other(hitter);
        }
        const last = shots[shots.length - 1];
        const lastWon = last.hitter === winner;
        if (!ace && !lastWon) {
          last.result = "out";
          last.landingY = last.hitter === "p1" ? 25.5 : -1.5;
        }
        // The first two-fifths are checked; a few of those were edited.
        const checked = index < 34;
        const edited = checked && index % 6 === 2;
        const ending = ace ? "ace" : lastWon ? "winner" : "error";
        points.push({
          id,
          pointIndex: index,
          vendorRallyIds: [index + 1],
          setNumber: s + 1,
          gameNumber: game,
          server,
          serveSide: n % 2 === 0 ? "deuce" : "ad",
          winner,
          ending,
          endedBy: last.hitter,
          errorKind: null,
          gameType: "game",
          status: edited ? "edited" : "unchanged",
          statusBeforeDelete: null,
          checkedAt: checked ? "2026-10-12T18:00:00Z" : null,
          note: null,
          dismissed: [],
          gameStartLocked: false,
          seed: {
            set_number: s + 1,
            game_number: game,
            server,
            serve_side: null,
            winner: edited ? other(winner) : winner,
            ending,
            ended_by: last.hitter,
          },
          shots,
        });
        time += rally * 1.4 + 22;
        index += 1;
      });
      time += g % 2 === 0 ? 30 : 120;
    });
    time += 280;
  });
  for (const [at, dealt] of DEALT) {
    const point = points[at];
    if (point) (marks.points[point.id] ??= []).push(dealt);
  }
  return { points, marks };
}

export const MATCH_SCORE = { player1: [6, 4], player2: [3, 6] };

export const UPLOAD: LabelUploadInfo = {
  playedAt: "2026-09-27T18:30:00Z",
  event: "vs Northfield University",
  round: "Line 2",
  matchType: "Singles",
  courtType: "Outdoor hard court",
  bestOf: 3,
  adScoring: false,
  playOnLets: true,
  enteredScore: "6–3, 4–6",
  score: { player1: [6, 4], player2: [3, 6] },
  gamesTo: null,
  onScheduledLine: false,
  verified: false,
  player1: { hand: "right", backhand: "two-handed" },
  player2: { hand: "left", backhand: null },
  fixedCamera: true,
  topPlayerIsPlayer1: false,
  playersSwitched: false,
  switchedBy: null,
  nextAnalysis: {},
  trim: { start: 18, end: 4310 },
  submittedAt: "2026-09-28T02:10:00Z",
  analysedAt: "2026-09-28T03:24:00Z",
  uploadedBy: "Dana Whitfield",
  program: "Lakeshore College · Women’s",
  programCrestUrl: null,
  confidence: "medium",
};

// ── The list ───────────────────────────────────────────────────────────────

const job = (
  n: number,
  matchId: string,
  points: number,
  session: LabelJobRow["session"],
): LabelJobRow => ({
  jobId: `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`,
  matchId,
  player1Name: "",
  player2Name: "",
  pointCount: points,
  completedAt: `2026-10-${String(2 + n).padStart(2, "0")}T14:${String(10 + n * 3).padStart(2, "0")}:00Z`,
  session,
});

const open = (id: string, checked: number, total: number) => ({
  id,
  status: "labelling" as const,
  checked,
  total,
  openCounts: { amber: Math.max(0, 12 - checked), grey: 3 },
  assignedTo: null,
  assignedAt: null,
  submittedAt: null,
  minutesWorked: 0,
});
const done = (id: string, total: number) => ({
  id,
  status: "complete" as const,
  checked: total,
  total,
  openCounts: { amber: 0, grey: 0 },
  assignedTo: null,
  assignedAt: null,
  submittedAt: null,
  minutesWorked: 0,
});

export const JOBS: LabelJobRow[] = [
  job(1, "m1", 132, null),
  job(2, "m2", 98, null),
  job(3, "m3", 141, open("s3", 37, 141)),
  job(4, "m4", 87, done("s4", 87)),
  job(5, "m5", 110, null),
  job(6, "m6", 76, open("s6", 4, 76)),
  job(7, "m7", 154, done("s7", 154)),
  job(8, "m8", 93, null),
  job(9, "m9", 120, done("s9", 120)),
];

const owner = (
  programId: string | null,
  programName: string | null,
  playerKey: string,
  playerName: string,
  opponentName: string,
  event: string | null,
  playedAt: string,
): LabelJobOwner => ({
  programId,
  programName,
  programCrestUrl: null,
  playerKey,
  playerName,
  playerPhotoUrl: null,
  opponentName,
  event,
  playedAt,
});

const LAKESHORE = "Lakeshore College · Women’s";
const HARBOR = "Harbor State · Men’s";

export const OWNERS: Record<string, LabelJobOwner> = {
  m1: owner(
    "lake",
    LAKESHORE,
    "maya",
    "Maya Okafor",
    "Elena Vargas",
    "vs Northfield University",
    "2026-09-27",
  ),
  m2: owner(
    "lake",
    LAKESHORE,
    "maya",
    "Maya Okafor",
    "Priya Nair",
    "vs Easton College",
    "2026-09-20",
  ),
  m3: owner(
    "lake",
    LAKESHORE,
    "maya",
    "Maya Okafor",
    "Sofia Lindqvist",
    "Fall Invitational",
    "2026-09-13",
  ),
  m4: owner(
    "lake",
    LAKESHORE,
    "jo",
    "Jo Castellanos",
    "Hana Mori",
    "vs Northfield University",
    "2026-09-27",
  ),
  m5: owner(
    "lake",
    LAKESHORE,
    "jo",
    "Jo Castellanos",
    "Ruth Adeyemi",
    "vs Easton College",
    "2026-09-20",
  ),
  m6: owner(
    "harbor",
    HARBOR,
    "theo",
    "Theo Marchetti",
    "Luis Ferreira",
    "vs Bayview",
    "2026-09-25",
  ),
  m7: owner(
    "harbor",
    HARBOR,
    "theo",
    "Theo Marchetti",
    "Omar Haddad",
    "Coastal Classic",
    "2026-09-18",
  ),
  m8: owner(
    null,
    null,
    "sam",
    "Sam Arroyo",
    "Ken Watanabe",
    null,
    "2026-09-30",
  ),
  m9: owner(
    null,
    null,
    "sam",
    "Sam Arroyo",
    "Milo Brandt",
    "Club championship",
    "2026-09-22",
  ),
};

/** The flags each sample match's analysis raised: amber, then grey. */
export const FLAGS: Record<string, { amber: number; grey: number }> = {
  m1: { amber: 14, grey: 31 },
  m2: { amber: 9, grey: 22 },
  m3: { amber: 11, grey: 27 },
  m4: { amber: 0, grey: 0 },
  m5: { amber: 12, grey: 19 },
  m6: { amber: 7, grey: 16 },
  m7: { amber: 0, grey: 0 },
  m8: { amber: 8, grey: 24 },
  m9: { amber: 0, grey: 2 },
};

/** The moment the sample board is read at; fixed, so due texts never move. */
export const BOARD_NOW = Date.parse("2026-11-13T12:00:00Z");

const at = (hours: number) =>
  new Date(BOARD_NOW + hours * 3_600_000).toISOString();

const boardRow = (
  n: number,
  overrides: Partial<AdminLabelBoardRow>,
): AdminLabelBoardRow => ({
  jobId: `board-${n}`,
  matchId: `board-m${n}`,
  player1Name: "Maya Okafor",
  player2Name: "Elena Vargas",
  programName: LAKESHORE,
  videoSeconds: 4500,
  urgency: "standard",
  dueAt: at(12),
  claimable: false,
  removable: false,
  sessionId: null,
  labellerId: null,
  labellerName: null,
  labellerPhotoUrl: null,
  assignedAt: null,
  claimedAt: null,
  submittedAt: null,
  publishedAt: null,
  sentBack: null,
  lastBeatAt: null,
  minutesWorked: 0,
  flags: null,
  ...overrides,
});

/** The admin's board on `/admin/labels`, every lane with sample matches. */
export const BOARD: AdminLabelBoard = {
  todo: [
    boardRow(1, {
      player1Name: "Sam Arroyo",
      player2Name: "Ken Watanabe",
      programName: "Personal",
      dueAt: at(-1.5),
      claimable: true,
    }),
    boardRow(2, {
      player1Name: "Jo Castellanos",
      player2Name: "Ruth Adeyemi",
      urgency: "express",
      videoSeconds: 3060,
      dueAt: at(5),
      claimable: true,
    }),
    boardRow(3, {
      player1Name: "Theo Marchetti",
      player2Name: "Luis Ferreira",
      programName: HARBOR,
      videoSeconds: 5940,
      dueAt: at(17),
      claimable: true,
      sessionId: "board-s3",
      flags: { left: 23 },
      open: { amber: 9, grey: 14 },
    }),
  ],
  inProgress: [
    boardRow(4, {
      player1Name: "Maya Okafor",
      player2Name: "Sofia Lindqvist",
      videoSeconds: 4680,
      dueAt: at(-2),
      sessionId: "board-s4",
      labellerId: "lena",
      labellerName: "Lena Kovac",
      lastBeatAt: at(-72),
      flags: { resolved: 38, total: 52 },
      open: { amber: 3, grey: 11 },
    }),
    boardRow(5, {
      player1Name: "Theo Marchetti",
      player2Name: "Omar Haddad",
      programName: HARBOR,
      urgency: "express",
      videoSeconds: 3780,
      dueAt: at(2),
      sessionId: "board-s5",
      labellerId: "maya-rao",
      labellerName: "Maya Rao",
      lastBeatAt: at(-0.2),
      flags: { left: 5 },
      open: { amber: 0, grey: 5 },
    }),
    boardRow(7, {
      player1Name: "Ruth Adeyemi",
      player2Name: "Nina Kowalski",
      videoSeconds: 4320,
      dueAt: at(9),
      sessionId: "board-s7",
      labellerId: "sam-ortiz",
      labellerName: "Sam Ortiz",
      lastBeatAt: at(-1),
      flags: { left: 2 },
      open: { amber: 2, grey: 0 },
      sentBack: {
        at: at(-2),
        note: "Set 2, game 5 has two points merged into one.",
      },
    }),
  ],
  toCheck: [
    boardRow(8, {
      player1Name: "Jo Castellanos",
      player2Name: "Priya Natarajan",
      videoSeconds: 4860,
      dueAt: at(-14),
      sessionId: "board-s8",
      labellerId: "lena",
      labellerName: "Lena Kovac",
      publishedAt: at(-6),
    }),
    boardRow(9, {
      player1Name: "Theo Marchetti",
      player2Name: "Ivan Horvat",
      programName: HARBOR,
      urgency: "express",
      videoSeconds: 3420,
      dueAt: at(-1),
      sessionId: "board-s9",
      labellerId: "maya-rao",
      labellerName: "Maya Rao",
      publishedAt: at(-5),
    }),
  ],
  submitted: [
    boardRow(6, {
      player1Name: "Sam Arroyo",
      player2Name: "Milo Brandt",
      programName: "Personal",
      videoSeconds: 3240,
      dueAt: at(20),
      sessionId: "board-s6",
      labellerId: "dev",
      labellerName: "Dev Patel",
      submittedAt: at(-3),
      flags: { resolved: 30, total: 30 },
    }),
  ],
};

/** Who the board's Assign menu offers. */
export const LABELLERS: Labeller[] = [
  { id: "dev", name: "Dev Patel", email: "dev@example.com" },
  { id: "lena", name: "Lena Kovac", email: "lena@example.com" },
  { id: "maya-rao", name: "Maya Rao", email: "maya@example.com" },
  { id: "sam-ortiz", name: "Sam Ortiz", email: "sam@example.com" },
];

/** What the match dialog reads, for any card: always the made-up match. */
export function labelMatch({
  sessionId,
  labeller = false,
  status = "labelling",
  clean = false,
}: {
  sessionId: string;
  /** The players as a labeller sees them. */
  labeller?: boolean;
  status?: LabelSession["status"];
  /** Nothing left to fix. */
  clean?: boolean;
}): LabelMatch {
  const { points: all, marks } = fixtureMatch();
  // Nearly done: every point checked but a few of the flagged ones.
  const left = clean ? [] : [38, 44, 51, 58, 63, 76];
  const points = all.map((point, i) => ({
    ...point,
    checkedAt: left.includes(i) ? null : "2026-10-12T18:00:00Z",
  }));
  const names = labeller ? { p1: "Player 1", p2: "Player 2" } : NAMES;
  const session: LabelSession = {
    id: sessionId,
    jobId: null,
    matchId: "board-m",
    status,
    derivationVersion: "fixture",
    player1Name: names.p1,
    player2Name: names.p2,
    adScoring: false,
    marksEnabled: true,
    playOnLets: true,
    finalScore: null,
    videoEndsEarly: null,
    startScore: null,
    matchScore: clean ? { player1: [6, 3], player2: [3, 6] } : MATCH_SCORE,
    bestOf: 3,
    points,
  };
  return {
    sessionId,
    status,
    names,
    adScoring: false,
    startScore: null,
    firstGameType: "game",
    videoEndsEarly: null,
    video: null,
    upload: UPLOAD,
    summary: labelMatchSummary(
      session,
      clean
        ? { points: {}, shots: {}, suggestions: [], serveSides: {} }
        : marks,
    ),
  };
}

const sessionRow = (
  overrides: Partial<LabellerBoard["inProgress"][number]>,
): LabellerBoard["inProgress"][number] => ({
  mine: false,
  labellerFirstName: "Lena",
  labellerPhotoUrl: null,
  flags: null,
  videoSeconds: 4500,
  urgency: "standard",
  dueAt: at(9),
  submittedAt: null,
  publishedAt: null,
  sentBack: null,
  ...overrides,
});

const MINE = sessionRow({
  mine: true,
  sessionId: "mine",
  labellerFirstName: "Dev",
  urgency: "express",
  videoSeconds: 3780,
  dueAt: at(2),
  flags: { resolved: 38, total: 52 },
  open: { amber: 3, grey: 11 },
  given: false,
});

/** The labeller's board on `/label`: free to claim, working, sent back. */
export const LABELLER_BOARDS: Record<
  "free" | "working" | "sentBack",
  LabellerBoard
> = (() => {
  const todo = [-1.5, 5, 12, 17, 22].map((due, i) => ({
    jobId: `todo-${i}`,
    videoSeconds: 3060 + i * 720,
    urgency: i === 1 ? ("express" as const) : ("standard" as const),
    dueAt: at(due),
    claimable: i < 3,
    flags: null,
  }));
  const board = (mine: typeof MINE | null): LabellerBoard => ({
    todo,
    inProgress: [
      ...(mine ? [mine] : []),
      sessionRow({ labellerFirstName: "Lena" }),
      sessionRow({ labellerFirstName: "Sam", dueAt: at(12) }),
    ],
    published: [
      sessionRow({
        mine: true,
        sessionId: "mine-published",
        labellerFirstName: "Dev",
        publishedAt: at(-20),
      }),
      sessionRow({ labellerFirstName: "Maya", publishedAt: at(-5) }),
    ],
    submitted: [],
    holding: mine !== null,
  });
  return {
    free: board(null),
    working: board(MINE),
    sentBack: board({
      ...MINE,
      open: { amber: 2, grey: 0 },
      sentBack: {
        at: at(-2),
        note: "Set 2, game 5 has two points merged into one.",
      },
    }),
  };
})();
