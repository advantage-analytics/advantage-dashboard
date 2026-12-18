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
 * label publish does, and puts the backup back if a write fails.
 */

import type { AdminClient } from "@/lib/supabase/admin";
import {
  HAND_LABELLED_FLAG,
  SELF_CLEANED_FLAG,
  SELF_EDITED_FLAG,
} from "@/lib/services/splitstep/derivation/flags";
import { reportedJobId } from "@/lib/services/splitstep/derivation-quality";

import {
  buildAppliedRows,
  pointInsertRow,
  type AppliedPointRow,
  type AppliedShotRow,
} from "./apply";
import {
  backupObjectKey,
  readMatchStats,
  recomputeStats,
  recordBackupKey,
  restoreRows,
  storeBackup,
  type LabelApplyBackup,
} from "./apply-session";
import { chunksOf } from "./chunks";
import type { LabelPoint, LabelStartScore } from "./session";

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

/** A guess a person has now looked at is no longer a guess. */
const FLAGS_A_CHECK_CLEARS = ["winner_guessed"];

export interface CleanSaveInput {
  matchId: string;
  /** The match's derived points and their shots, as stored. */
  published: { points: readonly Row[]; shots: readonly Row[] };
  /** The stored points read as label rows: what the cleaning began from. */
  before: readonly LabelPoint[];
  /** The rows as cleaned. */
  after: readonly LabelPoint[];
  adScoring: boolean;
  bestOf: number;
  start: LabelStartScore | null;
  /** An id for a point or shot the cleaning made. */
  newId: () => string;
}

export interface CleanSavePlan {
  /** Why nothing may be written; empty when the plan can run. */
  problems: string[];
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
   * Something a statistic reads was written: any column but a flag, or a
   * shot. False for a save that only ticks points as checked, which rebuilds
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
  const build = (points: readonly LabelPoint[]) =>
    buildAppliedRows({ points, adScoring, bestOf, start });
  const builtBefore = build(input.before);
  const builtAfter = build(input.after);
  const was = index(builtBefore.points);
  const now = index(builtAfter.points);

  const storedPoint = new Map(published.points.map((p) => [p.id as string, p]));
  const storedShot = new Map(published.shots.map((s) => [s.id as string, s]));
  const afterRow = new Map(input.after.map((p) => [p.id, p]));
  const problems: string[] = [];

