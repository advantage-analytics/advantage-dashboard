import type { MatchVerification } from "@/lib/data/match-verification";

export interface Player {
  name: string;
  school: string;
  hand?: string;
  backhand?: string;
  /** Public URL of this seat's team crest, when it has one (`seatCrestUrls`). */
  crestUrl?: string | null;
}

export interface SetScore {
  player1: number;
  player2: number;
  player1Tiebreak?: number | null;
  player2Tiebreak?: number | null;
}

export interface MatchScore {
  sets: SetScore[];
  winner: "player1" | "player2";
  finalScore: string;
}

export interface Match {
  id: string;
  /** `matches.tournament_name`; null when the match was filed with no event. */
  tournamentName: string | null;
  date: string;
  matchType: string;
  courtType?: string;
  /** Verified by Advantage (`verificationFor`), or null. */
  verification?: MatchVerification | null;
  /**
   * Waiting on a labeller (`showsVerificationPending`). Always false when
   * `verification` is set, and false on every read that is not the signed-in
   * viewer's own (a share link, the admin console, the sample match).
   */
  verificationPending: boolean;
  /** `matches.source_provider` — which pipeline produced this match's data. */
  sourceProvider?: string;
  /**
   * Whether this match's errors are split into unforced and forced
   * (`errorSplitJudged`, `error-split.ts`). Set by the match-detail loader;
   * absent reads as not judged ("Errors").
   */
  errorSplitJudged?: boolean;
  /**
   * How games were scored, from `matches.format.ad_scoring`: true ad, false
   * no-ad, null when the match does not say. Set by the match-detail loader.
   */
  adScoring?: boolean | null;
  /** Its owner changed the scoring after it was analysed, so Undo can apply. */
  scoringCorrected?: boolean;
  /**
   * Set once a cleaning that left nothing to check was saved
   * (`matches.cleaned_at`); null on a match never cleaned or only part-way.
   * Who finished it, as this reader may know: `you` for the cleaner
   * themself, else their name. A share link, with nobody signed in, is told
   * no name and the report says "Cleaned" alone.
   */
  cleanedBy?: {
    you: boolean;
    name: string | null;
    checked?: number;
    total?: number;
  } | null;
  /**
   * How much is left to check in the film room (`matches.to_check`): the
   * number on the report's flag, and 0 on a verified match (`leftToCheck`).
   * Null or absent until the server has counted,
   * and the flag then counts games itself, as it did before.
   */
  toCheck?: number | null;
  round?: string;
  matchContext?: string;
  duration?: string;
  durationSec?: number | null;
  /**
   * The schedule event this match was played in, when it came from one.
   *
   * Only the id: the event's NAME is already `tournamentName`, because
   * `recordResult` copies it there when it mints the row. Carrying it twice
   * would give the page two spellings of one fact and no rule for which wins.
   * Null for every personal match and for a program's challenge or practice
   * matches, which are deliberately minted with no `event_entry_id`.
   */
  eventId?: string | null;
  /**
   * Who filed this match, when that is not the player it is attributed to.
   *
   * Null for every personal match — there the uploader IS the player — and
   * null for a team match somebody filed for themselves. It is set only when
   * `matches.created_by` is a different person from `player1_id`, which inside
   * a program is routine: a coach files for their squad, and a player may file
   * for a teammate. Resolved in `match-detail-server.ts`; see the note there
   * for why the two columns cannot be compared directly.
   */
  uploadedBy?: string | null;
  /**
   * `matches.created_by` — the login that filed this match, or null for a row
   * minted with none. Set by `match-detail-server.ts` only; the report page
   * compares it with the viewer's id to decide whether the first-report tour
   * is theirs to see. Not a display field: whose match it is on screen is
   * `isUserPlayer1`'s question, never this one's.
   */
  createdBy?: string | null;
  /**
   * The program the match was filed under, or `null` for a personal match.
   * Set by `match-detail-server.ts` only, beside `createdBy`; the report page
   * uses it to keep the first-report tour to personal matches.
   */
  programId?: string | null;
  /**
   * A practice session (`isPracticeMatch` over `matches.match_type`). Set by
   * `transformDbMatchToMatch`; absent reads as not practice. The report reads
   * it to say "Practice" where the event and the result word would be.
   */
  isPractice?: boolean;
  /**
   * Scouting film: two players who are both somebody else's
   * (`isScoutingMatch` over `matches.scouting`). Set by
   * `transformDbMatchToMatch`; absent reads as not scouting. The report reads
   * it to draw `ScoutingBadge` beside its title.
   */
  isScouting?: boolean;
  /**
   * The opponent the report draws (the seat that is not "you") is on the
   * match's own program roster — a teammate, not a rival. Set by the
   * match-detail loader only (`opponentIsTeammate`); absent reads as false.
   */
  opponentIsTeammate?: boolean;
  player1: Player;
  player2: Player;
  score: MatchScore;
  won: boolean;
  isUserPlayer1: boolean;
  /**
   * The "you" seat is the viewer's own: one of their ids sits in it. False
   * (or absent) when the report is merely turned to a player — a coach or a
   * teammate reading a roster player's match, an admin, the share link — and
   * the viewer is reading ABOUT them. Orientation is `isUserPlayer1`'s job
   * and never this one's; this only picks the voice of prose addressed to
   * the player (`insight-voice.ts`). Set by `transformDbMatchToMatch`.
   */
  viewerIsYou?: boolean;
}

