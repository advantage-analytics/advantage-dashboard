import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import {
  enrichMatches,
  withRosterProfiles,
  withViewerSide,
} from "@/lib/data/matches-page-server";
import {
  loadVerificationPending,
  withVerificationPending,
} from "@/lib/data/match-verification-server";
import {
  type DbMatch,
  type DisplayMatch,
  transformDbMatch,
} from "@/lib/data/matches-list-types";
import { isAnalysisReady, isInFlight } from "@/lib/data/match-analysis";
import { countsTowardRecord, isScoutingMatch } from "@/lib/matches/match-type";
import { signMatchThumbnails } from "@/lib/data/match-thumbnails-server";

/**
 * How many of the newest matches both Homes read. The page draws six rows and
 * counts "analyzing" and the last five results off the same rows, or off the
 * newest 40 without scouting film when film takes part of a full window — the
 * Matches page stays the place that reads them all.
 */
const FEED_WINDOW = 40;
/** The Latest matches table is a glance, not a list: the Matches page pages. */
export const HOME_LATEST_ROWS = 6;
export interface HomeFeed {
  /** The newest matches, exactly as the Matches table draws them. */
  latest: DisplayMatch[];
  /** Matches still on their way to a report (`isInFlight`). */
  analyzing: number;
  /** Matches with a finished report, inside the window. */
  analyzed: number;
  /** Wins and losses over the five newest decided matches that count toward the record. */
  lastFive: { wins: number; losses: number; played: number };
  matchCount: number;
  /**
   * The same page read for one player: set on a team workspace whose viewer
   * has a roster row of their own, null otherwise. Team Home draws it for a
   * member whose role is player; staff who also play still get the program's
   * page.
   */
  player: PlayerFeed | null;
}

/** How many of a player's own matches their Team Home lists. */
export const PLAYER_OWN_ROWS = 5;
/** How many teammates' matches sit under them. */
export const PLAYER_TEAM_ROWS = 3;

export interface PlayerFeed {
  /**
   * The viewer's own matches, newest first: five while there is a team list
   * beneath them, six (the page's usual list) when there is none.
   */
  own: DisplayMatch[];
  /**
   * Teammates' newest matches, never the viewer's own. Empty when there are
   * none the viewer may see — row-level security has already decided that.
   */
  team: DisplayMatch[];
  /** The title's figures, counted over the viewer's matches alone. */
  summary: Pick<HomeFeed, "analyzing" | "analyzed" | "lastFive" | "matchCount">;
}

type FeedRow = DbMatch & {
  player2_id: string | null;
  created_by: string | null;
  video_thumbnail_key: string | null;
};

/**
 * What both Homes show about matches, in one read.
 *
 * It goes through the Matches page's own pipeline (`transformDbMatch`,
 * `enrichMatches`, the side turn, verification) rather than a second one, so
 * a row here and the same row on Matches can never disagree about a name, a
 * result mark or an analysis status — the misattribution
 * `docs/ui-revamp-guardrails.md` exists to prevent.
 */
