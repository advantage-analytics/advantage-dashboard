/**
 * Clean match: what a cleaning changes in a match's published points, and
 * the write that makes it so.
 *
 * A cleaning is the match's own points read as label rows, edited, and read
 * back (`film/clean/clean-label-points.ts`). That trip loses things a label
 * row never carried: a shot's speed and bounce time, the derivation's flags.
 * So nothing is replaced. The rows as they were and the rows as they are now
 * are both built the way a label publish builds them (`buildAppliedRows`),
 * and only the columns that differ between the two are written, onto the
 * points and shots that are already there. A point nobody touched is not
 * written at all, and keeps its id with the notes, tags and bookmarks on it.
 *
 * `planCleanSave` is pure. `writeCleanSave` backs the match up first, as a
 * label publish does, then writes the whole plan in one transaction.
 * `undoCleanSave` puts that backup back the same way.
 */

import { pointPlace } from "./point-place";
import type { AdminClient } from "@/lib/supabase/admin";
import { capitalize } from "@/lib/utils";
import {
  GAME_SETTLED_FLAG,
  HAND_LABELLED_FLAG,
  LET_REPLAYED_FLAG,
  OFF_VIDEO_FLAG,
  SELF_CLEANED_FLAG,
  SELF_EDITED_FLAG,
} from "@/lib/services/splitstep/derivation/flags";
import { RESULTS_BUCKET } from "@/lib/services/splitstep/config";
import { reportedJobId } from "@/lib/services/splitstep/derivation-quality";

import { readFormatAdScoring } from "./ad-scoring";
import {
  buildAppliedRows,
  pointInsertRow,
  type AppliedPointRow,
  type AppliedShotRow,
  isLetPointRow,
} from "./apply";
import {
  backupObjectKey,
  putBackRows,
  readMatchStats,
  readPublished,
  readStoredBackup,
  recomputeStats,
  recordBackupKey,
  storeBackup,
  type LabelApplyBackup,
} from "./apply-session";
import { winnerSettledByHand } from "./ending-derived";
import { countsFromFirstPoint } from "./score";
import type { LabelPoint, LabelStartScore } from "./session";
import { GAME_RIGHT_KEY } from "./suggestions";

type Row = Record<string, unknown>;

/** The point columns a cleaning can move. `point_number` is counted apart. */
const POINT_COLUMNS = [
  "set_number",
  "game_number",
  "server_is_player1",
  "won_by_player1",
  "rally_length",
  "result_type",
  "is_break_point",
  "is_set_point",
  "is_match_point",
  "set_score",
  "game_score",
  "point_score",
  "video_time",
  "duration",
] as const satisfies readonly (keyof AppliedPointRow)[];

/**
 * The shot columns a cleaning can move. Not `speed_mph` or
 * `bounce_video_time`: a label row carries neither, so both builds say null
 * and the stored values stay.
 */
const SHOT_COLUMNS = [
  "shot_number",
  "is_player1",
  "shot_type",
  "spin_type",
  "contact_x",
  "contact_y",
  "landing_x",
  "landing_y",
  "result",
  "video_time",
  "zone",
] as const satisfies readonly (keyof AppliedShotRow)[];

/**
 * The columns that are a point's own facts. The rest are the score it was
 * played at, which moves on every later point when one winner changes: a
 * point whose score moved was not itself edited.
 */
const OWN_COLUMNS: readonly string[] = [
  "server_is_player1",
  "won_by_player1",
  "rally_length",
  "result_type",
  "video_time",
  "duration",
];

/**
 * The columns that say which game a point is in. Readers group by them, so
 * they are written for the whole match or not at all: where the stored
 * numbering is not the builder's (a game number the analysis skipped), one
 * moved game written alone could land on a number another game still holds.
 */
const GROUP_COLUMNS = ["set_number", "game_number"] as const;

/**
 * The columns that turn on who won the games before a point. A match an
 * earlier check edited holds that check's count here, not the analysis's
 * reading (one it only ticked holds the analysis's still), so the next save that moves anything writes them wherever they
 * are not what the rows count to now: a count that was wrong when it was
 * stored would read the same in both builds and stay.
 */
const GAME_COUNT_COLUMNS = [
  "set_score",
  "game_score",
  "is_set_point",
  "is_match_point",
] as const satisfies readonly (keyof AppliedPointRow)[];

/**
 * A guess a person has now looked at is no longer a guess, and a score the
 * analysis could not read is counted once its point is cleaned.
 */
const SCORE_FROZEN_FLAG = "score_frozen";
/** The analysis could not say how the point ended; a checked point does. */
const ENDING_UNKNOWN_FLAG = "result_type_unknown";
const FLAGS_A_CHECK_CLEARS = [
  "winner_guessed",
  SCORE_FROZEN_FLAG,
  ENDING_UNKNOWN_FLAG,
];

/** The score a point was played at: filled in on a cleaned point that had none. */
const SCORE_COLUMNS = ["set_score", "game_score", "point_score"] as const;

export interface CleanSaveInput {
  matchId: string;
  /** The match's derived points and their shots, as stored. */
  published: { points: readonly Row[]; shots: readonly Row[] };
  /** The stored points read as label rows: what the cleaning began from. */
  before: readonly LabelPoint[];
  /** The rows as cleaned. */
  after: readonly LabelPoint[];
  adScoring: boolean;
  /**
   * The scoring the stored points were counted with, where the check changed
   * it: the points whose score reads another way are then written too.
   */
  adScoringBefore?: boolean;
  bestOf: number;
  start: LabelStartScore | null;
  /**
   * An id for a point or shot the cleaning made, given the one the browser
   * knows it by. A save that keeps that one (`browserId`) leaves the open list
   * and the match with the same ids, so the next save finds it again.
   */
  newId: (browserId: string) => string;
}

