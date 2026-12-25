import { formatMatchDuration } from "@/lib/format/duration";
import type { MatchAnalysis } from "@/lib/data/match-analysis";
import { formatMatchDayLong } from "@/lib/data/match-day";
import { matchContextCaption, scoreWinner } from "@/lib/data/match-utils";
import { viewerSide } from "@/lib/data/viewer-side";
import { isScoutingMatch } from "@/lib/matches/match-type";
import {
  cleanedByFor,
  type CleanedBy,
  verificationFor,
  type MatchVerification,
} from "@/lib/data/match-verification";

export interface DbMatch {
  id: string;
  player1_id: string | null;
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
  /** `matches.scouting` (`isScoutingMatch`): neither seat is "ours". */
  scouting: boolean;
  court_type: string | null;
  verified: boolean | null;
  verified_at?: string | null;
  /** `matches.to_check`: left to check in the film room; null until counted. */
  to_check?: number | null;
  /** When a check that left nothing was saved; null otherwise. */
  cleaned_at?: string | null;
  cleaned_by?: string | null;
  cleaned_by_name?: string | null;
  duration: number | null;
  source_provider?: string | null;
  /** When the row was created; null for a match older than the column. */
  added_at?: string | null;
  /** Seat two's id — an auth uid or a `program_players.id`, like `player1_id`. */
  player2_id?: string | null;
}

export interface DisplayMatch {
  /** Matches API currently permits only the uploader to edit or delete. */
  canManage?: boolean;
  /**
   * A short-lived read URL for the match video's stored still, or null when
   * the match has none. Set only by a loader that signs them
   * (`signMatchThumbnails`, the Home feed today); absent everywhere else.
   */
  thumbnailUrl?: string | null;
  id: string;
  /** Null when the match was filed with no event — the row renders "No event". */
  tournamentName: string | null;
  /**
   * The day the match was played, already printed: "September 28, 2026"
   * (`formatMatchDayLong`). A label, not a timestamp — shorten it with the
   * `formatMatchDay*` helpers in `@/lib/data/match-day`, which read it back
   * without `new Date()`.
   */
  date: string;
  matchType: string;
  courtType?: string;
  /** Verified by Advantage (`verificationFor`), or null. */
  verification?: MatchVerification | null;
  /**
   * Waiting on a labeller (`showsVerificationPending`). Always false when
   * `verification` is set; `transformDbMatch` starts every row false and the
   * page sets it once `match_label_states` has answered.
   */
  verificationPending: boolean;
  /**
   * Check match, for the row's Analysis cell: how much is left to check
   * (`matches.to_check`, null until counted) and whether a check that left
   * nothing was saved. Read only on an unverified match.
   */
  toCheck?: number | null;
  checked?: boolean;
  /** Who saved that check, as this viewer may be told. */
  checkedBy?: CleanedBy;
  /** When that check was saved, ISO (`matches.cleaned_at`). */
  checkedAt?: string;
  /**
   * The score names no winner: level on sets with no stored winner (a
   * practice set stopped at 4-4, a match halted at a set all). `score.winner`
   * still reads "player2" on such a row — the transform's old default — so a
   * list that must not call it a loss asks this first and draws `ResultMark`'s
   * no-result mark. Absent on a decided row.
   */
  level?: true;
  /**
   * `matches.scouting` (`isScoutingMatch`): film of two players who are both
   * somebody else's. The list draws the outlined "Scouting" pill and an em
   * dash for the result, and keeps the row out of the Won/Lost filter and the
   * result sort. Absent on every other row.
   */
  scouting?: true;
  round?: string;
  matchContext?: string;
  duration?: string;
  sourceProvider?: string;
  /**
   * When an analysed or imported match was added, for one with no video job (a
   * SwingVision import). Left out for a hand score: nothing was uploaded.
   */
  addedAt?: string;
  /**
   * `id` is `matches.player1_id` — an auth uid or a `program_players.id`
   * (both spaces live in that column), so compare it against both.
   */
  player1: {
    name: string;
    id?: string | null;
    /**
     * The roster profile `id` resolves to on the active team, for linking the
     * name. Null when they are no longer on the roster (archived, or never
     * were) — that page would 404. Absent outside a team list.
     */
    profileId?: string | null;
    /** Their profile photo; set only where a list asked for it. */
    photoUrl?: string | null;
  };
  /** The same as `player1`, for seat two. */
  player2: {
    name: string;
    id?: string | null;
    profileId?: string | null;
    photoUrl?: string | null;
  };
  /**
   * Set by `fromPlayerSide`: player1 here is the row's seat TWO, so its own
   * `match_stats` row is `is_player1 = false`.
   */
  turned?: boolean;
  player2Hand?: string;
  player2Backhand?: string;
  /**
   * Processing state, attached by the page after transform. Optional because
   * the transform itself only knows about the `matches` row — analysis lives in
   * `processing_jobs` and is joined in one level up.
   */
  analysis?: MatchAnalysis;
  score: {
    /**
     * The two `*Tiebreak` numbers are the POINTS. Which slot holds what is
     * disputed — production stores both, each side's own points — so see
     * `ScoreLineSet` in `@/lib/ui/score-format` rather than trusting a
     * one-line summary here. `tiebreakOf()` there is the one place that knows
     * which of the pair a given surface raises, and it is right under either
     * reading; `<ScoreLine>` and the match page's boxed scoreboard both call
     * it rather than restating it.
     */
    sets: {
      player1: number;
      player2: number;
      player1Tiebreak?: number | null;
      player2Tiebreak?: number | null;
    }[];
    winner: "player1" | "player2";
  };
}

