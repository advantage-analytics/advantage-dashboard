import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { getRosterRows } from "@/lib/data/roster-rows-server";
import type { UploadPolicy } from "@/lib/workspace/types";
import { formatMatchDayShort } from "@/lib/data/match-day";
import {
  matchOutcome,
  shortDate,
  shortName,
  zonedDayString,
  type MatchScore,
} from "@/lib/data/match-utils";
import { meanOfPresent, pct, statKey } from "@/lib/data/aggregate";
import { ROSTER_DRAWER_MEASURES } from "@/lib/data/player-measures";
import { canonicalRosterIds } from "@/lib/data/roster-ids";
import { normalizedPersonName } from "@/lib/data/person-name";
import { playerFormBar, type FormBar } from "@/lib/data/form-bar";
import { countsTowardRecord, isScoutingMatch } from "@/lib/matches/match-type";
import { scoreSetsFrom, type ScoreLineSet } from "@/lib/ui/score-format";
import { loadMatchAnalysis } from "@/lib/data/match-analysis-server";
import { getMemberAvatarUrls } from "@/lib/data/member-avatars-server";
import { isLiveUpdating, type AnalysisStatus } from "@/lib/data/match-analysis";
import { reconcileBeforePageRead } from "@/lib/services/splitstep/reconcile";
import {
  loadProgramJoinLink,
  type MemberRole,
  type TeamJoinLink,
} from "@/lib/data/team-settings-server";

/**
 * What the Roster page reads.
 *
 * Named `team-roster-server` rather than `roster-server` on purpose: the
 * events/lineups branch owns `lib/data/roster-server.ts` for `getLadder()`,
 * which answers a different question (who plays which line) against a
 * different table. Two files with one name and unrelated contents is a merge
 * conflict that resolves into whichever one the person doing the merge happens
 * to keep.
 *
 * ── Access ──────────────────────────────────────────────────────────────────
 * Nothing here filters on who may see what. `program_roster_full` is SECURITY
 * DEFINER and carries the membership check; `matches` is gated by a policy that
 * gives every member of the program the whole program's rows, staff and player
 * alike. So a player's roster is this same query, not a second code path. A
 * rule restated in TypeScript is a second answer able to drift from the
 * enforced one.
 *
 * ── Why the analysis-time column is gone ────────────────────────────────────
 * The month's per-member hours live in Settings › Usage, which reads
 * `program_usage_by_member` and is the page built to answer "where did the
 * budget go". Carrying a second copy here meant two match counts on one screen
 * — matches *played* beside matches *sent for analysis* — and a coach reading
 * the roster has no way to tell which one they are looking at.
 *
 * ── Two kinds of row, one id ────────────────────────────────────────────────
 * A player may be coach-managed (a `program_players` row with no login) or
 * self-managed (the same row, claimed). `program_roster_full` returns both
 * through one `player_id` column — the id their matches carry — so everything
 * below stays a Map keyed on one uuid. `userId` is separate and nullable,
 * because it answers a different question: who may sign in as this person.
 */

export interface RosterMatch {
  /** Already shortened for the cell: "Ana Castillo" → "A. Castillo". */
  opponent: string;
  /**
   * The set scores, oriented so `player1` is this member — `<ScoreLine>` draws
   * them with superscript tiebreaks. Usually present even while `analyzing` is
   * true: the score is a wizard input entered at upload time, so it is known
   * long before the stats are — the cell just shows the "Analyzing" chip in the
   * score's place until analysis settles. Empty only for a match stored with no
   * score at all.
   */
  sets: ScoreLineSet[];
  /** Null when the score is missing or the sets are level. */
  won: boolean | null;
  /**
   * Their most recent match is still in analysis — a video the coach uploaded
   * that has not come back. The cell trades the date for the same mark and
   * word the matches list draws (`AnalysisStatusLine`), so one job never reads
   * two ways across two screens. Null once it settles, or while it waits on a
   * deploy rather than a process (`isLiveUpdating`).
   */
  analysis: { status: AnalysisStatus; uploadPercent?: number } | null;
  /** "Aug 8". */
  date: string;
}

/**
 * One of a member's last six matches, as the roster drawer draws it.
 *
 * Platform Audit `Tb4`: the drawer is "identity → one-line stat header with a
 * six-match sparkline → four stat pills that switch the chart → three recent
 * matches". Every one of those reads from this list — the sparkline plots
 * `values[key]` across it, the pills average the same field, and the recent
 * list is its first three — so the chart, the chip and the row can never
 * describe three different sets of matches.
 */
