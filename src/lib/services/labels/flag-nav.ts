/**
 * The header's flag list and its jumps: every point whose review flag is open,
 * read exactly as the row's chip reads it (`reviewFlag`), then grouped by the
 * eight items the flag asks and stepped through point by point. Pure, so the
 * rail and the console's `[` / `]` keys share one answer.
 */

import { isUnmarkedError } from "./ending-derived";
import type { LabelMarks } from "./marks";
import {
  REVIEW_ITEMS,
  reviewFlag,
  STROKE_DATA_ITEMS,
  type FlagRule,
  reviewItemQuestion,
  type ReviewItem,
} from "./marks-state";
import type { LabelPoint, LabelStartScore } from "./session";
import {
  enteredScore,
  lastGameOwed,
  type LabelScoreMismatch,
} from "./set-scores";
import { gameOverflow, gameUnderflow, shortGameTitle } from "./game-shift";
import { setBreakLabel, setBreakSuspects } from "./set-break";
import { tiebreakFolds, tiebreakFoldTitle } from "./tiebreak-fold";
import { tiebreakServeOrders, type TiebreakServeOrder } from "./tiebreak-serve";
import {
  askedServeRepeats,
  foldedPointIds,
  gameServeRepeats,
} from "./game-serve-order";
import { sessionCourtEndSwaps } from "./court-end";

/** The header's two lists: amber for what to fix first, grey for the rest. */
export type FlagList = "score" | "data";

/**
 * One point's open review flag. A point is in one list; under Check match's
 * rule one with grey questions beside an amber one is in both (`openFlags`).
 */
export interface OpenFlag {
  pointId: string;
  /** As the rail numbers the point: `pointIndex + 1`. */
  pointNumber: number;
  /** The flag is about the data, not the score: grey, and counted apart. */
  data: boolean;
  /** The flag's open items, in id order; never empty. */
  items: ReviewItem[];
}

/**
 * The score that doesn't add up, as one more stop: on the mismatching set's
 * last live point — where the set's score is read — or, when the rows never
 * reach that set, on the last live point of all. Counted with the points, and
 * `]` lands on it, so a set that ends on the wrong score is never a dot alone.
 */
export interface ScoreStop {
  pointId: string;
  pointNumber: number;
  /** "Set 1 ends 5–5, record 6–4". */
  label: string;
}

/** A stop `[` / `]` can land on: a flagged point, or the score. */
export type FlagStop = OpenFlag | ScoreStop;

/** The header's two lists as stops (`FlagList`), for the keys to walk. */
export type FlagStops = Record<FlagList, readonly FlagStop[]>;

/** A point's own amber flag, not a question about a set or between rows. */
const isAmberPoint = (stop: FlagStop) => "items" in stop && !stop.data;

/**
 * Whether the grey flags wait: while any point has an amber one. Only points
 * hold them back, since checking a point always settles it. The score that
 * does not match the record, or a question between rows, can stay open for
 * good, and would keep the grey flags hidden all match.
 */
export function greyFlagsWait(amber: readonly FlagStop[]): boolean {
  return amber.some(isAmberPoint);
}

/**
 * The stops `]` and `[` walk now: every amber one while the grey flags wait,
 * then the grey ones with whatever amber is left. Empty once both are, when
 * the keys go on to the errors to mark. `held` is false once the labeller
 * opened the grey flags early, or where nobody can answer the amber ones.
 * An amber stop comes first on
 * a point that has both.
 */
export function walkStops(
  stops: FlagStops,
  held: boolean,
): { list: FlagList; stop: FlagStop; pointId: string }[] {
  const left = (list: FlagList) =>
    stops[list].map((stop) => ({ list, stop, pointId: stop.pointId }));
  const amber = left("score");
  return held && greyFlagsWait(amber.map(({ stop }) => stop))
    ? amber
    : [...amber, ...left("data")];
}

/** "Set 1 ends 5–5, record 6–4": the score stop's words. */
export function scoreStopLabel(mismatch: LabelScoreMismatch): string {
  return `Set ${mismatch.setShown ?? mismatch.setNumber} ends ${mismatch.labelled}, record ${mismatch.entered}`;
}

