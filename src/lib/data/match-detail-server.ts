import { cache } from "react";
import { getAuthUser } from "@/lib/supabase/auth-user-server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { analysedWindowSeconds } from "@/lib/data/match-video-choice";
import {
  getMatchKpiHistory,
  getMatchStatisticsFromSupabase,
  type MatchKpiHistory,
} from "@/lib/data/match-stats-server";
import { getMyPlayerIds, isMe } from "@/lib/data/player-identity-server";
import { playerSeat, youSeat } from "@/lib/data/viewer-side";
import { getMatchPointsFromSupabase } from "@/lib/data/match-points-server";
import { withoutLetPoints } from "@/lib/data/let-points";
import { formatMatchDayLong } from "@/lib/data/match-day";
import { matchContextCaption, scoreWinner } from "@/lib/data/match-utils";
import { formatMatchDuration } from "@/lib/format/duration";
import type { Match, SetScore } from "@/lib/data/types";
import {
  leftToCheck,
  showsVerificationPending,
  verificationFor,
} from "@/lib/data/match-verification";
import { loadVerificationPending } from "@/lib/data/match-verification-server";
import { loadMatchAnalysis } from "@/lib/data/match-analysis-server";
import { errorSplitJudged } from "@/lib/data/error-split";
import {
  ownerCorrectedScoring,
  readFormatAdScoring,
} from "@/lib/services/labels/ad-scoring";
import { seatCrestUrls, type MatchCrestEmbeds } from "@/lib/data/match-crests";
import { PROGRAM_CRESTS_BUCKET } from "@/lib/data/teams-server";
import { isPracticeMatch, isScoutingMatch } from "@/lib/matches/match-type";
import { rowHandsBySeat } from "@/components/dashboard/matches/player-hands";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import {
  ALL_OPEN,
  FOLLOW_THE_TEAM,
  insightAccessForViewer,
  playersSeeInsightsRefusal,
  teamShows,
  type InsightAccess,
  type MatchPlayerOverrides,
} from "@/lib/workspace/players-see-insights";
import { matchKeptFromViewer } from "@/lib/workspace/players-match-access";
import type { ProgramRole } from "@/lib/workspace/types";
import { one } from "@/lib/data/embed";
import { SELF_CLEANED_FLAG } from "@/lib/services/splitstep/derivation/flags";

/** The match's own program as the report embeds it: its crest and its policy. */
type ProgramEmbed = {
  crest_path: string | null;
  /** `programs.players_see_insights` (`insightAccessForViewer`). */
  players_see_insights?: boolean | null;
};

/** The match's own `match_player_settings` row, as the viewer read embeds it. */
type PlayerSettingsEmbed = {
  players_see_statistics: boolean | null;
  players_see_visualizations: boolean | null;
  /** `held_from_players`: the match is kept to coaches and staff. */
  held_from_players?: boolean | null;
};

export interface DbMatch extends MatchCrestEmbeds {
  /** An object, or the array an untyped client may hand back (`match-crests.ts`). */
  program?: ProgramEmbed | ProgramEmbed[] | null;
  /**
   * The viewer read only (`VIEWER_MATCH_DETAIL_COLUMNS`): this match's
   * override of the team setting, or null/empty for a match with no row.
   */
  player_settings?: PlayerSettingsEmbed | PlayerSettingsEmbed[] | null;
  /**
   * The viewer read only: who last saved a cleaning of the match, and the
   * name they had then (20261218234747). Never in the share read.
   */
  cleaned_by?: string | null;
  cleaned_by_name?: string | null;
  /** When a cleaning that left nothing to check was saved; null otherwise. */
  cleaned_at?: string | null;
  /** Points and games left to check (`matches.to_check`); null until counted. */
  to_check?: number | null;
  id: string;
  program_id: string | null;
  created_by: string | null;
  player1_id: string | null;
  player2_id: string | null;
  player1_name: string;
  player2_name: string;
  tournament_name: string | null;
  round: string | null;
  date: string;
  score: {
    player1: number[];
    player2: number[];
    player1_tiebreaks?: (number | null)[];
    player2_tiebreaks?: (number | null)[];
    /** Set when the games don't decide it — a retirement or default. */
    winner?: "player1" | "player2";
  } | null;
  result: string | null;
  match_type: string | null;
  /**
   * `matches.scouting`: film of two players who are both somebody else's
   * (`isScoutingMatch`). Neither seat is "ours".
   */
  scouting: boolean;
  /**
   * The opponent's `program_players` id, when the upload named one — a
   * rival's on their own program, or a teammate's on this one
   * (`opponentIsTeammate`). Never a seat: see `program-side.ts`.
   */
  opponent_player_id?: string | null;
  court_type: string | null;
  event_entry_id: string | null;
  verified: boolean | null;
  verified_at: string | null;
  /** When Advantage judged this match's errors forced/unforced (`errorSplitJudged`). */
  errors_judged_at: string | null;
  /**
   * `matches.format` (jsonb). Its `ad_scoring` says how games are scored;
   * optional, as not every reader of this transform selects it.
   */
  format?: unknown;
  duration: number | null;
  source_provider: string | null;
  player_hand: string | null;
  player_backhand: string | null;
  opponent_hand: string | null;
  opponent_backhand: string | null;
  key_moments: Array<{ moment: string; description: string }> | null;
  insights: {
    player1?: {
      summary?: string;
      /** The summary written about the player (`insight-voice.ts`). */
      observer_summary?: string;
      strengths?: Array<{ name: string; value: number; description: string }>;
      weaknesses?: Array<{ name: string; value: number; description: string }>;
    };
    player2?: {
      summary?: string;
      observer_summary?: string;
      strengths?: Array<{ name: string; value: number; description: string }>;
      weaknesses?: Array<{ name: string; value: number; description: string }>;
    };
  } | null;
}