/**
 * The row in its stored seat order, whoever is looking: `viewerId` settles
 * only whether its check was theirs. A surface that reads
 * player1 as "you" turns it afterwards: `toViewerSide`, or `fromPlayerSide` on
 * a player's profile.
 */
export function transformDbMatch(
  row: DbMatch,
  viewerId: string,
): DisplayMatch | null {
  if (!row.score?.player1?.length || !row.score?.player2?.length) return null;

  const sets = row.score.player1.map((p1Score, i) => ({
    player1: p1Score,
    player2: row.score?.player2[i] ?? 0,
    // The tiebreak POINTS, carried through rather than reduced to a "this set
    // had a breaker" flag: the list row prints them as the superscript in
    // "6-7³".
    player1Tiebreak: row.score?.player1_tiebreaks?.[i] ?? null,
    player2Tiebreak: row.score?.player2_tiebreaks?.[i] ?? null,
  }));

  const winner = scoreWinner(row.score);
  return {
    id: row.id,
    tournamentName: row.tournament_name,
    date: formatMatchDayLong(row.date),
    matchType: row.match_type ?? "Match",
    courtType: row.court_type ?? undefined,
    verification: verificationFor(row),
    verificationPending: false,
    toCheck: row.to_check ?? null,
    checked: Boolean(row.cleaned_at),
    checkedBy: cleanedByFor(row, viewerId),
    checkedAt: row.cleaned_at ?? undefined,
    round: row.round ?? undefined,
    matchContext: matchContextCaption(row.result),
    duration: formatMatchDuration(row.duration),
    sourceProvider: row.source_provider ?? undefined,
    addedAt: (row.source_provider && row.added_at) || undefined,
    player1: { name: row.player1_name, id: row.player1_id },
    player2: { name: row.player2_name, id: row.player2_id ?? null },
    score: {
      sets,
      // The shared rule (a stored winner, then sets). A level score has always
      // read as player2 here; `level` says when that is only the default.
      winner: winner ?? "player2",
    },
    ...(winner === null ? { level: true as const } : {}),
    ...(isScoutingMatch(row) ? { scouting: true as const } : {}),
  };
}