/** The score stop for `mismatch`; null with none, or no live point at all. */
export function scoreStop(
  mismatch: LabelScoreMismatch | null,
  points: readonly Pick<LabelPoint, "id" | "pointIndex" | "status">[],
): ScoreStop | null {
  if (!mismatch) return null;
  const id =
    mismatch.lastPointId ??
    points.findLast((point) => point.status !== "deleted")?.id ??
    null;
  const point = id === null ? undefined : points.find((p) => p.id === id);
  if (!point) return null;
  return {
    pointId: point.id,
    pointNumber: point.pointIndex + 1,
    label: scoreStopLabel(mismatch),
  };
}

/**
 * Each tiebreak off its serve order (tiebreak-serve.ts) as a stop: on the
 * first point that is off it, where the rail draws its slot.
 */
export function tiebreakServeStops(
  orders: readonly TiebreakServeOrder[],
): ScoreStop[] {
  return orders.map((order) => ({
    pointId: order.off[0].pointId,
    pointNumber: order.off[0].pointNumber,
    label: `${order.type === "tiebreak" ? "Tiebreak" : "Match tiebreak"} serve order is off`,
  }));
}

/** What an error stop asks, in the rail's tooltip and under its stroke. */
export const ERROR_STOP_LABEL = "Forced or unforced?";

/**
 * Every error still to mark forced or unforced, as stops in rail order: the
 * third list the rail steps (`isMarkableError`, what the tray's pair offers).
 * Not a flag: nothing about it can move the score or is wrong, so it is read
 * off the points alone and never joins `openFlags`.
 */
export function errorStops(points: readonly LabelPoint[]): ScoreStop[] {
  return points
    .filter(isUnmarkedError)
    .map((point) => ({
      pointId: point.id,
      pointNumber: point.pointIndex + 1,
      label: ERROR_STOP_LABEL,
    }))
    .sort((a, b) => a.pointNumber - b.pointNumber);
}

/**
 * Where the walk goes once `pointId` is answered: the next error still to mark
 * after it, wrapping round the match. Null when it was the last.
 */
export function errorAfterAnswer<F extends Pick<OpenFlag, "pointId">>(
  stops: readonly F[],
  points: readonly Pick<LabelPoint, "id">[],
  pointId: string,
): F | null {
  return stepFlag(
    stops.filter((stop) => stop.pointId !== pointId),
    points,
    pointId,
    1,
  );
}

/** The tiebreak folds and the same-server games the slot stops read. */
export interface SlotParts {
  folds: ReturnType<typeof tiebreakFolds>;
  repeats: ReturnType<typeof gameServeRepeats>;
}

/**
 * The two readings `slotStops` and `courtEndStops` share, computed once for
 * a caller that asks for both (`consoleSlotStops`).
 */
export function slotParts(
  points: readonly LabelPoint[],
  adScoring: boolean,
  matchTiebreakSet: number | null = null,
  start: LabelStartScore | null = null,
  /** `enteredScore(finalScore, matchScore)`: where each set's tiebreak comes. */
  entered: readonly (readonly number[])[] | null = null,
): SlotParts {
  const folds = tiebreakFolds(
    points,
    adScoring,
    matchTiebreakSet,
    start,
    entered,
  );
  return { folds, repeats: gameServeRepeats(points, foldedPointIds(folds)) };
}

/**
 * The console's slot stops in one pass: `slotStops`, then — where the
 * console can switch players — `courtEndStops`, off one `slotParts`.
 */
export function consoleSlotStops(
  input: Parameters<typeof courtEndStops>[0],
  switchPlayers: boolean,
  /** The games whose server the labeller picked (`askedServeRepeats`). */
  picked?: ReadonlySet<string>,
): ScoreStop[] {
  const entered = enteredScore(input.finalScore, input.matchScore);
  const parts = slotParts(
    input.points,
    input.adScoring,
    input.matchTiebreakSet,
    input.startScore,
    entered,
  );
  return [
    ...slotStops(
      input.points,
      input.adScoring,
      input.matchTiebreakSet,
      input.startScore,
      entered,
      parts,
      picked,
      lastGameOwed(input),
    ),
    ...(switchPlayers ? courtEndStops(input, parts) : []),
  ];
}

/**
 * "Players at the wrong end" as stops (court-end.ts): one per game the rail
 * draws that slot on — never a game "Same server two games in a row" already
 * stands for (`sessionCourtEndSwaps`' `serveRepeats`). Apart from
 * `slotStops` because it leans on the entered score, which that never reads.
 */
