/**
 * One labelled match in a few lines: what is left before it can be published,
 * and what publishing it puts out. The match dialog on both boards draws it.
 *
 * Counted exactly as the console counts (label-console.tsx `openCounts`), so a
 * card, its dialog and the console agree: "to fix" is the amber flagged points
 * and the set that doesn't add up, "worth a look" the grey ones. The gaps
 * between rows (`consoleSlotStops`) are listed but not counted, as there.
 *
 * Pure. Reading a match this way writes nothing: the console is what saves its
 * open counts, and opening the dialog is not opening the console.
 */

import {
  consoleSlotStops,
  errorStops,
  flagGroups,
  openFlags,
  scoreStop,
  type OpenFlag,
} from "./flag-nav";
import { homeShotSuggestions, type LabelMarks } from "./marks";
import { labelScores } from "./score";
import { withLiveScoreMarks } from "./score-marks";
import type { LabelPoint, LabelSession } from "./session";
import { completeWarnings, errorMarkingReady } from "./session-status";
import {
  enteredScore,
  matchTiebreakSet,
  sessionScoreMismatch,
} from "./set-scores";

export type LeftTone = "fix" | "look";

/** One kind of problem still open, and where it is. */
export interface LeftRow {
  tone: LeftTone;
  /** "Who won the point?", "Set 1 doesn’t add up". */
  what: string;
  /** "Points 4, 9 and 2 more", "5–5, not 6–4". */
  where: string;
  /** The first point it is on: where the console opens. */
  pointId: string;
}

export interface LabelMatchSummary {
  fix: number;
  look: number;
  /** Gaps between rows still open: listed, not counted. */
  gaps: number;
  rows: LeftRow[];
  /** "Set 1 is labelled 5–5, entered 6–4.", or null when they agree. */
  scoreOff: string | null;
  /** Sets the entered score is held against; 0 when there is none to match. */
  setsMatched: number;
  live: {
    points: number;
    shots: number;
    /** Points a labeller changed: the row, or any stroke in it. */
    changed: number;
    forced: number;
    unforced: number;
  };
  /** What Publish lists (`completeWarnings`). */
  warnings: string[];
  /** Errors not yet marked forced or unforced, once that is asked. */
  unmarked: number;
}

/** At most five point numbers are spelled out. */
const NAMED_POINTS = 5;

/** "Point 7", "Points 4, 9", "Points 1, 2, 3, 4, 5 and 6 more". */
export function pointsText(numbers: readonly number[]): string {
  const named = numbers.slice(0, NAMED_POINTS).join(", ");
  const more = numbers.length - NAMED_POINTS;
  return `${numbers.length === 1 ? "Point" : "Points"} ${named}${more > 0 ? ` and ${more} more` : ""}`;
}

function flagRows(flags: readonly OpenFlag[], tone: LeftTone): LeftRow[] {
  return flagGroups(flags).flatMap((group) =>
    group.rows.map((row) => ({
      tone,
      what: group.name,
      where: pointsText(row.points.map((point) => point.pointNumber)),
      pointId: row.points[0].pointId,
    })),
  );
}

function changedByHand(point: LabelPoint): boolean {
  return (
    point.status !== "unchanged" ||
    point.shots.some((shot) => shot.status !== "kept")
  );
}

export function labelMatchSummary(
  session: LabelSession,
  marks: LabelMarks | null,
): LabelMatchSummary {
  const { points, adScoring, startScore, finalScore, matchScore } = session;
  const { videoEndsEarly } = session;
  const scores = labelScores(points, adScoring, startScore);
  const liveMarks =
    marks &&
    withLiveScoreMarks(
      { ...marks, suggestions: homeShotSuggestions(marks.suggestions, points) },
      points,
      adScoring,
      scores,
      startScore,
    );
  const matchTb = matchTiebreakSet(matchScore, session.bestOf);
  const scored = {
    points,
    games: scores.games,
    finalScore,
    matchScore,
    videoEndsEarly,
    startScore,
  };
  const slots = consoleSlotStops(
    { ...scored, adScoring, matchTiebreakSet: matchTb },
    true,
  );
  const flags = liveMarks ? openFlags(points, liveMarks) : [];
  const amber = flags.filter((flag) => !flag.data);
  const grey = flags.filter((flag) => flag.data);
  const mismatch = sessionScoreMismatch(scored);
  // A hand-made truth session has no marks and so no score stop either.
  const stop = liveMarks ? scoreStop(mismatch, points) : null;

  const gaps = new Map<string, typeof slots>();
  for (const slot of slots) {
    gaps.set(slot.label, [...(gaps.get(slot.label) ?? []), slot]);
  }
  const warnings = completeWarnings({
    points,
    adScoring,
    marks: liveMarks,
    finalScore,
    videoEndsEarly,
    matchScore,
    games: scores.games,
    names: { p1: session.player1Name, p2: session.player2Name },
    matchTiebreakSet: matchTb,
    startScore,
  });
  const scoreStops = amber.length + (stop ? 1 : 0) + slots.length;
  const livePoints = points.filter((point) => point.status !== "deleted");
  const errors = livePoints.filter((point) => point.ending === "error");
  const entered = enteredScore(finalScore, matchScore);

  return {
    fix: amber.length + (stop ? 1 : 0),
    look: grey.length,
    gaps: slots.length,
    rows: [
      ...(stop && mismatch
        ? [
            {
              tone: "fix" as const,
              what: `Set ${mismatch.setNumber} doesn’t add up`,
              where: `${mismatch.labelled}, not ${mismatch.entered}`,
              pointId: stop.pointId,
            },
          ]
        : []),
      ...flagRows(amber, "fix"),
      ...[...gaps].map(([label, stops]) => ({
        tone: "fix" as const,
        what: label,
        where: pointsText([...new Set(stops.map((s) => s.pointNumber))]),
        pointId: stops[0].pointId,
      })),
      ...flagRows(grey, "look"),
    ],
    scoreOff: mismatch
      ? `Set ${mismatch.setNumber} is labelled ${mismatch.labelled}, entered ${mismatch.entered}.`
      : null,
    setsMatched:
      mismatch || videoEndsEarly === true ? 0 : (entered?.length ?? 0),
    live: {
      points: livePoints.length,
      shots: livePoints.reduce(
        (n, point) =>
          n + point.shots.filter((shot) => shot.status !== "deleted").length,
        0,
      ),
      changed: points.filter(changedByHand).length,
      forced: errors.filter((point) => point.errorKind === "forced").length,
      unforced: errors.filter((point) => point.errorKind === "unforced").length,
    },
    warnings,
    unmarked: errorMarkingReady(scoreStops, warnings)
      ? errorStops(points).length
      : 0,
  };
}
