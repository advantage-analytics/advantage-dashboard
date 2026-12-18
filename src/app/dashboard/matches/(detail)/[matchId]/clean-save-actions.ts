"use server";

import { randomUUID } from "node:crypto";

import { after } from "next/server";

import { getMatchPointsFromSupabase } from "@/lib/data/match-points-server";
import { loadVerificationPending } from "@/lib/data/match-verification-server";
import {
  countImported,
  readMatchStats,
  readPublished,
} from "@/lib/services/labels/apply-session";
import {
  isEmptyPlan,
  planCleanSave,
  undoCleanSave,
  writeCleanSave,
} from "@/lib/services/labels/clean-save";
import {
  unpackRows,
  type WirePoint,
} from "@/lib/services/labels/clean-save-wire";
import type { LabelStartScore } from "@/lib/services/labels/session";
import { requireAdmin } from "@/lib/services/programs/admin-guard";
import { reportedJobId } from "@/lib/services/splitstep/derivation-quality";
import { requestMatchInsights } from "@/lib/services/splitstep/request-insights";
import {
  HAND_LABELLED_FLAG,
  SELF_CLEANED_FLAG,
  SELF_EDITED_FLAG,
} from "@/lib/services/splitstep/derivation/flags";
import { createAdminClient } from "@/lib/supabase/admin";
import { sourceKeyOf } from "@/components/dashboard/matches/match-detail/film/clean/clean-store";
import { toLabelPoints } from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import { cleaningComplete } from "@/components/dashboard/matches/match-detail/film/clean/clean-flags";
import { parseMatchScore } from "@/lib/data/labels-server";
import { loadVendorCalls } from "./clean-compare-actions";

export type SaveCleanMatchResult =
  | {
      ok: true;
      /** Points whose facts changed, were added, or were removed. */
      changed: number;
      /** False when the points are in but the statistics could not be rebuilt. */
      statsRebuilt: boolean;
    }
  | { ok: false; error: string };