export interface CleanSavePlan {
  /** Why nothing may be written; empty when the plan can run. */
  problems: string[];
  /** The point each of `problems` is about, in the same order. */
  problemPointIds: string[];
  insertPoints: Row[];
  updatePoints: { id: string; patch: Row }[];
  deletePoints: string[];
  insertShots: Row[];
  updateShots: { id: string; patch: Row }[];
  deleteShots: string[];
  /** Points the cleaner checked: the ones that carry `self_cleaned`. */
  cleaned: number;
  /** Points whose facts changed, were added, or were removed. */
  changed: number;
  /**
   * Something a statistic reads was written: any column but a flag, a let's
   * own flag, or a shot. False for a save that only ticks points as checked, which rebuilds
   * nothing and asks for no new summary.
   */
  moved: boolean;
}

const same = (a: unknown, b: unknown) =>
  a === b ||
  (a == null && b == null) ||
  (a != null && b != null && String(a) === String(b));

function diff<K extends string>(
  columns: readonly K[],
  from: Partial<Record<K, unknown>>,
  to: Partial<Record<K, unknown>>,
): Row {
  const patch: Row = {};
  for (const column of columns) {
    if (!same(from[column], to[column])) patch[column] = to[column] ?? null;
  }
  return patch;
}

interface BuiltShot {
  row: AppliedShotRow;
  /** The label point it sits in. */
  pointId: string;
}

function index(built: readonly AppliedPointRow[]) {
  const points = new Map<string, AppliedPointRow>();
  const shots = new Map<string, BuiltShot>();
  for (const point of built) {
    points.set(point.labelPointId, point);
    point.shots.forEach((row, i) =>
      shots.set(point.shotIds[i], { row, pointId: point.labelPointId }),
    );
  }
  return { points, shots };
}

const flagsOf = (row: Row | undefined): string[] =>
  Array.isArray(row?.flags) ? (row.flags as string[]) : [];

/** The cleaner took the point out: deleted it, combined it away, or called it no point. */
function removable(row: LabelPoint | undefined): boolean {
  return (
    row === undefined ||
    row.status === "deleted" ||
    row.ending === "not_a_point"
  );
}