function buildSets(row: DbMatch): SetScore[] {
  const scores1 = row.score?.player1 ?? [];
  const scores2 = row.score?.player2 ?? [];
  const tiebreaks1 = row.score?.player1_tiebreaks ?? [];
  const tiebreaks2 = row.score?.player2_tiebreaks ?? [];

  return scores1.map((player1Score, i) => {
    const t1 = tiebreaks1[i] ?? null;
    const t2 = tiebreaks2[i] ?? null;
    return {
      player1: player1Score,
      player2: scores2[i] ?? 0,
      player1Tiebreak: t1,
      player2Tiebreak: t2,
    };
  });
}

export type PlayerProfile = { hand: string | null; backhand: string | null };

/**
 * Which seat on the row is "you", and the id sitting in it.
 *
 * Decided here and nowhere else on this page. `transformDbMatchToMatch`
 * orients everything the viewer sees from its `isUserPlayer1`, and the KPI
 * history is drawn for its `playerId`; both ask this function so the average
 * under a number cannot belong to a different person than the number does.
 * That is the failure guardrails §4 describes — nothing on screen looks wrong,
 * the baseline is simply someone else's — and two spellings of one test, kept
 * in step by hand, is how it starts.
 *
 * The seat is tested against every id that names the viewer, never
 * `=== userId`: a match recorded against a roster profile before the athlete
 * claimed it carries the PROFILE's id, and a login-only comparison read all of
 * those as somebody else's.
 *
 * The rule itself is `youSeat` (`viewer-side.ts`): the viewer's seat, else the
 * seat of a player on the match's program roster, else seat two. The roster
 * step is what keeps a coach's view of an athlete's match the right way up —
 * without it the page oriented from seat two and drew the opponent on top,
 * with the team's crest beside their name.
 *
 * A scouting match has no "you": `youSeat` pins it to seat one, `playerSeat`
 * seats nobody, so `viewerIsYou` is false for every reader, the creator
 * included, and `insight-voice.ts` gives them the observer voice. `playerId`
 * is null there, so no KPI history is drawn under a scouted player's numbers.
 */
function resolveYouSide(
  row: Pick<DbMatch, "player1_id" | "player2_id" | "scouting">,
  myPlayerIds: readonly string[],
  rosterIds: readonly string[],
  /** A seat pinned by the caller (`LoadMatchDetailOptions.youSeat`). */
  pinnedSeat?: "player1" | "player2",
): { isUserPlayer1: boolean; playerId: string | null; viewerIsYou: boolean } {
  const seat = pinnedSeat ?? youSeat(row, myPlayerIds, rosterIds);
  const isUserPlayer1 = seat === "player1";
  return {
    isUserPlayer1,
    // Only an id of the viewer's own, sitting in that seat, makes "you" the
    // viewer. The roster step and the seat-two fallback turn the report to a
    // player the viewer is reading ABOUT, and a pinned seat has no viewer.
    // On a scouting match nobody is: `playerSeat` answers null for it.
    viewerIsYou: !pinnedSeat && playerSeat(row, myPlayerIds) === seat,
    playerId: isScoutingMatch(row)
      ? null
      : isUserPlayer1
        ? row.player1_id
        : row.player2_id,
  };
}

/**
 * Which of the row's two seat ids are players on the match's own program
 * roster. Empty for a personal match, without a round trip.
 *
 * Exported for `match-share-server.ts`, which calls this against the
 * service-role client rather than the cookie one — same query, same shape,
 * an anonymous visitor's client just cannot run it.
 */
export async function resolveRosterSeatIds(
  supabase: SupabaseClient,
  row: Pick<DbMatch, "program_id" | "player1_id" | "player2_id">,
): Promise<string[]> {
  const seatIds = [row.player1_id, row.player2_id].filter(
    (id): id is string => id != null,
  );
  if (!row.program_id || seatIds.length === 0) return [];
  const { data } = await supabase
    .from("program_players")
    .select("id")
    .eq("program_id", row.program_id)
    .in("id", seatIds);
  return (data ?? []).map((player) => player.id as string);
}

/**
 * Whether the opponent the report draws — the seat that is NOT "you" — is a
 * teammate: a player on the match's own program roster.
 *
 * Read off the roster, never off `opponent_player_id` alone: that column holds
 * a rival's `program_players` id too (their own program's), and it is null for
 * a teammate the wizard seated without one. So the answer is the opponent's
 * seat id on this roster, or `opponent_player_id` on this roster
 * (`opponentPlayerOnRoster`, asked by `resolveOpponentPlayerOnRoster` when the
 * id is not already a seat). A personal match has no roster and no teammate.
 *
 * `isUserPlayer1` is `resolveYouSide`'s answer — the report's one orientation
 * (`youSeat`). On a teammate practice opened by the teammate in seat two, the
 * opponent is seat one, the program's own subject, and still a teammate.
 */
export function opponentIsTeammate(
  row: Pick<
    DbMatch,
    "program_id" | "player1_id" | "player2_id" | "opponent_player_id"
  >,
  isUserPlayer1: boolean,
  rosterIds: readonly string[],
  opponentPlayerOnRoster = false,
): boolean {
  if (!row.program_id) return false;
  const opponentSeatId = isUserPlayer1 ? row.player2_id : row.player1_id;
  if (opponentSeatId && rosterIds.includes(opponentSeatId)) return true;
  if (row.opponent_player_id && rosterIds.includes(row.opponent_player_id)) {
    return true;
  }
  return opponentPlayerOnRoster;
}

/**
 * Whether `opponent_player_id` names a player on the match's own program,
 * for the one case the seat roster read cannot answer: an id that is not
 * also a seat. Resolves to false without a round trip otherwise.
 */
export async function resolveOpponentPlayerOnRoster(
  supabase: SupabaseClient,
  row: Pick<
    DbMatch,
    "program_id" | "player1_id" | "player2_id" | "opponent_player_id"
  >,
): Promise<boolean> {
  const id = row.opponent_player_id;
  if (!row.program_id || !id) return false;
  if (id === row.player1_id || id === row.player2_id) return false;
  const { data } = await supabase
    .from("program_players")
    .select("id")
    .eq("program_id", row.program_id)
    .eq("id", id)
    .maybeSingle();
  return data != null;
}

