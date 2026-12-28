/**
 * Publish a hand-labelling session to its match: replace the match's derived
 * points and shots with the labelled ones (`buildAppliedRows`, apply.ts),
 * then recompute everything the athlete sees. "Mark complete" runs it
 * (session-status-session.ts); scripts/label-apply.ts runs the same steps by
 * hand, with a dry run and `--restore`.
 *
 * Nothing is lost by publishing:
 *   - the label rows keep their seed, so Reopen, edit, Reset and complete
 *     again all work and simply publish again;
 *   - every publish first backs up the version it replaces — points, shots,
 *     bookmarks, playlist items and match_stats — to `match-results` under
 *     `label-backups/{matchId}/{sessionId}/{stamp}.json`, so the first backup
 *     of a match is the vendor's original and `--restore <key>` puts any one
 *     back;
 *   - the vendor's strokes file stays in storage, so a forced re-derive
 *     (`splitstep-derive.ts --force-over-labels`) rebuilds the original too.
 *
 * A publish also answers the job's `derivation_quality.fold` for its own
 * points (`labelFold`): the match report's grey "some points may sit in the
 * wrong game" note reads it, and once a person has placed the points it
 * is their score that counts, not the vendor's. The backup keeps the fold it
 * replaced, and `--restore` puts it back with the rows (`restoreFold`).
 *
 * Refuses, before writing anything, on: imported points on the match (never
 * mix providers), nothing to write, or a labelled score that differs from the
 * entered one unless `acceptScore` — the console's Mark complete passes it
 * (session-status-session.ts); `scripts/label-apply.ts` asks for
 * `--accept-score`. A build problem no longer refuses: the point or stroke it
 * names is written as far as it can be, or left out, and the answer lists it
 * (`leftOut`).
 */

import { readAllPages } from "@/lib/data/admin-range-read";
import { readLabelSessionRows } from "@/lib/data/labels-server";
import type { AdminClient } from "@/lib/supabase/admin";
import { RESULTS_BUCKET } from "@/lib/services/splitstep/config";
import {
  mergeDerivationQuality,
  readDerivationQuality,
  reportedJobId,
} from "@/lib/services/splitstep/derivation-quality";
import { labelBackupObjectKey } from "@/lib/services/splitstep/object-keys";
import { requestMatchInsights } from "@/lib/services/splitstep/request-insights";
import {
  buildAppliedRows,
  expectedStats,
  isLetPointRow,
  pointInsertRow,
  vendorShotFacts,
  type AppliedPointRow,
} from "./apply";
import { relinkToNearest } from "@/lib/services/matches/nearest-relink";
import { chunksOf } from "./chunks";
import { isTaggableError } from "@/lib/data/point-error-tags-logic";
import { PRACTICE_NEVER_PUBLISHED } from "./edit-session";
import { applyGameShift } from "./game-shift";
import { labelScores } from "./score";
import { planSetRenumber } from "./set-cut";
import {
  enteredScore,
  labelSetScores,
  scoreMismatch,
  scoreMismatchSentence,
} from "./set-scores";

type Row = Record<string, unknown>;
const CHUNK = 200;
const LOG = "[labels:publish]";

export interface LabelApplyBackup {
  kind: "label-apply-backup";
  version: 1;
  createdAt: string;
  matchId: string;
  sessionId: string | null;
  points: Row[];
  shots: Row[];
  bookmarks: Row[];
  /**
   * `match_playlist_items` on the replaced points, kept and re-linked like
   * `bookmarks`. Absent from backups made before playlists existed.
   */
  playlistItems?: Row[];
  /**
   * `point_error_tags` on the replaced points: a workspace's own forced or
   * unforced call, kept and re-linked like `bookmarks`. Absent from backups
   * made before the tags existed.
   */
  errorTags?: Row[];
  /**
   * `point_notes` and `point_tag_links` on the points: what people wrote on
   * them. Absent from backups made before 2026-12-23. A restore or an undo
   * puts them back; a publish does not re-link them.
   */
  notes?: Row[];
  tagLinks?: Row[];
  matchStats: Row[];
  /**
   * `matches.format` before a check that changed its scoring, for that save's
   * undo. Absent from every other backup.
   */
  format?: Record<string, unknown> | null;
  /**
   * The job's `derivation_quality.fold` before this publish — `null` when it
   * held none. Absent from backups made before it was kept, and from one
   * whose read failed; `restoreFold` then leaves the job's fold alone.
   */
  fold?: unknown;
  /** The job that fold was read from and the publish wrote; set with `fold`. */
  jobId?: string;
  /**
   * `matches.errors_judged_at` before this publish. Absent from backups made
   * before it was kept, and from one whose read failed;
   * `restoredErrorsJudgedAt` then reads the backup's rows instead.
   */
  errorsJudgedAt?: string | null;
  /**
   * The match's Verified by Advantage stamp before this publish, which takes
   * it off. Absent from backups made before it was kept, and from one whose
   * read failed; a restore then leaves the match unverified.
   */
  verification?: VerificationStamp;
}