export interface RosterRecentMatch {
  id: string;
  /** Already shortened: "Ana Castillo" → "A. Castillo". */
  opponent: string;
  /** Oriented so `player1` is this member — see `RosterMatch.sets`. */
  sets: ScoreLineSet[];
  won: boolean | null;
  /** "Aug 8". */
  date: string;
  /**
   * This member's side of each drawer measure for this match, keyed by
   * `ROSTER_DRAWER_MEASURES[].key`. Null where the match carries no stats —
   * a video still in analysis, a hand-entered result — and the sparkline
   * skips the point rather than drawing a zero.
   */
  values: Record<string, number | null>;
}

/**
 * One of the drawer's four figures.
 *
 * `value` is the mean over the member's last six matches — the same six the
 * sparkline plots, which is why the stat header can print "1st serve in ·
 * last 6" over it. `trend` is that mean against the mean of everything
 * earlier, in points: the shape the profile page's trend already has, over
 * the window the design names. Null where nothing supplied the figure, or
 * where there is no earlier season to compare against.
 */
export interface RosterMeasure {
  key: string;
  label: string;
  pill: string;
  value: number | null;
  trend: number | null;
}

export interface RosterMember {
  /**
   * The id this person's matches carry — a `program_players.id` for a player,
   * a `users.id` for staff. This is the roster's key, not `userId`.
   */
  playerId: string;
  /** The profile row, when there is one. Staff have none. */
  profileId: string | null;
  /** The login, or null for a coach-managed player who has not claimed yet. */
  userId: string | null;
  name: string;
  /** A coach-managed profile may genuinely have no address on file. */
  email: string | null;
  /** The login's profile photo, or null to draw initials. */
  avatarUrl: string | null;
  role: MemberRole;
  /**
   * The seat this player ALSO holds at the staff table — an owner, coach or
   * staff member who added themselves to the roster. Such a person is two rows
   * of `program_roster_full` sharing a `userId`: this player row, and a staff
   * row. Null on every staff row and on a player who is only a player.
   */
  staffRole: Exclude<MemberRole, "player"> | null;
  /** "coach" until they claim the profile, then "self". */
  managedBy: "coach" | "self";
  uploadEnabled: boolean;
  classYear: string | null;
  /** Their line in the lineup, or null where the program has never set one. */
  lineupSpot: number | null;
  /** Raw saved hand and backhand ("right", "two-handed"), as the profile reads them. */
  hand: string | null;
  backhand: string | null;
  /** "Aug 20" — when the row appeared, which is what the invite picker shows. */
  addedOn: string;
  /**
   * They bound a login to this profile today.
   *
   * Computed here, not in the browser. A client-side "today" compared against a
   * server-rendered timestamp is a hydration mismatch and a timezone bug in one
   * line — the server and the viewer can disagree about what day it is, and the
   * pill would flicker in or out on first paint.
   */
  claimedToday: boolean;
  /**
   * Another live row on this roster with the same name, when there is exactly
   * one. The roster offers the merge repair from here, because a coach finds a
   * duplicate by looking at the list — not by knowing a tool exists.
   *
   * Null when the name is unique, when three or more rows share it (which is
   * not a duplicate, it is a mess that needs a person), or when both rows are
   * claimed — `merge_program_players` refuses that case, so offering it would
   * be an affordance that always fails.
   */
  duplicateOfPlayerId: string | null;
  /**
   * Set on BOTH rows of a likely-duplicate pair when one of them is a player
   * profile held by the owner, a coach or staff: who holds it. Merging such a
   * pair follows `merge_program_players`' ladder rather than plain staff
   * authority, so the row needs it to decide whether to offer the merge.
   */
  duplicateHolder: {
    role: Exclude<MemberRole, "player">;
    userId: string;
  } | null;
  matchesPlayed: number;
  /**
   * Decided matches, each way. The Record column — "4–1" — is what a coach
   * ranks the list by (Platform Audit `Tb4`), and it was already counted for
   * the profile page; the roster just stopped throwing it away. Practice
   * sessions are in neither, nor in `form`, `recent` or `measures`; they do
   * count in `matchesPlayed` and can be `lastMatch` (`rosterRecordFrom`).
   */
  wins: number;
  losses: number;
  /**
   * The last five matches, oldest first. An unscored one — no winner yet —
   * is `"pending"` rather than left out, so its slot in the strip lines up
   * with the same match's "Analyzing"/"Review score" token in `lastMatch`.
   */
  form: FormBar[];
  lastMatch: RosterMatch | null;
  /** Newest first, at most `DRAWER_WINDOW`. What the drawer reads. */
  recent: RosterRecentMatch[];
  /** Always the four in `ROSTER_DRAWER_MEASURES`, in that order. */
  measures: RosterMeasure[];
}