export function transformDbMatchToMatch(
  row: DbMatch,
  /**
   * Every id that names the viewer as a player — their login, plus any roster
   * profile they have claimed. One id is not enough: a match a coach recorded
   * for this athlete before they had an account carries the PROFILE's id.
   */
  playerIds: readonly string[],
  profiles: Map<string, PlayerProfile>,
  /** The row's seat ids that are on its program's roster (`youSeat`). */
  rosterIds: readonly string[],
  /**
   * A seat to call "you" regardless of viewer and roster. Only the sample-match
   * build script sets it (`scripts/build-sample-match.ts`), which has no viewer
   * to orient from; every request-time caller leaves it unset.
   */
  pinnedSeat?: "player1" | "player2",
): Match {
  const sets = buildSets(row);
  // The shared rule (a stored winner, then sets). A level score has always
  // read as player2 here.
  const winner = scoreWinner(row.score) ?? "player2";
  const verification = verificationFor(row);
  const finalScore = sets.map((s) => `${s.player1}-${s.player2}`).join(", ");
  const { isUserPlayer1, viewerIsYou } = resolveYouSide(
    row,
    playerIds,
    rosterIds,
    pinnedSeat,
  );
  const userWon = isUserPlayer1 ? winner === "player1" : winner === "player2";

  const p1Profile = row.player1_id ? profiles.get(row.player1_id) : undefined;
  const p2Profile = row.player2_id ? profiles.get(row.player2_id) : undefined;

  // Match-row hand/backhand columns are captured at upload time and represent
  // what was true for THIS match; they win over the seat's own profile.
  // They belong to SEATS, never to the viewer (guardrails §4): the wizard
  // writes `player_*` for seat one and `opponent_*` for seat two
  // (`buildMatchData`), so the same row gives every reader the same hands,
  // whichever seat the report is turned to. Do not swap on `isUserPlayer1`.
  // The legacy exception: a row with no `player1_id` and a `player2_id`
  // seats the account holder second, and its `player_*` columns are theirs,
  // so seat two's. `rowHandsBySeat` (`playerColumnsSeat`) owns that rule,
  // shared with the season loader and the label console's `enteredHandsFor`.
  const seatHands = rowHandsBySeat(row);
  const p1Hand = seatHands.player1.hand ?? undefined;
  const p1Backhand = seatHands.player1.backhand ?? undefined;
  const p2Hand = seatHands.player2.hand ?? undefined;
  const p2Backhand = seatHands.player2.backhand ?? undefined;

  return {
    id: row.id,
    tournamentName: row.tournament_name,
    date: formatMatchDayLong(row.date),
    matchType: row.match_type ?? "Match",
    isPractice: isPracticeMatch(row.match_type),
    isScouting: isScoutingMatch(row),
    courtType: row.court_type ?? undefined,
    verification,
    // Set by `loadMatchDetail` from `match_label_states`; false for every
    // other reader of this transform (the share link, the sample build).
    verificationPending: false,
    sourceProvider: row.source_provider ?? undefined,
    errorSplitJudged: errorSplitJudged({
      sourceProvider: row.source_provider,
      verified: verification != null,
      errorsJudgedAt: row.errors_judged_at,
    }),
    adScoring: readFormatAdScoring(row.format),
    scoringCorrected: ownerCorrectedScoring(row.format) !== null,
    // A finished cleaning: every reader, a share link included, may know
    // that much. Who cleaned it is the signed-in loader's to add.
    cleanedBy: row.cleaned_at ? { you: false, name: null } : null,
    round: row.round ?? undefined,
    matchContext: matchContextCaption(row.result),
    duration: formatMatchDuration(row.duration),
    durationSec: row.duration != null ? Math.round(row.duration / 1000) : null,
    player1: {
      name: row.player1_name,
      school: "",
      hand: p1Hand ?? p1Profile?.hand ?? undefined,
      backhand: p1Backhand ?? p1Profile?.backhand ?? undefined,
    },
    player2: {
      name: row.player2_name,
      school: "",
      hand: p2Hand ?? p2Profile?.hand ?? undefined,
      backhand: p2Backhand ?? p2Profile?.backhand ?? undefined,
    },
    score: { sets, winner, finalScore },
    won: userWon,
    isUserPlayer1,
    viewerIsYou,
  };
}

/**
 * Puts each seat's team crest on the match. The bucket is public and the URL
 * is a function of the key, so this builds it on the client already in hand.
 * Exported for `match-share-server.ts`, which reads through the service role.
 */
export function setSeatCrests(
  match: Match,
  row: MatchCrestEmbeds,
  supabase: SupabaseClient,
): void {
  const crests = seatCrestUrls(
    row,
    (path) =>
      supabase.storage.from(PROGRAM_CRESTS_BUCKET).getPublicUrl(path).data
        .publicUrl,
  );
  match.player1.crestUrl = crests.player1;
  match.player2.crestUrl = crests.player2;
}

const FILLER_KEY_MOMENTS = [
  {
    moment: "Early Break",
    description:
      "Broke serve in the opening game with an aggressive return winner down the line, setting the tone for the first set.",
  },
  {
    moment: "Momentum Shift",
    description:
      "After dropping serve at 4-3, you responded immediately with a break back, demonstrating strong mental resilience under pressure.",
  },
  {
    moment: "Clutch Serving",
    description:
      "Saved three break points at 5-4 in the second set with consecutive first-serve winners to close out the match.",
  },
  {
    moment: "Rally Dominance",
    description:
      "Won 8 of 10 rallies lasting longer than 9 shots, wearing down your opponent physically in the second set.",
  },
  {
    moment: "Set Point Conversion",
    description:
      "Closed out the first set with a forehand winner up the line on your second set point, refusing to let the opportunity slip.",
  },
  {
    moment: "Strong Finish",
    description:
      "Won the final four games in a row to seal the match, mixing aggressive returning with high first-serve percentage on the closing hold.",
  },
];

