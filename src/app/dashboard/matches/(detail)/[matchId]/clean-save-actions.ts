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
  holdBackRows,
  isEmptyPlan,
  MATCH_CHANGED,
  newestCheckBackup,
  planCleanSave,
  readPointsVersion,
  undoCleanSave,
  writeCleanSave,
} from "@/lib/services/labels/clean-save";
import {
  unpackRows,
  type WirePoint,
} from "@/lib/services/labels/clean-save-wire";
import type {
  LabelPoint,
  LabelStartScore,
} from "@/lib/services/labels/session";
import { withCorrectedScoring } from "@/lib/services/labels/ad-scoring";
import { requireMatchChecker } from "@/lib/services/labels/clean-guard";
import { reportedJobId } from "@/lib/services/splitstep/derivation-quality";
import { summaryStateOf } from "@/lib/data/summary-state";
import {
  clearSummaryMark,
  markSummaryBehind,
  markSummaryWriting,
  readSummaryMark,
  rewriteSummary,
} from "@/lib/services/labels/check-summary";
import { HAND_LABELLED_FLAG } from "@/lib/services/splitstep/derivation/flags";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  sourceKeysOf,
  type SourceKeys,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-store";
import {
  countedAsAdScoring,
  toLabelPoints,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import { cleaningLeft } from "@/components/dashboard/matches/match-detail/film/clean/clean-flags";
import { parseMatchScore } from "@/lib/data/labels-server";
import { readVendorCalls } from "@/lib/services/labels/vendor-calls";
import { sentToBeVerified } from "@/lib/services/labels/scoring-change";
import { recountToCheck, storeToCheck } from "@/lib/services/labels/to-check";
import { UUID_RE } from "@/lib/admin/validation";

export type SaveCleanMatchResult =
  | {
      ok: true;
      /** Points whose facts changed, were added, or were removed. */
      changed: number;
      /** False when the points are in but the statistics could not be rebuilt. */
      statsRebuilt: boolean;
      /**
       * A check that saves as it goes: what its next save is made from.
       * Absent where the match could not be read back; it is saved, and the
       * check starts again from the page's own points.
       */
      next?: CheckSaved;
    }
  | {
      ok: false;
      error: string;
      /** The point the refusal is about, when it is about one. */
      pointId?: string;
      /**
       * `changed`: the match moved somewhere else. `refused`: it may not be
       * changed here, and asking again will not help. Absent: worth another try.
       */
      code?: "changed" | "refused";
    };

export interface CheckSaved {
  /** The stored points now, as `sourceIds` and `sourceKey` name them. */
  sourceIds: string[];
  keys: SourceKeys;
  /** The backup the check began with. */
  opened: string | null;
  /** Points left as they are stored: they are not finished. */
  held: { pointId: string; error: string }[];
}

export interface SaveCleanMatchInput {
  matchId: string;
  /** The points the cleaning began from, in order (`CleanSession.source`). */
  sourceIds: string[];
  /** `sourceKeysOf` those points, `exact`: a match that changed since is refused. */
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
  /**
   * The check saves as it goes (Check match), rather than once. A point that
   * is not finished stays out and the rest is saved; the summary is only
   * marked as behind, and written when a check with nothing left is left.
   */
  going?: {
    /** `CheckSaved.opened` from this check's last save; null on its first. */
    opened: string | null;
    /** The checker is leaving: write the summary if nothing is left. */
    leaving: boolean;
    /**
     * The rows of a save that got no answer. If they are what is stored, that
     * save landed, and the match has not changed anywhere else.
     */
    unanswered?: WirePoint[];
  };
}

const VERIFIED = "Advantage verified this match, so it can't be changed here.";
const REVIEWING =
  "Advantage is reviewing this match, so it can't be changed here until that's done.";

const refused = (error: string) =>
  ({ ok: false, error, code: "refused" }) as const;

/** Points that wait on one another: a few rounds find them all. */
const HOLD_ROUNDS = 4;

/**
 * Check match: save the owner's (or an admin's) fixes and rebuild the
 * statistics. Who may is `requireMatchChecker`.
 * Only what the cleaning changed is written (`planCleanSave`); every other
 * point keeps its row. Never writes the score or Verified by Advantage, and
 * refuses a match Advantage verified or an analyst labelled.
 */
export async function saveCleanMatch(
  input: SaveCleanMatchInput,
): Promise<SaveCleanMatchResult> {
  const arrived = Date.now();
  const { matchId } = input;
  if (
    typeof matchId !== "string" ||
    !UUID_RE.test(matchId) ||
    !Array.isArray(input.rows) ||
    !Array.isArray(input.sourceIds)
  ) {
    return { ok: false, error: "Nothing to save." };
  }
  const db = createAdminClient();

  try {
    // The version comes before every other read, so a change that lands during
    // them is caught by the write. Beside the guard, it costs no extra wait.
    const [actor, version] = await Promise.all([
      requireMatchChecker(matchId),
      readPointsVersion(db, matchId),
    ]);
    if (!actor) return refused("Not allowed.");
    const began = Date.now();

    // Everything the save reads, at once: each is its own round trip.
    const [
      { data: match, error },
      published,
      imported,
      loaded,
      jobId,
      stats,
      pending,
      sent,
      calls,
    ] = await Promise.all([
      db
        .from("matches")
        .select("verified, format, score")
        .eq("id", matchId)
        .maybeSingle<{
          verified: boolean | null;
          format: ({ best_of?: number } & Record<string, unknown>) | null;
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
      sentToBeVerified(db, matchId),
      // The vendor's calls, read before anything is written: they are keyed
      // by the stored shots' ids, which a save may replace. The caller has
      // passed the guard, so straight off the file.
      readVendorCalls(db, matchId),
    ]);
    if (error || !match) return { ok: false, error: "Match not found." };
    if (match.verified) return refused(VERIFIED);
    // An analyst's publish replaces every point: a cleaning made while the
    // match waits on one would be thrown away (`cleaningOffered`).
    if (pending.has(matchId) || sent) {
      return refused(REVIEWING);
    }
    const read = Date.now();
    if (imported > 0) {
      return refused("This match's points were imported.");
    }
    if (
      published.points.some(
        (p) => Array.isArray(p.flags) && p.flags.includes(HAND_LABELLED_FLAG),
      )
    ) {
      return refused(
        "An Advantage analyst labelled this match, so it can't be changed here.",
      );
    }
    if (!loaded) return { ok: false, error: "Could not read the match." };
    const byId = new Map(loaded.map((point) => [point.id, point]));
    let source = input.sourceIds.flatMap((id) => byId.get(id) ?? []);
    let { sourceIds, going } = input;
    // Ad or no-ad, as the points were counted and as they are now. The room
    // reads the first the same way (`useCleanSession`), so a difference is
    // the checker's own change.
    let adBefore = countedAsAdScoring(match.format, source);
    const bestOf = match.format?.best_of ?? 3;
    const start = input.startScore ?? null;
    const moved =
      source.length !== sourceIds.length ||
      sourceKeysOf(source, adBefore).exact !== input.sourceKey;
    if (moved) {
      const sent = going?.unanswered && unpackRows(going.unanswered);
      const known = new Set([...sourceIds, ...(sent ?? []).map((p) => p.id)]);
      const stored = loaded.filter((point) => known.has(point.id));
      const storedAd = countedAsAdScoring(match.format, stored);
      // The same rows saved over themselves write nothing.
      const landed =
        sent !== undefined &&
        isEmptyPlan(
          planCleanSave({
            matchId,
            published,
            before: toLabelPoints(stored),
            after: sent,
            adScoring: storedAd,
            bestOf,
            start,
            newId: (id) => id,
          }),
        );
      if (!landed || !going) {
        return { ok: false, error: MATCH_CHANGED, code: "changed" };
      }
      source = stored;
      sourceIds = stored.map((point) => point.id);
      adBefore = storedAd;
      going = {
        ...going,
        opened: going.opened ?? (await newestCheckBackup(db, matchId)),
      };
    }
    const before = toLabelPoints(source);
    const adScoring = input.adScoring === true;
    const format =
      adScoring === adBefore
        ? undefined
        : withCorrectedScoring(match.format, adScoring);
    const edited = unpackRows(input.rows);
    const planOf = (after: LabelPoint[]) =>
      planCleanSave({
        matchId,
        published,
        before,
        after,
        adScoring,
        adScoringBefore: adBefore,
        bestOf,
        start,
        // The browser's own, so the check can go on with the points it has.
        newId: (id) => (UUID_RE.test(id) ? id : randomUUID()),
      });
    let cleaned = edited;
    let plan = planOf(cleaned);
    // One unfinished point does not keep the rest from being saved.
    const held = new Map<string, string>();
    for (let i = 0; going && plan.problems.length > 0; i += 1) {
      if (i === HOLD_ROUNDS) break;
      plan.problemPointIds.forEach((id, k) => held.set(id, plan.problems[k]));
      cleaned = holdBackRows(before, edited, [...held.keys()]).rows;
      plan = planOf(cleaned);
    }
    // "Cleaned" is the server's to say: the browser's word that nothing is
    // left to check is only what makes it worth working out here.
    const leftInput = {
      rows: cleaned,
      seeded: before,
      adScoring,
      startScore: input.startScore ?? null,
      matchScore: parseMatchScore(match.score ?? null),
      source,
    };
    const stillLeft = cleaningLeft({ ...leftInput, calls });
    const complete =
      input.complete === true && stillLeft === 0 && held.size === 0;
    // What is still to check after this save, kept on the match for the
    // report and the Matches list. Written before the answer, beside
    // the cleaner: the browser re-reads the report the moment this returns,
    // and a count written later would still say what it said before.
    const record = () =>
      Promise.all([
        recordCleaner(db, matchId, complete ? actor.id : null),
        storeToCheck(db, matchId, stillLeft),
      ]);

    if (plan.problems.length > 0) {
      return {
        ok: false,
        error: plan.problems[0],
        // The point it is about, so the room can go to it.
        pointId: plan.problemPointIds[0],
        // The same rows would be turned down again.
        code: "refused",
      };
    }
    // Asked for before the answer, so the report that is read again on the way
    // out already says a new one is coming.
    const writeSummary = async () => {
      await markSummaryWriting(db, matchId);
      after(() => rewriteSummary(db, matchId));
    };
    const finishSummary = async (moved: boolean) => {
      if (!going) {
        if (moved) await writeSummary();
        return;
      }
      if (moved) await markSummaryBehind(db, matchId);
      if (!going.leaving || !complete) return;
      if (moved || (await readSummaryMark(db, matchId))) await writeSummary();
    };
    const notFinished = [...held].map(([pointId, error]) => ({
      pointId,
      error,
    }));
    if (isEmptyPlan(plan) && !format) {
      // Nothing to write to the points (a question answered "It's right",
      // say), but the cleaning may have just been finished by it.
      // One that leaves something to check takes the word back, like any
      // other save.
      await Promise.all([record(), finishSummary(false)]);
      return {
        ok: true,
        changed: 0,
        statsRebuilt: true,
        ...(going && {
          next: {
            sourceIds,
            keys: sourceKeysOf(source, adBefore),
            opened: going.opened,
            held: notFinished,
          },
        }),
      };
    }
    const saved = await writeCleanSave({
      db,
      matchId,
      plan,
      published,
      beside: { jobId, matchStats: stats },
      read: { version, format: match.format },
      format,
      opened: going?.opened,
    });
    // Cleaned once nothing is left to check; a save that leaves some (or
    // unticks what an earlier one finished) takes the word back.
    const written = Date.now();
    const next =
      saved.ok && going
        ? readNext({
            db,
            matchId,
            format: format ?? match.format,
            known: [...sourceIds, ...cleaned.map((p) => p.id)],
          }).catch((err: unknown) => {
            // Saved all the same: the browser starts again from the page.
            console.error("[clean:save] not read back", err);
            return null;
          })
        : null;
    if (saved.ok) {
      await Promise.all([record(), finishSummary(saved.summaryDue), next]);
    }
    console.info("[clean:save]", {
      matchId,
      authMs: began - arrived,
      readMs: read - began,
      planAndWriteMs: written - read,
      afterMs: Date.now() - written,
      ...(saved.ok ? saved.ms : {}),
    });
    if (!saved.ok) {
      return {
        ...saved,
        ...(saved.error === MATCH_CHANGED && { code: "changed" as const }),
      };
    }
    const now = await next;
    return {
      ok: true,
      changed: saved.changed,
      statsRebuilt: saved.statsRebuilt,
      ...(now && {
        next: { ...now, opened: saved.backupKey, held: notFinished },
      }),
    };
  } catch (err) {
    console.error("[clean:save]", err);
    return { ok: false, error: "Could not save. Nothing was changed." };
  }
}

/** The points as this save left them, for the check's next save to stand on. */
async function readNext({
  db,
  matchId,
  format,
  known,
}: {
  db: ReturnType<typeof createAdminClient>;
  matchId: string;
  format: unknown;
  /** The points the check began from and the ones it made. */
  known: readonly string[];
}): Promise<Pick<CheckSaved, "sourceIds" | "keys">> {
  const points = await getMatchPointsFromSupabase(matchId, db, {
    includeBookmarks: false,
    includeLetReplayed: true,
  });
  if (!points) throw new Error("Could not read the match back.");
  const ids = new Set(known);
  const source = points.filter((point) => ids.has(point.id));
  return {
    sourceIds: source.map((point) => point.id),
    keys: sourceKeysOf(source, countedAsAdScoring(format, source)),
  };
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
      const failed = await forgetCleaner(db, matchId);
      if (failed) throw new Error(failed);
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

export type UndoCleanMatchResult = { ok: true } | { ok: false; error: string };

/**
 * Check match (`requireMatchChecker`): take back the last saved check. The match
 * goes back to its backup from just before that save, in one transaction,
 * and the statistics are rebuilt. Refuses a match Advantage verified.
 */
export async function undoCleanMatch(
  matchId: string,
): Promise<UndoCleanMatchResult> {
  if (typeof matchId !== "string" || !UUID_RE.test(matchId)) {
    return { ok: false, error: "Nothing to undo." };
  }
  if (!(await requireMatchChecker(matchId))) {
    return { ok: false, error: "Not allowed." };
  }
  const db = createAdminClient();
  const [{ data: match, error }, pending, sent] = await Promise.all([
    db
      .from("matches")
      .select("verified")
      .eq("id", matchId)
      .maybeSingle<{ verified: boolean | null }>(),
    loadVerificationPending(db, [matchId]),
    sentToBeVerified(db, matchId),
  ]);
  if (error || !match) return { ok: false, error: "Match not found." };
  if (match.verified) return { ok: false, error: VERIFIED };
  // The same lock the save holds: a person at Advantage is working from
  // these points, and putting an older copy back would pull them away.
  if (pending.has(matchId) || sent) return { ok: false, error: REVIEWING };
  try {
    const undone = await undoCleanSave({ db, matchId });
    if (!undone.ok) return undone;
    // The save taken back may be the one that finished the cleaning, so the
    // match is nobody's until a save finishes it again.
    await recordCleaner(db, matchId, null);
    // The points are an older copy again: count them afresh, before the
    // answer, so the report the browser re-reads says the new number.
    await recountToCheck(db, matchId);
    // A summary marked as behind by this check was never written again, so it
    // is of the statistics the undo has just put back. One marked by an
    // earlier check still is. One with no mark was written from the fixes.
    const mark = await readSummaryMark(db, matchId);
    if (mark) {
      if (mark.at >= undone.since) await clearSummaryMark(db, matchId);
    } else if (undone.summaryDue) {
      await markSummaryWriting(db, matchId);
      after(() => rewriteSummary(db, matchId));
    }
    return { ok: true };
  } catch (err) {
    console.error("[clean:undo]", err);
    return { ok: false, error: "Could not undo. Nothing was changed." };
  }
}

export type UpdateMatchSummaryResult =
  { ok: true } | { ok: false; error: string };

/**
 * The report's Update summary: a new one from the fixes so far, for a check
 * left with points still to check (`requireMatchChecker`). Answers once it is
 * written. A summary that already has every fix is not written again.
 */
export async function updateMatchSummary(
  matchId: string,
): Promise<UpdateMatchSummaryResult> {
  const failed = { ok: false, error: "Couldn't write a new summary." } as const;
  if (typeof matchId !== "string" || !UUID_RE.test(matchId)) return failed;
  if (!(await requireMatchChecker(matchId))) {
    return { ok: false, error: "Not allowed." };
  }
  const db = createAdminClient();
  if (!(await readSummaryMark(db, matchId))) return { ok: true };
  await markSummaryWriting(db, matchId);
  const { ok } = await rewriteSummary(db, matchId);
  return ok ? { ok: true } : failed;
}

/** Whether a summary asked for is still being written (`summaryStateOf`). */
export async function readSummaryWriting(matchId: string): Promise<boolean> {
  if (typeof matchId !== "string" || !UUID_RE.test(matchId)) return false;
  if (!(await requireMatchChecker(matchId))) return false;
  const mark = await readSummaryMark(createAdminClient(), matchId);
  return summaryStateOf({ outdated: mark }) === "writing";
}
