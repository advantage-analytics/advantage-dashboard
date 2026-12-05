/**
 * Row and job builders for the Team Home specs (T31).
 *
 * One `seasonMatch`, one `recentMatch`, one `jobsFor`. Each spec passes its
 * own names, ids and score as overrides (usually through one preset object
 * spread at the call), so a new column on the season `select()` is an edit
 * here and nowhere else in `tests/`.
 */
import type { DbRecentMatch, DbSeasonMatch } from "@/lib/data/team-home-server";
import type { AnalysisStatus, MatchAnalysis } from "@/lib/data/match-analysis";

export interface MatchRowOpts {
  id: string;
  date: string;
  /** The roster id on the row: ours. */
  ourId: string;
  ourName: string;
  /** Which column holds `ourId`. Default `player1`. */
  side?: "player1" | "player2";
  /** The other seat's name when it sits in player1 / in player2. */
  theirNames: readonly [string, string];
  /** The other seat's id when it sits in player1 / in player2. */
  theirIds?: readonly [string | null, string | null];
  score?: DbSeasonMatch["score"];
  provider?: string | null;
  tournamentName?: string | null;
  round?: string | null;
  matchType?: string | null;
}

/** One row of the season read. */
export function seasonMatch(opts: MatchRowOpts): DbSeasonMatch {
  const side = opts.side ?? "player1";
  const theirIds = opts.theirIds ?? ["stranger-1", "stranger-2"];
  return {
    id: opts.id,
    player1_name: side === "player1" ? opts.ourName : opts.theirNames[0],
    player2_name: side === "player2" ? opts.ourName : opts.theirNames[1],
    player1_id: side === "player1" ? opts.ourId : theirIds[0],
    player2_id: side === "player2" ? opts.ourId : theirIds[1],
    event_entry_id: null,
    score: opts.score ?? null,
    date: opts.date,
    source_provider: opts.provider ?? null,
  };
}

/** The list's row: a season row plus the three columns `matchContext` prints. */
export function recentMatch(opts: MatchRowOpts): DbRecentMatch {
  return {
    ...seasonMatch(opts),
    tournament_name: opts.tournamentName ?? null,
    round: opts.round ?? null,
    match_type: opts.matchType ?? null,
  };
}

/** A job on each named row: the only thing that outranks the fallbacks. */
export function jobsFor(
  entries: { id: string; status: AnalysisStatus; startedAt?: string }[],
): Map<string, MatchAnalysis> {
  return new Map(
    entries.map((entry) => [
      entry.id,
      {
        status: entry.status,
        providerId: "splitstep",
        ...(entry.startedAt !== undefined && { startedAt: entry.startedAt }),
      } as MatchAnalysis,
    ]),
  );
}