/**
 * A Matches-list row turned to this player's side.
 *
 * The list row reads player1 as "you": its opponent column is player2, its
 * result mark is "player1 won". On a profile that is only true when this
 * player was player1. When they were player2 (an intra-squad match), the two
 * sides swap: names, every set's games and tiebreak points, and the winner.
 * Swapping both tiebreak slots is right whichever way a row stores them
 * (`ScoreLineSet`). The opponent's hand and backhand are dropped rather than
 * swapped: the row only ever carried player2's, which is this player's own.
 *
 * `decided` is whether the score names a winner (`scoreWinner`). When it does
 * not — a level or unfinished score — the list's transform defaults the
 * winner to player2, which is arbitrary; flipping that default would turn it
 * into a win on one teammate's page and a loss on the other's. Left as is, the
 * row reads the same from either side.
 */
export function fromPlayerSide(
  match: DisplayMatch,
  isPlayer1: boolean,
  decided = true,
): DisplayMatch {
  if (isPlayer1) return match;
  return {
    ...match,
    player1: { name: match.player2.name },
    player2: { name: match.player1.name },
    player2Hand: undefined,
    player2Backhand: undefined,
    turned: true,
    score: {
      winner: !decided
        ? match.score.winner
        : match.score.winner === "player1"
          ? "player2"
          : "player1",
      sets: match.score.sets.map((set) => ({
        player1: set.player2,
        player2: set.player1,
        player1Tiebreak: set.player2Tiebreak,
        player2Tiebreak: set.player1Tiebreak,
      })),
    },
  };
}

/**
 * A team list row turned so the program's player comes first — the seat the
 * match page calls "you" (`youSeat`, `viewer-side.ts`), by the same test: the
 * viewer's own seat wins, then a seat that is the program's (`onRoster`: the
 * one rule in `roster-ids.ts`, which knows both of a claimed player's ids).
 * The row and its drawer then always agree on whose figures lead, and the
 * report agrees whenever either seat is ours (drawer redesign, 2026-11-10).
 *
 * The one deliberate difference: a row naming NEITHER seat is left as stored,
 * where `youSeat` falls back to seat two. The list has always drawn those as
 * written, and a coach's team list should not see legacy rows flip. Only a
 * row whose seat two is provably ours turns.
 *
 * `fromPlayerSide` keeps names only (a personal row has no profile links); a
 * team row's players carry their ids and roster profiles, so the whole
 * player objects swap with them.
 */
export function toTeamSide(
  match: DisplayMatch,
  row: Pick<DbMatch, "score">,
  myPlayerIds: readonly string[],
  onRoster: (id: string) => boolean,
): DisplayMatch {
  const holds = (
    id: string | null | undefined,
    test: (id: string) => boolean,
  ) => Boolean(id) && test(id as string);
  const mine = (id: string) => myPlayerIds.includes(id);
  const seat = holds(match.player1.id, mine)
    ? "player1"
    : holds(match.player2.id, mine)
      ? "player2"
      : holds(match.player1.id, onRoster)
        ? "player1"
        : holds(match.player2.id, onRoster)
          ? "player2"
          : null;
  if (seat !== "player2") return match;
  const turned = fromPlayerSide(match, false, scoreWinner(row.score) !== null);
  return { ...turned, player1: match.player2, player2: match.player1 };
}

/**
 * A personal list row turned to the viewer's side. The seat comes from
 * `viewerSide`, the rule Opponents and the KPIs use, and a row whose side is
 * unknown stays as stored rather than being guessed at.
 */
export function toViewerSide(
  match: DisplayMatch,
  row: Pick<DbMatch, "player1_id" | "score"> & {
    player2_id: string | null;
    created_by: string | null;
  },
  myPlayerIds: readonly string[],
  viewerId: string,
): DisplayMatch {
  if (viewerSide(row, myPlayerIds, viewerId, row.created_by) !== "player2") {
    return match;
  }
  return fromPlayerSide(match, false, scoreWinner(row.score) !== null);
}