  // A point the cleaning made (a split's second half) takes a new id.
  const idOf = new Map<string, string>();
  const pointId = (labelPointId: string) => {
    if (storedPoint.has(labelPointId)) return labelPointId;
    let id = idOf.get(labelPointId);
    if (!id) idOf.set(labelPointId, (id = newId()));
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
    if (Object.keys(moved).length > 0) {
      Object.assign(patch(id), moved);
      if (OWN_COLUMNS.some((column) => column in moved)) touched.add(id);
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

  const deletePoints: string[] = [];
  for (const id of was.points.keys()) {
    if (now.points.has(id) || !storedPoint.has(id)) continue;
    if (removable(afterRow.get(id))) deletePoints.push(id);
    else {
      const row = afterRow.get(id)!;
      problems.push(
        `Point ${row.pointIndex + 1} can't be saved as it stands: it needs a server, a winner and an ending.`,
      );
    }
  }
  const deleting = new Set(deletePoints);

  const insertShots: Row[] = [];
  const updateShots: { id: string; patch: Row }[] = [];
  for (const [id, shot] of now.shots) {
    const stored = storedShot.get(id);
    const home = pointId(shot.pointId);
    if (!stored) {
      insertShots.push({ id: newId(), point_id: home, ...shot.row });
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
  const byNumber = [...published.points].sort(
    (a, b) => Number(a.point_number) - Number(b.point_number),
  );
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
  const reflag = (stored: Row, add: readonly string[]) => {
    const flags = flagsOf(stored);
    const next = [
      ...flags.filter((flag) => !FLAGS_A_CHECK_CLEARS.includes(flag)),
      ...add.filter((flag) => !flags.includes(flag)),
    ];
    if (next.length !== flags.length || next.some((f, i) => f !== flags[i])) {
      patch(stored.id as string).flags = next;
    }
  };
  let cleaned = 0;
  let edited = 0;
  for (const [id, stored] of storedPoint) {
    if (deleting.has(id) || !numberOf.has(id)) continue;
    const add = [
      ...(checked.has(id) ? [SELF_CLEANED_FLAG] : []),
      ...(touched.has(id) ? [SELF_EDITED_FLAG] : []),
    ];
    if (add.length === 0) continue;
    if (checked.has(id)) cleaned += 1;
    if (touched.has(id)) edited += 1;
    reflag(stored, add);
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
    }
  | { ok: false; error: string };

async function must(
  run: PromiseLike<{ error: { message: string } | null }>,
  what: string,
) {
  const { error } = await run;
  if (error) throw new Error(`${what}: ${error.message}`);
}

/**
 * Every changed row of a table in one statement: the stored row with its
 * patch laid over it, upserted on its id. One statement, because each one
 * re-reads the match for the triggers behind it (the Ask facts, the points
 * version), and the database cancels any that runs past eight seconds: a
 * row at a time, a long cleaning timed out part-way and left the match
 * half-written (Gimena v Vicente, 2026-12-18).
 */
async function upsertPatched(
  db: AdminClient,
  table: "points" | "shots",
  stored: readonly Row[],
  changes: readonly { id: string; patch: Row }[],
) {
  if (changes.length === 0) return;
  const byId = new Map(stored.map((row) => [row.id as string, row]));
  const rows = changes.map(({ id, patch }) => {
    const row = byId.get(id);
    if (!row) throw new Error(`${table} ${id} is not in the match`);
    return { ...row, ...patch };
  });
  for (const part of chunksOf(rows, 500)) {
    await must(
      db.from(table).upsert(part, { onConflict: "id" }),
      `${table} update failed`,
    );
  }
}

/**
 * Run a plan: back up, write, rebuild the statistics if any moved. Six statements at
 * most, in an order that keeps every shot on a point that exists: new
 * points, then shots (moved and changed, added, removed), then the points
 * that went, then the points that changed.
 * Never touches `matches.score` or Verified by Advantage.
 */
export async function writeCleanSave(params: {
  db: AdminClient;
  matchId: string;
  plan: CleanSavePlan;
  published: { points: Row[]; shots: Row[]; bookmarks: Row[] };
}): Promise<CleanSaveResult> {
  const { db, matchId, plan, published } = params;
  if (plan.problems.length > 0) return { ok: false, error: plan.problems[0] };
  if (isEmptyPlan(plan)) {
    return {
      ok: true,
      changed: 0,
      cleaned: 0,
      backupKey: null,
      statsRebuilt: true,
      summaryDue: false,
    };
  }
  const jobId = await reportedJobId(db, matchId);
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
    matchStats: await readMatchStats(db, matchId),
  };
  await recordBackupKey(db, jobId, backupObjectKey(backup));
  const backupKey = await storeBackup(db, backup);

  try {
    for (const part of chunksOf(plan.insertPoints, 200)) {
      await must(db.from("points").insert(part), "points insert failed");
    }
    await upsertPatched(db, "shots", published.shots, plan.updateShots);
    for (const part of chunksOf(plan.insertShots, 200)) {
      await must(db.from("shots").insert(part), "shots insert failed");
    }
    for (const part of chunksOf(plan.deleteShots, 200)) {
      await must(
        db.from("shots").delete().in("id", part),
        "shot delete failed",
      );
    }
    for (const part of chunksOf(plan.deletePoints, 200)) {
      await must(
        db.from("points").delete().eq("match_id", matchId).in("id", part),
        "point delete failed",
      );
    }
    await upsertPatched(db, "points", published.points, plan.updatePoints);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    try {
      await restoreRows(db, backup);
    } catch (again) {
      return {
        ok: false,
        error: `Not saved, and the match could not be put back as it was (${again instanceof Error ? again.message : String(again)}). Its backup is ${backupKey}. First failure: ${reason}`,
      };
    }
    return {
      ok: false,
      error: `Not saved. The match was put back as it was: ${reason}`,
    };
  }

  const saved = {
    ok: true as const,
    changed: plan.changed,
    cleaned: plan.cleaned,
    backupKey,
  };
  // Checks alone move no statistic: nothing to rebuild, no new summary.
  if (!plan.moved) return { ...saved, statsRebuilt: true, summaryDue: false };
  try {
    await recomputeStats(db, matchId);
    return { ...saved, statsRebuilt: true, summaryDue: true };
  } catch {
    return { ...saved, statsRebuilt: false, summaryDue: false };
  }
}