const chunks = <T>(rows: readonly T[]): T[][] => chunksOf(rows, CHUNK);

// ── Reads ────────────────────────────────────────────────────────────────────

/** The session with what building its rows needs beside it, or null. */
export async function loadApplyContext(db: AdminClient, sessionId: string) {
  const loaded = await readLabelSessionRows(db, sessionId, async (row) => {
    const [vendorRows, job, match] = await Promise.all([
      readAllPages<{ id: string; vendor: unknown }>(
        db
          .from("label_shots")
          .select("id, vendor")
          .eq("session_id", row.id)
          .order("id"),
        "Could not read the vendor strokes",
      ),
      row.job_id
        ? db
            .from("processing_jobs")
            .select("start_time_seconds")
            .eq("id", row.job_id)
            .maybeSingle<{ start_time_seconds: number | string | null }>()
        : Promise.resolve({ data: null, error: null }),
      db
        .from("matches")
        .select("format")
        .eq("id", row.match_id)
        .maybeSingle<{ format: { best_of?: number } | null }>(),
    ]);
    if (job.error) {
      throw new Error(`Could not read the job: ${job.error.message}`);
    }
    if (match.error) {
      throw new Error(`Could not read the match: ${match.error.message}`);
    }
    return {
      vendor: vendorRows.map((r) => r.vendor),
      startTimeSeconds: job.data
        ? Number(job.data.start_time_seconds ?? 0)
        : null,
      bestOf: match.data?.format?.best_of ?? 3,
    };
  });
  return loaded;
}

export type ApplyContext = NonNullable<
  Awaited<ReturnType<typeof loadApplyContext>>
>;

/**
 * What a publish records as the job's `fold`: reconciled when the labelled
 * set scores add up to the entered score, or the video is marked as ending
 * early (`plan.mismatch` is null for both). A mismatch published anyway
 * (`acceptScore`) stays unreconciled, so the report's note keeps saying so.
 */
export function labelFold(
  plan: Pick<ReturnType<typeof planApply>, "mismatch">,
) {
  return { reconciled: plan.mismatch === null, source: "labels" as const };
}

/** The refusal for publishing a practice copy, or null for any other session. Pure. */
export function refusePracticePublish(session: {
  kind?: "analyst" | "practice";
}): string | null {
  return session.kind === "practice" ? PRACTICE_NEVER_PUBLISHED : null;
}

/** The rows a publish writes, and the checks it refuses on. Pure. */
export function planApply({ session, beside }: ApplyContext) {
  const entered = enteredScore(session.finalScore, session.matchScore);
  // The match's own set numbers, for a session the console never put right.
  const renumber = planSetRenumber(session.points, entered, session.startScore);
  const points =
    "ok" in renumber
      ? applyGameShift(session.points, renumber.writes)
      : session.points;
  const built = buildAppliedRows({
    points,
    adScoring: session.adScoring,
    bestOf: beside.bestOf,
    vendor: vendorShotFacts(beside.vendor, beside.startTimeSeconds ?? 0),
    start: session.startScore,
  });
  const scores = labelScores(points, session.adScoring, session.startScore);
  const sets = labelSetScores(points, scores.games, session.startScore);
  // A video that ends before the match can't add up to the entered score.
  const mismatch =
    session.videoEndsEarly === true
      ? null
      : scoreMismatch(sets, entered, session.startScore);
  return {
    built,
    sets,
    entered,
    mismatch,
    stats: expectedStats(built.points),
    // False from a partly marked session (scripts/label-apply.ts, a stale
    // client) or an error with no stroke to mark. It decides the error strings
    // the build writes, the marker `publishPlanned` sets, and `verify_match`'s
    // p_errors_judged, so the three cannot disagree.
    errorsJudged: built.errorsJudged,
  };
}