export const getHomeFeed = cache(
  async function getHomeFeed(): Promise<HomeFeed> {
    const workspace = await getWorkspaceContext();
    if (!workspace) throw new Error("No workspace for the home feed");
    const { active, viewer } = workspace;
    const isTeam = active.kind === "team";
    const supabase = await createClient();

    const COLUMNS =
      "id, created_by, player1_id, player1_name, player2_name, tournament_name, round, date, score, result, match_type, scouting, court_type, verified, verified_at, duration, source_provider, player2_id, video_thumbnail_key";
    const newest = () =>
      supabase
        .from("matches")
        .select(COLUMNS)
        .order("date", { ascending: false })
        .limit(FEED_WINDOW);

    // Stored rows to the rows the lists draw: the Matches page's pipeline.
    const display = async (rows: FeedRow[]): Promise<DisplayMatch[]> => {
      const scored = rows.filter(
        (row) => transformDbMatch(row, viewer.id) !== null,
      );
      const enriched = enrichMatches(
        supabase,
        scored,
        viewer,
        isTeam ? active : null,
      );
      return withVerificationPending(
        isTeam
          ? withRosterProfiles(supabase, active.id, enriched, scored)
          : withViewerSide(scored, viewer.id, enriched),
        loadVerificationPending(
          supabase,
          scored.map((row) => row.id),
        ),
      );
    };

    const scoped = () =>
      isTeam
        ? newest().eq("program_id", active.id)
        : newest().eq("created_by", viewer.id).is("program_id", null);
    const { data, error } = await scoped();
    if (error)
      throw new Error("Could not load the home feed", { cause: error });

    const rows = (data ?? []) as FeedRow[];
    const matches = await display(rows);

    // The title counts no film. When film fills part of a full window, the
    // matches it pushed out are read on their own.
    let counted = matches;
    if (rows.length === FEED_WINDOW && rows.some(isScoutingMatch)) {
      const { data: ownRows, error: ownRowsError } = await scoped().eq(
        "scouting",
        false,
      );
      if (ownRowsError)
        throw new Error("Could not load the home feed", {
          cause: ownRowsError,
        });
      counted = await display((ownRows ?? []) as FeedRow[]);
    }

    // Each row's still, signed here so the list renders a plain image and
    // never opens a video. Only for rows this read returned through the
    // viewer's own client, and only for the handful a list actually draws.
    const thumbnailKeys = new Map(
      rows.map((row) => [row.id, row.video_thumbnail_key]),
    );
    const withStills = (list: DisplayMatch[]): DisplayMatch[] => {
      const urls = signMatchThumbnails(
        list.map((match) => ({
          id: match.id,
          video_thumbnail_key: thumbnailKeys.get(match.id) ?? null,
        })),
      );
      return list.map((match) => ({
        ...match,
        thumbnailUrl: urls[match.id] ?? null,
      }));
    };

    // A team row seats the program's player as player one (`withRosterProfiles`),
    // under either of the two ids a match may carry for them.
    const myPlayerId = isTeam ? active.myPlayerId : null;
    const isMine = (match: DisplayMatch) =>
      match.player1.id === viewer.id ||
      (myPlayerId != null && match.player1.id === myPlayerId);
    // The viewer's own matches are in the program's window unless the window
    // is full — then theirs may all be older than it, and filtering it would
    // tell a player with a season behind them that they have no matches. Read
    // theirs on their own in that case: either seat, either of their ids.
    let own = matches;
    if (myPlayerId && rows.length === FEED_WINDOW) {
      const ids = [...new Set([viewer.id, myPlayerId])].join(",");
      const { data: ownData, error: ownError } = await newest()
        .eq("program_id", active.id)
        .or(`player1_id.in.(${ids}),player2_id.in.(${ids})`);
      if (ownError)
        throw new Error("Could not load your matches", { cause: ownError });
      const ownRows = (ownData ?? []) as FeedRow[];
      for (const row of ownRows) {
        thumbnailKeys.set(row.id, row.video_thumbnail_key);
      }
      own = await display(ownRows);
    }
    const mine = myPlayerId ? own.filter(isMine) : [];
    const others = myPlayerId
      ? matches.filter((match) => !isMine(match)).slice(0, PLAYER_TEAM_ROWS)
      : [];

    return {
      ...summarize(counted),
      latest: withStills(matches.slice(0, HOME_LATEST_ROWS)),
      player: myPlayerId
        ? {
            own: withStills(
              mine.slice(
                0,
                others.length > 0 ? PLAYER_OWN_ROWS : HOME_LATEST_ROWS,
              ),
            ),
            team: withStills(others),
            summary: summarize(mine),
          }
        : null,
    };
  },
);

/**
 * The title's figures over a list of matches, newest first. `lastFive` reads
 * only matches that count toward the record (`countsTowardRecord`): no
 * practice session, no scouting match. Exported for
 * `tests/scouting-excluded.spec.ts`.
 *
 * Scouting film is in none of the four, as Team Home's season figures leave
 * it out (`teamSeasonCounts`): "3 matches analyzed" is a count of the team's
 * own matches, here and on the pilot card that prints the same number. A
 * team whose only matches are film therefore reads `matchCount` 0 — the
 * title's first-match line, which is true — while `latest` still lists the
 * film, so the list never draws its empty band over rows that can be opened.
 */
export function summarize(
  matches: DisplayMatch[],
): Pick<HomeFeed, "analyzing" | "analyzed" | "lastFive" | "matchCount"> {
  // A level score is neither a win nor a loss, so it is not in the record.
  const decided = matches
    .filter(
      (match) =>
        countsTowardRecord({
          match_type: match.matchType,
          scouting: match.scouting,
        }) && !match.level,
    )
    .slice(0, 5);
  const wins = decided.filter((m) => m.score.winner === "player1").length;
  const own = matches.filter((match) => !isScoutingMatch(match));
  return {
    analyzing: own.filter(
      (match) => match.analysis && isInFlight(match.analysis.status),
    ).length,
    analyzed: own.filter(
      (match) => match.analysis && isAnalysisReady(match.analysis.status),
    ).length,
    lastFive: { wins, losses: decided.length - wins, played: decided.length },
    matchCount: own.length,
  };
}