/**
 * Which event a match's line belongs to, or null if it has no line.
 *
 * One hop, not two: the event's name is already on the match row, so the page
 * needs the id and nothing else to build a link back to the lineup it came
 * from. RLS answers this the same way it answers the schedule — a viewer
 * outside the program gets no row, and the link simply does not render.
 */
async function getEventIdForEntry(
  supabase: SupabaseClient,
  entryId: string | null,
): Promise<string | null> {
  if (!entryId) return null;
  const { data } = await supabase
    .from("program_event_entries")
    .select("event_id")
    .eq("id", entryId)
    .maybeSingle();
  return data?.event_id ?? null;
}

/** One row of `program_roster_full`, narrowed to what the uploader lookup uses. */
interface DbRosterMember {
  /** The id this person's matches carry — a `program_players.id`, or a staff seat's user id. */
  player_id: string;
  /** Their login, or null for a coach-managed player who has never claimed one. */
  user_id: string | null;
  display_name: string | null;
  email: string | null;
}

/**
 * Who filed this match, when that is not the player it belongs to.
 *
 * `created_by` has always been on the row and has never been rendered: it was
 * a query filter and nothing else. Inside a program that leaves a real gap —
 * a coach files for their squad, and a player may file for a teammate
 * (`players_can_upload`, and the roster page advertises it) — so an athlete
 * opening a match they did not upload had no way to see where it came from.
 *
 * **The two columns cannot be compared directly.** They hold different KINDS
 * of id: `created_by` is always a login, while `player1_id` is normally the
 * roster PROFILE's id (`program_players.id`), which is what survives a claim.
 * So a player filing their own match produces two different uuids for one
 * person, and `created_by !== player1_id` would label almost every match as
 * filed by somebody else. `program_roster_full` is the mapping between the two
 * — it returns `player_id` beside the `user_id` that claimed it — so the
 * comparison happens in login space.
 *
 * That RPC is SECURITY DEFINER and gated on the caller being a member of the
 * program, which is what makes this safe to ask for: a viewer outside the
 * program gets an empty set and the line simply does not render. Personal
 * matches never ask at all — with no program there is no roster, and the
 * uploader is the player.
 */
async function resolveUploadedBy(
  supabase: SupabaseClient,
  row: Pick<DbMatch, "program_id" | "created_by" | "player1_id">,
): Promise<string | null> {
  if (!row.program_id || !row.created_by) return null;
  // A match filed by the player it is attributed to has nothing to report, and
  // that is the shape the ordinary wizard writes — `player1_id` is the
  // uploader's own login. Answering it here rather than after the fetch skips
  // a whole-roster RPC on the commonest case, on the app's heaviest page.
  if (row.created_by === row.player1_id) return null;

  const { data } = await supabase.rpc("program_roster_full", {
    p_program_id: row.program_id,
  });
  const roster = (data ?? []) as DbRosterMember[];

  // The login behind whoever this match is attributed to. An id the roster
  // does not know — an archived or merged profile, or a member id written by
  // the ordinary wizard — stands for itself rather than resolving to nobody.
  const attributed = roster.find(
    (member) => member.player_id === row.player1_id,
  );
  if ((attributed?.user_id ?? row.player1_id) === row.created_by) return null;

  const uploader = roster.find((member) => member.user_id === row.created_by);
  if (!uploader) return null;

  // Same fallback the ladder uses: `program_players` requires both names, so a
  // player row always has one, and only a staff seat with an unfilled profile
  // reaches the address.
  return (
    uploader.display_name?.trim() ||
    (uploader.email ?? "").split("@")[0] ||
    null
  );
}

/**
 * The KPI strip's baseline and sparklines, for whoever the page calls "you".
 *
 * Whose history this is comes from `resolveYouSide` and nowhere else, so it is
 * the same person the tile's own number belongs to. The id is read off the
 * already-authorised match row — never taken from the request — and RLS under
 * the reads is what bounds the answer; this decides only who the figures are
 * attributed to, never who may see them.
 *
 * `viewerIsPlayer` is the caller's to set (the loader says so): true exactly
 * when the you-side id is one of the viewer's own. When it is, the history is
 * drawn over the viewer's whole id set rather than the one id on the row. A
 * claimed athlete's matches sit under two ids — their login on personal
 * uploads, their roster profile on program ones — and a history read from one
 * of them is half a season under a label that says "your avg".
 * Anyone else — a coach — is known to this page only by the id on the row.
 */
async function resolveKpiHistory(
  row: Pick<DbMatch, "id" | "player1_id" | "player2_id" | "scouting">,
  myPlayerIds: readonly string[],
  rosterIds: readonly string[],
): Promise<MatchKpiHistory | null> {
  const { playerId } = resolveYouSide(row, myPlayerIds, rosterIds);
  const viewerIsPlayer = isMe(playerId, myPlayerIds);
  const history = await getMatchKpiHistory(
    viewerIsPlayer ? myPlayerIds : playerId ? [playerId] : [],
    row.id,
  );
  return history ? { ...history, viewerIsPlayer } : null;
}

/**
 * The analysed window of a video match with no stored duration, in seconds.
 *
 * `matches.duration` is 0 on every video match the wizard created (it only
 * reads a length out of a SwingVision export), so without this the report's
 * scoreboard has no clock. The newest completed job's
 * `end_time_seconds − start_time_seconds` is the part of the video the player
 * marked as the match (`analysedWindowSeconds`).
 *
 * Read through the admin client only after the RLS-scoped `matches` read has
 * returned this row, the same order `getMatchVideo` uses: `processing_jobs`
 * RLS is per-creator, so a coach viewing a player's match would otherwise read
 * nothing. Only the two window columns leave the query.
 */