export interface RosterInvite {
  id: string;
  email: string;
  role: MemberRole;
  /** "Aug 4" — formatted here so the list does not run Intl per render. */
  invitedOn: string;
  /**
   * Who sent it — `program_invites.invited_by`, a `users.id` or null once
   * that account is gone. The Roster table prints "by you" when it is the
   * viewer's, and nothing when it is not: the design draws a coach reading
   * their own invitations, and a row must not credit somebody else's.
   */
  invitedBy: string | null;
  /**
   * `program_invites.player_id` — the roster row this invitation claims, or
   * null for someone new. Resend hands it back to `inviteMember`; dropped, the
   * RPC takes the address for a stranger's and refuses it as a duplicate of
   * the row it was sent to.
   */
  playerId: string | null;
}

export interface RosterData {
  members: RosterMember[];
  /**
   * Outstanding invitations. Always empty for a player — the RLS policy on
   * `program_invites` grants select to staff only, so this needs no branch
   * here. The database is the authority and the page cannot forget to ask it.
   */
  invites: RosterInvite[];
  /** Program-wide default. A member's own flag can still override it. */
  playersCanUpload: boolean;
  /** The ladder `playersCanUpload` is the bottom rung of — for the footer line. */
  uploadPolicy: UploadPolicy;
  /** What the invite dialogs state about the program's account allowance. */
  seats: SeatUsage;
}

export interface SeatUsage {
  seats: number;
  /** Members holding one. */
  used: number;
  /** Unexpired open invites reserving one. */
  pending: number;
}

interface DbRosterRow {
  player_id: string;
  profile_id: string | null;
  user_id: string | null;
  display_name: string | null;
  email: string | null;
  role: string;
  class_year: string | null;
  lineup_spot: number | null;
  managed_by: string;
  /** `coalesce(users.hand, program_players.hand)` — the claimed player's own once claimed. */
  hand?: string | null;
  backhand?: string | null;
  upload_enabled: boolean;
  joined_at: string;
  claimed_at: string | null;
}

export interface DbMatchRow {
  id: string;
  player1_id: string | null;
  player2_id: string | null;
  player1_name: string | null;
  player2_name: string | null;
  score: MatchScore | null;
  date: string | null;
  tournament_name: string | null;
  /** Only to recognise a practice session (`countsTowardRecord`). */
  match_type: string | null;
  /** `matches.scouting`: read so a scouting match can be left out (`countsTowardRecord`). */
  scouting?: boolean | null;
}

/**
 * One side of one match from `match_stats_with_percentages`, carrying the
 * drawer's four measure columns. Indexed rather than named because the
 * column list is `ROSTER_DRAWER_MEASURES`, and a `numeric` column arrives
 * from PostgREST as a string — `pct()` parses each one at the read.
 */
interface DbStatRow {
  match_id: string;
  is_player1: boolean;
  [measure: string]: unknown;
}

/**
 * Whether `iso` falls on the same calendar day as `now`, read in `timeZone`.
 *
 * Used to take neither argument: it read `new Date()` directly and compared
 * with the `Date` object's own local getters, which is the SERVER's zone —
 * UTC on Vercel — regardless of which program's "today" was being asked
 * about. `getRosterData` reads it with the program's own zone and the one
 * `now` its whole read is built on; a second clock here is exactly the
 * failure `getTeamHomeData`'s single-clock comment exists to prevent. See
 * `zonedDayString`.
 */
function isToday(iso: string | null, now: Date, timeZone: string): boolean {
  if (!iso) return false;
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return false;
  return zonedDayString(then, timeZone) === zonedDayString(now, timeZone);
}