export function planCleanSave(input: CleanSaveInput): CleanSavePlan {
  const { matchId, published, adScoring, bestOf, start, newId } = input;
  const build = (points: readonly LabelPoint[], ad: boolean) =>
    buildAppliedRows({ points, adScoring: ad, bestOf, start });
  const builtBefore = build(input.before, input.adScoringBefore ?? adScoring);
  const builtAfter = build(input.after, adScoring);
  const was = index(builtBefore.points);
  const now = index(builtAfter.points);

  const storedPoint = new Map(published.points.map((p) => [p.id as string, p]));
  const storedShot = new Map(published.shots.map((s) => [s.id as string, s]));
  const afterRow = new Map(input.after.map((p) => [p.id, p]));
  const beforeRow = new Map(input.before.map((p) => [p.id, p]));
  const problems: string[] = [];
  const problemPointIds: string[] = [];
  // A point is named by where the list shows it (its set, game and score),
  // never by a number the list does not print; its id rides beside the
  // sentence so the room can go to it.
  const problem = (pointId: string, say: (place: string) => string) => {
    problems.push(
      say(capitalize(pointPlace(input.after, adScoring, start, pointId))),
    );
    problemPointIds.push(pointId);
  };

  // A point the cleaning made (a split's second half) takes a new id.
  const idOf = new Map<string, string>();
  const pointId = (labelPointId: string) => {
    if (storedPoint.has(labelPointId)) return labelPointId;
    let id = idOf.get(labelPointId);
    if (!id) idOf.set(labelPointId, (id = newId(labelPointId)));
    return id;
  };

  const patches = new Map<string, Row>();
  const patch = (id: string) => {
    let row = patches.get(id);
    if (!row) patches.set(id, (row = {}));
    return row;
  };
  /** Stored points whose own facts moved, by their columns or a shot's. */
  const touched = new Set<string>();
  const insertPoints = new Map<string, AppliedPointRow>();

  for (const point of builtAfter.points) {
    const id = point.labelPointId;
    const stored = storedPoint.get(id);
    if (!stored) {
      insertPoints.set(pointId(id), point);
      continue;
    }
    // Built both times: only what the cleaning moved. Not built before (it
    // had no winner, say) and built now: the whole reading is new.
    const moved = diff(POINT_COLUMNS, was.points.get(id) ?? stored, point);
    // Its strokes are gone because they can't be seen, not because it was
    // played somewhere else: the row still opens the film where it was.
    if (point.flags.includes(OFF_VIDEO_FLAG)) {
      delete moved.video_time;
      delete moved.duration;
    }
    if (Object.keys(moved).length > 0) {
      Object.assign(patch(id), moved);
      if (OWN_COLUMNS.some((column) => column in moved)) touched.add(id);
    }
    // The analysis stored no ending and the row has one now. Both readings
    // fill a missing ending from the strokes (`publishEnding`), so comparing
    // them says nothing moved: it is written by what is stored instead.
    const row = afterRow.get(id);
    if (
      stored.result_type == null &&
      point.result_type != null &&
      row != null &&
      row.ending !== null
    ) {
      patch(id).result_type = point.result_type;
      // Said by hand on a point left unticked: an edit. A tick says it itself.
      if (row.checkedAt === null && beforeRow.get(id)?.ending == null) {
        touched.add(id);
      }
    }
    // The analysis cannot tell an ace from a return that missed, so it stores
    // every serve with no shot after it as a service winner; both readings
    // above call it an ace. Only a tick settles it: over 24 labelled matches
    // an analyst agreed on 38 of 117 (2026-12-23), and found a return the
    // analysis had missed on 34 more.
    if (
      stored.result_type === "Service Winner" &&
      point.result_type === "Ace" &&
      row != null &&
      row.checkedAt !== null
    ) {
      patch(id).result_type = point.result_type;
    }
  }

  const regrouped =
    insertPoints.size > 0 ||
    [...patches.values()].some((moved) =>
      GROUP_COLUMNS.some((column) => column in moved),
    );
  if (regrouped) {
    for (const point of builtAfter.points) {
      const stored = storedPoint.get(point.labelPointId);
      if (!stored) continue;
      const moved = diff(GROUP_COLUMNS, stored, point);
      if (Object.keys(moved).length > 0) {
        Object.assign(patch(point.labelPointId), moved);
      }
    }
  }

  const byNumber = [...published.points].sort(
    (a, b) => Number(a.point_number) - Number(b.point_number),
  );
  const first = byNumber[0];
  const countedBefore =
    published.points.some((row) => flagsOf(row).includes(SELF_EDITED_FLAG)) &&
    countsFromFirstPoint(
      start,
      first && { setScore: first.set_score, gameScore: first.game_score },
    );
  if (countedBefore && (insertPoints.size > 0 || patches.size > 0)) {
    for (const point of builtAfter.points) {
      const stored = storedPoint.get(point.labelPointId);
      if (!stored) continue;
      const moved = diff(GAME_COUNT_COLUMNS, stored, point);
      if (Object.keys(moved).length > 0) {
        Object.assign(patch(point.labelPointId), moved);
      }
    }
  }

  const deletePoints: string[] = [];
  const notSaved = (place: string) =>
    `${place} isn't saved. Choose how it ended.`;
  for (const id of was.points.keys()) {
    if (now.points.has(id) || !storedPoint.has(id)) continue;
    if (removable(afterRow.get(id))) deletePoints.push(id);
    else {
      const row = afterRow.get(id)!;
      problem(row.id, notSaved);
    }
  }
  // A point the cleaning made (added, or split off) that cannot be written
  // is said, never dropped without a word.
  for (const row of input.after) {
    if (
      !storedPoint.has(row.id) &&
      !now.points.has(row.id) &&
      !removable(row)
    ) {
      problem(row.id, notSaved);
    }
  }
  const deleting = new Set(deletePoints);

  const insertShots: Row[] = [];
  const updateShots: { id: string; patch: Row }[] = [];
  for (const [id, shot] of now.shots) {
    const stored = storedShot.get(id);
    const home = pointId(shot.pointId);
    if (!stored) {
      insertShots.push({ id: newId(id), point_id: home, ...shot.row });
      if (storedPoint.has(home)) touched.add(home);
      continue;
    }
    const moved = diff(
      SHOT_COLUMNS,
      was.shots.get(id)?.row ?? stored,
      shot.row,
    );
    if (stored.point_id !== home) {
      moved.point_id = home;
      touched.add(stored.point_id as string);
    }
    if (Object.keys(moved).length === 0) continue;
    updateShots.push({ id, patch: moved });
    if (storedPoint.has(home)) touched.add(home);
  }
  const deleteShots: string[] = [];
  for (const [id, shot] of was.shots) {
    if (now.shots.has(id) || !storedShot.has(id)) continue;
    deleteShots.push(id);
    touched.add(shot.pointId);
  }

  // The order the match is now played in: the cleaned rows', with every
  // stored point the cleaning never held (a replayed let) or that neither
  // build wrote kept just after the point it followed.
  const order = builtAfter.points.map((p) => pointId(p.labelPointId));
  const placed = new Set(order);
  let anchor: string | null = null;
  for (const stored of byNumber) {
    const id = stored.id as string;
    if (deleting.has(id)) continue;
    if (!placed.has(id)) {
      order.splice(anchor === null ? 0 : order.indexOf(anchor) + 1, 0, id);
      placed.add(id);
    }
    anchor = id;
  }
  const numberOf = new Map(order.map((id, i) => [id, i + 1]));
  for (const [id, stored] of storedPoint) {
    const number = numberOf.get(id);
    if (number !== undefined && Number(stored.point_number) !== number) {
      patch(id).point_number = number;
    }
  }

  // Checked (`self_cleaned`) or edited (`self_edited`): either keeps a later
  // analysis from replacing the match, and a checked point opens checked.
  const checked = new Set(
    input.after.filter((p) => p.checkedAt !== null).map((p) => p.id),
  );
  const reflag = (
    stored: Row,
    add: readonly string[],
    scored = true,
    ended = true,
  ) => {
    // Over what this save has already written: the first point left can open
    // a game just said to be right.
    const flags =
      (patches.get(stored.id as string)?.flags as string[] | undefined) ??
      flagsOf(stored);
    const next = [
      ...flags.filter(
        (flag) =>
          // Unticked since an earlier save: it is no longer checked.
          !(flag === SELF_CLEANED_FLAG && !add.includes(flag)) &&
          (!FLAGS_A_CHECK_CLEARS.includes(flag) ||
            // Still no score to show for it: it stays marked as unread.
            (flag === SCORE_FROZEN_FLAG && !scored) ||
            // Still no ending to show for it: it stays marked as unknown.
            (flag === ENDING_UNKNOWN_FLAG && !ended)),
      ),
      ...add.filter((flag) => !flags.includes(flag)),
    ];
    if (next.length !== flags.length || next.some((f, i) => f !== flags[i])) {
      patch(stored.id as string).flags = next;
    }
  };
  // A guessed winner the last ball's call settles, that call the one already
  // stored: no column moves, but the guess is a person's word now.
  for (const p of input.after) {
    const stored = storedPoint.get(p.id);
    if (!stored || !flagsOf(stored).includes("winner_guessed")) continue;
    if (winnerSettledByHand(p)) touched.add(p.id);
  }
  let cleaned = 0;
  let edited = 0;
  for (const [id, stored] of storedPoint) {
    if (deleting.has(id) || !numberOf.has(id)) continue;
    const add = [
      ...(checked.has(id) ? [SELF_CLEANED_FLAG] : []),
      ...(touched.has(id) ? [SELF_EDITED_FLAG] : []),
    ];
    if (add.length === 0) {
      // Unticked since an earlier save: it is no longer checked.
      const flags = flagsOf(stored);
      if (flags.includes(SELF_CLEANED_FLAG)) {
        patch(id).flags = flags.filter((flag) => flag !== SELF_CLEANED_FLAG);
      }
      continue;
    }
    if (checked.has(id)) cleaned += 1;
    if (touched.has(id)) edited += 1;
    // The analysis read no score for it (a point before its score stream
    // began): the cleaned count is all there is, so it is written.
    const built = now.points.get(id);
    for (const column of SCORE_COLUMNS) {
      if (stored[column] == null && built?.[column] != null) {
        patch(id)[column] = built[column];
      }
    }
    const scored = SCORE_COLUMNS.every(
      (column) => (stored[column] ?? built?.[column]) != null,
    );
    const written = patches.get(id);
    const ending =
      written && "result_type" in written
        ? written.result_type
        : stored.result_type;
    reflag(stored, add, scored, ending != null);
  }

  // "This game is right": on whichever point opens it now.
  const settles = new Set(
    input.after
      .filter((p) => p.status !== "deleted")
      .filter((p) => p.dismissed.includes(GAME_RIGHT_KEY))
      .map((p) => p.id),
  );
  const flagged = (id: string, flag: string, on: boolean) => {
    const flags = (patches.get(id)?.flags as string[]) ?? [
      ...flagsOf(storedPoint.get(id)!),
    ];
    if (flags.includes(flag) === on) return false;
    patch(id).flags = on ? [...flags, flag] : flags.filter((f) => f !== flag);
    return true;
  };
  for (const id of storedPoint.keys()) {
    if (deleting.has(id) || !afterRow.has(id)) continue;
    flagged(id, GAME_SETTLED_FLAG, settles.has(id));
    const built = now.points.get(id);
    if (built && touched.has(id)) {
      flagged(id, OFF_VIDEO_FLAG, built.flags.includes(OFF_VIDEO_FLAG));
    }
  }

  // A stored point called a replayed let counts as nothing only by its flag
  // (let-points.ts): "Let" alone was still a point its server won. Read from
  // what is stored, so one saved without the flag gains it on the next save.
  let letsMoved = false;
  for (const point of builtAfter.points) {
    const stored = storedPoint.get(point.labelPointId);
    if (!stored) continue;
    const isLet = isLetPointRow(point);
    if (flagged(point.labelPointId, LET_REPLAYED_FLAG, isLet)) letsMoved = true;
  }

  const insertRows = [...insertPoints].map(([id, point]) => ({
    id,
    ...pointInsertRow(matchId, point),
    point_number: numberOf.get(id) ?? point.point_number,
    // The builder's own mark is an analyst's; this point is the cleaner's.
    flags: [
      ...point.flags.filter((flag) => flag !== HAND_LABELLED_FLAG),
      SELF_EDITED_FLAG,
      ...(checked.has(point.labelPointId) ? [SELF_CLEANED_FLAG] : []),
      ...(settles.has(point.labelPointId) ? [GAME_SETTLED_FLAG] : []),
    ],
  }));
  cleaned += insertRows.filter((row) =>
    row.flags.includes(SELF_CLEANED_FLAG),
  ).length;

  const facts = edited + insertRows.length + deletePoints.length;
  // The cleaning only removed points, so nothing left standing says it was
  // cleaned: the first point still there carries it.
  if (deletePoints.length > 0 && edited + cleaned + insertRows.length === 0) {
    const keeper = byNumber.find((p) => !deleting.has(p.id as string));
    if (keeper) reflag(keeper, [SELF_EDITED_FLAG]);
  }

  return {
    problems,
    problemPointIds,
    insertPoints: insertRows,
    updatePoints: [...patches]
      .filter(([id]) => !deleting.has(id))
      .map(([id, row]) => ({ id, patch: row })),
    deletePoints,
    insertShots,
    updateShots,
    deleteShots,
    cleaned,
    changed: facts,
    moved:
      letsMoved ||
      insertRows.length > 0 ||
      deletePoints.length > 0 ||
      insertShots.length > 0 ||
      updateShots.length > 0 ||
      deleteShots.length > 0 ||
      [...patches.values()].some((row) =>
        Object.keys(row).some((column) => column !== "flags"),
      ),
  };
}

