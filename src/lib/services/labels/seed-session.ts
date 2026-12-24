/**
 * Start (or reopen) a hand-labelling session for one Advantage Intelligence
 * job.
 *
 * The transcript is the one CURRENT derivation code builds from the job's
 * stored results file, taken from `label_transcript_cache` when it was built
 * from these same inputs (transcript-cache.ts). It is never read from
 * `points`/`shots`, which may have been written by an older version. The
 * session pins both the file (`results_object_key`) and the code
 * (`DERIVATION_VERSION`) it was seeded from, so a later comparison can be
 * reproduced exactly.
 *
 * Writes go to `label_sessions`, `label_points`, `label_shots` and that cache,
 * and nowhere else. `processing_jobs`, `matches` and the results bucket are only read.
 */

import type { AdminClient } from "@/lib/supabase/admin";
import { UUID_RE, isUuid } from "@/lib/admin/validation";
import { parseMatchScore, readBestOf } from "@/lib/data/labels-server";
import {
  DERIVATION_VERSION,
  type RawSplitStepStroke,
} from "@/lib/services/splitstep/derivation";
import {
  ADMIN_REQUIRED,
  defaultLabelWriteDependencies,
  requireAdminActor,
  type LabelWriteDependencies,
} from "./edit-session";
import { NO_SESSION } from "./label-actor";
import { buildLabelSeed } from "./seed";
import { applyProposedCut } from "./seed-proposal";
import { matchTiebreakSet } from "./set-scores";
import { readSeedSource } from "./transcript-cache";

const LOG = "[labels:seed]";

/** Rows per insert call; one match is ~100 points and ~550 shots. */
const INSERT_BATCH = 500;

export type SeedLabelSessionResult =
  { sessionId: string; existing: boolean } | { error: string };

/**
 * Seed a session for `jobId` as `labellerId`, or return the job's open one,
 * else its published one.
 *
 * Never throws. On any failure after the session row exists, the row is
 * deleted (points and shots cascade) so a half-seeded session is never left
 * for the console to open.
 */
export async function seedLabelSessionForJob(params: {
  supabase: AdminClient;
  jobId: string;
  labellerId: string;
}): Promise<SeedLabelSessionResult> {
  const { supabase, jobId, labellerId } = params;

  if (!UUID_RE.test(jobId)) return { error: "Invalid job id." };

  try {
    // Checked before the download: reopening is the common case, and it
    // should not cost a results-file fetch and a full re-derive.
    //
    // A job already published is opened, never seeded again. A fresh seed
    // beside it would hold the match's one open session, so Send back on the
    // published one is refused, and publishing the seed would replace the
    // labeller's work with the vendor's. Relabelling a published match is
    // the console's Reopen.
    const [open, published] = await Promise.all([
      findOpenSession(supabase, jobId),
      findPublishedSession(supabase, jobId),
    ]);
    if ("error" in open) return open;
    if (open.sessionId) return { sessionId: open.sessionId, existing: true };
    if ("error" in published) return published;
    if (published.sessionId) {
      return { sessionId: published.sessionId, existing: true };
    }

    const source = await readSeedSource(supabase, jobId);
    if (!source.ok) {
      return { error: `Transcript could not be built: ${source.reason}` };
    }
    const { transcript, raw, job, match, correctedAdScoring } = source;

    // The entered score and format travel with the transcript's own match
    // read: a deciding set entered as 1–0 seeds as a match tiebreak.
    const bestOf = readBestOf(match.format);
    const vendorCut = buildLabelSeed(transcript, raw as RawSplitStepStroke[], {
      score: match.score ?? null,
      bestOf,
    });
    // The games as the score-constrained segmenter cuts them, where it found
    // a fit (seed-proposal.ts): the labeller starts from those.
    const seed = applyProposedCut(
      vendorCut.points,
      transcript,
      matchTiebreakSet(parseMatchScore(match.score ?? null), bestOf),
    );

    const { data: session, error: sessionError } = await supabase
      .from("label_sessions")
      .insert({
        job_id: job.id,
        match_id: job.match_id,
        results_object_key: job.results_object_key,
        derivation_version: DERIVATION_VERSION,
        // Explicit: the column defaults to auth.uid(), which is null under
        // the service role this runs as.
        labeller: labellerId,
        status: "labelling",
        started_at: new Date().toISOString(),
        // A correction made on an earlier session of the match stands; without
        // one the column stays null, and the job's value stands in.
        ad_scoring: correctedAdScoring ?? null,
      })
      .select("id")
      .single<{ id: string }>();

    if (sessionError || !session) {
      // Lost a race with another seed of the same job: the partial unique
      // index allows one open session per job, so return that one.
      if (sessionError?.code === "23505") {
        const raced = await findOpenSession(supabase, jobId);
        if ("error" in raced) return raced;
        if (raced.sessionId) {
          return { sessionId: raced.sessionId, existing: true };
        }
      }
      return {
        error: `Could not create the session: ${sessionError?.message ?? "no row returned"}`,
      };
    }

    const [written] = await Promise.all([
      writeSeedRows(supabase, session.id, seed),
      source.cached,
    ]);
    if (written.error) {
      await supabase.from("label_sessions").delete().eq("id", session.id);
      return { error: written.error };
    }

    console.log(`${LOG} seeded`, {
      jobId,
      sessionId: session.id,
      points: seed.points.length,
      shots: written.shots,
    });
    return { sessionId: session.id, existing: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`${LOG} threw`, { jobId, message });
    return { error: `Seeding failed: ${message}` };
  }
}