/** The match's current derived points, their shots, and all that hangs off a point. */
export async function readPublished(db: AdminClient, matchId: string) {
  const points = await readAllPages<Row>(
    db
      .from("points")
      .select("*")
      .eq("match_id", matchId)
      .eq("derived", true)
      .order("point_number"),
    "Could not read the match's points",
  );
  const ids = points.map((p) => p.id as string);
  const shots: Row[] = [];
  const bookmarks: Row[] = [];
  const playlistItems: Row[] = [];
  const errorTags: Row[] = [];
  const notes: Row[] = [];
  const tagLinks: Row[] = [];
  for (const part of chunks(ids)) {
    const [s, b, i, t, n, l] = await Promise.all([
      readAllPages<Row>(
        db.from("shots").select("*").in("point_id", part).order("id"),
        "Could not read the match's shots",
      ),
      readAllPages<Row>(
        db
          .from("point_bookmarks")
          .select("*")
          .in("point_id", part)
          .order("point_id"),
        "Could not read the match's bookmarks",
      ),
      readAllPages<Row>(
        db
          .from("match_playlist_items")
          .select("*")
          .in("point_id", part)
          .order("point_id"),
        "Could not read the match's playlist items",
      ),
      readAllPages<Row>(
        db
          .from("point_error_tags")
          .select("*")
          .in("point_id", part)
          .order("point_id"),
        "Could not read the match's forced/unforced tags",
      ),
      readAllPages<Row>(
        db.from("point_notes").select("*").in("point_id", part).order("id"),
        "Could not read the match's notes",
      ),
      readAllPages<Row>(
        db
          .from("point_tag_links")
          .select("*")
          .in("point_id", part)
          .order("point_id")
          .order("tag_id"),
        "Could not read the match's tags",
      ),
    ]);
    shots.push(...s);
    bookmarks.push(...b);
    playlistItems.push(...i);
    errorTags.push(...t);
    notes.push(...n);
    tagLinks.push(...l);
  }
  return {
    points,
    shots,
    bookmarks,
    playlistItems,
    errorTags,
    notes,
    tagLinks,
  };
}

export async function readMatchStats(db: AdminClient, matchId: string) {
  const { data, error } = await db
    .from("match_stats")
    .select("*")
    .eq("match_id", matchId);
  if (error) throw new Error(`Could not read match_stats: ${error.message}`);
  return (data ?? []) as Row[];
}

async function readErrorsJudgedAt(db: AdminClient, matchId: string) {
  const { data, error } = await db
    .from("matches")
    .select("errors_judged_at")
    .eq("id", matchId)
    .maybeSingle<{ errors_judged_at: string | null }>();
  if (error) {
    throw new Error(`Could not read errors_judged_at: ${error.message}`);
  }
  return data?.errors_judged_at ?? null;
}

export async function countImported(db: AdminClient, matchId: string) {
  const { count, error } = await db
    .from("points")
    .select("id", { count: "exact", head: true })
    .eq("match_id", matchId)
    .eq("derived", false);
  if (error) {
    throw new Error(`Could not count imported points: ${error.message}`);
  }
  return count ?? 0;
}

// ── Backups ──────────────────────────────────────────────────────────────────

/** Where a backup is stored (`labelBackupObjectKey`, object-keys.ts). */
export function backupObjectKey(backup: LabelApplyBackup): string {
  return labelBackupObjectKey(backup);
}

export async function storeBackup(
  db: AdminClient,
  backup: LabelApplyBackup,
): Promise<string> {
  const key = backupObjectKey(backup);
  const { error } = await db.storage
    .from(RESULTS_BUCKET)
    .upload(key, JSON.stringify(backup), {
      contentType: "application/json",
      upsert: false,
    });
  if (error) throw new Error(`Could not store the backup: ${error.message}`);
  return key;
}

/**
 * Note a backup's key on its job (`processing_jobs.label_backup_keys`), where
 * the match purge reads it: the purge removes a fixed list, never a listing.
 * Noted BEFORE the upload, so no stored backup goes unnamed; a key whose
 * upload then fails names nothing, and removing it is a no-op. One
 * statement (`append_label_backup_key`), so two publishes on the job at once
 * never drop each other's key.
 */
export async function recordBackupKey(
  db: AdminClient,
  jobId: string,
  key: string,
) {
  const { data, error } = await db.rpc("append_label_backup_key", {
    p_job_id: jobId,
    p_key: key,
  });
  if (error) throw new Error(`Could not note the backup: ${error.message}`);
  if (data !== true) throw new Error("Could not note the backup: no job");
}

export async function readStoredBackup(
  db: AdminClient,
  key: string,
): Promise<LabelApplyBackup> {
  const { data, error } = await db.storage.from(RESULTS_BUCKET).download(key);
  if (error || !data) {
    throw new Error(`Could not read ${key}: ${error?.message ?? "no data"}`);
  }
  return JSON.parse(await data.text()) as LabelApplyBackup;
}

// ── Writes ───────────────────────────────────────────────────────────────────