/**
 * The rows with the points that cannot be saved yet put back as they are
 * stored, so the rest can be. A point that shares a shot with one of those
 * (the two halves of a split, say) goes back with it: saved alone it would
 * drop the shots the other one holds. They stay in the browser as edited.
 */
export function holdBackRows(
  before: readonly LabelPoint[],
  after: readonly LabelPoint[],
  unfinished: readonly string[],
): { rows: LabelPoint[]; held: string[] } {
  const held = new Set(unfinished);
  const homes = new Map<string, Set<string>>();
  for (const row of [...before, ...after]) {
    for (const shot of row.shots) {
      let home = homes.get(shot.id);
      if (!home) homes.set(shot.id, (home = new Set()));
      home.add(row.id);
    }
  }
  for (let grew = true; grew;) {
    grew = false;
    for (const home of homes.values()) {
      if (home.size < 2 || ![...home].some((id) => held.has(id))) continue;
      for (const id of home) {
        if (held.has(id)) continue;
        held.add(id);
        grew = true;
      }
    }
  }
  const rows: LabelPoint[] = after.filter((row) => !held.has(row.id));
  // Each stored one goes back after the stored point it followed.
  before.forEach((row, i) => {
    if (!held.has(row.id)) return;
    let at = 0;
    for (let k = i - 1; k >= 0; k -= 1) {
      const found = rows.findIndex((r) => r.id === before[k].id);
      if (found >= 0) {
        at = found + 1;
        break;
      }
    }
    rows.splice(at, 0, row);
  });
  return { rows, held: [...held] };
}