/**
 * The session that holds the job: one still labelling, or one a labeller
 * has submitted and an admin has yet to publish or reopen. Both count, as
 * they do for `label_sessions_one_open_per_job` — a lookup on `labelling`
 * alone would miss a submitted session and seed into that index's refusal.
 */
const OPEN_STATUSES = ["labelling", "submitted"] as const;

async function findOpenSession(
  supabase: AdminClient,
  jobId: string,
): Promise<{ sessionId: string | null } | { error: string }> {
  const { data, error } = await supabase
    .from("label_sessions")
    .select("id")
    .eq("job_id", jobId)
    .in("status", OPEN_STATUSES)
    // Practice copies (practice-session.ts) hold the job too, many at once,
    // and are never the job's session.
    .neq("kind", "practice")
    .maybeSingle<{ id: string }>();
  if (error) {
    return { error: `Could not look up open sessions: ${error.message}` };
  }
  return { sessionId: data?.id ?? null };
}

/** The job's newest published (`complete`) analyst session, if any. */
async function findPublishedSession(
  supabase: AdminClient,
  jobId: string,
): Promise<{ sessionId: string | null } | { error: string }> {
  const { data, error } = await supabase
    .from("label_sessions")
    .select("id")
    .eq("job_id", jobId)
    .eq("status", "complete")
    .neq("kind", "practice")
    .order("completed_at", { ascending: false, nullsFirst: false })
    .limit(1)
    .maybeSingle<{ id: string }>();
  if (error) {
    return { error: `Could not look up published sessions: ${error.message}` };
  }
  return { sessionId: data?.id ?? null };
}

function chunks<T>(rows: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += INSERT_BATCH) {
    out.push(rows.slice(i, i + INSERT_BATCH));
  }
  return out;
}

/**
 * Points first, so every shot can carry its `label_point_id`. Shared with
 * practice copies (practice-session.ts), which seed from the same build.
 */
export async function writeSeedRows(
  supabase: AdminClient,
  sessionId: string,
  seed: ReturnType<typeof buildLabelSeed>,
): Promise<{ error: string | null; shots: number }> {
  const pointRows = seed.points.map(({ shots: _shots, ...point }) => ({
    ...point,
    session_id: sessionId,
  }));

  // Mapped back by point_index, not by position: the returned rows are not
  // promised to keep the order they were sent in.
  const idByIndex = new Map<number, string>();
  for (const batch of chunks(pointRows)) {
    const { data, error } = await supabase
      .from("label_points")
      .insert(batch)
      .select("id, point_index");
    if (error || !data) {
      return {
        error: `Could not write label points: ${error?.message ?? "no rows returned"}`,
        shots: 0,
      };
    }
    for (const row of data as Array<{ id: string; point_index: number }>) {
      idByIndex.set(row.point_index, row.id);
    }
  }

  const shotRows: Array<Record<string, unknown>> = [];
  for (const point of seed.points) {
    const pointId = idByIndex.get(point.point_index);
    if (!pointId) {
      return {
        error: `internal: label point ${point.point_index} lost its id during insert`,
        shots: 0,
      };
    }
    for (const shot of point.shots) {
      shotRows.push({
        ...shot,
        session_id: sessionId,
        label_point_id: pointId,
      });
    }
  }

  // Side by side: every batch is waited for, so none lands after a failure
  // has made the caller delete the session.
  const results = await Promise.all(
    chunks(shotRows).map((batch) => supabase.from("label_shots").insert(batch)),
  );
  const failed = results.find((result) => result.error);
  if (failed?.error) {
    return {
      error: `Could not write label shots: ${failed.error.message}`,
      shots: 0,
    };
  }

  return { error: null, shots: shotRows.length };
}

/**
 * The admin-only entry point behind the `/admin/labels` server action: there
 * is no session yet for a labeller to be assigned to (`NO_SESSION`), and only
 * an admin may open one. The admin's id becomes the labeller. Runs on the
 * service-role client because `buildTranscriptForJob` reads the job and its
 * results file through it.
 */
export async function seedLabelSession(
  jobId: unknown,
  deps: LabelWriteDependencies = defaultLabelWriteDependencies,
): Promise<SeedLabelSessionResult> {
  const actor = await requireAdminActor(deps, NO_SESSION);
  if (!actor) return { error: ADMIN_REQUIRED };
  if (!isUuid(jobId)) {
    return { error: "Invalid job id." };
  }
  return seedLabelSessionForJob({
    supabase: deps.createAdminClient(),
    jobId: jobId.toLowerCase(),
    labellerId: actor.id,
  });
}
