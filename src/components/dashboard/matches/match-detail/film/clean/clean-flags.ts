/**
 * Clean match (prototype): the points a reviewer is asked to look at. The
 * console's score flags — the flags on points, the entered score against the
 * rows, and the slots between rows — less what the reviewer already answered
 * by ticking the point, or by calling it a let or not a point.
 *
 * Pure, no I/O, safe on the client.
 */

import {
  consoleSlotStops,
  openFlags,
  scoreStopLabel,
  stepFlag,
  type FlagStop,
} from "@/lib/services/labels/flag-nav";
import { gameKey, labelScores } from "@/lib/services/labels/score";
import { withLiveScoreMarks } from "@/lib/services/labels/score-marks";
import { winnerSettledByHand } from "@/lib/services/labels/ending-derived";
import {
  isNonPointEnding,
  type LabelPoint,
  type LabelSide,
  type LabelStartScore,
  type MatchScore,
} from "@/lib/services/labels/session";

import {
  checkQuestion,
  endingCheck,
  playedOffVideo,
  VOLLEY_QUESTION,
  volleyCheck,
  type VendorCalls,
} from "./clean-checks";
import type { LabelMarks } from "@/lib/services/labels/marks";
import { serveSidesOf } from "./clean-label-points";
import { gameGuide, guideWords, type GameGuide } from "./clean-games";
import type { CleanSession } from "./use-clean-session";

export type CleanFlagInput = Pick<
  CleanSession,
  "rows" | "scores" | "marks" | "adScoring" | "startScore" | "calls"
> &
  // The analysis's own points: which winners it only guessed.
  Partial<Pick<CleanSession, "source">>;

/** What the guide says of a point whose winner the analysis guessed. */
export const GUESSED_STOP = "Winner was guessed";

/** What the guide says of a point with nothing to show for how it ended. */
export const NO_ENDING_STOP = "No ending yet";

/** A set whose score the analysis lost, as the list says it once. */
export interface UnreadScore {
  set: number;
  /** Every point of the set, rather than a stretch of it. */
  whole: boolean;
  /** Winners still estimated: neither checked nor settled by a call. */
  left: number;
}

/**
 * Where the analysis stopped reading the score (`score_frozen`), so guessed
 * who won every point: by the first game of each set it touches, and the
 * points it is said for. A set with none left to check says nothing. A point
 * the cleaner added was never the analysis's to read, so it does not make a
 * whole set "part of" one.
 */
export function unreadScores(
  rows: readonly LabelPoint[],
  source: readonly {
    id: string;
    scoreFrozen?: boolean;
    winnerGuessed?: boolean;
  }[],
): { byGame: ReadonlyMap<string, UnreadScore>; pointIds: ReadonlySet<string> } {
  const pointIds = new Set(
    source.filter((p) => p.scoreFrozen && p.winnerGuessed).map((p) => p.id),
  );
  const byGame = new Map<string, UnreadScore>();
  if (pointIds.size === 0) return { byGame, pointIds };
  const sets = new Map<number, LabelPoint[]>();
  for (const row of rows) {
    if (row.status === "deleted" || row.setNumber === null) continue;
    const held = sets.get(row.setNumber);
    if (held) held.push(row);
    else sets.set(row.setNumber, [row]);
  }
  const known = new Set(source.map((p) => p.id));
  for (const [set, points] of sets) {
    const lost = points
      .filter((p) => pointIds.has(p.id))
      .sort((a, b) => a.pointIndex - b.pointIndex);
    const left = lost.filter(
      (p) => p.checkedAt === null && !winnerSettledByHand(p),
    ).length;
    const key = lost[0] ? gameKey(lost[0]) : null;
    if (left === 0 || key === null) continue;
    byGame.set(key, {
      set,
      whole: points.every((p) => pointIds.has(p.id) || !known.has(p.id)),
      left,
    });
  }
  return { byGame, pointIds };
}

