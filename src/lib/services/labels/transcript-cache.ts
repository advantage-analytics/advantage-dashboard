/**
 * The labels console's cache of a job's derived transcript.
 *
 * `buildJobMarks` (src/lib/data/labels-server.ts) needs the transcript and the
 * rallies the CURRENT derivation code builds from the job's vendor files, and
 * building them means two Storage downloads and a full derivation on every
 * load of a session — on a `force-dynamic` page, so no Next cache holds it
 * across Vercel invocations. `label_transcript_cache` is the durable spot:
 * one row per job, holding the built transcript and rallies as jsonb under a
 * key made of every input the build reads. A load whose key matches the row
 * downloads nothing; a load whose key differs in any part rebuilds and
 * replaces the row.
 *
 * Only the build is cached. The join onto the session's live label rows
 * (`buildLabelMarks`) runs on every load, because the rows are what the
 * labeller is changing.
 *
 * Written only after a build whose `transcript.ok` is true and that read every
 * file the job has (`trajectoriesUnread`) — a refused or
 * failed build writes nothing, so the cache never serves a transcript the
 * console would not have shown. (`DERIVATION_VERSION` carries an
 * "-unreconciled" suffix on every build today; that is the code's version,
 * not the build's outcome, and it is part of the key, not the gate.)
 *
 * Never breaks a load: a cache read or write that fails is logged and the
 * build proceeds — or stands — exactly as it would without the table.
 */

import { createHash } from "node:crypto";
import { after } from "next/server";

import type { AdminClient } from "@/lib/supabase/admin";
import {
  DERIVATION_VERSION,
  type SplitStepRally,
  type Transcript,
} from "@/lib/services/splitstep/derivation";
import {
  buildTranscriptForJob,
  playerNamesFor,
  readJobAndMatch,
  readResultsFile,
  type MatchRow,
  type StoredJobRow,
} from "@/lib/services/splitstep/persist-transcript";

const LOG = "[labels:transcript-cache]";
export const TRANSCRIPT_CACHE_TABLE = "label_transcript_cache";

/** Every input the build reads, as the row stores it. */
export interface TranscriptCacheKey {
  job_id: string;
  derivation_version: string;
  results_object_key: string;
  /** '' when the job stored no trajectories file. */
  trajectories_object_key: string;
  /** sha256 hex of the build's non-file inputs (`transcriptFingerprint`). */
  fingerprint: string;
}

/** What a hit — or a fresh build — hands `buildJobMarks`. */
export interface CachedTranscript {
  transcript: Transcript;
  rallies: SplitStepRally[];
}

/**
 * JSON with object keys in a fixed order, so the same score typed into a
 * different key order fingerprints the same. Arrays keep their order — a
 * score's sets are ordered.
 */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record)
    .filter((key) => record[key] !== undefined)
    .sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

/**
 * The fingerprint of the inputs the build folds under, beside the files: the
 * match's entered score and format (`best_of`, `ad_scoring`, `play_on_lets`,
 * …), the job's own `ad_scoring`, which beats the format's, or a labeller's
 * correction, which beats both (`resolveAdScoring`), the trim offset every
 * stroke time is shifted by, who started at the top (job, else match), and the
 * name pairs `reconcile` reads player1 from (`playerNamesFor`). A correction to
 * any of them after the row was written must miss, or the console keeps the old
 * hitters and times.
 */
export function transcriptFingerprint(input: {
  score: unknown;
  format: unknown;
  ad_scoring: boolean | null | undefined;
  start_time_seconds: number | string | null | undefined;
  initial_top_player_is_player1: boolean | null | undefined;
  player_names: unknown;
}): string {
  return createHash("sha256")
    .update(
      stableStringify({
        score: input.score ?? null,
        format: input.format ?? null,
        ad_scoring: input.ad_scoring ?? null,
        start_time_seconds: input.start_time_seconds ?? null,
        initial_top_player_is_player1:
          input.initial_top_player_is_player1 ?? null,
        player_names: input.player_names ?? null,
      }),
    )
    .digest("hex");
}

/** The key for a job and its match, under the current derivation code. */
export function transcriptCacheKey(
  job: StoredJobRow,
  match: MatchRow,
  derivationVersion: string = DERIVATION_VERSION,
  correctedAdScoring: boolean | null = null,
): TranscriptCacheKey {
  return {
    job_id: job.id,
    derivation_version: derivationVersion,
    results_object_key: job.results_object_key,
    trajectories_object_key: job.trajectories_object_key ?? "",
    fingerprint: transcriptFingerprint({
      score: match.score,
      format: match.format,
      ad_scoring: correctedAdScoring ?? job.ad_scoring,
      start_time_seconds: job.start_time_seconds,
      initial_top_player_is_player1:
        job.initial_top_player_is_player1 ??
        match.initial_top_player_is_player1,
      player_names: playerNamesFor(job, match),
    }),
  };
}