export async function resolveAnalysedWindowSeconds(
  dbRow: DbMatch,
): Promise<number | null> {
  if (dbRow.source_provider !== "splitstep") return null;
  if (dbRow.duration != null && dbRow.duration > 0) return null;

  const { data: jobs, error } = await createAdminClient()
    .from("processing_jobs")
    .select("start_time_seconds, end_time_seconds")
    .eq("match_id", dbRow.id)
    .eq("status", "completed")
    .order("created_at", { ascending: false })
    .limit(5);

  if (error) {
    console.error("[match-detail] could not read the analysed window", {
      matchId: dbRow.id,
      message: error.message,
    });
    return null;
  }
  return analysedWindowSeconds(jobs ?? []);
}

/**
 * True only when the match's newest completed job recorded that the derived
 * point timeline could not be reconciled against the score the player
 * entered (T13's `deriveAndPublish`, `derivation_quality->fold`). Jobs
 * derived before that migration carry no `fold` key at all, which reads as
 * `false` here — no backfill (guardrails §2): an older match simply shows
 * nothing extra.
 *
 * Runs its own `processing_jobs` read rather than sharing
 * `resolveAnalysedWindowSeconds`'s: that helper only queries when the row has
 * no stored duration, but the fold flag has to be checked on every splitstep
 * match regardless of whether a duration is already on file. Same admin
 * client and RLS reasoning as that helper — see its own comment.
 */
async function resolveFoldUnreconciled(dbRow: DbMatch): Promise<boolean> {
  if (dbRow.source_provider !== "splitstep") return false;

  const { data: jobs, error } = await createAdminClient()
    .from("processing_jobs")
    .select("derivation_quality")
    .eq("match_id", dbRow.id)
    .eq("status", "completed")
    .order("created_at", { ascending: false })
    .limit(1);

  if (error) {
    console.error("[match-detail] could not read the fold reconciliation", {
      matchId: dbRow.id,
      message: error.message,
    });
    return false;
  }

  const quality = jobs?.[0]?.derivation_quality as
    { fold?: { reconciled?: boolean } } | null | undefined;
  return quality?.fold?.reconciled === false;
}

/**
 * Whether the report says "Verification pending" for this match.
 *
 * Through the client handed in, so the signed-in viewer's own: the admin
 * console and the sample build pass the service role, which
 * `match_label_states` answers with nothing. Only a match the function calls
 * pending spends a second read — its analysis, so a reprocess in flight or a
 * match whose statistics were refused never reads as pending. Never throws.
 */
async function resolveVerificationPending(
  supabase: SupabaseClient,
  dbRow: DbMatch,
): Promise<boolean> {
  const verification = verificationFor(dbRow);
  if (verification) return false;
  const pending = await loadVerificationPending(supabase, [dbRow.id]);
  if (!pending.has(dbRow.id)) return false;
  const analysis = await loadMatchAnalysis(supabase, [dbRow.id])
    .then((jobs) => jobs.get(dbRow.id) ?? null)
    .catch(() => null);
  return showsVerificationPending({ verification, pending: true, analysis });
}

/**
 * The `matches` columns the report reads — one string, so the public share
 * loader (`match-share-server.ts`) and this one cannot drift apart on which
 * fields `DbMatch` actually carries. The embeds name their FKs: `matches`
 * points at `programs` three times, and PostgREST refuses an ambiguous one.
 * `player1_program` is seat one's school on a scouting match (`match-crests.ts`).
 * `program` also carries `players_see_insights`, the team's switch for what
 * its players are shown (`resolveInsightAccess`); the share loader reads it
 * too, to limit a link made by anyone but staff (`sharedInsightViews`).
 */
export const MATCH_DETAIL_COLUMNS = matchDetailColumns(
  "crest_path, players_see_insights",
);

/** The select, with the given columns of the match's own program embedded. */
function matchDetailColumns(programColumns: string): string {
  return `id, program_id, created_by, player1_id, player2_id, player1_name, player2_name, tournament_name, round, date, score, result, match_type, scouting, opponent_player_id, court_type, event_entry_id, verified, verified_at, errors_judged_at, cleaned_at, format, duration, source_provider, player_hand, player_backhand, opponent_hand, opponent_backhand, key_moments, insights, program:programs!matches_program_id_fkey(${programColumns}), opponent_program:programs!matches_opponent_program_id_fkey(crest_path), player1_program:programs!matches_player1_program_id_fkey(crest_path)`;
}

/**
 * The signed-in viewer's read adds the match's own player settings
 * (`match_player_settings`, one row or none per match): the per-match
 * override of `players_see_insights` for each view, and whether the match is
 * held from players. Embedded rather than read on its own so the report
 * spends no extra request on it. Only this read: the
 * table is granted to `authenticated` alone, and the share loader (no
 * session) and the service-role reads have no viewer to apply it to. Row
 * security returns the row to the match's workspace; anyone else gets none,
 * which reads as "follow the team".
 */
export const VIEWER_MATCH_DETAIL_COLUMNS = `${matchDetailColumns(
  "crest_path, players_see_insights",
)}, cleaned_by, cleaned_by_name, to_check, player_settings:match_player_settings(players_see_statistics, players_see_visualizations, held_from_players)`;

/**
 * How `loadMatchDetail` orients and scopes one read. The cached export below
 * fills this in from the request; the sample-match build script
 * (`scripts/build-sample-match.ts`) fills it in by hand, because it runs
 * through the service-role client with no viewer at all.
 */
export interface LoadMatchDetailOptions {
  /**
   * Every id that names the viewer as a player, or `[]` when nobody is signed
   * in. A thunk, not a value: the cached export resolves it INSIDE the fetch
   * batch so the lookup never sits serially in front of it, and `cache()` on
   * `getMyPlayerIds` makes the second call a map lookup.
   */
  myPlayerIds: () => Promise<readonly string[]>;
  /**
   * A seat to call "you" regardless of viewer and roster. Unset for every
   * request-time read — `youSeat` decides there. The build script pins
   * `player1`, the sample's "you" side, since it has no viewer to orient from.
   */
  youSeat?: "player1" | "player2";
  /**
   * Whether to read the KPI strip's baseline and sparklines. `true` at
   * request time; the build script passes `false` because that read goes
   * through the cookie client (`getMatchKpiHistory`) and the sample ships an
   * empty history anyway.
   */
  kpiHistory: boolean;
}