async function deleteDerived(db: AdminClient, matchId: string) {
  const { error } = await db
    .from("points")
    .delete()
    .eq("match_id", matchId)
    .eq("derived", true);
  if (error)
    throw new Error(`Could not clear derived points: ${error.message}`);
}

async function insertRows(db: AdminClient, table: string, rows: Row[]) {
  for (const part of chunks(rows)) {
    const { error } = await db.from(table).insert(part);
    if (error) throw new Error(`${table} insert failed: ${error.message}`);
  }
}

/**
 * Put rows that hung off a point back, keeping any already there. Together
 * first; where that is refused, one at a time, so a row whose tag or author
 * was deleted since does not take the others with it. Answers the last
 * refusal, or null when every row is back.
 */
export async function putBackRows(
  db: AdminClient,
  table: string,
  rows: readonly Row[],
  onConflict: string,
): Promise<string | null> {
  const put = async (some: readonly Row[]) => {
    const { error } = await db
      .from(table)
      .upsert(some as Row[], { onConflict, ignoreDuplicates: true });
    return error?.message ?? null;
  };
  let lost: string | null = null;
  for (const part of chunks(rows)) {
    if ((await put(part)) === null) continue;
    for (const row of part) lost = (await put([row])) ?? lost;
  }
  return lost;
}

/** Put a backup's rows back: points, then shots, then all that hung off a point. */
export async function restoreRows(db: AdminClient, backup: LabelApplyBackup) {
  await deleteDerived(db, backup.matchId);
  await insertRows(db, "points", backup.points);
  await insertRows(db, "shots", backup.shots);
  for (const part of chunks(backup.bookmarks)) {
    const { error } = await db
      .from("point_bookmarks")
      .upsert(part, { onConflict: "user_id,point_id", ignoreDuplicates: true });
    if (error) throw new Error(`bookmarks restore failed: ${error.message}`);
  }
  for (const part of chunks(backup.playlistItems ?? [])) {
    const { error } = await db.from("match_playlist_items").upsert(part, {
      onConflict: "playlist_id,point_id",
      ignoreDuplicates: true,
    });
    if (error) {
      throw new Error(`playlist items restore failed: ${error.message}`);
    }
  }
  for (const part of chunks(backup.errorTags ?? [])) {
    const { error } = await db
      .from("point_error_tags")
      .upsert(part, { onConflict: "point_id", ignoreDuplicates: true });
    if (error) {
      throw new Error(`forced/unforced tags restore failed: ${error.message}`);
    }
  }
  // A tag or an author can be gone by now, which must not stop the rest of a
  // restore: said, not thrown.
  for (const [table, rows, onConflict] of [
    ["point_notes", backup.notes ?? [], "id"],
    ["point_tag_links", backup.tagLinks ?? [], "point_id,tag_id"],
  ] as const) {
    const lost = await putBackRows(db, table, rows, onConflict);
    if (lost) console.error(`${LOG} ${table} not all restored: ${lost}`);
  }
}

/**
 * Put back the `fold` a backup replaced, on the job the publish wrote it to.
 * False when the backup kept none — made before the field existed, or its
 * read failed at publish time.
 */
export async function restoreFold(
  db: AdminClient,
  backup: LabelApplyBackup,
): Promise<boolean> {
  if (!("fold" in backup) || !backup.jobId) return false;
  await mergeDerivationQuality(
    db,
    backup.jobId,
    { fold: backup.fold ?? null },
    LOG,
  );
  return true;
}

/**
 * The marker a backup's rows need, so restored `Forced Error` strings and
 * `calculate_match_stats` agree. Without the marker the function leaves those
 * points out of `forced_errors` while they are not in `unforced_errors` either.
 * What the backup recorded wins, except that forced strings always need a
 * marker; a backup that recorded nothing and holds none reads as not judged,
 * since "errors" is never wrong. ("Unforced Error" has a lowercase f, so it
 * never matches, just as it never matches the function's LIKE.)
 */
export function restoredErrorsJudgedAt(
  backup: Pick<LabelApplyBackup, "points" | "createdAt" | "errorsJudgedAt">,
): string | null {
  if (backup.errorsJudgedAt) return backup.errorsJudgedAt;
  const hasForced = backup.points.some((p) =>
    String(p.result_type ?? "").includes("Forced Error"),
  );
  return hasForced ? backup.createdAt : null;
}

/** Put the marker back with a backup's rows, before the stats are recomputed. */
export async function restoreErrorsJudged(
  db: AdminClient,
  backup: LabelApplyBackup,
): Promise<string | null> {
  const judgedAt = restoredErrorsJudgedAt(backup);
  await setErrorsJudged(db, backup.matchId, judgedAt);
  return judgedAt;
}