/**
 * A rally as the row stores it. `serves` is dropped: it is the same stroke
 * objects as `strokes` filtered to serves, and a JSON round trip would turn
 * the shared references into copies — which `marks.ts` compares by identity
 * (`rally.strokes.indexOf(serve)`). `reviveRallies` rebuilds it from
 * `strokes`, the way rallies.ts built it.
 */
type StoredRally = Omit<SplitStepRally, "serves">;

export function serializeRallies(rallies: readonly SplitStepRally[]): unknown {
  return rallies.map(({ serves: _serves, ...rally }) => rally);
}

export function reviveRallies(stored: unknown): SplitStepRally[] | null {
  if (!Array.isArray(stored)) return null;
  const out: SplitStepRally[] = [];
  for (const entry of stored as StoredRally[]) {
    if (
      !entry ||
      typeof entry !== "object" ||
      typeof entry.rallyId !== "number" ||
      !Array.isArray(entry.strokes)
    ) {
      return null;
    }
    out.push({
      ...entry,
      serves: entry.strokes.filter((stroke) => stroke.strokeType === "serve"),
    });
  }
  return out;
}

/** A stored transcript, or null when the column does not hold one. */
function reviveTranscript(stored: unknown): Transcript | null {
  if (!stored || typeof stored !== "object") return null;
  const candidate = stored as Transcript;
  if (candidate.ok !== true || !Array.isArray(candidate.points)) return null;
  return candidate;
}

/** Whether a stored row was built from the inputs `key` names. */
function sameKey(row: TranscriptCacheKey, key: TranscriptCacheKey): boolean {
  return (
    row.derivation_version === key.derivation_version &&
    row.results_object_key === key.results_object_key &&
    row.trajectories_object_key === key.trajectories_object_key &&
    row.fingerprint === key.fingerprint
  );
}

interface CacheRow extends TranscriptCacheKey {
  transcript: unknown;
  rallies: unknown;
}

/**
 * The row for `key.job_id` when every key part matches, else null. A read
 * that fails or a row that does not parse is a miss, logged.
 */
/** The job's stored row, whatever key it was built for. Throws on a failed read. */
async function fetchCacheRow(
  db: AdminClient,
  jobId: string,
): Promise<CacheRow | null> {
  const { data, error } = await db
    .from(TRANSCRIPT_CACHE_TABLE)
    .select(
      "job_id, derivation_version, results_object_key, trajectories_object_key, fingerprint, transcript, rallies",
    )
    .eq("job_id", jobId)
    .maybeSingle<CacheRow>();
  if (error) throw new Error(error.message);
  return data;
}

/** A stored row as a hit for `key`, or null when it was built for another. */
function hitFromRow(
  data: CacheRow | null,
  key: TranscriptCacheKey,
): CachedTranscript | null {
  if (!data) return null;
  if (!sameKey(data, key)) return null;
  const transcript = reviveTranscript(data.transcript);
  const rallies = reviveRallies(data.rallies);
  if (!transcript || !rallies) {
    console.warn(`${LOG} stored row does not parse, rebuilding`, {
      jobId: key.job_id,
    });
    return null;
  }
  return { transcript, rallies };
}

function readFailed(jobId: string, cause: unknown): null {
  console.warn(`${LOG} read failed, building without the cache`, {
    jobId,
    message: (cause as Error)?.message,
  });
  return null;
}

export async function readTranscriptCache(
  db: AdminClient,
  key: TranscriptCacheKey,
): Promise<CachedTranscript | null> {
  try {
    return hitFromRow(await fetchCacheRow(db, key.job_id), key);
  } catch (cause: unknown) {
    return readFailed(key.job_id, cause);
  }
}

export async function writeTranscriptCache(
  db: AdminClient,
  key: TranscriptCacheKey,
  built: CachedTranscript,
): Promise<void> {
  if (!built.transcript.ok) return;
  try {
    const { error } = await db.from(TRANSCRIPT_CACHE_TABLE).upsert(
      {
        ...key,
        transcript: built.transcript,
        rallies: serializeRallies(built.rallies),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "job_id" },
    );
    if (error) throw new Error(error.message);
  } catch (cause: unknown) {
    console.warn(`${LOG} write failed, the next load rebuilds`, {
      jobId: key.job_id,
      message: (cause as Error)?.message,
    });
  }
}

/**
 * The job's transcript and rallies: from the cache when its key matches,
 * otherwise built with `buildTranscriptForJob` and cached when the build
 * reconciled. Throws when the transcript could not be built or did not
 * reconcile, with the build's reason — the same contract `buildJobMarks` had
 * before the cache.
 */
