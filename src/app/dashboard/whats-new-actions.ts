"use server";

import {
  analysisFor,
  loadMatchAnalysis,
} from "@/lib/data/match-analysis-server";
import { matchPageKind } from "@/lib/data/match-analysis";
import { compareMatchDays } from "@/lib/data/match-day";
import { loadVerificationPending } from "@/lib/data/match-verification-server";
import { getMatchVideo } from "@/lib/data/match-video-server";
import { isFeature, showMeHref } from "@/lib/onboarding/whats-new";
import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import { isProgramStaff } from "@/lib/workspace/types";

/** Recent matches looked at, and how many of them are asked for a video. */
const RECENT = 20;
const VIDEOS_TRIED = 4;

/**
 * The match a What's new "Show me" opens: the viewer's most recent one that
 * has what the tour points at. A team's owner, coaches and staff get one of
 * the active team's matches; everyone else one they filed themselves.
 *
 * Runs on the cookie client, so row security decides what can be found.
 * `null` when no match fits, or on any failure: the panel then says so.
 */
export async function findShowMeMatch(
  feature: unknown,
): Promise<string | null> {
  // A server action's argument is whatever the network sent.
  if (!isFeature(feature)) return null;
  try {
    const context = await getWorkspaceContext();
    if (!context) return null;
    const { active, viewer } = context;
    const staff = isProgramStaff(active);
    if (feature === "player-views" && !staff) return null;
    // A player in a team workspace may not write playlists there.
    if (feature === "playlists" && !staff && active.kind !== "personal") {
      return null;
    }
    const ofTeam = staff && feature !== "check-match";

    const supabase = await createClient();
    const recent = supabase
      .from("matches")
      .select("id, date, source_provider, to_check, verified")
      .not("scouting", "is", true)
      .order("date", { ascending: false })
      .limit(RECENT);
    const { data, error } = await (ofTeam
      ? recent.eq("program_id", active.id)
      : recent.is("program_id", null).eq("created_by", viewer.id));
    if (error || !data?.length) return null;

    const ids = data.map((row) => row.id as string);
    const [jobs, waiting] = await Promise.all([
      loadMatchAnalysis(supabase, ids),
      feature === "check-match"
        ? loadVerificationPending(supabase, ids)
        : Promise.resolve(new Set<string>()),
    ]);
    const fits = data
      .filter((row) => {
        // Only a match we analysed has points of a video to show.
        if (!jobs.has(row.id)) return false;
        const analysis = analysisFor(jobs, {
          id: row.id,
          sourceProvider: row.source_provider ?? undefined,
        });
        if (matchPageKind(analysis) !== "report") return false;
        return (
          feature !== "check-match" || (!row.verified && !waiting.has(row.id))
        );
      })
      .sort((a, b) => {
        // Check match is best shown where something is left to check.
        if (feature === "check-match") {
          const left = Number(b.to_check > 0) - Number(a.to_check > 0);
          if (left !== 0) return left;
        }
        return compareMatchDays(b.date, a.date);
      });

    for (const row of fits.slice(0, VIDEOS_TRIED)) {
      if (await getMatchVideo(row.id)) return showMeHref(row.id, feature);
    }
    return null;
  } catch (cause) {
    console.error("[whats-new] could not find a match to show", cause);
    return null;
  }
}