/**
 * match_stats and the returns backfill, in the order deriveAndPublish runs
 * them. Throws on a failed RPC.
 */
export async function recomputeStats(db: AdminClient, matchId: string) {
  for (const fn of [
    "calculate_match_stats",
    "backfill_returns_in_and_net_points",
  ]) {
    const { error } = await db.rpc(fn, { p_match_id: matchId });
    if (error) throw new Error(`${fn} failed: ${error.message}`);
  }
}

/**
 * `recomputeStats`, then a new AI summary. A failed summary request is
 * reported, not thrown — the statistics are already in.
 */
export async function recompute(
  db: AdminClient,
  matchId: string,
): Promise<{ insightsRequested: boolean }> {
  await recomputeStats(db, matchId);
  const insights = await requestMatchInsights({ supabase: db, matchId });
  return { insightsRequested: insights.ok };
}

/** The columns `verify_match` writes, as the match holds them now. */
export interface VerificationStamp {
  verified: boolean | null;
  verified_at: string | null;
  verified_by: string | null;
  verified_review_id: string | null;
}

/** The match's Verified by Advantage stamp, or null when it cannot be read. */
async function readVerificationStamp(
  db: AdminClient,
  matchId: string,
): Promise<VerificationStamp | null> {
  const { data, error } = await db
    .from("matches")
    .select("verified, verified_at, verified_by, verified_review_id")
    .eq("id", matchId)
    .maybeSingle<VerificationStamp>();
  return error ? null : (data ?? null);
}

/**
 * Put an earlier stamp back with the rows it verified: after a rolled-back
 * write, and on a `--restore`. Service role, which `matches_guard_verification`
 * lets through. `none` when the match was not verified (nothing to put back),
 * `unknown` when the stamp was never read, `failed` when the write was refused.
 */
export async function restoreVerificationStamp(
  db: AdminClient,
  matchId: string,
  stamp: VerificationStamp | null | undefined,
): Promise<"restored" | "none" | "unknown" | "failed"> {
  if (!stamp) return "unknown";
  if (!stamp.verified || !stamp.verified_at || !stamp.verified_by) {
    return "none";
  }
  const { error } = await db
    .from("matches")
    .update({
      verified: true,
      verified_at: stamp.verified_at,
      verified_by: stamp.verified_by,
      verified_review_id: stamp.verified_review_id,
    })
    .eq("id", matchId)
    // Only over the badge this publish or restore took off: a stamp granted
    // since is newer than the one being put back, and is left alone.
    .eq("verified", false);
  return error ? "failed" : "restored";
}

/** How a refusal after a rolled-back write says where the badge stands. */
const RESTAMP_SENTENCE: Record<
  Awaited<ReturnType<typeof restoreVerificationStamp>>,
  string
> = {
  restored: ", Verified by Advantage with it",
  none: "",
  unknown: ", but Verified by Advantage may be off until you publish again",
  failed: ", but Verified by Advantage stays off until you publish again",
};

/**
 * Take "Cleaned by…" off a match (`matches.cleaned_*`, 20261218234747): its
 * cleaning was undone, left unfinished, or replaced by a label publish.
 * Returns what went wrong, or null.
 */
export async function forgetCleaner(
  db: AdminClient,
  matchId: string,
): Promise<string | null> {
  const { error } = await db
    .from("matches")
    .update({ cleaned_by: null, cleaned_by_name: null, cleaned_at: null })
    .eq("id", matchId);
  return error ? error.message : null;
}

/**
 * `matches.errors_judged_at`, set before the stats run so `calculate_match_stats`
 * counts `forced_errors` whatever then happens to `verify_match`, and cleared
 * when a reopened match is republished with an unmarked error. The publish has
 * already taken Verified by Advantage off, so the marker changes nothing a
 * player sees until `verify_match` puts the badge back: `error-split.ts` needs
 * `verified` and the marker together.
 */
async function setErrorsJudged(
  db: AdminClient,
  matchId: string,
  judgedAt: string | null,
) {
  const { error } = await db
    .from("matches")
    .update({ errors_judged_at: judgedAt })
    .eq("id", matchId);
  if (error) {
    throw new Error(`Could not set errors_judged_at: ${error.message}`);
  }
}