export async function cachedTranscriptForJob(
  db: AdminClient,
  jobId: string,
): Promise<CachedTranscript> {
  // The stored row is found by the job alone, so it is read beside the job
  // and match (which only say whether it is still the right one), not after.
  const stored = fetchCacheRow(db, jobId).then(
    (row) => ({ row }),
    (cause: unknown) => ({ cause }),
  );
  const rows = await readJobAndMatch(db, jobId);
  if (!rows.ok) throw new Error(rows.failure.reason);
  const key = transcriptCacheKey(
    rows.job,
    rows.match,
    DERIVATION_VERSION,
    rows.correctedAdScoring,
  );

  const read = await stored;
  const hit =
    "cause" in read ? readFailed(jobId, read.cause) : hitFromRow(read.row, key);
  if (hit) return hit;

  const { transcript, rallies, reason, trajectoriesUnread } =
    await buildTranscriptForJob({
      supabase: db,
      jobId,
      rows: {
        job: rows.job,
        match: rows.match,
        correctedAdScoring: rows.correctedAdScoring,
      },
    });
  if (!transcript || !transcript.ok || !rallies) {
    throw new Error(reason ?? "transcript could not be built");
  }
  const built = { transcript, rallies };
  if (!trajectoriesUnread) await writeTranscriptCache(db, key, built);
  return built;
}

/** What a new session is seeded from (seed-session.ts). */
export type SeedSource =
  | {
      ok: true;
      transcript: Transcript;
      /** The vendor's results JSON, frozen stroke by stroke into the seed. */
      raw: unknown[];
      job: StoredJobRow;
      match: MatchRow;
      correctedAdScoring: boolean | null;
      /**
       * Settles once a transcript built here is cached, so opening the session
       * does not build it again. Never rejects.
       */
      cached: Promise<void>;
    }
  | { ok: false; reason: string };

/**
 * A job's transcript, from the cache when its key matches, with the results
 * file the seed also needs. A miss builds from that same download.
 */
export async function readSeedSource(
  db: AdminClient,
  jobId: string,
): Promise<SeedSource> {
  const rows = await readJobAndMatch(db, jobId);
  if (!rows.ok) return { ok: false, reason: rows.failure.reason };
  const { job, match, correctedAdScoring } = rows;
  const key = transcriptCacheKey(
    job,
    match,
    DERIVATION_VERSION,
    correctedAdScoring,
  );
  const [hit, file] = await Promise.all([
    readTranscriptCache(db, key),
    readResultsFile(db, job.results_object_key),
  ]);
  if (!file.ok) return file;
  if (!Array.isArray(file.raw)) {
    return { ok: false, reason: "job has no readable results file" };
  }
  const read = { raw: file.raw, job, match, correctedAdScoring };
  if (hit) {
    return {
      ok: true,
      transcript: hit.transcript,
      ...read,
      cached: Promise.resolve(),
    };
  }

  const { transcript, rallies, reason, trajectoriesUnread } =
    await buildTranscriptForJob({
      supabase: db,
      jobId,
      rows: { job, match, correctedAdScoring },
      raw: file.raw,
    });
  if (!transcript || !transcript.ok) {
    return { ok: false, reason: reason ?? "unknown reason" };
  }
  return {
    ok: true,
    transcript,
    ...read,
    cached:
      rallies && !trajectoriesUnread
        ? writeTranscriptCache(db, key, { transcript, rallies })
        : Promise.resolve(),
  };
}

/** Whether the job's row is current, without reading the transcript itself. */
async function isTranscriptCached(
  db: AdminClient,
  jobId: string,
): Promise<boolean> {
  const rows = await readJobAndMatch(db, jobId);
  // Nothing to build from, so nothing to prepare.
  if (!rows.ok) return true;
  const { data, error } = await db
    .from(TRANSCRIPT_CACHE_TABLE)
    .select(
      "job_id, derivation_version, results_object_key, trajectories_object_key, fingerprint",
    )
    .eq("job_id", jobId)
    .maybeSingle<TranscriptCacheKey>();
  if (error) throw new Error(error.message);
  return (
    data !== null &&
    sameKey(
      data,
      transcriptCacheKey(
        rows.job,
        rows.match,
        DERIVATION_VERSION,
        rows.correctedAdScoring,
      ),
    )
  );
}

/**
 * Build and cache the transcript of each job whose row is missing or out of
 * date, so a labeller's claim, and the page it opens, find it ready. Only the
 * cache is written: no session exists until someone claims, so a score
 * corrected meanwhile simply misses the key and is built again. One job at a
 * time; never throws, since a job left unprepared is built by its claim.
 */
export async function prepareTranscripts(
  db: AdminClient,
  jobIds: readonly string[],
): Promise<void> {
  for (const jobId of jobIds) {
    try {
      if (await isTranscriptCached(db, jobId)) continue;
      await cachedTranscriptForJob(db, jobId);
      console.log(`${LOG} prepared`, { jobId });
    } catch (cause: unknown) {
      console.warn(`${LOG} could not prepare, the claim will build it`, {
        jobId,
        message: (cause as Error)?.message,
      });
    }
  }
}

/**
 * `prepareTranscripts` once the response has gone out. Outside a request (a
 * script, a test) nothing is prepared.
 */
export function prepareTranscriptsAfterResponse(
  db: AdminClient,
  jobIds: readonly string[],
): void {
  if (jobIds.length === 0) return;
  try {
    after(() => prepareTranscripts(db, jobIds));
  } catch {
    // Not in a request: the claim builds what it needs.
  }
}