/** Points that wait on one another: a few rounds find them all. */
const HOLD_ROUNDS = 4;

/**
 * The plan for a check that saves as it goes: one unfinished point does not
 * keep the rest from being saved. `held` is those points and what is missing,
 * `putBack` every point that stays as it was stored for them (`holdBackRows`);
 * a plan that still has problems is one holding them back did not help.
 */
export function planHolding(
  before: readonly LabelPoint[],
  edited: LabelPoint[],
  planOf: (after: LabelPoint[]) => CleanSavePlan,
): {
  rows: LabelPoint[];
  plan: CleanSavePlan;
  held: Map<string, string>;
  putBack: string[];
} {
  const held = new Map<string, string>();
  let putBack: string[] = [];
  let rows = edited;
  let plan = planOf(rows);
  for (let i = 0; i < HOLD_ROUNDS && plan.problems.length > 0; i += 1) {
    plan.problemPointIds.forEach((id, k) => held.set(id, plan.problems[k]));
    ({ rows, held: putBack } = holdBackRows(before, edited, [...held.keys()]));
    plan = planOf(rows);
  }
  return { rows, plan, held, putBack };
}

/**
 * Whether a save nobody heard back from is what is stored now: the same rows
 * saved over themselves write nothing. The unfinished points it held back are
 * held back again, as they were when it was made (`before`, the ones it
 * changed): stored any other way, somebody else has been at them.
 */
export function saveLanded({
  stored,
  sent,
  before,
  format,
  adScoring,
  planOf,
}: {
  stored: readonly LabelPoint[];
  sent: LabelPoint[];
  before?: readonly LabelPoint[];
  /** The match's format now. */
  format: unknown;
  /** The scoring that save was counted with. */
  adScoring: boolean;
  /** The plan that takes `stored` to these rows. */
  planOf: (after: LabelPoint[]) => CleanSavePlan;
}): boolean {
  // Counted another way since: the scoring was changed elsewhere. Only the
  // record's own word counts: read off the points, it moves with this save.
  if ((readFormatAdScoring(format) ?? adScoring) !== adScoring) return false;
  let began = stored;
  if (before) {
    const was = new Map([...sent, ...before].map((row) => [row.id, row]));
    const here = new Set(stored.map((row) => row.id));
    began = [
      ...stored.map((row) => was.get(row.id) ?? row),
      ...before.filter((row) => !here.has(row.id)),
    ];
  }
  return isEmptyPlan(planHolding(began, sent, planOf).plan);
}

/** Nothing to write: no fact moved and no point was newly checked. */
export function isEmptyPlan(plan: CleanSavePlan): boolean {
  return (
    plan.insertPoints.length === 0 &&
    plan.updatePoints.length === 0 &&
    plan.deletePoints.length === 0 &&
    plan.insertShots.length === 0 &&
    plan.updateShots.length === 0 &&
    plan.deleteShots.length === 0
  );
}

export type CleanSaveResult =
  | {
      ok: true;
      changed: number;
      cleaned: number;
      backupKey: string | null;
      /** False when the statistics could not be rebuilt after the write. */
      statsRebuilt: boolean;
      /**
       * The statistics moved, so the AI summary is out of date. The caller
       * asks for a new one once it has answered (`requestMatchInsights`):
       * that call takes most of a minute and nobody should wait on it.
       */
      summaryDue: boolean;
      /** `readPointsVersion` right after the write; null when unreadable. */
      version?: number | null;
      /** How long each step took, in milliseconds, for the log. */
      ms?: Record<string, number>;
    }
  | { ok: false; error: string };

async function must(
  run: PromiseLike<{ error: { message: string } | null }>,
  what: string,
) {
  const { error } = await run;
  if (error) throw new Error(`${what}: ${error.message}`);
}

/** Said when the match moved under a save: nothing was written. */
export const MATCH_CHANGED =
  "This match's points changed since you started checking. Reload the page and check it again.";

/** The match's rows and what hangs off its points, as stored. */
export interface HeldRows {
  points: Row[];
  shots: Row[];
  bookmarks: Row[];
  playlistItems?: Row[];
  errorTags?: Row[];
  notes?: Row[];
  tagLinks?: Row[];
}

/** The match as a save or an undo read it, for the write to check it still is. */
export interface MatchRead {
  /** `readPointsVersion`, taken BEFORE the points were read. */
  version: number | null;
  /** `matches.format` as read. */
  format: Row | null;
}

/**
 * The match's `match_points_versions` counter, which every write to its
 * points or shots moves. Null on a match with no points.
 */
export async function readPointsVersion(
  db: AdminClient,
  matchId: string,
): Promise<number | null> {
  const { data, error } = await db
    .from("match_points_versions")
    .select("version")
    .eq("match_id", matchId)
    .maybeSingle<{ version: number }>();
  if (error) throw new Error(`Could not read the match: ${error.message}`);
  return data?.version ?? null;
}

/**
 * The match's cleaning backups by name, oldest first; null when they cannot be
 * read.
 */
async function cleanBackupKeys(
  db: AdminClient,
  matchId: string,
): Promise<string[] | null> {
  const { data, error } = await db
    .from("processing_jobs")
    .select("label_backup_keys")
    .eq("match_id", matchId);
  if (error) return null;
  return (
    ((data ?? []) as { label_backup_keys: string[] | null }[])
      .flatMap((job) => job.label_backup_keys ?? [])
      .filter(
        (key) =>
          isCleanBackup(key) && key.startsWith(`label-backups/${matchId}/`),
      )
      // The stamp is the key's last segment, so the newest sorts last.
      .sort()
  );
}