export function cleanFlagStops(
  { rows, scores, marks, adScoring, startScore, calls }: CleanFlagInput,
  matchScore: MatchScore | null,
  names: Record<LabelSide, string>,
): FlagStop[] {
  const byId = new Map(rows.map((p) => [p.id, p]));
  const answered = (id: string, let_ = false) => {
    const point: LabelPoint | undefined = byId.get(id);
    if (!point) return false;
    return point.checkedAt !== null || (let_ && isNonPointEnding(point.ending));
  };
  const slots = consoleSlotStops(
    {
      // Every game read as locked: one short of points, or with too many, is
      // its header's to say (`clean-games.ts`), not a point's.
      points: rows.map((p) => ({ ...p, gameStartLocked: true })),
      games: scores.games,
      finalScore: null,
      matchScore,
      videoEndsEarly: null,
      startScore,
      adScoring,
      matchTiebreakSet: null,
    },
    false,
  ).filter((stop) => !answered(stop.pointId, true));
  // First: they say what to look at, where a score flag only says a game.
  const endings = rows.flatMap((p) => {
    if (p.status === "deleted" || answered(p.id)) return [];
    const check = endingCheck(p, calls);
    return check
      ? [
          {
            pointId: p.id,
            pointNumber: p.pointIndex + 1,
            label: checkQuestion(check, names),
          },
        ]
      : [];
  });
  // Last: it is about one shot's type, never who won the point.
  const volleys = rows.flatMap((p) =>
    p.status !== "deleted" && !answered(p.id) && volleyCheck(p)
      ? [
          {
            pointId: p.id,
            pointNumber: p.pointIndex + 1,
            label: VOLLEY_QUESTION,
          },
        ]
      : [],
  );
  return [
    ...endings,
    ...openFlags(rows, marks, "score").filter(
      (f) => !f.data && !answered(f.pointId),
    ),
    ...slots,
    ...volleys,
  ];
}

/** What the bar says: points, each once, however many questions it carries. */
export function pointsToCheck(stops: readonly FlagStop[]): number {
  return new Set(stops.map((stop) => stop.pointId)).size;
}

/** All that is left to do: the points, the games, and where `]` stops. */
export interface CleanGuide {
  stops: readonly FlagStop[];
  games: GameGuide;
  /** The bar's line; null when all is checked. */
  words: string | null;
  /** Points and games to go to, in no order (`stepFlag` sorts them). */
  walk: readonly FlagStop[];
}

export function cleanGuide(
  input: CleanFlagInput,
  matchScore: MatchScore | null,
  names: Record<LabelSide, string>,
  openPointId: string | null,
): CleanGuide {
  const games = gameGuide(input, matchScore, openPointId);
  const numberOf = new Map(input.rows.map((p) => [p.id, p.pointIndex + 1]));
  const stopAt = (pointId: string, label: string) => ({
    pointId,
    pointNumber: numberOf.get(pointId) ?? 0,
    label,
  });
  // A set out by more than who won a game has no game to name: it stays the
  // last point's question, answered by checking it.
  const last = games.mismatch?.lastPointId;
  const lastRow = input.rows.find((p) => p.id === last);
  const flagged = cleanFlagStops(input, matchScore, names);
  // A winner the analysis guessed (`winner_guessed`) is a point nobody has
  // vouched for: it is to check like any flagged one, and a match is not
  // "Cleaned" while one is left (point 83 of Johnson v Jilly, 2026-12-19).
  // Calling or placing its last ball vouches for it as a tick does.
  const named = new Set(flagged.map((stop) => stop.pointId));
  const rowOf = new Map(input.rows.map((p) => [p.id, p]));
  const guessed = (input.source ?? []).flatMap((point) => {
    const row = rowOf.get(point.id);
    return point.winnerGuessed &&
      row &&
      row.status !== "deleted" &&
      row.checkedAt === null &&
      !winnerSettledByHand(row) &&
      !named.has(point.id)
      ? [stopAt(point.id, GUESSED_STOP)]
      : [];
  });
  // Nor does a point with no ending say how it was won. Its check fills that
  // in, or asks; until then it is one to check like the rest. Not one with no
  // stroke on the video: nothing there could say.
  for (const stop of guessed) named.add(stop.pointId);
  const unended = input.rows
    .filter(
      (row) =>
        row.ending === null &&
        row.checkedAt === null &&
        row.status !== "deleted" &&
        !playedOffVideo(row) &&
        !named.has(row.id),
    )
    .map((row) => stopAt(row.id, NO_ENDING_STOP));
  const stops = [
    ...flagged,
    ...guessed,
    ...unended,
    ...(games.mismatch && lastRow && lastRow.checkedAt === null
      ? [stopAt(lastRow.id, scoreStopLabel(games.mismatch))]
      : []),
  ].sort((a, b) => a.pointNumber - b.pointNumber);
  return {
    stops,
    games,
    words: guideWords(pointsToCheck(stops), games, names),
    walk: [
      ...stops,
      ...games.issues.map((g) => stopAt(g.pointId, g.sentence)),
      ...(games.short?.games ?? []).map((g) =>
        stopAt(g.pointId, "Did the other player win this game?"),
      ),
    ],
  };
}

