import { cleaningLeft } from "@/components/dashboard/matches/match-detail/film/clean/clean-flags";
import {
  countedAsAdScoring,
  toLabelPoints,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import { parseMatchScore } from "@/lib/data/labels-server";
import { getMatchPointsFromSupabase } from "@/lib/data/match-points-server";
import { readVendorCalls } from "@/lib/services/labels/vendor-calls";
import type { AdminClient } from "@/lib/supabase/admin";

/**
 * `matches.to_check`: how much of a match is left to check in the film room,
 * kept on the row so the report and the Matches list can say
 * "3 to check" without loading a match's points.
 *
 * Written by the server at the three moments the answer changes: an analysis
 * is published, a check is saved, a save is taken back. Every write here is
 * best effort and never throws: the number is a convenience beside the
 * points, and a match with none stored reads as it did before there was one.
 */
const LOG = "[labels:to-check]";

/** Store the count, or null for "not counted". Never throws. */
export async function storeToCheck(
  db: AdminClient,
  matchId: string,
  left: number | null,
): Promise<void> {
  try {
    const { error } = await db
      .from("matches")
      .update({ to_check: left })
      .eq("id", matchId);
    if (error)
      console.warn(`${LOG} not stored`, { matchId, error: error.message });
  } catch (error) {
    console.warn(`${LOG} threw`, {
      matchId,
      reason: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * Count what is left from the match's STORED points, as the room would on
 * opening it with nothing unsaved. Reads only. Null where there is no match
 * or no point to count from. Throws on a failed read.
 */
export async function countToCheck(
  db: AdminClient,
  matchId: string,
): Promise<{ found: boolean; left: number | null }> {
  const [{ data: match }, points, calls] = await Promise.all([
    db
      .from("matches")
      .select("score, format")
      .eq("id", matchId)
      .maybeSingle<{ score: unknown; format: unknown }>(),
    getMatchPointsFromSupabase(matchId, db, {
      includeBookmarks: false,
      includeLetReplayed: true,
    }),
    readVendorCalls(db, matchId),
  ]);
  if (!match) return { found: false, left: null };
  if (!points || points.length === 0) return { found: true, left: null };
  const rows = toLabelPoints(points);
  return {
    found: true,
    left: cleaningLeft({
      rows,
      seeded: rows,
      // The room's own reading: a match with none on record is read off its
      // points, or the two would count different games.
      adScoring: countedAsAdScoring(match.format, points),
      startScore: null,
      calls,
      matchScore: parseMatchScore(match.score ?? null),
      source: points,
    }),
  };
}

/**
 * `countToCheck`, kept on the match. A match with no points goes back to
 * "not counted": an older number would describe points that are gone. Never
 * throws.
 */
export async function recountToCheck(
  db: AdminClient,
  matchId: string,
): Promise<number | null> {
  try {
    const { found, left } = await countToCheck(db, matchId);
    if (found) await storeToCheck(db, matchId, left);
    return left;
  } catch (error) {
    console.warn(`${LOG} recount threw`, {
      matchId,
      reason: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/**
 * The count of a match that has none: one published before the site counted.
 * Kept only while the match still has none, so a check saved meanwhile keeps
 * its newer number. Never throws.
 */
export async function fillToCheck(
  db: AdminClient,
  matchId: string,
): Promise<number | null> {
  try {
    const { left } = await countToCheck(db, matchId);
    if (left === null) return null;
    const { error } = await db
      .from("matches")
      .update({ to_check: left })
      .eq("id", matchId)
      .is("to_check", null);
    if (error)
      console.warn(`${LOG} not stored`, { matchId, error: error.message });
    return left;
  } catch (error) {
    console.warn(`${LOG} fill threw`, {
      matchId,
      reason: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}