/** One match as it bears on one of the two people who played it. */
export interface MemberResult {
  match: DbMatchRow;
  isPlayer1: boolean;
  /** Always null for a practice session: it has no result to mark. */
  won: boolean | null;
  /** A practice session — listed, never counted. */
  practice: boolean;
  /** This side's drawer measures, keyed like `RosterRecentMatch.values`. */
  values: Record<string, number | null>;
}

/** How many recent matches the form ticks look at. */
const FORM_WINDOW = 5;

/**
 * How many matches the drawer plots, lists from, and averages over.
 *
 * Six, from the design — the sparkline is "six-match" by name and its stat
 * header says "last 6" out loud, which is what lets this window differ from
 * `FORM_WINDOW` without two numbers silently claiming to be the same one.
 */
const DRAWER_WINDOW = 6;

/** No stats for a side: every drawer measure null, in one object. */
function emptyValues(): Record<string, number | null> {
  return Object.fromEntries(ROSTER_DRAWER_MEASURES.map((m) => [m.key, null]));
}

/**
 * Every program match, filed under each roster member who played it.
 *
 * `matches` newest first, and each member's list keeps that order. A practice
 * session is filed like any other match — it is still a match the member
 * played, and `matchesPlayed` and the "Last match" cell list it — but with
 * `won: null` and `practice: true`, so `rosterRecordFrom` can leave it out of
 * everything that counts. A teammate practice carries roster ids in BOTH
 * seats (T5); each player gets it once, and a match whose two seats resolve
 * to the same member is filed once, not twice.
 *
 * Exported for `tests/practice-excluded-from-team.spec.ts`. Pure: no I/O.
 */
export function memberResultsByPlayer(
  matches: readonly DbMatchRow[],
  canonical: ReadonlyMap<string, string>,
  valuesByPlayer: ReadonlyMap<string, Record<string, number | null>>,
): Map<string, MemberResult[]> {
  const resultsByMember = new Map<string, MemberResult[]>();
  for (const match of matches) {
    const practice = !countsTowardRecord(match);
    const filed = new Set<string>();
    for (const [rawId, isPlayer1] of [
      [match.player1_id, true],
      [match.player2_id, false],
    ] as const) {
      if (!rawId) continue;
      const userId = canonical.get(rawId) ?? rawId;
      if (filed.has(userId)) continue;
      filed.add(userId);
      const list = resultsByMember.get(userId) ?? [];
      list.push({
        match,
        isPlayer1,
        won: practice ? null : matchOutcome(match.score, isPlayer1),
        practice,
        values:
          valuesByPlayer.get(statKey(match.id, isPlayer1)) ?? emptyValues(),
      });
      resultsByMember.set(userId, list);
    }
  }
  return resultsByMember;
}

/**
 * What one member's matches add up to on the roster: the Record column, the
 * form strip, and the drawer's windows (which also feed Team Home's movers).
 *
 * **Practice never counts** — not as a win or a loss, not as a form slot, not
 * in the measures. Filtering here, once, keeps the four from disagreeing about
 * which matches they read.
 *
 * Exported for `tests/practice-excluded-from-team.spec.ts`. Pure: no I/O.
 */
export function rosterRecordFrom(results: readonly MemberResult[]): {
  wins: number;
  losses: number;
  form: FormBar[];
  recentResults: MemberResult[];
  earlierResults: MemberResult[];
} {
  const counted = results.filter((r) => !r.practice);
  let wins = 0;
  let losses = 0;
  for (const result of counted) {
    if (result.won === true) wins++;
    else if (result.won === false) losses++;
  }
  return {
    wins,
    losses,
    // Reversed so the strip reads left to right in the order the season was
    // played, which is how a coach reads a run of results out loud. Windowed
    // over every counted match, not the decided ones — an unscored match still
    // takes its slot in the strip (as `"pending"`), rather than vanishing and
    // letting an older, already-settled match slide in to replace it.
    form: counted
      .slice(0, FORM_WINDOW)
      .reverse()
      .map((r) =>
        playerFormBar({
          id: r.match.id,
          date: r.match.date,
          score: r.match.score,
          isPlayer1: r.isPlayer1,
          won: r.won,
          event: r.match.tournament_name,
          opponent: r.isPlayer1 ? r.match.player2_name : r.match.player1_name,
        }),
      ),
    // Newest first, so the first slice is what the drawer plots and the rest
    // is the season it is measured against.
    recentResults: counted.slice(0, DRAWER_WINDOW),
    earlierResults: counted.slice(DRAWER_WINDOW),
  };
}