/** `loadMatchDetailForViewer`'s options: the same read, plus who is reading. */
export interface ViewerMatchDetailOptions extends LoadMatchDetailOptions {
  /**
   * The viewer's role on one program (`program_members`), or null when they
   * are not a member of it. Asked about the MATCH's program, which need not
   * be the active workspace. A thunk for the same reason `myPlayerIds` is,
   * and called only for a team match: a personal match never asks.
   */
  viewerRoleOn: (programId: string) => Promise<ProgramRole | null>;
  /**
   * The viewer's login. Null when nobody is signed in. May be a promise, so
   * the match's own read does not wait for the auth check to come back.
   */
  viewerId?: string | null | Promise<string | null>;
}

/**
 * What staff of the match's team need to draw the rail's per-match control
 * (board 4): the team's setting and this match's override of it, per view.
 */
export interface MatchPlayerViewSettings {
  /** `programs.players_see_insights`: the team shows both views to players. */
  teamShows: boolean;
  /** This match's overrides; null follows the team. */
  overrides: MatchPlayerOverrides;
}

/**
 * What this reader gets of the match's Statistics and Visualizations
 * (`insightAccessForViewer`, which owns the rule), and, for staff of the
 * match's team, the settings behind it.
 *
 * Every fact comes off the row already in hand (the team's switch on the
 * `program` embed, the match's own on `player_settings`) except the role,
 * which `viewerRoleOn` answers from the request's cached workspace context.
 * A personal match or a read with no viewer never asks.
 */
async function resolveInsightAccess(
  row: Pick<DbMatch, "program_id" | "program" | "player_settings">,
  viewerRoleOn: ViewerMatchDetailOptions["viewerRoleOn"] | undefined,
): Promise<{
  access: InsightAccess;
  settings: MatchPlayerViewSettings | null;
}> {
  if (!viewerRoleOn || !row.program_id) {
    return { access: ALL_OPEN, settings: null };
  }
  const playersSeeInsights = one(row.program)?.players_see_insights;
  const own = one(row.player_settings);
  const overrides: MatchPlayerOverrides = own
    ? {
        statistics: own.players_see_statistics ?? null,
        visualizations: own.players_see_visualizations ?? null,
      }
    : FOLLOW_THE_TEAM;
  const role = await viewerRoleOn(row.program_id);
  return {
    access: insightAccessForViewer({
      matchProgramId: row.program_id,
      role,
      playersSeeInsights,
      overrides,
    }),
    // Staff only (the rule the write itself asks): nobody else is offered
    // the control, so nobody else is sent what it shows.
    settings:
      playersSeeInsightsRefusal(role) === null
        ? { teamShows: teamShows(playersSeeInsights), overrides }
        : null,
  };
}

/**
 * Is this match kept from the reader (`matchKeptFromViewer`, which owns the
 * rule)? A held match is, for a player of its team.
 *
 * Like `resolveInsightAccess`, every fact is on the row already in hand
 * except the role, and a personal match or a read with no viewer never asks.
 */
async function matchIsKeptFromViewer(
  row: Pick<DbMatch, "program_id" | "player_settings">,
  options: Partial<Pick<ViewerMatchDetailOptions, "viewerRoleOn">>,
): Promise<boolean> {
  if (!options.viewerRoleOn || !row.program_id) return false;
  const role = await options.viewerRoleOn(row.program_id);
  return matchKeptFromViewer({
    matchProgramId: row.program_id,
    role,
    held: one(row.player_settings)?.held_from_players === true,
  });
}

/**
 * The one read behind `loadMatchDetail` and `loadMatchDetailForViewer`: the
 * report's data, and beside it the two facts only a viewer's read reports.
 */