/** Insert the built rows; returns the new points' ids by point_number. */
async function insertApplied(
  db: AdminClient,
  matchId: string,
  points: readonly AppliedPointRow[],
) {
  const idByNumber = new Map<number, string>();
  for (const part of chunks(points)) {
    const { data, error } = await db
      .from("points")
      .insert(part.map((p) => pointInsertRow(matchId, p)))
      .select("id, point_number");
    if (error || !data) {
      throw new Error(`points insert failed: ${error?.message ?? "no rows"}`);
    }
    for (const row of data as { id: string; point_number: number }[]) {
      idByNumber.set(row.point_number, row.id);
    }
  }
  const shots = points.flatMap((p) => {
    const pointId = idByNumber.get(p.point_number);
    if (!pointId) throw new Error(`point ${p.point_number} lost its id`);
    return p.shots.map((s) => ({ point_id: pointId, ...s }));
  });
  await insertRows(db, "shots", shots);
  return { idByNumber, shots: shots.length };
}

/**
 * Each backed-up row (a bookmark, a playlist item) onto the new point nearest
 * its old point's video_time (`relinkToNearest`). A replayed let is no point
 * to keep a row on.
 */
function nearestRelinked(
  backup: LabelApplyBackup,
  rows: readonly Row[],
  points: readonly AppliedPointRow[],
  idByNumber: ReadonlyMap<number, string>,
): Row[] {
  const oldTimes = new Map(
    backup.points.map((p) => [p.id as string, p.video_time as number | null]),
  );
  const targets = points.flatMap((p) => {
    const id = idByNumber.get(p.point_number);
    return id && !isLetPointRow(p) ? [{ id, video_time: p.video_time }] : [];
  });
  return relinkToNearest(rows, oldTimes, targets);
}

/** Each old bookmark onto the new point whose video_time is nearest. */
async function relinkBookmarks(
  db: AdminClient,
  backup: LabelApplyBackup,
  points: readonly AppliedPointRow[],
  idByNumber: ReadonlyMap<number, string>,
): Promise<number> {
  if (backup.bookmarks.length === 0) return 0;
  const rows = nearestRelinked(backup, backup.bookmarks, points, idByNumber);
  const { error } = await db
    .from("point_bookmarks")
    .upsert(rows, { onConflict: "user_id,point_id", ignoreDuplicates: true });
  if (error) throw new Error(`bookmark re-link failed: ${error.message}`);
  return rows.length;
}

/**
 * Each old playlist item onto the new point whose video_time is nearest, the
 * same rule as bookmarks. Direct writes through the service role:
 * `add_match_playlist_points()` refuses it. The new point is in the same
 * match, so `match_playlist_items_same_match` lets the row in.
 */
async function relinkPlaylistItems(
  db: AdminClient,
  backup: LabelApplyBackup,
  points: readonly AppliedPointRow[],
  idByNumber: ReadonlyMap<number, string>,
): Promise<number> {
  const items = backup.playlistItems ?? [];
  if (items.length === 0) return 0;
  const rows = nearestRelinked(backup, items, points, idByNumber);
  const { error } = await db.from("match_playlist_items").upsert(rows, {
    onConflict: "playlist_id,point_id",
    ignoreDuplicates: true,
  });
  if (error) throw new Error(`playlist re-link failed: ${error.message}`);
  return rows.length;
}

/**
 * How far a forced/unforced tag may travel to its new point, in seconds of
 * video. A bookmark is better moved than lost; a tag names who made a call
 * about one error, so it only follows a point that is plainly the same one.
 */
export const ERROR_TAG_RELINK_SECONDS = 5;

/**
 * Each old forced/unforced tag onto the new point whose video_time is
 * nearest, the same rule as bookmarks, with three more: that point must be
 * within `ERROR_TAG_RELINK_SECONDS` of the old one, it must still have ended
 * on an error (a tag on a winner says nothing), and a point takes one tag
 * (the first by old point). Direct writes through the service role:
 * `set_point_error_tag()` needs a signed-in user.
 */
async function relinkErrorTags(
  db: AdminClient,
  backup: LabelApplyBackup,
  points: readonly AppliedPointRow[],
  idByNumber: ReadonlyMap<number, string>,
): Promise<number> {
  const tags = backup.errorTags ?? [];
  if (tags.length === 0) return 0;
  const oldTimes = new Map(
    backup.points.map((p) => [p.id as string, p.video_time as number | null]),
  );
  // New error points by id, with where each starts.
  const errorTimes = new Map<string, number>();
  for (const p of points) {
    const id = idByNumber.get(p.point_number);
    if (id && p.video_time !== null && isTaggableError(p.result_type)) {
      errorTimes.set(id, p.video_time);
    }
  }
  const seen = new Set<string>();
  const rows: Row[] = [];
  for (const tag of tags) {
    // Its nearest new point, of every kind: an error further off is another
    // point, not this one.
    const [moved] = nearestRelinked(backup, [tag], points, idByNumber);
    if (!moved) continue;
    const id = moved.point_id as string;
    const now = errorTimes.get(id);
    // A row only moves when its old point had a time.
    const was = oldTimes.get(tag.point_id as string)!;
    if (now === undefined || seen.has(id)) continue;
    if (Math.abs(now - was) > ERROR_TAG_RELINK_SECONDS) continue;
    seen.add(id);
    rows.push(moved);
  }
  if (rows.length === 0) return 0;
  const { error } = await db
    .from("point_error_tags")
    .upsert(rows, { onConflict: "point_id", ignoreDuplicates: true });
  if (error) {
    throw new Error(`forced/unforced re-link failed: ${error.message}`);
  }
  return rows.length;
}

