"use server";

import { randomUUID } from "node:crypto";

import { after } from "next/server";

import { getMatchPointsFromSupabase } from "@/lib/data/match-points-server";
import { loadVerificationPending } from "@/lib/data/match-verification-server";
import {
  forgetCleaner,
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
import { requireMatchChecker } from "@/lib/services/labels/clean-guard";
import { reportedJobId } from "@/lib/services/splitstep/derivation-quality";
import { requestMatchInsights } from "@/lib/services/splitstep/request-insights";
import { HAND_LABELLED_FLAG } from "@/lib/services/splitstep/derivation/flags";
import { createAdminClient } from "@/lib/supabase/admin";
import { sourceKeyOf } from "@/components/dashboard/matches/match-detail/film/clean/clean-store";
import { toLabelPoints } from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import { cleaningLeft } from "@/components/dashboard/matches/match-detail/film/clean/clean-flags";
import { parseMatchScore } from "@/lib/data/labels-server";
import { readVendorCalls } from "@/lib/services/labels/vendor-calls";
import { recountToCheck, storeToCheck } from "@/lib/services/labels/to-check";

export type SaveCleanMatchResult =
  | {
      ok: true;
      /** Points whose facts changed, were added, or were removed. */
      changed: number;
      /** False when the points are in but the statistics could not be rebuilt. */
      statsRebuilt: boolean;
    }
  | {
      ok: false;
      error: string;
      /** The point the refusal is about, when it is about one. */
      pointId?: string;
    };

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
  "This match's points changed since you started checking. Reload the page and check it again.";

/**
 * Check match: save the owner's (or an admin's) fixes and rebuild the
 * statistics. Who may is `requireMatchChecker`.
 * Only what the cleaning changed is written (`planCleanSave`); every other
 * point keeps its row. Never writes the score or Verified by Advantage, and
 * refuses a match Advantage verified or an analyst labelled.
 */
/**
 * Whether the match's analysis is marked to be verified by a person
 * (`processing_jobs.verify`): a Player Verified upload, or a check its owner
 * paid for. The labellers' publish will replace every point, so nothing is
 * changed here from then on, even if the match has not reached their To do
 * yet (which is all `loadVerificationPending` can see).
 */
async function sentToBeVerified(
  db: ReturnType<typeof createAdminClient>,
  matchId: string,
): Promise<boolean> {
  const { data } = await db
    .from("processing_jobs")
    .select("verify")
    .eq("match_id", matchId)
    .eq("status", "completed")
    .order("completed_at", { ascending: false })
    .limit(1)
    .maybeSingle<{ verify: boolean | null }>();
  return data?.verify === true;
}

export async function saveCleanMatch(
  input: SaveCleanMatchInput,
): Promise<SaveCleanMatchResult> {
  const arrived = Date.now();
  const { matchId } = input;
  const actor =
    typeof matchId === "string" ? await requireMatchChecker(matchId) : null;
  if (!actor) return { ok: false, error: "Not allowed." };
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
    if (pending.has(matchId) || (await sentToBeVerified(db, matchId))) {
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
    const leftInput = {
      rows: cleaned,
      seeded: before,
      adScoring: input.adScoring === true,
      startScore: input.startScore ?? null,
      matchScore: parseMatchScore(match.score ?? null),
      source,
    };
    // The vendor's calls, read once before anything is written: they are
    // keyed by the stored shots' ids, which a save may replace. The caller
    // has passed the guard, so straight off the file.
    const calls = await readVendorCalls(db, matchId);
    const stillLeft = cleaningLeft({ ...leftInput, calls });
    const complete = input.complete === true && stillLeft === 0;
    // What is still to check after this save, kept on the match for the
    // report's flag and the Matches list. Written before the answer, beside
    // the cleaner: the browser re-reads the report the moment this returns,
    // and a count written later would still say what it said before.
    const record = () =>
      Promise.all([
        recordCleaner(db, matchId, complete ? actor.id : null),
        storeToCheck(db, matchId, stillLeft),
      ]);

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
    if (plan.problems.length > 0) {
      return {
        ok: false,
        error: plan.problems[0],
        // The point it is about, so the room can go to it.
        pointId: plan.problemPointIds[0],
      };
    }
    if (isEmptyPlan(plan)) {
      // Nothing to write to the points (a question answered "It's right",
      // say), but the cleaning may have just been finished by it.
      // One that leaves something to check takes the word back, like any
      // other save.
      await record();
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
    if (saved.ok) await record();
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
      await clearCleaner(db, matchId);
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
    const { error } = await db
      .from("matches")
      .update({
        cleaned_by: userId,
        cleaned_by_name: name,
        cleaned_at: new Date().toISOString(),
      })
      .eq("id", matchId);
    // The client answers a refusal, it does not throw one.
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error("[clean:save] cleaner not recorded", err);
  }
}

async function clearCleaner(
  db: ReturnType<typeof createAdminClient>,
  matchId: string,
) {
  const error = await forgetCleaner(db, matchId);
  if (error) throw new Error(error);
}

export type UndoCleanMatchResult = { ok: true } | { ok: false; error: string };

/**
 * Check match (`requireMatchChecker`): take back the last saved check. The match
 * goes back to its backup from just before that save, in one transaction,
 * and the statistics are rebuilt. Refuses a match Advantage verified.
 */
export async function undoCleanMatch(
  matchId: string,
): Promise<UndoCleanMatchResult> {
  if (typeof matchId !== "string" || !UUID.test(matchId)) {
    return { ok: false, error: "Nothing to undo." };
  }
  if (!(await requireMatchChecker(matchId))) {
    return { ok: false, error: "Not allowed." };
  }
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
  // The same lock the save holds: a person at Advantage is working from
  // these points, and putting an older copy back would pull them away.
  if (
    (await loadVerificationPending(db, [matchId])).has(matchId) ||
    (await sentToBeVerified(db, matchId))
  ) {
    return {
      ok: false,
      error:
        "Advantage is reviewing this match, so it can't be changed here until that's done.",
    };
  }
  try {
    const undone = await undoCleanSave({ db, matchId });
    if (!undone.ok) return undone;
    // The save taken back may be the one that finished the cleaning, so the
    // match is nobody's until a save finishes it again.
    await recordCleaner(db, matchId, null);
    // The points are an older copy again: count them afresh, before the
    // answer, so the report the browser re-reads says the new number.
    await recountToCheck(db, matchId);
    if (undone.summaryDue) {
      after(() => requestMatchInsights({ supabase: db, matchId }));
    }
    return { ok: true };
  } catch (err) {
    console.error("[clean:undo]", err);
    return { ok: false, error: "Could not undo. Nothing was changed." };
  }
}