async function readMatchDetail(
  supabase: SupabaseClient,
  matchId: string,
  options: LoadMatchDetailOptions &
    Partial<Pick<ViewerMatchDetailOptions, "viewerRoleOn" | "viewerId">>,
) {
  const { data: row, error } = await supabase
    .from("matches")
    .select(
      options.viewerRoleOn ? VIEWER_MATCH_DETAIL_COLUMNS : MATCH_DETAIL_COLUMNS,
    )
    .eq("id", matchId)
    .single();

  if (error) {
    // PGRST116 = "Results contain 0 rows" — the match genuinely doesn't exist.
    // Anything else is a transient/server error; throw so the route's error.tsx
    // boundary renders the retry surface instead of collapsing to a 404.
    if (error.code === "PGRST116") return null;
    throw error;
  }
  if (!row) {
    return null;
  }

  // Through `unknown`: the select string is chosen at run time, so the
  // client cannot type the row from it.
  const dbRow = row as unknown as DbMatch;

  // A match its team keeps from this player is a match that is not there:
  // the same null as a row that row security withheld, so the layout and the
  // page (which share this read) both answer not-found, and nothing of the
  // match is read past this line.
  // Both decisions below ask the viewer's role on the one program this row
  // belongs to, so it is asked once and shared.
  let role: Promise<ProgramRole | null> | undefined;
  const askRole = options.viewerRoleOn;
  const viewerRoleOn = askRole
    ? (programId: string) => (role ??= askRole(programId))
    : undefined;
  if (await matchIsKeptFromViewer(dbRow, { ...options, viewerRoleOn })) {
    return null;
  }

  // Decided in front of the batch so a player kept from the statistics never
  // spends the KPI history read. No request of its own: see
  // `resolveInsightAccess`.
  const { access: insightAccess, settings: playerViewSettings } =
    await resolveInsightAccess(dbRow, viewerRoleOn);
  // Statistics' data goes with Statistics. Visualizations' own data (saved
  // views) is the page's to leave out; the points and shots it draws are the
  // Video view's too, and are never withheld (Decision 3).
  const statisticsWithheld = insightAccess.statistics !== "open";

  const playerIds = [dbRow.player1_id, dbRow.player2_id].filter(
    (id): id is string => id != null,
  );
  // Started ahead of the batch and awaited inside it, so the history and the
  // transform below orient from one answer without a serial round trip.
  const rosterIdsPromise = resolveRosterSeatIds(supabase, dbRow);
  const [
    statsResult,
    pointsRead,
    kpiHistory,
    eventId,
    uploadedBy,
    profileResult,
    windowSeconds,
    foldUnreconciled,
    opponentPlayerOnRoster,
    verificationPending,
    cleanedFlags,
  ] = await Promise.all([
    getMatchStatisticsFromSupabase(matchId, supabase, dbRow),
    // With the replayed lets, which are split off below: one read serves the
    // counted points and the Video tab's let rows.
    getMatchPointsFromSupabase(matchId, supabase, {
      programId: dbRow.program_id,
      includeLetReplayed: true,
    }),
    // The history needs to know which ids mean "me" — a coach may have
    // recorded this athlete's earlier matches against a roster profile they
    // only claimed later. Chained inside the batch rather than awaited in
    // front of it, so only this branch waits on the lookup.
    options.kpiHistory && !statisticsWithheld
      ? (async () =>
          resolveKpiHistory(
            dbRow,
            await options.myPlayerIds(),
            await rosterIdsPromise,
          ))()
      : Promise.resolve(null),
    // The entry lookup rides this wave rather than following it: it needs only
    // `dbRow`, which is already in hand, and nothing else here reads its answer.
    // It resolves to null for every match with no line behind it, which is every
    // personal match and every challenge or practice a program records.
    getEventIdForEntry(supabase, dbRow.event_entry_id),
    // Same wave, same reason: it needs only `dbRow`, and it resolves to null
    // without a round trip for every personal match.
    resolveUploadedBy(supabase, dbRow),
    // Profile metadata is independent of stats, points, and history.
    playerIds.length > 0
      ? supabase.from("users").select("id, hand, backhand").in("id", playerIds)
      : Promise.resolve({ data: [] }),
    // A video match's length, for the rail scoreboard's clock, when the row
    // has none (the wizard writes 0 for video). Same wave: it needs only
    // `dbRow`, and it skips the round trip for every match that has one.
    resolveAnalysedWindowSeconds(dbRow),
    // Same wave, same reason as `windowSeconds` above.
    resolveFoldUnreconciled(dbRow),
    // Same wave: only a rival or an unseated teammate named by
    // `opponent_player_id` spends the read (`opponentIsTeammate`).
    resolveOpponentPlayerOnRoster(supabase, dbRow),
    // Same wave: one `match_label_states` read, none for a verified match.
    resolveVerificationPending(supabase, dbRow),
    // Same wave: what "Cleaned" covers, read only on a cleaned match.
    dbRow.cleaned_at
      ? supabase
          .from("points")
          .select("flags")
          .eq("match_id", dbRow.id)
          .eq("derived", true)
      : Promise.resolve({ data: null }),
  ]);

  // `points` never holds a replayed let (let-points.ts): every statistic on
  // the report reads it. The lets ride apart, for the Video tab's list only.
  const points = pointsRead ? withoutLetPoints(pointsRead) : null;
  const letPoints = pointsRead
    ? pointsRead.filter((point) => point.letReplayed)
    : [];

  const profiles = new Map<string, PlayerProfile>();
  for (const profile of profileResult.data ?? []) {
    profiles.set(profile.id, {
      hand: profile.hand,
      backhand: profile.backhand,
    });
  }

  // `getMyPlayerIds` is `cache()`d and already resolved inside the batch above,
  // so this is a map lookup rather than a second round trip.
  const myPlayerIds = await options.myPlayerIds();
  const rosterIds = await rosterIdsPromise;
  const match = transformDbMatchToMatch(
    dbRow,
    myPlayerIds,
    profiles,
    rosterIds,
    options.youSeat,
  );
  // Oriented by the same `isUserPlayer1` the transform just decided — the
  // report's one orientation path — so the pill lands on the row it draws.
  match.opponentIsTeammate = opponentIsTeammate(
    dbRow,
    match.isUserPlayer1,
    rosterIds,
    opponentPlayerOnRoster,
  );
  setSeatCrests(match, dbRow, supabase);
  match.eventId = eventId;
  match.uploadedBy = uploadedBy;
  match.createdBy = dbRow.created_by;
  match.programId = dbRow.program_id;
  match.verificationPending = verificationPending;
  match.toCheck = leftToCheck(dbRow);
  // "Cleaned by you" to the cleaner, their name to the match's other readers.
  const viewerId = await options.viewerId;
  match.cleanedBy = !dbRow.cleaned_at
    ? null
    : dbRow.cleaned_by
      ? {
          you: viewerId != null && dbRow.cleaned_by === viewerId,
          name: dbRow.cleaned_by_name ?? null,
        }
      : { you: false, name: null };
  // What "Cleaned" covers: a cleaning is finished when nothing is left to
  // check, which is rarely every point (`cleanedFlags`, read above).
  if (match.cleanedBy) {
    const flagged = cleanedFlags.data;
    if (flagged) {
      match.cleanedBy = {
        ...match.cleanedBy,
        checked: flagged.filter(
          (point) =>
            Array.isArray(point.flags) &&
            point.flags.includes(SELF_CLEANED_FLAG),
        ).length,
        total: flagged.length,
      };
    }
  }
  if (!(match.durationSec && match.durationSec > 0) && windowSeconds) {
    match.durationSec = windowSeconds;
    match.duration = formatMatchDuration(windowSeconds * 1000);
  }

  // Read either way: whether statistics were published decides the page's
  // analysis gate (`withStatsPublished`), which a hidden Statistics view must
  // not change. Only the fact leaves this function when they are hidden.
  const statsPublished = Boolean(
    statsResult?.statistics?.player1Stats &&
    statsResult?.statistics?.player2Stats,
  );

  const detail = {
    match,
    // Do not send what a player will not see (design, "Player gating"): for
    // a reader kept from Statistics (team-wide or on this match alone),
    // everything only that view draws stays on the server. The Video and
    // Visualizations views read none of it; the points below, with their
    // shots, are what they and their filters run on, and they are never
    // withheld (Decision 3).
    statsResult: statisticsWithheld ? null : statsResult,
    // `null` when the points read failed — passed through, never thrown here:
    // this loader is awaited by the layout first, and a throw from the layout
    // skips `[matchId]/error.tsx`. `page.tsx` turns it into the error.
    points,
    // Replayed lets, shown in the Video tab's list and counted nowhere.
    letPoints,
    keyMoments: statisticsWithheld
      ? []
      : dbRow.key_moments?.length
        ? dbRow.key_moments
        : FILLER_KEY_MOMENTS,
    // Read raw, never substituted: a match with no stored insight gets
    // `null` and the report draws no insight card. A stand-in paragraph
    // here would be attributed on screen to Advantage Intelligence
    // (spec 2026-09-15 match report › Decisions 4).
    // The summary quotes the match's statistics, so it goes with them.
    insights: statisticsWithheld ? null : (dbRow.insights ?? null),
    // Not read at all when withheld (the batch above).
    kpiHistory,
    // `match.isPractice` and `match.opponentIsTeammate` carry the practice
    // facts: on `match`, not beside it, because that is what reaches the
    // report's client components through `MatchDataProvider` — and the
    // committed sample fixture (`src/lib/sample-match`) keeps this shape.
    foldUnreconciled,
  };
  return { detail, statsPublished, insightAccess, playerViewSettings };
}