export type PublishResult =
  | {
      ok: true;
      /** Points that count: a replayed let is written too, but is no point. */
      points: number;
      shots: number;
      /** Build problems published past: a point left out, or written partly. */
      leftOut: string[];
      bookmarksRelinked: number;
      playlistItemsRelinked: number;
      errorTagsRelinked: number;
      backupKey: string;
      /** Always false with `deferInsights`: nothing was asked for yet. */
      insightsRequested: boolean;
      statsBefore: Row[];
      /**
       * Every error in the session was marked forced or unforced
       * (`planApply`). The publish has already set
       * `matches.errors_judged_at` to match; Mark complete passes this on to
       * `verify_match` as `p_errors_judged`.
       */
      errorsJudged: boolean;
      /**
       * Whether the publish took Verified by Advantage off: true when the
       * match was verified, null when its stamp could not be read. Mark
       * complete verifies it again; the script says so.
       */
      badgeRemoved: boolean | null;
    }
  | { ok: false; error: string };

/**
 * Publish an already-loaded and planned session. The backup is stored before
 * anything is deleted; a failed write puts it back. Throws only if putting it
 * back fails too. Once the rows are in: the judged marker, the statistics, then
 * the AI summary unless `deferInsights`.
 */
export async function publishPlanned(params: {
  db: AdminClient;
  context: ApplyContext;
  plan: ReturnType<typeof planApply>;
  acceptScore: boolean;
  /** A local copy too (the script keeps one on disk). */
  onBackup?: (backup: LabelApplyBackup) => void;
  /**
   * Leave the AI summary to the caller. Mark complete does, because
   * generate-insights reads whether errors were judged off `verified`, which
   * only `verify_match` sets, and that runs after this returns.
   */
  deferInsights?: boolean;
}): Promise<PublishResult> {
  const { db, context, plan, acceptScore } = params;
  const { session } = context;
  const matchId = session.matchId;

  // Practice copies never reach a match (practice-session.ts). Mark complete
  // and scripts/label-apply.ts both come through here, so this refuses for
  // both, besides the Mark complete gate and the database's own guards.
  const practice = refusePracticePublish(session);
  if (practice) return { ok: false, error: practice };

  if (plan.mismatch && !acceptScore) {
    return {
      ok: false,
      error: `Not published: ${scoreMismatchSentence(plan.mismatch)}. Fix the set, mark the video as ending early, or correct the match record.`,
    };
  }
  // A replayed let is written but is no point: a session of nothing else
  // would replace the match with zero counted points.
  if (plan.built.points.every(isLetPointRow)) {
    return { ok: false, error: "Not published: there are no points to write." };
  }
  const jobId = session.jobId;
  if (!jobId) {
    return {
      ok: false,
      error:
        "Not published: the match's video job is gone, so the backup would have nowhere to be recorded.",
    };
  }
  const [published, imported, statsBefore, reported, marker, stamp] =
    await Promise.all([
      readPublished(db, matchId),
      countImported(db, matchId),
      readMatchStats(db, matchId),
      // The job the report reads, which is the session's own unless the match
      // was analysed again after it was seeded.
      reportedJobId(db, matchId).then(
        async (id) =>
          id
            ? {
                jobId: id,
                fold: (await readDerivationQuality(db, id)).fold ?? null,
              }
            : undefined,
        () => undefined,
      ),
      readErrorsJudgedAt(db, matchId).then(
        (errorsJudgedAt) => ({ errorsJudgedAt }),
        () => undefined,
      ),
      // Read before the unverify below, so a rolled-back write and a
      // `--restore` can put it back.
      readVerificationStamp(db, matchId).catch(() => null),
    ]);
  if (imported > 0) {
    return {
      ok: false,
      error: `Not published: the match holds ${imported} imported point${imported === 1 ? "" : "s"}, and providers are never mixed.`,
    };
  }

  const backup: LabelApplyBackup = {
    kind: "label-apply-backup",
    version: 1,
    createdAt: new Date().toISOString(),
    matchId,
    sessionId: session.id,
    points: published.points,
    shots: published.shots,
    bookmarks: published.bookmarks,
    playlistItems: published.playlistItems,
    errorTags: published.errorTags,
    notes: published.notes,
    tagLinks: published.tagLinks,
    matchStats: statsBefore,
    ...(reported ?? {}),
    ...(marker ?? {}),
    ...(stamp ? { verification: stamp } : {}),
  };
  await recordBackupKey(db, jobId, backupObjectKey(backup));
  const backupKey = await storeBackup(db, backup);
  params.onBackup?.(backup);

  // Verified by Advantage comes off just before the old points go, and only
  // `verify_match` (Mark complete, after this returns) puts it back, so the
  // badge is never on points nobody verified — whatever stops the publish
  // part-way, a crash or a timeout included. A refusal above leaves it as it
  // was; a failed unverify refuses here, before anything is written.
  const { error: unverifyError } = await db.rpc("unverify_match", {
    p_match_id: matchId,
  });
  if (unverifyError) {
    return {
      ok: false,
      error: `Not published — Verified by Advantage could not be taken off the match first, so nothing was written: ${unverifyError.message}`,
    };
  }

  let written: { idByNumber: Map<number, string>; shots: number };
  let bookmarksRelinked: number;
  let playlistItemsRelinked: number;
  let errorTagsRelinked: number;
  try {
    await deleteDerived(db, matchId);
    written = await insertApplied(db, matchId, plan.built.points);
    bookmarksRelinked = await relinkBookmarks(
      db,
      backup,
      plan.built.points,
      written.idByNumber,
    );
    playlistItemsRelinked = await relinkPlaylistItems(
      db,
      backup,
      plan.built.points,
      written.idByNumber,
    );
    errorTagsRelinked = await relinkErrorTags(
      db,
      backup,
      plan.built.points,
      written.idByNumber,
    );
  } catch (err) {
    await restoreRows(db, backup);
    // The old points are back, so is the stamp that verified them.
    const restamped = await restoreVerificationStamp(db, matchId, stamp);
    return {
      ok: false,
      error: `Not published — the write failed and the previous version was put back${RESTAMP_SENTENCE[restamped]}: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  // A failed read above leaves no job named: the session's own is the best
  // guess, and the backup simply keeps no fold to restore.
  await mergeDerivationQuality(
    db,
    reported?.jobId ?? jobId,
    { fold: labelFold(plan) },
    LOG,
  );

  // The points a cleaning vouched for are replaced, so its "Cleaned by…"
  // goes with them. Best effort: the publish stands either way.
  const uncleaned = await forgetCleaner(db, matchId);
  if (uncleaned) console.error(`${LOG} cleaner not cleared: ${uncleaned}`);

  // The rows are in; a failed recompute leaves match_stats behind them. Said
  // as that, never as "not published" — the athlete already has the points.
  try {
    await setErrorsJudged(
      db,
      matchId,
      plan.errorsJudged ? new Date().toISOString() : null,
    );
    await recomputeStats(db, matchId);
  } catch (err) {
    return {
      ok: false,
      error: `The labelled points are published, but the statistics could not be rebuilt (${err instanceof Error ? err.message : String(err)}). Publish again to retry; the previous version is backed up at ${backupKey}.`,
    };
  }
  const insightsRequested = params.deferInsights
    ? false
    : (await requestMatchInsights({ supabase: db, matchId })).ok;
  return {
    ok: true,
    points: plan.stats.points,
    shots: written.shots,
    leftOut: plan.built.problems,
    bookmarksRelinked,
    playlistItemsRelinked,
    errorTagsRelinked,
    backupKey,
    insightsRequested,
    statsBefore,
    errorsJudged: plan.errorsJudged,
    badgeRemoved: stamp ? stamp.verified === true : null,
  };
}

/**
 * Load, plan and publish one session, for Mark complete: it asks for the AI
 * summary itself, after `verify_match` (session-status-session.ts). A session
 * labelled with marks off is published whatever its score: it draws no score flag and cannot be told the
 * video ends early (session-fields-session.ts), so a refusal there would have
 * no answer the console can give.
 */
export async function publishLabelSession(params: {
  db: AdminClient;
  sessionId: string;
  acceptScore: boolean;
}): Promise<PublishResult> {
  const context = await loadApplyContext(params.db, params.sessionId);
  if (!context) return { ok: false, error: "Session not found." };
  return publishPlanned({
    db: params.db,
    context,
    plan: planApply(context),
    acceptScore: params.acceptScore || !context.session.marksEnabled,
    deferInsights: true,
  });
}
