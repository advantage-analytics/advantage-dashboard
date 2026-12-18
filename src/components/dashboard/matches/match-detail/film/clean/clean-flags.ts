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
import { gameKey } from "@/lib/services/labels/score";
import {
  isNonPointEnding,
  type LabelPoint,
  type LabelSide,
  type MatchScore,
} from "@/lib/services/labels/session";

import { checkQuestion, endingCheck } from "./clean-checks";
import { gameGuide, guideWords, type GameGuide } from "./clean-games";
import type { CleanSession } from "./use-clean-session";

export type CleanFlagInput = Pick<
  CleanSession,
  "rows" | "scores" | "marks" | "adScoring" | "startScore" | "calls"
>;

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
  return [
    ...endings,
    ...openFlags(rows, marks).filter((f) => !f.data && !answered(f.pointId)),
    ...slots,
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
  const stops = [
    ...cleanFlagStops(input, matchScore, names),
    ...(games.mismatch && lastRow && lastRow.checkedAt === null
      ? [stopAt(lastRow.id, scoreStopLabel(games.mismatch))]
      : []),
  ];
  return {
    stops,
    games,
    words: guideWords(pointsToCheck(stops), games, names),
    walk: [
      ...stops,
      ...games.issues.map((g) => stopAt(g.pointId, g.sentence)),
      ...(games.short?.games ?? []).map((g) =>
        stopAt(g.pointId, "Could be the other player’s"),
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