/** The newest of them: a check's own, when its first save got no answer. */
export async function newestCheckBackup(
  db: AdminClient,
  matchId: string,
): Promise<string | null> {
  return (await cleanBackupKeys(db, matchId))?.at(-1) ?? null;
}

/**
 * The backup an open check began with, for a later save of the same check to
 * keep: Undo then takes back everything since it was opened, not the last few
 * seconds. Null where it is not the newest (something else was saved since)
 * or cannot be read, and the save makes its own.
 */
async function openBackup(
  db: AdminClient,
  matchId: string,
  key: string | null | undefined,
): Promise<LabelApplyBackup | null> {
  if (!key) return null;
  const keys = await cleanBackupKeys(db, matchId);
  if (keys?.at(-1) !== key) return null;
  try {
    const backup = await readStoredBackup(db, key);
    return backup.matchId === matchId ? backup : null;
  } catch {
    return null;
  }
}

/** What hangs off a point and goes with it (all cascade), by table. */
const HANGS_ON = [
  ["point_bookmarks", "bookmarks", "user_id,point_id"],
  ["match_playlist_items", "playlistItems", "playlist_id,point_id"],
  ["point_error_tags", "errorTags", "point_id"],
  ["point_notes", "notes", "id"],
  ["point_tag_links", "tagLinks", "point_id,tag_id"],
] as const;

/**
 * The open check's backup, with what hangs off the points this save removes
 * as it is now: what was put on them since the check began is added, and what
 * its owner took off since is not brought back. Also the scoring as it was
 * before the check changed it. Null when it already holds all of it.
 */
export function withLosses(
  backup: LabelApplyBackup,
  published: HeldRows,
  deletePoints: readonly string[],
  formatRead: Row | null | undefined,
): LabelApplyBackup | null {
  // One the check itself added is not in the backup, and never comes back.
  const known = new Set(backup.points.map((p) => p.id as string));
  const going = new Set(deletePoints.filter((id) => known.has(id)));
  const goes = (row: Row) => going.has(row.point_id as string);
  const said = (rows: readonly Row[]) =>
    rows
      .map((row) => JSON.stringify(row))
      .sort()
      .join();
  let next: LabelApplyBackup | null = null;
  for (const [, field] of HANGS_ON) {
    const had = (backup[field] ?? []) as Row[];
    const now = ((published[field] ?? []) as Row[]).filter(goes);
    if (said(had.filter(goes)) === said(now)) continue;
    next = {
      ...(next ?? backup),
      [field]: [...had.filter((row) => !goes(row)), ...now],
    };
  }
  if (formatRead !== undefined && backup.format === undefined) {
    next = { ...(next ?? backup), format: formatRead };
  }
  return next;
}

/** Put back what hung off `points`, from a backup. Best effort. */
async function returnHangings(
  db: AdminClient,
  matchId: string,
  backup: LabelApplyBackup,
  returns: (pointId: string) => boolean,
) {
  for (const [table, field, onConflict] of HANGS_ON) {
    const rows = ((backup[field] ?? []) as Row[]).filter((row) =>
      returns(row.point_id as string),
    );
    const lost = await putBackRows(db, table, rows, onConflict);
    if (lost) {
      console.error(`[clean:save] ${table} not restored`, {
        matchId,
        error: lost,
      });
    }
  }
}

/**
 * A point an earlier save of this check removed and the checker brought back:
 * the row it was, with what a label row never carries (a serve's speed, its
 * own flags), and what this save says of it laid over.
 */
function revivedPoint(was: Row, row: Row): Row {
  const next: Row = { ...was, point_number: row.point_number };
  let edited = false;
  for (const column of POINT_COLUMNS) {
    if (same(was[column], row[column])) continue;
    next[column] = row[column] ?? null;
    if (OWN_COLUMNS.includes(column)) edited = true;
  }
  const flags = flagsOf(row).filter(
    (flag) => flag !== SELF_EDITED_FLAG || edited,
  );
  next.flags = [
    ...flagsOf(was).filter((flag) => flag !== SELF_CLEANED_FLAG),
    ...flags.filter((flag) => !flagsOf(was).includes(flag)),
    ...(flags.includes(SELF_CLEANED_FLAG) &&
    flagsOf(was).includes(SELF_CLEANED_FLAG)
      ? [SELF_CLEANED_FLAG]
      : []),
  ];
  return next;
}

function revivedShot(was: Row, row: Row): Row {
  const next: Row = { ...was, point_id: row.point_id };
  for (const column of SHOT_COLUMNS) {
    if (!same(was[column], row[column])) next[column] = row[column] ?? null;
  }
  return next;
}

async function readFormat(
  db: AdminClient,
  matchId: string,
): Promise<Row | null> {
  const { data, error } = await db
    .from("matches")
    .select("format")
    .eq("id", matchId)
    .maybeSingle<{ format: Row | null }>();
  if (error) throw new Error(`Could not read the match: ${error.message}`);
  return data?.format ?? null;
}

/** The stored rows with their patches laid over them, whole. */
function patched(
  table: "points" | "shots",
  stored: readonly Row[],
  changes: readonly { id: string; patch: Row }[],
): Row[] {
  const byId = new Map(stored.map((row) => [row.id as string, row]));
  return changes.map(({ id, patch }) => {
    const row = byId.get(id);
    if (!row) throw new Error(`${table} ${id} is not in the match`);
    return { ...row, ...patch };
  });
}