export function courtEndStops(
  input: Omit<Parameters<typeof sessionCourtEndSwaps>[0], "serveRepeats"> & {
    points: readonly LabelPoint[];
    adScoring: boolean;
    matchTiebreakSet: number | null;
  },
  /** `slotParts` for the same rows, when the caller has them already. */
  parts: SlotParts = slotParts(
    input.points,
    input.adScoring,
    input.matchTiebreakSet,
    input.startScore,
    enteredScore(input.finalScore, input.matchScore),
  ),
): { pointId: string; pointNumber: number; label: string }[] {
  const {
    adScoring: _adScoring,
    matchTiebreakSet: _matchTiebreakSet,
    ...session
  } = input;
  return sessionCourtEndSwaps({
    ...session,
    serveRepeats: parts.repeats,
  }).map((swap) => ({
    pointId: swap.pointId,
    pointNumber: swap.pointNumber,
    label: "Players at the wrong end",
  }));
}

/**
 * Every amber slot the rail draws between rows, as stops: a game already won
 * with rows after it (on its first leftover), a game that ends short (on its
 * last row, which the slot follows), the tiebreak at 6–6 (on the first point
 * it would fold), a tiebreak off its serve order, a game served by the same
 * player as the game beside it, and a sit-down long enough
 * to be a set break the rows do not have. Read off the rows alone,
 * so there on a session labelled without marks too. `]` and `[` land on
 * each, and the header counts each as an amber flag.
 */
export function slotStops(
  points: readonly LabelPoint[],
  adScoring: boolean,
  /** set-scores.ts `matchTiebreakSet`: the fold's set, which never overflows. */
  matchTiebreakSet: number | null = null,
  /** Where the video starts in the match; null: at the beginning. */
  start: LabelStartScore | null = null,
  /** `enteredScore(finalScore, matchScore)`: where each set's tiebreak comes. */
  entered: readonly (readonly number[])[] | null = null,
  /** `slotParts` for the same rows, when the caller has them already. */
  parts: SlotParts = slotParts(
    points,
    adScoring,
    matchTiebreakSet,
    start,
    entered,
  ),
  /** The games whose server the labeller picked (`askedServeRepeats`). */
  picked?: ReadonlySet<string>,
  /** `lastGameOwed`: the last game, when the entered score counts it as won. */
  owed: string | null = null,
): ScoreStop[] {
  const numberOf = new Map(points.map((p) => [p.id, p.pointIndex + 1]));
  const stop = (pointId: string | undefined, label: string): ScoreStop[] =>
    pointId === undefined
      ? []
      : [{ pointId, pointNumber: numberOf.get(pointId) ?? 0, label }];
  const { folds, repeats } = parts;
  return [
    ...gameOverflow(points, adScoring, matchTiebreakSet, start).flatMap(
      (game) =>
        stop(game.leftovers[0]?.id, "Game already won, with points after it"),
    ),
    ...gameUnderflow(points, adScoring, matchTiebreakSet, start, owed).flatMap(
      (game) => stop(game.lastPointId, shortGameTitle(game)),
    ),
    ...folds.flatMap((fold) => stop(fold.pointIds[0], tiebreakFoldTitle(fold))),
    ...tiebreakServeStops(tiebreakServeOrders(points)),
    ...askedServeRepeats(repeats, picked).flatMap((repeat) =>
      stop(repeat.pointId, "Same server two games in a row"),
    ),
    // No slot of its own in the rail: the clock says a set ended where the
    // rows carry on (set-break.ts), and the stop is the game after the gap.
    ...setBreakSuspects(points, start).flatMap((suspect) =>
      stop(suspect.pointId, setBreakLabel(suspect)),
    ),
  ];
}

/**
 * What a stop is called in a tooltip: its point's first open question, in the
 * words the row asks it (`reviewItemQuestion`), or the score's words.
 */
export function flagStopLabel(stop: FlagStop): string {
  return "items" in stop ? reviewItemQuestion(stop.items[0]) : stop.label;
}

/**
 * Every open flag, in the rail's order: one per live point whose review flag
 * (`reviewFlag`) is open, carrying the items still open on it. Grey (`data`)
 * when the whole flag is, as the row's chip draws it; a demoted flag is left
 * out, as the row leaves it off. Deleted points have none.
 *
 * A point is in one list, the amber one while anything on it is amber. Its
 * grey questions wait: the open point asks them next, and the point moves to
 * the grey list if it is left with only those. On the 25 finished matches 20
 * points a match were in both lists (2026-12-24). Check match's rule still
 * splits them, since it counts each.
 */
