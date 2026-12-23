/**
 * Which scoring a label session's scoreboard counts by: what the labeller
 * set on the session, else what the match's owner corrected it to once it was
 * analysed (`ownerCorrectedScoring`), else what its job was submitted with (the job wins
 * over the match, as it does for the derivation), else the match's own
 * `format.ad_scoring`, else ad scoring — the default of every format the
 * wizard offers, and the one a blank reading of a college match gets wrong
 * least often.
 *
 * The loader (`lib/data/labels-server.ts`) and the writers that plan from the
 * score (`game-shift-session.ts`) resolve it the same way, from here.
 *
 * How far a correction on a session travels (`readCorrectedAdScoring`):
 *   - a new session of the match starts from it (seed-session.ts);
 *   - the derivation counts it, so the console's marks and a rebuild of
 *     the match's rows count it (`buildTranscriptForJob`). The marks are held
 *     for the console's mount, so a flip reaches them on the next load;
 *   - a publish writes rows counted with it (apply-session.ts), and a rebuild
 *     leaves those rows alone unless forced (`persistTranscript`);
 *   - a retry of a failed analysis tells the vendor (`retryAdScoring`).
 *
 * Deliberately not written anywhere else. `processing_jobs.ad_scoring` stays
 * what the vendor was told, and `matches.format` belongs to the match's owner:
 * Edit match, and Check match once it was analysed.
 */

import type { AdminClient } from "@/lib/supabase/admin";

/** The one column of the session's job the console needs. */
export interface JobScoringRow {
  ad_scoring: boolean | null;
}

/** What the fallback reads of the session row. */
export interface SessionScoringRow {
  /** Null until the labeller sets it — then the job's value stands in. */
  ad_scoring: boolean | null;
  /** Null once the job row is gone (the key is ON DELETE SET NULL). */
  job_id: string | null;
}

/** `matches.format.ad_scoring` when it is a boolean; null otherwise. */
export function readFormatAdScoring(format: unknown): boolean | null {
  if (!format || typeof format !== "object") return null;
  const value = (format as Record<string, unknown>).ad_scoring;
  return typeof value === "boolean" ? value : null;
}

/**
 * A match's format with the scoring its owner says it was played with, once it
 * was analysed. `scoring_corrected` marks it a person's word, so
 * `ownerCorrectedScoring` counts it above what the job was submitted with.
 */
export function withCorrectedScoring(
  format: Record<string, unknown> | null,
  adScoring: boolean,
): Record<string, unknown> {
  return { ...format, ad_scoring: adScoring, scoring_corrected: true };
}

/** The owner's correction (`withCorrectedScoring`), or null with none. */
export function ownerCorrectedScoring(format: unknown): boolean | null {
  if (!format || typeof format !== "object") return null;
  return (format as Record<string, unknown>).scoring_corrected === true
    ? readFormatAdScoring(format)
    : null;
}

export function resolveLabelAdScoring(
  sessionAdScoring: boolean | null,
  jobAdScoring: boolean | null | undefined,
  matchFormat?: unknown,
): boolean {
  return (
    sessionAdScoring ??
    ownerCorrectedScoring(matchFormat) ??
    jobAdScoring ??
    readFormatAdScoring(matchFormat) ??
    true
  );
}

/**
 * The job's `ad_scoring`, read only when it is the fallback: a session that
 * has set its own never reads the job, and one whose job is gone has nothing
 * to fall back to. The caller decides what a read error means to it.
 */
export async function readJobAdScoring(
  db: AdminClient,
  session: SessionScoringRow,
): Promise<{ data: JobScoringRow | null; error: { message: string } | null }> {
  if (session.ad_scoring !== null || !session.job_id) {
    return { data: null, error: null };
  }
  return db
    .from("processing_jobs")
    .select("ad_scoring")
    .eq("id", session.job_id)
    .maybeSingle<JobScoringRow>();
}

/**
 * What a labeller last set this match's scoring to: the newest analyst session
 * with its own `ad_scoring`, or null when none has one. Its owner's own
 * correction (`ownerCorrectedScoring`) comes after it. A self review has no
 * writer for the column and is left out. The caller decides what a read error
 * means to it.
 */
export async function readCorrectedAdScoring(
  db: AdminClient,
  matchId: string,
): Promise<{ data: boolean | null; error: { message: string } | null }> {
  const { data, error } = await db
    .from("label_sessions")
    .select("ad_scoring")
    .eq("match_id", matchId)
    .eq("kind", "analyst")
    .not("ad_scoring", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ ad_scoring: boolean }>();
  if (error) return { data: null, error };
  return { data: data?.ad_scoring ?? null, error: null };
}