/**
 * Where ⌘↩ goes once `pointId` is checked: the rest of its game while that
 * game is in question, else the next thing to check. Null with nothing left.
 */
export function nextAfterCheck(
  input: CleanFlagInput,
  matchScore: MatchScore | null,
  names: Record<LabelSide, string>,
  pointId: string,
): string | null {
  const rows = input.rows.map((p) =>
    p.id === pointId ? { ...p, checkedAt: p.checkedAt ?? "now" } : p,
  );
  const guide = cleanGuide({ ...input, rows }, matchScore, names, pointId);
  const at = rows.findIndex((p) => p.id === pointId);
  const key = at === -1 ? null : gameKey(rows[at]);
  const inQuestion = [
    ...guide.games.issues,
    ...(guide.games.short?.games ?? []),
  ].some((g) => g.key === key);
  if (inQuestion) {
    const rest = rows.filter(
      (p) =>
        p.status !== "deleted" && gameKey(p) === key && p.checkedAt === null,
    );
    const after = rest.find((p) => p.pointIndex > rows[at].pointIndex);
    if (after ?? rest[0]) return (after ?? rest[0]).id;
  }
  const walk = guide.walk.filter((stop) => stop.pointId !== pointId);
  return stepFlag(walk, rows, pointId, 1)?.pointId ?? null;
}

/**
 * Whether a cleaning leaves nothing to check: the bar's "All checked", worked
 * out from the rows alone, as the room works it out. For the save, on the
 * server: a match reads "Cleaned" only when this holds, and the browser's
 * word for it is not enough (clean-save-actions.ts).
 *
 * `seeded` are the match's points as the cleaning began from them: the
 * serve-side checks read where each opening serve was hit from off those.
 */
export function cleaningComplete(input: CleaningLeftInput): boolean {
  return serverGuide(input).words === null;
}

export interface CleaningLeftInput {
  rows: readonly LabelPoint[];
  seeded: readonly LabelPoint[];
  adScoring: boolean;
  startScore: LabelStartScore | null;
  calls: VendorCalls;
  matchScore: MatchScore | null;
  /** The stored points, for the winners the analysis guessed. */
  source?: CleanSession["source"];
}

/**
 * How much is left to check, as one number: the points the list stops at,
 * plus the games that don't add up, plus one for a set that is a game short
 * with nothing else to point at. Zero exactly when `cleaningComplete`. This
 * is the "N to check" the report's flag and the Matches list show
 * (`matches.to_check`), so it falls to zero as the room's own line does.
 */
export function cleaningLeft(input: CleaningLeftInput): number {
  const guide = serverGuide(input);
  if (guide.words === null) return 0;
  const count = pointsToCheck(guide.stops) + guide.games.issues.length;
  // A line with nothing counted (a set one game short): still one thing.
  return Math.max(1, count);
}

/**
 * The marks a cleaning starts from: only where the analysis placed each
 * opening serve (the console reads these off the vendor file,
 * `LabelMarks.serveSides`). A serve the cleaner moves is read from its new
 * place by the marks themselves (`labelledServeSide`).
 */
export function roomMarks(seeded: readonly LabelPoint[]): LabelMarks {
  return {
    points: {},
    shots: {},
    suggestions: [],
    serveSides: serveSidesOf(seeded as LabelPoint[]),
  };
}

/** The room's guide, worked out from the rows alone, as the server can. */
function serverGuide(input: CleaningLeftInput): CleanGuide {
  const rows = input.rows as LabelPoint[];
  const scores = labelScores(rows, input.adScoring, input.startScore);
  const marks = withLiveScoreMarks(
    roomMarks(input.seeded),
    rows,
    input.adScoring,
    scores,
    input.startScore,
  );
  const guide = cleanGuide(
    {
      rows,
      scores,
      marks,
      adScoring: input.adScoring,
      startScore: input.startScore,
      calls: input.calls,
      source: input.source,
    },
    input.matchScore,
    // The names only word the line; whether there is one is what is read.
    { p1: "Player 1", p2: "Player 2" },
    null,
  );
  return guide;
}
