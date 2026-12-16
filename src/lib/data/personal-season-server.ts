import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { getAuthUser } from "@/lib/supabase/auth-user-server";
import { lazyAdminClient } from "@/lib/supabase/admin";
import { supabaseBallPathsBody } from "@/lib/services/splitstep/ball-paths-access";
import { personalOpponentKey } from "@/lib/data/personal-opponents";
import { getMyPlayerIdsOrThrow } from "@/lib/data/player-identity-server";
import {
  countedSides,
  type DbPlayerMatchRow,
  type PlayerMatchSide,
} from "@/lib/data/player-profile-server";
import {
  loadPlayerSeason,
  loadPlayerSeasonCourts,
  requestPersonalCaching,
  type PlayerSeason,
  type PlayerSeasonCourts,
  type PlayerSeasonDeps,
} from "@/lib/data/player-season-server";
import type { SeasonPointsCaching } from "@/lib/data/season-points-cache";
import { viewerSide } from "@/lib/data/viewer-side";
import { isPracticeMatch } from "@/lib/matches/match-type";

/**
 * The viewer's own season, in their PERSONAL workspace: the season loaders
 * of the team player profile (`player-season-server.ts`) over a different
 * list of sides. This file only says WHICH matches and WHOSE seat; every
 * other read (job state, stats rows, points, lob files) and the whole fold
 * are `loadPlayerSeason` / `loadPlayerSeasonCourts`, unchanged — the same
 * split the opponent profile makes in `scouted-player-server.ts`.
 *
 * ── Which matches ───────────────────────────────────────────────────────────
 * One read on the viewer's own client: `created_by = me AND program_id IS
 * NULL`, the personal Matches list's and the personal Opponents page's
 * predicate (`loadPersonalOpponents`, `opponents-load.ts`). A match the
 * viewer uploaded into a team is that team's, and is not here.
 *
 * ── Whose seat ──────────────────────────────────────────────────────────────
 * `viewerSide()` per match, over `my_player_ids()` (guardrails §4): the
 * viewer is usually seat one of a personal match, but not always, and a seat
 * is never assumed or read from a name. A match where it answers null — a
 * personal scouting film, a row whose ids are somebody else's — is not the
 * viewer's and is left out of everything. `matches.player1_id` holds an auth
 * uid or a claimed profile's id here; nothing goes through a roster.
 *
 * ── What is counted ─────────────────────────────────────────────────────────
 * The sides list keeps practice sessions (the summary counts them); both
 * season loaders start from `countedSides()`, so a practice session is never
 * asked about — no job, stats, points or file read.
 *
 * ── The one service-role read ───────────────────────────────────────────────
 * As on the team profile: the ball-paths reader is handed to
 * `loadPlayerSeason`, which asks it only for matches in the sides it was
 * given — ids this viewer's RLS-scoped matches read returned.
 *
 * ── Failing closed ──────────────────────────────────────────────────────────
 * A failed matches read, or a failed `my_player_ids()`, throws: an empty
 * season looks exactly like a player who has recorded nothing.
 */

/** `DbPlayerMatchRow`'s columns — the select `readPlayerMatchSides` makes. */
const PERSONAL_SEASON_MATCH_COLUMNS =
  "id, player1_id, player2_id, player1_name, player2_name, score, date, tournament_name, event_entry_id, round, result, match_type, scouting, court_type, verified, verified_at, errors_judged_at, duration, source_provider, created_by, opponent_player_id, player_hand, opponent_hand";

/**
 * The viewer's personal matches, newest first, each with the seat they sat
 * in — practice sessions included, as `PlayerMatchSides.own` keeps them.
 * `myPlayerIds` is `my_player_ids()`'s answer, read once by the caller.
 *
 * Takes the client so a spec can hand in a fake and watch what is asked;
 * `getPersonalMatchSides` is the request-time wrapper.
 */
export async function readPersonalMatchSides(
  supabase: SupabaseClient,
  viewerId: string,
  myPlayerIds: readonly string[],
): Promise<PlayerMatchSide[]> {
  const { data, error } = await supabase
    .from("matches")
    .select(PERSONAL_SEASON_MATCH_COLUMNS)
    .eq("created_by", viewerId)
    .is("program_id", null)
    // NULLs last, or an undated row would head the list.
    .order("date", { ascending: false, nullsFirst: false });
  // A failed read is not "no matches".
  if (error) {
    throw new Error("Could not read the viewer's personal matches", {
      cause: error,
    });
  }
  return ((data ?? []) as unknown as DbPlayerMatchRow[]).flatMap(
    (match): PlayerMatchSide[] => {
      const side = viewerSide(match, myPlayerIds, viewerId, match.created_by);
      // Not theirs: dropped rather than guessed at.
      if (side === null) return [];
      return [{ match, isPlayer1: side === "player1" }];
    },
  );
}