export interface UpcomingMatch {
  id: string;
  opponent: string;
  opponentSchool: string;
  date: string;
  time: string;
  tournamentName: string;
  matchType: string;
}

export interface PerformanceRatingData {
  label: string;
  value: number;
  barColor: string;
}

export interface RecentPerformanceData {
  label: string;
  value: number;
  change: number;
}

export interface OverallPerformanceData {
  wins: number;
  losses: number;
  performanceRatings: PerformanceRatingData[];
  recentPerformance: RecentPerformanceData[];
}

export interface MockData {
  recentMatches: Match[];
  upcomingMatches: UpcomingMatch[];
  overallPerformance: OverallPerformanceData;
}

// Match Statistics Types
export interface StatFraction {
  made: number;
  attempts: number;
}

export interface MatchSummaryStats {
  totalPoints: number;
  durationMinutes: number;
  longestRally: number;
}

export interface PlayerStatistics {
  aces: number | null;
  doubleFaults: number | null;
  firstServeInPct: number | null;
  firstServeWinPct: number | null;
  secondServeWinPct: number | null;
  breakpointsWon: number;
  tiebreaksWon: number;
  servicePointsWon: number;
  serviceGamesWon: number;
  serviceGamesWonPct: number | null;
  returnPointsWon: number;
  firstReturnPointsWon: number;
  secondReturnPointsWon: number;
  returnGamesWon: number;
  firstReturnInPct: number | null;
  secondReturnInPct: number | null;
  firstReturnWonPct: number | null;
  secondReturnWonPct: number | null;
  returnGamesWonPct: number | null;
  breakpointsWonPct: number | null;
  totalPoints: number;
  totalPointsWon: number;
  serveRating: number;
  returnRating: number;
  underPressureRating: number;
  shortRallyWonPct: number | null;
  mediumRallyWonPct: number | null;
  longRallyWonPct: number | null;
  winners: number;
  unforcedErrors: number;
  /**
   * `match_stats.forced_errors`. NULL stays null — the match's errors were
   * never judged forced/unforced — and is never read as 0.
   */
  forcedErrors: number | null;
  netPointsAppearances: number;
  netPointsWon: number;
  netPointsWonPct: number | null;
  breakpointsSaved: number;
  fractions: Partial<Record<string, StatFraction>>;
  serveWidePct: number;
  serveBodyPct: number;
  serveTpct: number;
  returnCrossCourtPct: number;
  returnDownTheLinePct: number;
  returnMiddlePct: number;
  returnContactInsidePct: number;
  returnContactMiddlePct: number;
  returnContactDeepPct: number;
}

export interface MatchDetailedStats {
  summary: MatchSummaryStats;
  player1Stats: PlayerStatistics;
  player2Stats: PlayerStatistics;
}

export interface MatchWithStats extends Match {
  statistics?: MatchDetailedStats;
}

export interface EventMatch {
  id: string;
  round?: string;
  matchContext?: string;
  duration?: string;
  player1: Player;
  player2: Player;
  score: MatchScore;
  won: boolean;
  statistics?: MatchDetailedStats;
}

export interface RecentEvent {
  id: string;
  tournamentName: string;
  date: string;
  matchType: string;
  courtType?: string;
  /** Verified by Advantage (`verificationFor`), or null. */
  verification?: MatchVerification | null;
  matches: EventMatch[];
}