/**
 * "ana.vasquez@school.edu" → "ana.vasquez", for a seat-holder with no name yet.
 *
 * Only reachable for STAFF now. A player row comes from `program_players`,
 * whose first and last names are NOT NULL and non-empty by constraint — the
 * coach typed them, which is the whole Add player form. That is deliberate:
 * six separate fallback ladders in this app terminated in an email address,
 * and a coach-managed player may have none.
 */
function fallbackName(email: string | null): string {
  if (!email) return "Unnamed member";
  return email.split("@")[0] || email;
}

// Staff first, then players by lineup, each group alphabetical where nothing
// else separates them. Ordering by `joined_at` would put the owner first only
// by accident of being the first to join, and a roster is read to find a
// person, not to see who arrived when. An unranked player sorts after a
// ranked one: a null is "we have not decided", not "line zero".
const ROLE_RANK: Record<string, number> = {
  owner: 0,
  coach: 1,
  staff: 2,
  player: 3,
};

function byRosterOrder(
  a: Pick<RosterMember, "role" | "lineupSpot" | "name">,
  b: Pick<RosterMember, "role" | "lineupSpot" | "name">,
): number {
  if (ROLE_RANK[a.role] !== ROLE_RANK[b.role])
    return ROLE_RANK[a.role] - ROLE_RANK[b.role];
  if (a.lineupSpot !== b.lineupSpot) {
    if (a.lineupSpot === null) return 1;
    if (b.lineupSpot === null) return -1;
    return a.lineupSpot - b.lineupSpot;
  }
  return a.name.localeCompare(b.name);
}

/** Staff who also play: the login's staff role, keyed by the login. */
function staffRoles(
  rows: readonly Pick<DbRosterRow, "role" | "user_id">[],
): Map<string, Exclude<MemberRole, "player">> {
  const staffRoleByUser = new Map<string, Exclude<MemberRole, "player">>();
  for (const row of rows) {
    if (row.role !== "player" && row.user_id) {
      staffRoleByUser.set(
        row.user_id,
        row.role as Exclude<MemberRole, "player">,
      );
    }
  }
  return staffRoleByUser;
}

/**
 * Who is on the roster, and nothing they have played: what a player profile
 * needs of the squad (the header's walk, the photo, Edit player).
 */
export type RosterSquadMember = Pick<
  RosterMember,
  | "playerId"
  | "profileId"
  | "userId"
  | "name"
  | "avatarUrl"
  | "role"
  | "staffRole"
  | "lineupSpot"
>;

/**
 * The squad in `getRosterData`'s order, from the roster RPC and the photos
 * alone. `getRosterData` also reads every match of the program, their
 * statistics, invitations and seats, and catches up with the vendor first;
 * a player profile draws none of that, and waited for all of it on every
 * request before it could draw its frame.
 */
export const getRosterSquad = cache(async function getRosterSquad(
  programId: string,
): Promise<RosterSquadMember[]> {
  const supabase = await createClient();
  const [{ data, error }, avatars] = await Promise.all([
    getRosterRows(programId),
    getMemberAvatarUrls(supabase, programId),
  ]);
  if (error) throw new Error("Could not load roster", { cause: error });
  const rows = (data ?? []) as DbRosterRow[];
  const staffRoleByUser = staffRoles(rows);
  return rows
    .map((row) => rosterIdentity(row, staffRoleByUser, avatars))
    .sort(byRosterOrder);
});

/** The part of a `RosterMember` that is who they are. */
function rosterIdentity(
  row: DbRosterRow,
  staffRoleByUser: ReadonlyMap<string, Exclude<MemberRole, "player">>,
  avatars: ReadonlyMap<string, string>,
): RosterSquadMember {
  return {
    playerId: row.player_id,
    profileId: row.profile_id,
    userId: row.user_id,
    name: row.display_name?.trim() || fallbackName(row.email),
    avatarUrl: row.user_id ? (avatars.get(row.user_id) ?? null) : null,
    role: row.role as MemberRole,
    staffRole:
      row.role === "player" && row.user_id
        ? (staffRoleByUser.get(row.user_id) ?? null)
        : null,
    lineupSpot: row.lineup_spot,
  };
}