/**
 * Every row a save writes, every id it removes and the scoring it changes, in
 * one transaction (`save_match_check`, 20261223120000): all of it lands or
 * none of it does. A statement at a time, one was cancelled at the database's
 * eight seconds and left a match half-written (Gimena v Vicente, 2026-12-18).
 *
 * The transaction holds the match's rows first and answers "changed", writing
 * nothing, when they are not what `read` saw: of two saves at once, one lands.
 */
async function writeRows(
  db: AdminClient,
  matchId: string,
  read: MatchRead,
  rows: {
    newPoints?: Row[];
    points?: Row[];
    newShots?: Row[];
    shots?: Row[];
    deletePoints?: string[];
    deleteShots?: string[];
    /** The match's format from now on; left out, it stays. */
    format?: Row | null;
  },
): Promise<{ outcome: "saved" | "changed"; version: number | null }> {
  const { data, error } = await db.rpc("save_match_check", {
    p_match_id: matchId,
    p_save: {
      version: read.version,
      format_read: read.format,
      ...(rows.format !== undefined ? { format: rows.format } : {}),
      new_points: rows.newPoints ?? [],
      points: rows.points ?? [],
      new_shots: rows.newShots ?? [],
      shots: rows.shots ?? [],
      delete_points: rows.deletePoints ?? [],
      delete_shots: rows.deleteShots ?? [],
    },
  });
  if (error) throw new Error(error.message);
  const { outcome, version } = (data ?? {}) as {
    outcome?: string;
    version?: number | string | null;
  };
  if (outcome !== "saved" && outcome !== "changed") {
    throw new Error("the database gave no answer");
  }
  return { outcome, version: version == null ? null : Number(version) };
}

/**
 * Run a plan: back up, write in one transaction, rebuild the statistics if
 * any moved.
 * Never touches `matches.score` or Verified by Advantage.
 */
