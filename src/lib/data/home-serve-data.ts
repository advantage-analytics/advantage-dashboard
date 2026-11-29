import type { SupabaseClient } from "@supabase/supabase-js";
import { pickServeShot } from "@/lib/data/serve-return-shots";
import {
  fetchServeShotsForMatches,
  type ServeShotRow,
} from "@/lib/data/serve-shots-by-match";
import {
  pointToServeDot,
  type ServeDot,
  type ServePointInput,
} from "@/lib/data/serve-zones";
import { countsTowardRecord } from "@/lib/matches/match-type";

export interface HomeServeData {
  dots: ServeDot[];
  matchCount: number;
}

/** How many of the newest competitive matches the Home preview plots. */
export const HOME_SERVE_MATCHES = 4;

/** The rows the preview needs: an id, and the type that says "practice". */
export interface HomeServeMatch {
  id: string;
  match_type?: string | null;
  scouting?: boolean | null;
}

/**
 * The personal Home's serve-placement dots, over the newest
 * `HOME_SERVE_MATCHES` matches.
 *
 * Practice is never season data (product decision, no opt-in), so a practice
 * row is skipped BEFORE the window is cut: the preview covers the newest four
 * competitive matches, not four rows of which some were practice. Pass the
 * whole newest-first list as `initialMatches` — the window is cut here.
 */
export async function loadHomeServes(
  supabase: SupabaseClient,
  userId: string,
  initialMatches?: readonly HomeServeMatch[],
): Promise<HomeServeData> {
  const { data: rows, error: matchError } = initialMatches
    ? { data: initialMatches, error: null }
    : await supabase
        .from("matches")
        .select("id, match_type, scouting")
        .eq("created_by", userId)
        // AND no program. `/dashboard` is the personal home — same predicate as
        // the matches list (`matches/page.tsx`), for the same reason:
        // `matches.program_id` is nullable precisely so "no program" is the
        // personal workspace.
        .is("program_id", null)
        .order("date", { ascending: false })
        // Room for practice rows ahead of the four competitive ones.
        .limit(50);

  if (matchError) throw new Error(matchError.message);
  const matches = ((rows ?? []) as readonly HomeServeMatch[])
    .filter((m) => countsTowardRecord(m))
    .slice(0, HOME_SERVE_MATCHES);
  if (matches.length === 0) return { dots: [], matchCount: 0 };
  const matchIds = matches.map((m) => m.id);

  // Serve rows only: `pointToServeDot` reads just the played serve
  // (`firstShot*`) and a `ServeDot` carries no return, so the rally rows were
  // dead weight. Read from points down and paged fail-closed — see
  // `fetchServeShotsForMatches`. `pickServeShot` still guards a point with no
  // serve row downstream.
  let shotsError: string | null = null;
  const shots = await fetchServeShotsForMatches(supabase, matchIds, (msg) => {
    shotsError = msg;
  });
  if (!shots) throw new Error(shotsError ?? "Failed to fetch serves");

  // Group serve rows by point so the played serve (second if there was one)
  // can be picked by role — see serve-return-shots.ts.
  const shotsByPoint = new Map<string, ServeShotRow[]>();
  for (const s of shots) {
    if (!s.points) continue;
    const list = shotsByPoint.get(s.point_id);
    if (list) list.push(s);
    else shotsByPoint.set(s.point_id, [s]);
  }

  const nextDots: ServeDot[] = [];
  for (const pointShots of shotsByPoint.values()) {
    const pt = pointShots[0].points;
    if (!pt) continue;
    const serve = pickServeShot(pointShots);
    // firstShot* = played serve — the only shot `pointToServeDot` reads.
    // Mirrors the match-detail serve-zone mapping.
    const point: ServePointInput = {
      id: pt.id,
      serverIsPlayer1: pt.server_is_player1,
      firstShotLandingX: serve?.landing_x ?? null,
      firstShotLandingY: serve?.landing_y ?? null,
      firstShotContactY: serve?.contact_y ?? null,
      firstShotZone: serve?.zone ?? null,
      firstShotSpin: serve?.spin_type ?? null,
      firstShotType: serve?.shot_type ?? null,
      firstShotResult: serve?.result ?? null,
      resultType: pt.result_type,
      wonByPlayer1: pt.won_by_player1 ?? false,
      setNumber: pt.set_number ?? undefined,
      pointScore: pt.point_score,
      gameScore: pt.game_score,
    };
    // Only player-1 (the viewer's) serves feed the aggregate — an
    // opponent's placement would answer a different question.
    if (!point.serverIsPlayer1) continue;
    const dot = pointToServeDot(point);
    // First serves only. `pickServeShot` returns the serve that was
    // *played* — the second when there was one — so without this the
    // bars mixed both while the claim above them said "First serves".
    if (dot && dot.isFirstServe) nextDots.push(dot);
  }

  return { dots: nextDots, matchCount: matches.length };
}