export const getRosterData = cache(async function getRosterData(
  programId: string,
): Promise<RosterData> {
  const supabase = await createClient();

  // The one clock this read's "claimed today" pill is computed on — see
  // `isToday`.
  const now = new Date();

  // Every one of these has to land before a single row renders, and no branch
  // depends on another — so they go together rather than in the sequence the
  // page happens to display them in. Only the last has an internal order.
  const [
    rosterResult,
    seatResult,
    invitesResult,
    programResult,
    matchesResult,
    avatars,
  ] = await Promise.all([
    // One call for both kinds of roster row. `program_roster` still exists and
    // is deliberately untouched — it is the SEAT list, which Settings › Team
    // and the usage breakdown want, and changing its shape would have broken
    // five call sites in the migration that introduced the concept.
    supabase.rpc("program_roster_full", { p_program_id: programId }),
    supabase.rpc("program_seat_usage", { p_program_id: programId }),
    supabase
      .from("program_invites")
      .select("id, email, role, created_at, invited_by, player_id")
      .eq("program_id", programId)
      .is("accepted_at", null)
      .order("created_at", { ascending: false }),
    supabase
      .from("programs")
      .select("players_can_upload, upload_policy, time_zone")
      .eq("id", programId)
      .maybeSingle(),
    // The measures need the match ids, so they cannot join the siblings
    // above — but they have no reason to wait on them either. Chained inside
    // the `Promise.all` it costs `matches + stats`, not `all five + stats`.
    (async () => {
      const { data, error } = await supabase
        .from("matches")
        .select(
          "id, player1_id, player2_id, player1_name, player2_name, score, date, tournament_name, match_type, scouting",
        )
        .eq("program_id", programId)
        // `nullsFirst` is not a detail here: Postgres puts NULLs first on a
        // DESC sort, so an undated row would take the front of every member's
        // list and be reported as their last match.
        .order("date", { ascending: false, nullsFirst: false });

      if (error)
        throw new Error("Could not load roster matches", { cause: error });
      const rows = (data ?? []) as DbMatchRow[];
      if (rows.length === 0) return { matches: rows, stats: [] as DbStatRow[] };

      // The drawer's four columns, and only those — `PLAYER_MEASURES` has
      // ten, and the other six belong to the profile page.
      const columns = [
        "match_id",
        "is_player1",
        ...ROSTER_DRAWER_MEASURES.map((m) => m.key),
      ];
      const { data: stats, error: statsError } = await supabase
        .from("match_stats_with_percentages")
        .select(columns.join(", "))
        // Scouting film seats nobody on the roster, so it has no stats to file.
        .in(
          "match_id",
          rows.filter((m) => !isScoutingMatch(m)).map((m) => m.id),
        );
      if (statsError)
        throw new Error("Could not load roster statistics", {
          cause: statsError,
        });
      return {
        matches: rows,
        stats: (stats ?? []) as unknown as DbStatRow[],
      };
    })(),
    getMemberAvatarUrls(supabase, programId),
  ]);

  const error =
    rosterResult.error ??
    seatResult.error ??
    invitesResult.error ??
    programResult.error;
  if (error) throw new Error("Could not load roster", { cause: error });
  const { matches, stats } = matchesResult;

  // The program's own zone for "claimed today" — the same column Team Home
  // reads through `getTeamSettings`, ridden along on the select above rather
  // than a second query. Falls back to the column's own default for a program
  // whose row somehow did not come back.
  const timeZone = programResult.data?.time_zone ?? "UTC";

  // Keyed on the view's natural key, the way every other reader of this table
  // does — one `set` per row rather than a read-modify-write of a pair.
  const valuesByPlayer = new Map<string, Record<string, number | null>>();
  for (const row of stats) {
    valuesByPlayer.set(
      statKey(row.match_id, row.is_player1),
      Object.fromEntries(
        ROSTER_DRAWER_MEASURES.map((m) => [
          m.key,
          pct(row[m.key] as string | number | null | undefined),
        ]),
      ),
    );
  }

  // One pass, indexed by player, rather than a scan of every program match per
  // member: a squad of twenty over a season of three hundred matches is six
  // thousand comparisons for an answer each match already carries. `matches`
  // arrived newest first, so each list keeps that order and every window below
  // is a slice from the front.
  const rows = (rosterResult.data ?? []) as DbRosterRow[];

  // Both eras of player id resolve to the same roster row — the shared rule,
  // in `lib/data/roster-ids.ts`, which Team Home asks the membership half of.
  // It used to be spelled out here and read `player_id` only over there, and
  // that is precisely the drift the file exists to end: a claimed player's
  // pre-claim matches counted on this page and went unattributed on that one.
  const canonical = canonicalRosterIds(rows);

  const resultsByMember = memberResultsByPlayer(
    matches,
    canonical,
    valuesByPlayer,
  );

  // The newest match a member has may still be analyzing — a video the coach
  // uploaded that has not come back. One batched read of `processing_jobs`,
  // keyed on those latest match ids, so the "Last match" cell can carry a live
  // "Analyzing" chip instead of an empty result. A match with no job row (a file
  // import, a hand-scored line) is absent from the map and reads as settled —
  // exactly the fallback `loadMatchAnalysis` documents.
  const latestMatchIds = rows
    .map((row) => resultsByMember.get(row.player_id)?.[0]?.match.id)
    .filter((id): id is string => Boolean(id));
  // Same vendor catch-up the matches list runs, so a job the vendor has
  // started reads Analyzing here too rather than Queued. Never fatal.
  await reconcileBeforePageRead(latestMatchIds, "roster");
  const analysisByMatch = await loadMatchAnalysis(supabase, latestMatchIds);

  const staffRoleByUser = staffRoles(rows);

  const members: RosterMember[] = rows.map((row) => {
    const results = resultsByMember.get(row.player_id) ?? [];

    // Practice is in `results` (it is listed) and out of all of these.
    const { wins, losses, form, recentResults, earlierResults } =
      rosterRecordFrom(results);
    const measures: RosterMeasure[] = ROSTER_DRAWER_MEASURES.map((measure) => {
      // Whole points: this sits beside a set score, and "63.4%" claims a
      // precision a six-match window does not have.
      const value = meanOfPresent(
        recentResults.map((r) => r.values[measure.key]),
        0,
      );
      const earlier = meanOfPresent(
        earlierResults.map((r) => r.values[measure.key]),
        0,
      );
      return {
        key: measure.key,
        label: measure.label,
        pill: measure.pill,
        value,
        trend: value === null || earlier === null ? null : value - earlier,
      };
    });

    const latest = results[0];
    const latestJob = latest ? analysisByMatch.get(latest.match.id) : undefined;

    return {
      ...rosterIdentity(row, staffRoleByUser, avatars),
      email: row.email,
      managedBy:
        row.managed_by === "coach" ? ("coach" as const) : ("self" as const),
      uploadEnabled: row.upload_enabled,
      classYear: row.class_year,
      hand: row.hand ?? null,
      backhand: row.backhand ?? null,
      addedOn: shortDate(row.joined_at),
      claimedToday: isToday(row.claimed_at, now, timeZone),
      // Filled in below, once every row is known.
      duplicateOfPlayerId: null,
      duplicateHolder: null,
      matchesPlayed: results.length,
      wins,
      losses,
      form,
      lastMatch: latest
        ? {
            opponent: shortName(
              (latest.isPlayer1
                ? latest.match.player2_name
                : latest.match.player1_name) ?? "Unknown",
            ),
            // `swap` when this member is stored as player2, so the games and the
            // tiebreak digits flip together — the perspective rule
            // `buildScoreString` used to carry, now shared with `<ScoreLine>`.
            sets: scoreSetsFrom(latest.match.score, {
              swap: !latest.isPlayer1,
            }),
            won: latest.won,
            analysis:
              latestJob && isLiveUpdating(latestJob.status)
                ? {
                    status: latestJob.status,
                    uploadPercent: latestJob.uploadPercent,
                  }
                : null,
            date: formatMatchDayShort(latest.match.date),
          }
        : null,
      recent: recentResults.map((r) => ({
        id: r.match.id,
        opponent: shortName(
          (r.isPlayer1 ? r.match.player2_name : r.match.player1_name) ??
            "Unknown",
        ),
        sets: scoreSetsFrom(r.match.score, { swap: !r.isPlayer1 }),
        won: r.won,
        date: formatMatchDayShort(r.match.date),
        values: r.values,
      })),
      measures,
    };
  });

  // ── Likely duplicates ─────────────────────────────────────────────────────
  // Same normalized name, exactly two live player rows, not both claimed. The
  // same comparison `normalized_person_name` makes in SQL, so the affordance
  // and the function that backs it agree about what a duplicate is. That
  // comparison now lives in `person-name.ts`, because Add player's warning has
  // to ask the same question before the second row exists.
  const byName = new Map<string, RosterMember[]>();
  for (const member of members) {
    if (member.role !== "player") continue;
    const key = normalizedPersonName(member.name);
    byName.set(key, [...(byName.get(key) ?? []), member]);
  }
  for (const pair of byName.values()) {
    if (pair.length !== 2) continue;
    if (pair.every((m) => m.managedBy === "self")) continue;
    pair[0].duplicateOfPlayerId = pair[1].playerId;
    pair[1].duplicateOfPlayerId = pair[0].playerId;
    const held = pair.find((m) => m.staffRole !== null && m.userId !== null);
    if (held?.staffRole && held.userId) {
      const holder = { role: held.staffRole, userId: held.userId };
      pair[0].duplicateHolder = holder;
      pair[1].duplicateHolder = holder;
    }
  }

  members.sort(byRosterOrder);

  return {
    members,
    invites: (invitesResult.data ?? []).map((row) => ({
      id: row.id as string,
      email: row.email as string,
      role: row.role as MemberRole,
      invitedOn: shortDate(row.created_at as string),
      invitedBy: (row.invited_by as string | null) ?? null,
      playerId: (row.player_id as string | null) ?? null,
    })),
    playersCanUpload: Boolean(programResult.data?.players_can_upload),
    uploadPolicy:
      (programResult.data?.upload_policy as UploadPolicy | undefined) ??
      "everyone",
    // A row-returning function: PostgREST hands back an array of one.
    seats: (Array.isArray(seatResult.data)
      ? seatResult.data[0]
      : seatResult.data) ?? {
      seats: 0,
      used: 0,
      pending: 0,
    },
  };
});