/**
 * The match detail page's data, read through the client handed in, for a
 * read with no viewer to gate: the admin console's report and the
 * sample-match build script, both through the service role. Nothing is
 * withheld. Nothing else in `src` should call it; the page's two call sites
 * go through the cached export so they share one read per request.
 */
export async function loadMatchDetail(
  supabase: SupabaseClient,
  matchId: string,
  options: LoadMatchDetailOptions,
) {
  return (await readMatchDetail(supabase, matchId, options))?.detail ?? null;
}

/** What `loadMatchDetail` resolves to for a match that exists. */
export type MatchDetailData = NonNullable<
  Awaited<ReturnType<typeof loadMatchDetail>>
>;

/**
 * `MatchDetailData` as one signed-in reader gets it. The shape is the same;
 * for a player kept from Statistics, the fields that view alone reads are
 * empty.
 */
export type ViewerMatchDetailData = MatchDetailData & {
  /**
   * `match_stats` holds a row for both seats. Reported apart from
   * `statsResult` because that is null whenever Statistics is withheld.
   */
  statsPublished: boolean;
  /**
   * What this reader gets of each view (`insightAccessForViewer`): `open`
   * for staff, a personal match and a non-member, and per the team setting
   * and this match's override for a player. When Statistics is not `open`,
   * `statsResult`, `insights` and `kpiHistory` are null and `keyMoments` is
   * empty; `match`, `points` and `letPoints` are always whole. Visualizations
   * has nothing of its own here: the page leaves its saved views out.
   */
  insightAccess: InsightAccess;
  /**
   * The team setting and this match's overrides, for staff of the match's
   * team alone (the rail's per-match control, board 4). Null for everyone
   * else, a personal match included.
   */
  playerViewSettings: MatchPlayerViewSettings | null;
};

/**
 * The dashboard's read: the same fetch as `loadMatchDetail`, with the team's
 * `players_see_insights` and this match's overrides of it applied for
 * whoever `viewerRoleOn` describes, and null for a match that team keeps from
 * them altogether (`matchIsKeptFromViewer`: a match held from players).
 * This is the one place that hiding is more than a missing rail row, so
 * `tests/match-detail-player-gating.spec.ts` asserts what it returns.
 * `getMatchDetailData` is its only caller in `src`.
 */
export async function loadMatchDetailForViewer(
  supabase: SupabaseClient,
  matchId: string,
  options: ViewerMatchDetailOptions,
): Promise<ViewerMatchDetailData | null> {
  const read = await readMatchDetail(supabase, matchId, options);
  if (!read) return null;
  return {
    ...read.detail,
    statsPublished: read.statsPublished,
    insightAccess: read.insightAccess,
    playerViewSettings: read.playerViewSettings,
  };
}

/**
 * Cached data fetcher for match detail pages.
 * React.cache deduplicates calls within the same request,
 * so both layout.tsx and page.tsx can call this without double-fetching.
 */
export const getMatchDetailData = cache(async (matchId: string) => {
  const supabase = await createClient();
  // The render's one verified user, shared with the layout and every loader.
  // Not awaited here: the match's row is the viewer's own read under row
  // security whoever they turn out to be, so it starts beside the auth check
  // rather than a round trip behind it.
  const viewer = getAuthUser().then((user) => user?.id ?? null);

  return loadMatchDetailForViewer(supabase, matchId, {
    myPlayerIds: async () => ((await viewer) ? getMyPlayerIds() : []),
    kpiHistory: true,
    viewerId: viewer,
    // The role on the match's own team, wherever the viewer's switcher is
    // pointing: a team workspace's id is its program's. `cache()`d, and the
    // dashboard layout above this route has already resolved it.
    //
    // A context that did not resolve is not "not a member": that would open
    // every view the team keeps from its players. It reads as the least
    // privileged role a team match's reader can have, a player. A program
    // missing from a context that did resolve is a real non-member.
    viewerRoleOn: async (programId) => {
      const context = await getWorkspaceContext();
      if (!context) return "player";
      return (
        context.available.find(
          (workspace) =>
            workspace.kind === "team" && workspace.id === programId,
        )?.role ?? null
      );
    },
  });
});