export interface SaveCleanMatchInput {
  matchId: string;
  /** The points the cleaning began from, in order (`CleanSession.source`). */
  sourceIds: string[];
  /** `sourceKeyOf` those points: a match that changed since is refused. */
  sourceKey: string;
  rows: WirePoint[];
  adScoring: boolean;
  startScore: LabelStartScore | null;
  /**
   * Nothing was left to check when this was saved (the room's own count).
   * Only then does the match read as "Cleaned"; a save with points still to
   * check is a cleaning in progress, and says nothing on the report.
   */
  complete?: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHANGED =
  "This match's points changed since you started cleaning. Reload the page and clean it again.";

/**
 * Clean match (admins only): save a cleaning and rebuild the statistics.
 * Only what the cleaning changed is written (`planCleanSave`); every other
 * point keeps its row. Never writes the score or Verified by Advantage, and
 * refuses a match Advantage verified or an analyst labelled.
 */
export async function saveCleanMatch(
  input: SaveCleanMatchInput,
): Promise<SaveCleanMatchResult> {
  const arrived = Date.now();
  const actor = await requireAdmin();
  if (!actor) return { ok: false, error: "Not allowed." };
  const { matchId } = input;
  if (
    !UUID.test(matchId) ||
    !Array.isArray(input.rows) ||
    !Array.isArray(input.sourceIds)
  ) {
    return { ok: false, error: "Nothing to save." };
  }
  const db = createAdminClient();
  const began = Date.now();

  try {
    // Everything the save reads, at once: each is its own round trip.
    const [
      { data: match, error },
      published,
      imported,
      loaded,
      jobId,
      stats,
      pending,
    ] = await Promise.all([
      db
        .from("matches")
        .select("verified, format, score")
        .eq("id", matchId)
        .maybeSingle<{
          verified: boolean | null;
          format: { best_of?: number } | null;
          score: unknown;
        }>(),
      readPublished(db, matchId),
      countImported(db, matchId),
      getMatchPointsFromSupabase(matchId, db, {
        includeBookmarks: false,
        includeLetReplayed: true,
      }),
      reportedJobId(db, matchId),
      readMatchStats(db, matchId),
      loadVerificationPending(db, [matchId]),
    ]);
    if (error || !match) return { ok: false, error: "Match not found." };
    if (match.verified) {
      return {
        ok: false,
        error: "Advantage verified this match, so it can't be changed here.",
      };
    }
    // An analyst's publish replaces every point: a cleaning made while the
    // match waits on one would be thrown away (`cleaningOffered`).
    if (pending.has(matchId)) {
      return {
        ok: false,
        error:
          "Advantage is reviewing this match, so it can't be changed here until that's done.",
      };
    }
    const read = Date.now();
    if (imported > 0) {
      return { ok: false, error: "This match's points were imported." };
    }
    if (
      published.points.some(
        (p) => Array.isArray(p.flags) && p.flags.includes(HAND_LABELLED_FLAG),
      )
    ) {
      return {
        ok: false,
        error:
          "An Advantage analyst labelled this match, so it can't be changed here.",
      };
    }
    if (!loaded) return { ok: false, error: "Could not read the match." };
    const byId = new Map(loaded.map((point) => [point.id, point]));
    const source = input.sourceIds.flatMap((id) => byId.get(id) ?? []);
    if (
      source.length !== input.sourceIds.length ||
      sourceKeyOf(source) !== input.sourceKey
    ) {
      return { ok: false, error: CHANGED };
    }

    const before = toLabelPoints(source);
    const cleaned = unpackRows(input.rows);
    // "Cleaned" is the server's to say: the browser's word that nothing is
    // left to check is only what makes it worth working out here.
    const complete =
      input.complete === true &&
      cleaningComplete({
        rows: cleaned,
        seeded: before,
        adScoring: input.adScoring === true,
        startScore: input.startScore ?? null,
        calls: await loadVendorCalls(matchId),
        matchScore: parseMatchScore(match.score ?? null),
      });

    const plan = planCleanSave({
      matchId,
      published,
      before,
      after: cleaned,
      adScoring: input.adScoring === true,
      bestOf: match.format?.best_of ?? 3,
      start: input.startScore ?? null,
      newId: randomUUID,
    });
    if (plan.problems.length > 0) return { ok: false, error: plan.problems[0] };
    if (isEmptyPlan(plan)) {
      // Nothing to write to the points (a question answered "It's right",
      // say), but the cleaning may have just been finished by it.
      if (complete) await recordCleaner(db, matchId, actor.id);
      return { ok: true, changed: 0, statsRebuilt: true };
    }
    const saved = await writeCleanSave({
      db,
      matchId,
      plan,
      published,
      beside: { jobId, matchStats: stats },
    });
    // Cleaned once nothing is left to check; a save that leaves some (or
    // unticks what an earlier one finished) takes the word back.
    if (saved.ok) {
      await recordCleaner(db, matchId, complete ? actor.id : null);
    }
    console.info("[clean:save]", {
      matchId,
      authMs: began - arrived,
      readMs: read - began,
      planAndWriteMs: Date.now() - read,
      ...(saved.ok ? saved.ms : {}),
    });
    // The summary quotes the statistics, so it is written again when they
    // moved, and after this has answered: it takes most of a minute.
    if (saved.ok && saved.summaryDue) {
      after(() => requestMatchInsights({ supabase: db, matchId }));
    }
    return saved.ok
      ? { ok: true, changed: saved.changed, statsRebuilt: saved.statsRebuilt }
      : saved;
  } catch (err) {
    console.error("[clean:save]", err);
    return { ok: false, error: "Could not save. Nothing was changed." };
  }
}

/**
 * Who finished cleaning the match, for "Cleaned by…" on its report: the
 * saver, and the name they have now. Best effort: the points are saved either way, and a
 * match with no name still reads "Cleaned".
 */
async function recordCleaner(
  db: ReturnType<typeof createAdminClient>,
  matchId: string,
  /** Null: the cleaning is not finished, so the match is not "Cleaned". */
  userId: string | null,
) {
  try {
    if (userId === null) {
      await db
        .from("matches")
        .update({ cleaned_by: null, cleaned_by_name: null, cleaned_at: null })
        .eq("id", matchId);
      return;
    }
    const { data: user } = await db
      .from("users")
      .select("first_name, last_name")
      .eq("id", userId)
      .maybeSingle<{ first_name: string | null; last_name: string | null }>();
    const name =
      [user?.first_name, user?.last_name]
        .map((part) => part?.trim())
        .filter(Boolean)
        .join(" ") || null;
    await db
      .from("matches")
      .update({
        cleaned_by: userId,
        cleaned_by_name: name,
        cleaned_at: new Date().toISOString(),
      })
      .eq("id", matchId);
  } catch (err) {
    console.error("[clean:save] cleaner not recorded", err);
  }
}

/** An undo that left no cleaned point: the match is nobody's cleaning now. */
async function forgetCleanerIfUncleaned(
  db: ReturnType<typeof createAdminClient>,
  matchId: string,
) {
  try {
    for (const flag of [SELF_CLEANED_FLAG, SELF_EDITED_FLAG]) {
      const { count } = await db
        .from("points")
        .select("id", { count: "exact", head: true })
        .eq("match_id", matchId)
        .contains("flags", JSON.stringify([flag]));
      if ((count ?? 0) > 0) return;
    }
    await db
      .from("matches")
      .update({ cleaned_by: null, cleaned_by_name: null, cleaned_at: null })
      .eq("id", matchId);
  } catch (err) {
    console.error("[clean:undo] cleaner not cleared", err);
  }
}

export type UndoCleanMatchResult = { ok: true } | { ok: false; error: string };

/**
 * Clean match (admins only): take back the last saved cleaning. The match
 * goes back to its backup from just before that save, in one transaction,
 * and the statistics are rebuilt. Refuses a match Advantage verified.
 */
export async function undoCleanMatch(
  matchId: string,
): Promise<UndoCleanMatchResult> {
  if (!(await requireAdmin())) return { ok: false, error: "Not allowed." };
  if (!UUID.test(matchId)) return { ok: false, error: "Nothing to undo." };
  const db = createAdminClient();
  const { data: match, error } = await db
    .from("matches")
    .select("verified")
    .eq("id", matchId)
    .maybeSingle<{ verified: boolean | null }>();
  if (error || !match) return { ok: false, error: "Match not found." };
  if (match.verified) {
    return {
      ok: false,
      error: "Advantage verified this match, so it can't be changed here.",
    };
  }
  try {
    const undone = await undoCleanSave({ db, matchId });
    if (!undone.ok) return undone;
    await forgetCleanerIfUncleaned(db, matchId);
    if (undone.summaryDue) {
      after(() => requestMatchInsights({ supabase: db, matchId }));
    }
    return { ok: true };
  } catch (err) {
    console.error("[clean:undo]", err);
    return { ok: false, error: "Could not undo. Nothing was changed." };
  }
}