export async function writeCleanSave(params: {
  db: AdminClient;
  matchId: string;
  plan: CleanSavePlan;
  published: HeldRows;
  /** The backup this check began with (`CleanSaveResult.backupKey`). */
  opened?: string | null;
  /** An earlier save may have stopped before the stats: rebuild them anyway. */
  rebuild?: boolean;
  /** The match as the plan was made on it. */
  read: MatchRead;
  /**
   * The match's job and stats as stored, when the caller read them beside
   * the points: each is a round trip the save then does not wait on.
   */
  beside?: { jobId: string | null; matchStats: Row[] };
  /** The match's format as this save makes it (`withCorrectedScoring`). */
  format?: Row;
}): Promise<CleanSaveResult> {
  const { db, matchId, plan, published, read, format } = params;
  if (plan.problems.length > 0) return { ok: false, error: plan.problems[0] };
  if (isEmptyPlan(plan) && !format) {
    return {
      ok: true,
      changed: 0,
      cleaned: 0,
      backupKey: null,
      statsRebuilt: true,
      summaryDue: false,
    };
  }
  const [jobId, matchStats] = params.beside
    ? [params.beside.jobId, params.beside.matchStats]
    : await Promise.all([
        reportedJobId(db, matchId),
        readMatchStats(db, matchId),
      ]);
  if (!jobId) {
    return {
      ok: false,
      error:
        "Not saved: the match's video job is gone, so the backup would have nowhere to be recorded.",
    };
  }
  const backup: LabelApplyBackup = {
    kind: "label-apply-backup",
    version: 1,
    createdAt: new Date().toISOString(),
    matchId,
    sessionId: null,
    points: published.points,
    shots: published.shots,
    bookmarks: published.bookmarks,
    // Kept with the rest, as a label publish keeps them: a point the cleaning
    // removes takes its playlist items with it.
    playlistItems: published.playlistItems ?? [],
    // And its forced/unforced tag (`point_error_tags`), for Undo.
    errorTags: published.errorTags ?? [],
    // And what people wrote on it: its notes and its workspace's tags.
    notes: published.notes ?? [],
    tagLinks: published.tagLinks ?? [],
    matchStats,
    ...(format ? { format: read.format } : {}),
  };
  const ms: Record<string, number> = {};
  let mark = Date.now();
  const lap = (step: string) => {
    const now = Date.now();
    ms[step] = now - mark;
    mark = now;
  };
  const open = await openBackup(db, matchId, params.opened);
  let backupKey: string;
  if (open) {
    backupKey = params.opened!;
    const fuller = withLosses(
      open,
      published,
      plan.deletePoints,
      format ? read.format : undefined,
    );
    if (fuller) {
      const { error } = await db.storage
        .from(RESULTS_BUCKET)
        .upload(backupKey, JSON.stringify(fuller), {
          contentType: "application/json",
          upsert: true,
        });
      if (error) {
        throw new Error(`Could not store the backup: ${error.message}`);
      }
    }
  } else {
    // Both before anything is written. Together: a key whose upload fails
    // names nothing, exactly as when it was noted first.
    [, backupKey] = await Promise.all([
      recordBackupKey(db, jobId, backupObjectKey(backup)),
      storeBackup(db, backup),
    ]);
  }

  lap("backup");
  // A save that wrote nothing leaves a backup of no save: an undo must not
  // find it. The one the check began with is an earlier save's, and stays.
  const dropBackup = async () => {
    if (!open) await db.storage.from(RESULTS_BUCKET).remove([backupKey]);
  };
  const wasPoint = new Map(open?.points.map((p) => [p.id as string, p]));
  const wasShot = new Map(open?.shots.map((s) => [s.id as string, s]));
  const fresh = (was: Map<string, Row>) => (row: Row) =>
    !was.has(row.id as string);
  const back = (
    was: Map<string, Row>,
    rows: readonly Row[],
    revive: (was: Row, row: Row) => Row,
  ) =>
    rows.flatMap((row) => {
      const old = was.get(row.id as string);
      return old ? [revive(old, row)] : [];
    });
  let version: number | null;
  try {
    const wrote = await writeRows(db, matchId, read, {
      newPoints: plan.insertPoints.filter(fresh(wasPoint)),
      // Whole rows, as the updated ones are: a batch is written with the
      // columns its first row names.
      points: [
        ...patched("points", published.points, plan.updatePoints),
        ...back(wasPoint, plan.insertPoints, revivedPoint),
      ],
      newShots: plan.insertShots.filter(fresh(wasShot)),
      shots: [
        ...patched("shots", published.shots, plan.updateShots),
        ...back(wasShot, plan.insertShots, revivedShot),
      ],
      deletePoints: plan.deletePoints,
      deleteShots: plan.deleteShots,
      format,
    });
    version = wrote.version;
    if (wrote.outcome === "changed") {
      await dropBackup();
      return { ok: false, error: MATCH_CHANGED };
    }
  } catch (err) {
    await dropBackup();
    return {
      ok: false,
      error: `Not saved. Nothing was changed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  // Said by the save itself (20261226120000). A database without that says
  // nothing, and a write in the moment before this read goes unseen.
  version ??= await readPointsVersion(db, matchId).catch(() => null);
  lap("write");
  if (open) {
    const revived = new Set(
      plan.insertPoints
        .map((p) => p.id as string)
        .filter((p) => wasPoint.has(p)),
    );
    if (revived.size > 0) {
      await returnHangings(db, matchId, open, (id) => revived.has(id));
    }
  }
  const saved = {
    ok: true as const,
    changed: plan.changed,
    cleaned: plan.cleaned,
    backupKey,
    version,
    ms,
  };
  // Checks alone move no statistic: nothing to rebuild, no new summary.
  if (!plan.moved && !params.rebuild)
    return { ...saved, statsRebuilt: true, summaryDue: false };
  try {
    await recomputeStats(db, matchId);
    lap("stats");
    return { ...saved, statsRebuilt: true, summaryDue: true };
  } catch {
    return { ...saved, statsRebuilt: false, summaryDue: false };
  }
}

export type CleanUndoResult =
  | {
      ok: true;
      summaryDue: boolean;
      /** When the check it took back began. */
      since: string;
    }
  | { ok: false; error: string };

/** A cleaning's backups are the ones no label session made. */
const isCleanBackup = (key: string) => key.includes("/none/");

/**
 * Undo the last check: the match as its newest cleaning backup holds it, put
 * back in one transaction. Points and shots the save made go, the ones it
 * removed come back, and every row it changed reads as it did. The backup is
 * then removed, so the next undo reaches the save before it.
 */
export async function undoCleanSave(params: {
  db: AdminClient;
  matchId: string;
}): Promise<CleanUndoResult> {
  const { db, matchId } = params;
  // First, so a change that lands during the reads is caught by the write.
  const version = await readPointsVersion(db, matchId);
  // The backups' names and the match as it stands, together.
  const [keys, now, format] = await Promise.all([
    cleanBackupKeys(db, matchId),
    readPublished(db, matchId),
    readFormat(db, matchId),
  ]);
  if (!keys) return { ok: false, error: "Could not read the match's backups." };
  let backup: LabelApplyBackup | null = null;
  let used: string | null = null;
  for (const key of keys.reverse()) {
    try {
      backup = await readStoredBackup(db, key);
      used = key;
      break;
    } catch {
      // Already undone: its file is gone. The one before it is next.
    }
  }
  if (!backup || !used || backup.matchId !== matchId) {
    return { ok: false, error: "There is nothing saved to undo." };
  }
  // Only a match that still reads as cleaned: once the first save is undone
  // there is nothing left to take back, whatever older backups remain. A save
  // that changed the scoring alone marks no point: it stands while the points
  // are the ones it was made on. A rebuild since then made new ones.
  const standing = new Set(now.points.map((p) => p.id));
  const scoringStands =
    backup.format !== undefined &&
    backup.points.some((p) => standing.has(p.id));
  if (
    !scoringStands &&
    !now.points.some((p) =>
      flagsOf(p).some(
        (flag) =>
          flag === SELF_CLEANED_FLAG ||
          flag === SELF_EDITED_FLAG ||
          // A save that only said a game is right marks nothing else.
          flag === GAME_SETTLED_FLAG,
      ),
    )
  ) {
    return { ok: false, error: "There is nothing saved to undo." };
  }
  const keptPoints = new Set(backup.points.map((p) => p.id as string));
  const keptShots = new Set(backup.shots.map((s) => s.id as string));
  try {
    const { outcome } = await writeRows(
      db,
      matchId,
      { version, format },
      {
        // The scoring goes back with the points, where the save changed it.
        format: backup.format,
        points: backup.points,
        shots: backup.shots,
        deletePoints: now.points
          .map((p) => p.id as string)
          .filter((id) => !keptPoints.has(id)),
        deleteShots: now.shots
          .map((s) => s.id as string)
          .filter((id) => !keptShots.has(id)),
      },
    );
    if (outcome === "changed") {
      return {
        ok: false,
        error:
          "Not undone. This match's points just changed. Reload the page and try again.",
      };
    }
  } catch (err) {
    return {
      ok: false,
      error: `Not undone. Nothing was changed: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
  // What hung off a point the save removed went with it (both cascade), and
  // comes back with it. Only on those points: a bookmark or playlist item
  // somebody took off a point that was there all along stays off. Best
  // effort: the points are already back.
  const stood = new Set(now.points.map((p) => p.id as string));
  await returnHangings(db, matchId, backup, (id) => !stood.has(id));
  // The spent backup goes while the statistics are rebuilt.
  const [, rebuilt] = await Promise.all([
    db.storage.from(RESULTS_BUCKET).remove([used]),
    recomputeStats(db, matchId).then(
      () => true,
      () => false,
    ),
  ]);
  return { ok: true, summaryDue: rebuilt, since: backup.createdAt };
}