/** The counts a personal page prints before (or without) the season. */
export interface PersonalSeasonSummary {
  /** The viewer's matches, practice and scouting left out (`countedSides`). */
  matchesPlayed: number;
  /** Their practice sessions — listed, and counted in nothing else. */
  practiceCount: number;
  /**
   * Distinct opponents across the counted matches, told apart as the
   * personal Opponents page does (`personalOpponentKey`), from the viewer's
   * own seat in each. A match naming no opponent counts nobody.
   */
  opponentsCount: number;
}

/** `sides` (`readPersonalMatchSides`) as its counts. Reads nothing. */
export function personalSeasonSummary(
  sides: readonly PlayerMatchSide[],
): PersonalSeasonSummary {
  const counted = countedSides(sides);
  const opponents = new Set<string>();
  for (const { match, isPlayer1 } of counted) {
    const key = personalOpponentKey({
      isUserPlayer1: isPlayer1,
      player1_name: match.player1_name,
      player2_name: match.player2_name,
      opponent_player_id: match.opponent_player_id,
    });
    if (key !== null) opponents.add(key);
  }
  return {
    matchesPlayed: counted.length,
    practiceCount: sides.filter(({ match }) =>
      isPracticeMatch(match.match_type),
    ).length,
    opponentsCount: opponents.size,
  };
}

/**
 * The Statistics season over `sides`: `loadPlayerSeason`'s, whole. One count
 * is restated: `opponentsCount` there is the team Opponents page's rule (a
 * seat-two match is a teammate's row, `seasonOpponentCount`), which has no
 * meaning in a personal workspace, so it is the summary's here — the season
 * and the summary cannot print two different numbers of opponents.
 */
export async function loadPersonalSeason(
  supabase: SupabaseClient,
  sides: readonly PlayerMatchSide[],
  deps: PlayerSeasonDeps,
  caching: SeasonPointsCaching | null = null,
): Promise<PlayerSeason> {
  const season = await loadPlayerSeason(supabase, sides, deps, caching);
  return {
    ...season,
    opponentsCount: personalSeasonSummary(sides).opponentsCount,
  };
}

/**
 * `readPersonalMatchSides` for the request, on the cookie client — `cache()`d
 * so the summary and whichever season loader the page calls share one
 * matches read. `null` when nobody is signed in.
 */
const getPersonalMatchSides = cache(
  async function getPersonalMatchSides(): Promise<{
    viewerId: string;
    sides: PlayerMatchSide[];
  } | null> {
    const user = await getAuthUser();
    if (!user) return null;
    const [supabase, myPlayerIds] = await Promise.all([
      createClient(),
      getMyPlayerIdsOrThrow(),
    ]);
    return {
      viewerId: user.id,
      sides: await readPersonalMatchSides(supabase, user.id, myPlayerIds),
    };
  },
);

/**
 * The viewer's counts, from the sides alone: it awaits the matches read and
 * nothing of the season, so a header can print before the points arrive.
 */
export const getPersonalSeasonSummary = cache(
  async function getPersonalSeasonSummary(): Promise<PersonalSeasonSummary | null> {
    const own = await getPersonalMatchSides();
    return own && personalSeasonSummary(own.sides);
  },
);

/**
 * The viewer's personal season, for the request. `null` when nobody is
 * signed in. The RLS-scoped matches read comes first; only then, with the
 * sides it returned, is the service-role file reader handed in.
 */
export const getPersonalSeason = cache(
  async function getPersonalSeason(): Promise<PlayerSeason | null> {
    const own = await getPersonalMatchSides();
    if (!own) return null;
    const [supabase, caching] = await Promise.all([
      createClient(),
      requestPersonalCaching(),
    ]);
    return loadPersonalSeason(
      supabase,
      own.sides,
      { loadBallPathsBody: supabaseBallPathsBody(lazyAdminClient()) },
      caching,
    );
  },
);

/**
 * The courts' season, for a request that renders the Visualizations tab
 * alone: no lob file, nothing folded. A request calls this or
 * `getPersonalSeason`, not both (`getPlayerSeasonCourts`).
 */
export const getPersonalSeasonCourts = cache(
  async function getPersonalSeasonCourts(): Promise<PlayerSeasonCourts | null> {
    const own = await getPersonalMatchSides();
    if (!own) return null;
    const [supabase, caching] = await Promise.all([
      createClient(),
      requestPersonalCaching(),
    ]);
    return loadPlayerSeasonCourts(supabase, own.sides, caching);
  },
);