/**
 * A player who used to be on the roster.
 *
 * What `program_former_players` returns, shaped for the Add player dialog's
 * "already been here" check. `matchCount` is what makes restoring worth
 * offering over adding fresh: a coach retyping a name that already has
 * matches attached would otherwise get a second, historyless profile.
 */
export interface FormerPlayer {
  profileId: string;
  name: string;
  email: string | null;
  /** "Aug 20" — formatted with the same `shortDate` helper `addedOn` uses. */
  archivedOn: string;
  matchCount: number;
}

interface DbFormerPlayerRow {
  profile_id: string;
  display_name: string;
  email: string | null;
  archived_at: string;
  match_count: number | string;
}

/**
 * The players archived off a program's roster, most recently removed first.
 *
 * Read through the RPC rather than a server-client `select` on
 * `program_players`, for the reason `program_former_players`'s own comment
 * gives: the roster page reads pooled data through SECURITY DEFINER
 * functions, and a staff member's visibility of an archived player's matches
 * under `visible_match_ids()` is not something the Add player dialog should
 * depend on.
 *
 * `archivedOn` is formatted here rather than in the browser — the same reason
 * `addedOn` above is: a client-rendered date next to a server-rendered page
 * is a hydration mismatch waiting for a viewer in a different time zone.
 *
 * A null or errored RPC result yields an empty list rather than throwing —
 * this is a secondary lookup the Add player dialog uses for a courtesy note,
 * not something the roster page's own load should fail over.
 */
export async function getFormerPlayers(
  programId: string,
): Promise<FormerPlayer[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("program_former_players", {
    p_program_id: programId,
  });

  if (error || !data) return [];

  return (data as DbFormerPlayerRow[]).map((row) => ({
    profileId: row.profile_id,
    name: row.display_name,
    email: row.email,
    archivedOn: shortDate(row.archived_at),
    matchCount: Number(row.match_count),
  }));
}

/**
 * The program's live join link for the Roster's Invite popover — the same
 * `TeamJoinLink` Settings › Teams reads, through the same
 * `loadProgramJoinLink` query.
 *
 * Names the link's maker off `getRosterData`, which is `cache()`d, so this
 * shares the page's roster read rather than repeating it, and the link row is
 * requested beside it rather than after. Staff-only under RLS: a player reads
 * null, and the page does not ask for one.
 */
export async function getRosterJoinLink(
  programId: string,
  viewerId: string,
): Promise<TeamJoinLink | null> {
  const supabase = await createClient();
  return loadProgramJoinLink(
    supabase,
    programId,
    getRosterData(programId).then((roster) => ({
      viewerId,
      nameOf: (userId: string) =>
        roster.members.find((member) => member.userId === userId)?.name ?? null,
    })),
  );
}
