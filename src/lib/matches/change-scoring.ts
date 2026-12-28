"use server";

import { revalidatePath } from "next/cache";

import {
  saveCleanMatch,
  type SaveCleanMatchInput,
} from "@/app/dashboard/matches/(detail)/[matchId]/clean-save-actions";
import {
  countedAsAdScoring,
  toLabelPoints,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import { recountRows } from "@/components/dashboard/matches/match-detail/film/clean/clean-scoring";
import { sourceKeysOf } from "@/components/dashboard/matches/match-detail/film/clean/clean-store";
import { parseMatchScore } from "@/lib/data/labels-server";
import { getMatchPointsFromSupabase } from "@/lib/data/match-points-server";
import { UUID_RE } from "@/lib/admin/validation";
import { requireMatchChecker } from "@/lib/services/labels/clean-guard";
import { packRows } from "@/lib/services/labels/clean-save-wire";
import { createAdminClient } from "@/lib/supabase/admin";

export type ChangeScoringResult =
  { ok: true; statsRebuilt: boolean } | { ok: false; error: string };

/**
 * Edit match: ad or no-ad, on a match already analysed. The same change Check
 * match makes (`setAdScoring`), saved the way it saves: the points counted
 * again, a leftover point moved on where that adds up, the statistics
 * rebuilt, and Undo last check able to take it back. Every refusal is
 * `saveCleanMatch`'s. Never writes the entered score.
 */
export async function changeMatchScoring(input: {
  matchId: string;
  adScoring: boolean;
}): Promise<ChangeScoringResult> {
  const { matchId, adScoring } = input;
  if (
    typeof matchId !== "string" ||
    !UUID_RE.test(matchId) ||
    typeof adScoring !== "boolean" ||
    !(await requireMatchChecker(matchId))
  ) {
    return { ok: false, error: "Not allowed." };
  }
  try {
    const db = createAdminClient();
    const [{ data: match, error }, source] = await Promise.all([
      db
        .from("matches")
        .select("score, format, cleaned_at")
        .eq("id", matchId)
        .maybeSingle<{
          score: unknown;
          format: unknown;
          cleaned_at: string | null;
        }>(),
      getMatchPointsFromSupabase(matchId, db, {
        includeBookmarks: false,
        includeLetReplayed: true,
      }),
    ]);
    if (error || !match || !source || source.length === 0) {
      return { ok: false, error: "Could not read the match." };
    }
    const rows = recountRows(
      toLabelPoints(source),
      adScoring,
      parseMatchScore(match.score ?? null),
      null,
    );
    const saved = await saveCleanMatch(
      JSON.stringify({
        matchId,
        sourceIds: source.map((point) => point.id),
        sourceKey: sourceKeysOf(
          source,
          countedAsAdScoring(match.format, source),
        ).exact,
        rows: packRows(rows),
        adScoring,
        statesScoring: true,
        startScore: null,
        // A checked match stays checked if it still adds up; one nobody has
        // finished checking is not finished by this.
        complete: match.cleaned_at !== null,
      } satisfies SaveCleanMatchInput),
    );
    if (!saved.ok) return { ok: false, error: saved.error };
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/matches");
    revalidatePath(`/dashboard/matches/${matchId}`);
    return { ok: true, statsRebuilt: saved.statsRebuilt };
  } catch (error) {
    console.error("[matches:scoring]", error);
    return { ok: false, error: "Could not change the scoring." };
  }
}