export function openFlags(
  points: readonly LabelPoint[],
  marks: LabelMarks,
  rule: FlagRule = "first",
): OpenFlag[] {
  const flags: OpenFlag[] = [];
  for (const point of points) {
    const flag = reviewFlag(point, marks, points, rule);
    if (!flag || flag.demoted || flag.state !== "open") continue;
    const pointId = point.id;
    const pointNumber = point.pointIndex + 1;
    const open = flag.items.filter((item) => item.state === "open");
    const grey = open.filter((item) =>
      // Check match words a point by its first question, so under its rule
      // only a stroke's own data leaves the amber flag.
      rule === "score" ? STROKE_DATA_ITEMS.has(item.id) : item.tone === "data",
    );
    const both = flag.tone === "score" && grey.length > 0;
    flags.push({
      pointId,
      pointNumber,
      data: flag.tone === "data",
      items: both ? open.filter((item) => !grey.includes(item)) : open,
    });
    if (both && rule === "score") {
      flags.push({ pointId, pointNumber, data: true, items: grey });
    }
  }
  return flags;
}

export interface FlagRow {
  /** The item's id as a string ("1"…"8"): the row's key and `data-flag-kind`. */
  code: string;
  /** The item's question: "How did the last ball end?". */
  label: string;
  /** Each point once, in rail order. */
  points: { pointId: string; pointNumber: number }[];
}

export interface FlagGroup {
  /** The item's question. */
  name: string;
  /** Points with the item open. */
  count: number;
  /** One row: the item, so the lists' rows keep their shape. */
  rows: FlagRow[];
}

/**
 * `flags` grouped by review item, in the order the items are answered
 * (`REVIEW_ITEMS`), and only where something is open: at most eight. A point
 * with two items open is in both groups, so the groups' counts may add up to
 * more than the points.
 */
export function flagGroups(flags: readonly OpenFlag[]): FlagGroup[] {
  const groups: FlagGroup[] = [];
  for (const item of REVIEW_ITEMS) {
    const mine = flags.filter((f) => f.items.some((i) => i.id === item.id));
    if (mine.length === 0) continue;
    groups.push({
      name: item.question,
      count: mine.length,
      rows: [
        {
          code: String(item.id),
          label: item.question,
          points: firstPerPoint(mine).map(({ pointId, pointNumber }) => ({
            pointId,
            pointNumber,
          })),
        },
      ],
    });
  }
  return groups;
}

/** One stop per point, the first in the list: a jump goes to a point. */
function firstPerPoint<F extends Pick<OpenFlag, "pointId">>(
  flags: readonly F[],
): F[] {
  const seen = new Set<string>();
  return flags.filter((f) => !seen.has(f.pointId) && seen.add(f.pointId));
}

/**
 * The flag a jump lands on: the first flagged point after `fromPointId` (or
 * the last before it, going back), wrapping round the match. From no point,
 * forward starts at the top and back at the bottom. Null with nothing open.
 * `flags` may come in any order (the score stop is appended to the points).
 */
export function stepFlag<F extends Pick<OpenFlag, "pointId">>(
  flags: readonly F[],
  points: readonly Pick<LabelPoint, "id">[],
  fromPointId: string | null,
  direction: 1 | -1,
): F | null {
  if (flags.length === 0) return null;
  const order = new Map(points.map((point, i) => [point.id, i]));
  const at = fromPointId === null ? null : (order.get(fromPointId) ?? null);
  const pos = (f: F) => order.get(f.pointId) ?? -1;
  // One per point, the first stop on it: a jump goes to a point.
  const stops = firstPerPoint([...flags].sort((a, b) => pos(a) - pos(b)));
  if (direction === 1) {
    return (
      (at === null ? undefined : stops.find((f) => pos(f) > at)) ?? stops[0]
    );
  }
  return (
    (at === null ? undefined : stops.findLast((f) => pos(f) < at)) ??
    stops[stops.length - 1]
  );
}

/**
 * Where `]` / `[` step from: the last flag a jump landed on,
 * while the labeller has not moved off it and its point is still there,
 * else the current point. A film playing on past the flag leaves the next
 * jump going on from the flag, not from wherever the film got to.
 */
export function flagStepOrigin(
  lastFlagPointId: string | null,
  currentPointId: string | null,
  points: readonly Pick<LabelPoint, "id" | "status">[],
): string | null {
  if (
    lastFlagPointId !== null &&
    points.some((p) => p.id === lastFlagPointId && p.status !== "deleted")
  ) {
    return lastFlagPointId;
  }
  return currentPointId;
}
