import { normalizedPersonName } from "@/lib/data/person-name";
import {
  PERSONAL_OPPONENT_MEASURE_KEYS,
  UNKNOWN_OPPONENT_NAME,
  byDateDescending,
  groupPersonalOpponents,
  personalOpponentKey,
  type PersonalOpponent,
  type PersonalOpponentForm,
  type PersonalOpponentMatchInput,
  type PersonalOpponentMeasure,
  type PersonalOpponentRecentMatch,
} from "@/lib/data/personal-opponents";
import { PLAYER_MEASURES } from "@/lib/data/player-measures";
import { canonicalRosterIds } from "@/lib/data/roster-ids";
import { isScoutingMatch } from "@/lib/matches/match-type";

/**
 * The team workspace's opponents: every match a program's players have
 * played, grouped by who was on the other side of the net, with who on the
 * roster faced them.
 *
 * Pure — no Supabase, no clock, no `cache()`. `team-opponents-server.ts` does
 * the reading; everything that turns those rows into a page lives here, where
 * a spec can call it.
 *
 * ── Composed, not re-implemented ────────────────────────────────────────────
 * There is one grouping algorithm and it is `groupPersonalOpponents`. A team
 * row is that function over the whole program's matches read from player
 * one's seat; a `facedBy` entry is the same function over one roster player's
 * subset. Records, form, the recent window and the four measures therefore
 * cannot disagree between the personal page, the team row and the chip that
 * narrows it. What this module adds is only what a team has and a person does
 * not: who played, the opponent's program, and which matches the viewer may
 * edit.
 *
 * ── Scouting film ───────────────────────────────────────────────────────────
 * A scouting match (`isScoutingMatch`) is staff film of two players who are
 * both somebody else's, so it has no roster seat and is never a meeting. It is
 * split off before attribution and never reaches `groupPersonalOpponents`:
 * it adds nothing to a Record, a head-to-head, form, measures, the totals'
 * matches or the "no roster player" count. What it does add is people — both
 * of its seats, except one at the workspace's own program: our own players
 * are not opponents. A seat is one person by its `scouted_players` id (the
 * team's own row for them, `20261129090000_scouted_players.sql`), else by its
 * normalised name at its school (`groupFilmSeats`). A player the roster has also met is the one row they
 * already had, with the film's id beside it, and a player seen only on film
 * is a row of their own with `scoutingOnly` set and an empty record.
 *
 * ── Faced and scouted: one row ──────────────────────────────────────────────
 * The two ids are different tables' — a meeting's `opponent_player_id` is a
 * `program_players` row, a film seat's a `scouted_players` row — so no id
 * joins them. `facedRowFor()` does, within this team, by school plus
 * normalised name: the same name at the same school is the same person, the
 * same name at two different KNOWN schools is two people, and where one side
 * names no school the name alone joins them only when it points at exactly
 * one row. A guess between two candidates is never made — in either
 * direction: where two different scouted players (two `scouted_players` ids,
 * or groups naming two different known schools) would land on one faced row,
 * which can only be one that names no school, none of them does and each
 * keeps a row of their own (`filmClaimsConflict`).
 *
 * Not to be confused with `opponents-server.ts` — the program directory and
 * pooled public-record loaders, live elsewhere and keyed by program.
 */

/** The opponent's program, as the table's Program cell and the profile draw it. */
export interface TeamOpponentProgram {
  id: string;
  schoolName: string;
  /** `programs.school_abbrev`; null where the directory has none. */
  shortCode: string | null;
  /** Public URL of the crest, resolved by the loader; null for none. */
  crestUrl: string | null;
  conference: string | null;
  division: string | null;
}

/**
 * One team match, as the loader read it.
 *
 * The team's side is ALWAYS player one, so there is no `isUserPlayer1` to
 * pass: `player1_id` names the roster player and `player2_name` the opponent.
 */
export interface TeamOpponentMatchInput extends Omit<
  PersonalOpponentMatchInput,
  "isUserPlayer1"
> {
  /**
   * `matches.player1_id`, exactly as stored. It holds two id spaces (a
   * `program_players.id` or, on a claimed player's older rows, their login),
   * so it is folded through `canonicalRosterIds` here and never normalised
   * anywhere else.
   */
  player1_id: string | null;
  /**
   * `matches.player2_id`, exactly as stored. Null for every outside opponent
   * (that column is an arm of the `matches` SELECT policy); a roster id only
   * for a TEAMMATE, in a practice set between two players of this program —
   * which is how `groupTeamOpponents` knows to leave the match out. Optional
   * so a reader that never selected it reads as "no seat".
   */
  player2_id?: string | null;
  /** `matches.created_by` — who may edit the match from this page. */
  created_by: string | null;
  /** The directory program on the match; either/or with `opponent_school`. */
  opponent_program: TeamOpponentProgram | null;
  /** The school as somebody typed it, when the match names no program. */
  opponent_school: string | null;
  /**
   * `matches.opponent_unattached` — said on purpose: no school or club.
   * Optional so a reader that never selected it reads as "not said".
   */
  opponent_unattached?: boolean;
  /**
   * `matches.scouting`. A scouting row is film, not a meeting: both of its
   * seats are listed and it counts toward nothing. Optional so a reader that
   * never selected it reads as "not scouting".
   */
  scouting?: boolean | null;
  /**
   * Seat one's `scouted_players` row (`matches.scouted_player1_id`) on a
   * scouting match; null for a name-only seat.
   */
  scouted_player1_id?: string | null;
  /** Seat two's (`matches.scouted_player2_id`), likewise. */
  scouted_player2_id?: string | null;
  /** Seat one's directory program on a scouting match (`player1_program_id`). */
  player1_program?: TeamOpponentProgram | null;
  /** Seat one's school as typed on a scouting match (`player1_school`). */
  player1_school?: string | null;
  /** `matches.player_hand` — seat one's hand, read here only on a scouting match. */
  player1_hand?: string | null;
  /** `matches.player_backhand` — seat one's backhand, likewise. */
  player1_backhand?: string | null;
}

/** One person on the roster, as far as this page draws them. */
export interface TeamOpponentRosterPlayer {
  /** `program_roster_full.player_id` — the id their matches carry. */
  playerId: string;
  /** The login bound to the row, when there is one. */
  userId: string | null;
  name: string;
  photoUrl: string | null;
}

/** A recent meeting, plus which of ours played it. */
export interface TeamOpponentRecentMatch extends PersonalOpponentRecentMatch {
  /** The roster row's canonical `playerId`. */
  rosterPlayerId: string;
}

/** One roster player's own history against one opponent. */
export interface TeamOpponentFacedBy {
  playerId: string;
  name: string;
  firstName: string;
  photoUrl: string | null;
  wins: number;
  losses: number;
  played: number;
  analyzed: number;
  /** Their last five meetings, oldest first. */
  form: PersonalOpponentForm[];
  /** Their meetings, newest first, at most six. */
  recent: TeamOpponentRecentMatch[];
  /** The four measures over their meetings alone. */
  measures: PersonalOpponentMeasure[];
}

export interface TeamOpponent extends Omit<PersonalOpponent, "recent"> {
  /**
   * The program on the most recent match that carries one — a directory
   * program outranks a typed school however old it is, because it is the only
   * one of the two anybody chose from a list. Null when no match has one.
   */
  program: TeamOpponentProgram | null;
  /**
   * The school as typed on the most recent match that has one, and only when
   * `program` is null. Null when nobody has said where they play.
   */
  school: string | null;
  /**
   * Somebody said they play for no school or club — only ever true when
   * `program` and `school` are both null, so a team said anywhere outranks it.
   */
  unattached: boolean;
  /** Newest first, at most six, across every roster player. */
  recent: TeamOpponentRecentMatch[];
  /** Every meeting's id, newest first. */
  matchIds: string[];
  /** The subset of `matchIds` the viewer created. */
  editableMatchIds: string[];
  /** One entry per roster player who met them: most matches first, then name. */
  facedBy: TeamOpponentFacedBy[];
  /**
   * Seen only on scouting film: nobody on the roster has met them, so the
   * record is empty (`played` 0, no form, no recent, no `facedBy`) and
   * `lastMatch` is the newest film that seats them. False for anyone with a
   * meeting, however much film there is of them too.
   */
  scoutingOnly: boolean;
  /** Every scouting match that seats them, newest first; in no figure above. */
  scoutingMatchIds: string[];
  /**
   * Which seat of each of those films is this opponent, keyed by match id:
   * 1 for `player1_name`'s side, 2 for `player2_name`'s. The seat the profile
   * reads their film from.
   */
  scoutingSeats: Record<string, 1 | 2>;
  /**
   * The team's own `scouted_players` row for them — the id the scouting
   * profile (`/dashboard/opponents/[playerId]`) opens on. Null when no film
   * seat of theirs carries one. Never `opponentPlayerId`, which is a
   * `program_players` id and null on a scouting-only row.
   */
  scoutedPlayerId: string | null;
}

/** The page's headline counts, over exactly the rows the table lists. */
export interface TeamOpponentTotals {
  opponents: number;
  /**
   * Distinct places the listed opponents play: directory programs by id, plus
   * typed schools by name for opponents with no program.
   */
  programs: number;
  matches: number;
  analyzed: number;
  /**
   * Matches whose `player1_id` resolves to nobody on the roster — in none of
   * the figures above, counted so the page can say they exist. A scouting
   * match is never one of them: it has no roster seat by design.
   */
  unattributed: number;
}

export interface TeamOpponentsGrouping {
  /** Sorted by last-match date, newest first. */
  opponents: TeamOpponent[];
  totals: TeamOpponentTotals;
}

/** What a roster row is called when it carries no name at all. */
const UNNAMED_PLAYER = "Unnamed player";

/** Newest first; undated last — the order `groupPersonalOpponents` uses. */
function firstNameOf(name: string): string {
  return name.trim().split(/\s+/)[0] || name;
}

/** A team match read from player one's seat, tagged with who that was. */
interface Attributed {
  input: PersonalOpponentMatchInput;
  source: TeamOpponentMatchInput;
  rosterPlayerId: string;
}

/** One seat of one scouting match: a person on film, not a meeting. */
interface ScoutedSeat {
  matchId: string;
  date: string | null;
  /** 1 for seat one (`player1_name`), 2 for seat two (`player2_name`). */
  seat: 1 | 2;
  /** The seat's `scouted_players` id; null for a name-only seat. */
  playerId: string | null;
  /** As typed, whitespace collapsed; "" when the seat carries no name. */
  name: string;
  hand: string | null;
  backhand: string | null;
  program: TeamOpponentProgram | null;
  school: string | null;
  unattached: boolean;
}

/** Whitespace noise out of a typed name or school. */
function tidy(raw: string | null | undefined): string {
  return (raw ?? "").trim().replace(/\s+/g, " ");
}

/**
 * Both seats of a scouting match. A seat with no id that names nobody is left
 * out, as a meeting naming nobody is, and so is a seat at `ownProgramId`,
 * which is one of ours. Seat one's columns are
 * the scouting-only ones; seat two's school and style are the opponent
 * columns every match has.
 */
function scoutedSeats(
  source: TeamOpponentMatchInput,
  ownProgramId: string | null,
): ScoutedSeat[] {
  const seats = [
    {
      seat: 1 as const,
      playerId: source.scouted_player1_id ?? null,
      name: source.player1_name,
      hand: source.player1_hand ?? null,
      backhand: source.player1_backhand ?? null,
      program: source.player1_program ?? null,
      school: source.player1_school ?? null,
      unattached: false,
    },
    {
      seat: 2 as const,
      playerId: source.scouted_player2_id ?? null,
      name: source.player2_name,
      hand: source.opponent_hand,
      backhand: source.opponent_backhand,
      program: source.opponent_program,
      school: source.opponent_school,
      unattached: source.opponent_unattached === true,
    },
  ];
  return seats.flatMap((seat): ScoutedSeat[] => {
    if (!seat.playerId && !normalizedPersonName(seat.name)) return [];
    if (ownProgramId !== null && seat.program?.id === ownProgramId) return [];
    return [
      {
        matchId: source.id,
        date: source.date,
        seat: seat.seat,
        playerId: seat.playerId,
        name: tidy(seat.name),
        hand: seat.hand,
        backhand: seat.backhand,
        program: seat.program,
        school: tidy(seat.school) || null,
        unattached: seat.unattached,
      },
    ];
  });
}

const MEASURE_LABELS = new Map(PLAYER_MEASURES.map((m) => [m.key, m.label]));

/** Where somebody plays, as far as anybody said: a program, a typed school, or neither. */
interface SchoolSaid<P extends SchoolProgram = TeamOpponentProgram> {
  program: P | null;
  school: string | null;
}

/** As much of a directory program as telling schools apart needs. */
type SchoolProgram = Pick<TeamOpponentProgram, "id" | "schoolName">;

/** Newest seat first; the program on the newest that has one, else the typed school. */
function schoolOfSeats<P extends SchoolProgram>(
  sorted: readonly SchoolSaid<P>[],
): SchoolSaid<P> {
  const program = sorted.find((s) => s.program)?.program ?? null;
  return {
    program,
    school: program
      ? null
      : (sorted.map((s) => s.school).find((typed) => typed) ?? null),
  };
}

/** True when nobody said where they play. */
function schoolUnknown(said: SchoolSaid<SchoolProgram>): boolean {
  return !said.program && !said.school;
}

/**
 * The same school: the same directory program, or the same name once case
 * and spacing are out. A typed school is compared with a program by the
 * program's own name, so "Rival College" typed on one match and picked from
 * the directory on another is one school.
 */
function sameSchool(
  a: SchoolSaid<SchoolProgram>,
  b: SchoolSaid<SchoolProgram>,
): boolean {
  if (a.program && b.program) return a.program.id === b.program.id;
  const nameOf = (said: SchoolSaid<SchoolProgram>) =>
    normalizedPersonName(said.program?.schoolName ?? said.school);
  const one = nameOf(a);
  return one !== "" && one === nameOf(b);
}

/** What `groupFilmSeats` tells people apart by. */
export interface FilmSeatIdentity extends SchoolSaid<SchoolProgram> {
  /** The seat's `scouted_players` id; null for a name-only seat. */
  playerId: string | null;
  name: string | null;
}

/**
 * Film seats grouped into people, keyed for the list. Pass them newest first.
 *
 * - `scouted:<id>`: a recorded player, whatever is typed on each film.
 * - `film:<name>` and the school: a name-only seat. The same name at two
 *   known schools is two people. Never `name:<name>`, a faced row's key,
 *   which a same-named player at another school may hold on the page.
 *
 * A name-only group folds into the group with its name and its school (or,
 * like it, no school at all) when there is exactly one: a recorded player, or
 * for a typed school the directory program of that name. Two candidates are
 * never chosen between. A seat naming nobody, with no id, is in no group.
 */
export function groupFilmSeats<T extends FilmSeatIdentity>(
  seats: readonly T[],
): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  const nameOnly: { key: string; name: string; said: FilmSeatIdentity }[] = [];
  for (const seat of seats) {
    const name = normalizedPersonName(seat.name);
    if (!seat.playerId && !name) continue;
    const school = seat.program
      ? `|id:${seat.program.id}`
      : schoolUnknown(seat)
        ? ""
        : `|school:${normalizedPersonName(seat.school)}`;
    const key = seat.playerId
      ? `scouted:${seat.playerId}`
      : `film:${name}${school}`;
    const group = groups.get(key);
    if (group) group.push(seat);
    else {
      groups.set(key, [seat]);
      if (!seat.playerId) nameOnly.push({ key, name, said: seat });
    }
  }

  // Programs first, so a typed school meets them already folded and one
  // player is one candidate.
  const rank = (said: FilmSeatIdentity) => (said.program ? 0 : 1);
  nameOnly.sort((a, b) => rank(a.said) - rank(b.said));
  for (const { key, name, said } of nameOnly) {
    const candidates = [...groups].filter(([otherKey, other]) => {
      const otherSaid = schoolOfSeats(other);
      const recorded = other.some((s) => s.playerId);
      if (otherKey === key || (!recorded && !otherSaid.program)) return false;
      return (
        other.some((s) => normalizedPersonName(s.name) === name) &&
        (schoolUnknown(said)
          ? schoolUnknown(otherSaid)
          : sameSchool(said, otherSaid))
      );
    });
    if (candidates.length !== 1) continue;
    candidates[0][1].push(...groups.get(key)!);
    groups.delete(key);
  }
  return groups;
}

/**
 * The faced row a group of film seats belongs on, or null for "a row of
 * their own" — see "Faced and scouted: one row" above.
 *
 * Only rows with the same normalised name are candidates. Among them:
 * - one whose school is the film's school is the person, whatever else is
 *   listed;
 * - failing that, a row is possible only where one side names no school,
 *   and it is taken only when it is the single such row. Two different known
 *   schools are two people and never join.
 */
function facedRowFor(
  name: string,
  said: SchoolSaid,
  facedByName: ReadonlyMap<string, readonly TeamOpponent[]>,
): TeamOpponent | null {
  const normalized = normalizedPersonName(name);
  if (!normalized) return null;
  const sameName = facedByName.get(normalized) ?? [];
  const exact = sameName.find((opponent) => sameSchool(said, opponent));
  if (exact) return exact;
  const possible = sameName.filter(
    (opponent) => schoolUnknown(said) || schoolUnknown(opponent),
  );
  return possible.length === 1 ? possible[0] : null;
}

/** One scouted person's seats, newest first, and where they were said to play. */
interface FilmClaim {
  key: string;
  seats: ScoutedSeat[];
  said: SchoolSaid;
}

/**
 * True when the groups claiming one faced row cannot all be that one person:
 * they carry more than one `scouted_players` id (the team keeps one row per
 * player, so two ids are two people), or two of them name different known
 * schools. `facedRowFor` judges each group alone, so a faced row with no
 * school is "the single such row" for every same-named group at once; this
 * is the check across them.
 */
function filmClaimsConflict(claims: readonly FilmClaim[]): boolean {
  if (claims.length < 2) return false;
  const ids = new Set<string>();
  for (const claim of claims) {
    for (const seat of claim.seats) if (seat.playerId) ids.add(seat.playerId);
  }
  if (ids.size > 1) return true;
  const known = claims
    .map((c) => c.said)
    .filter((said) => !schoolUnknown(said));
  return known.some((said) => !sameSchool(said, known[0]));
}

/** What a set of film seats adds to a row: the films, the seat in each, and the profile id. */
function filmOf(
  unsorted: readonly ScoutedSeat[],
): Pick<
  TeamOpponent,
  "scoutingMatchIds" | "scoutingSeats" | "scoutedPlayerId"
> {
  const seats = [...unsorted].sort((a, b) => byDateDescending(a.date, b.date));
  const scoutingSeats: Record<string, 1 | 2> = {};
  for (const seat of seats) scoutingSeats[seat.matchId] ??= seat.seat;
  return {
    scoutingMatchIds: Object.keys(scoutingSeats),
    scoutingSeats,
    scoutedPlayerId: seats.find((s) => s.playerId)?.playerId ?? null,
  };
}

/**
 * The row for somebody seen only on film: their name, style and school from
 * the newest seat that says each, and an empty record — nothing here was
 * played against the roster.
 */
function scoutingOnlyOpponent(
  key: string,
  unsorted: readonly ScoutedSeat[],
): TeamOpponent {
  const seats = [...unsorted].sort((a, b) => byDateDescending(a.date, b.date));
  const latest = seats[0];
  const { program, school } = schoolOfSeats(seats);
  return {
    key,
    // A `program_players` id, which film never carries: the profile id is
    // `scoutedPlayerId`, from `filmOf` below.
    opponentPlayerId: null,
    name:
      seats.map((s) => s.name).find((n) => n !== "") ?? UNKNOWN_OPPONENT_NAME,
    hand: seats.find((s) => s.hand)?.hand ?? null,
    backhand: seats.find((s) => s.backhand)?.backhand ?? null,
    played: 0,
    analyzed: 0,
    wins: 0,
    losses: 0,
    playedThisSeason: 0,
    form: [],
    // The newest film, so the Last played cell has a date to print and a
    // match to open. No result: the roster did not play it.
    lastMatch: { id: latest.matchId, date: latest.date, won: null, sets: [] },
    measures: PERSONAL_OPPONENT_MEASURE_KEYS.map((measureKey) => ({
      key: measureKey,
      label: MEASURE_LABELS.get(measureKey) ?? measureKey,
      value: null,
      trend: null,
    })),
    program,
    school,
    unattached: !program && !school && seats.some((s) => s.unattached),
    recent: [],
    matchIds: [],
    editableMatchIds: [],
    facedBy: [],
    scoutingOnly: true,
    ...filmOf(seats),
  };
}

/**
 * Group a program's matches by opponent, most recently played first.
 *
 * `season` is the current academic season (`currentSeason(now)`), passed in so
 * this stays free of the clock. `viewerId` decides `editableMatchIds`; null
 * (the default) marks nothing editable.
 *
 * `inputs` may hold scouting matches beside the meetings; they are told apart
 * here (`isScoutingMatch`), so no caller has to split them first.
 * `ownProgramId` is the workspace's program: a film seat there is not listed.
 */
export function groupTeamOpponents(
  inputs: readonly TeamOpponentMatchInput[],
  roster: readonly TeamOpponentRosterPlayer[],
  season: string,
  viewerId: string | null = null,
  ownProgramId: string | null = null,
): TeamOpponentsGrouping {
  const canonical = canonicalRosterIds(
    roster.map((player) => ({
      player_id: player.playerId,
      user_id: player.userId,
    })),
  );
  const rosterById = new Map<string, TeamOpponentRosterPlayer>();
  for (const player of roster) {
    if (!rosterById.has(player.playerId)) {
      rosterById.set(player.playerId, player);
    }
  }

  // ── Who played ────────────────────────────────────────────────────────────
  // The team's side is always player one (live check 2026-10-11: 19/19 team
  // matches have `player1_id` ∈ `program_players.id`, 0 in `users`), so the
  // roster player is `player1_id` folded through `canonicalRosterIds` — which
  // also catches a claimed player's older rows, recorded under their login. An
  // id that resolves to nobody on the roster is not guessed at: the match is
  // left out and counted.
  //
  // A teammate is never an opponent (product decision): a match whose other
  // side is somebody on this roster — by `opponent_player_id` or by a roster
  // id in seat two, the two columns `teammateSeat()` writes — is intra-squad,
  // forms no opponent row and is not counted as unattributed either, whatever
  // its `match_type` says. Both ids go through `canonicalRosterIds`, so a
  // claimed player's login is them too.
  const attributed: Attributed[] = [];
  const scouted: ScoutedSeat[] = [];
  let unattributed = 0;
  for (const source of inputs) {
    // Film, not a meeting: its seats are people to list, never a record, and
    // it has no roster seat to be "unattributed" from. A seat's id is a
    // `scouted_players` row, never a roster one, so one of ours is told by
    // the seat's program instead.
    if (isScoutingMatch(source)) {
      scouted.push(...scoutedSeats(source, ownProgramId));
      continue;
    }
    if (
      (source.opponent_player_id && canonical.has(source.opponent_player_id)) ||
      (source.player2_id && canonical.has(source.player2_id))
    ) {
      continue;
    }
    const rosterPlayerId = source.player1_id
      ? canonical.get(source.player1_id)
      : undefined;
    if (!rosterPlayerId || !rosterById.has(rosterPlayerId)) {
      unattributed += 1;
      continue;
    }
    attributed.push({
      source,
      rosterPlayerId,
      input: {
        id: source.id,
        date: source.date,
        isUserPlayer1: true,
        player1_name: source.player1_name,
        player2_name: source.player2_name,
        opponent_player_id: source.opponent_player_id,
        opponent_hand: source.opponent_hand,
        opponent_backhand: source.opponent_backhand,
        tournament_name: source.tournament_name,
        score: source.score,
        values: source.values,
      },
    });
  }

  const byMatchId = new Map(attributed.map((a) => [a.input.id, a]));
  const withPlayer = (
    recent: readonly PersonalOpponentRecentMatch[],
  ): TeamOpponentRecentMatch[] =>
    recent.map((match) => ({
      ...match,
      rosterPlayerId: byMatchId.get(match.id)!.rosterPlayerId,
    }));

  // ── Who "the same opponent" is ────────────────────────────────────────────
  // The personal key rule, unchanged: `opponent_player_id` when the match has
  // one, else the normalised `player2_name`. Opponents are matched by typed
  // name until matches store `opponent_player_id` (null on every live row as
  // of 2026-10-11), so two spellings beyond whitespace and case are two rows.
  // Merging them is deliberately not built: a merge needs somewhere to record
  // the decision, and guessing one from similar names would fold two real
  // people into one record with nothing on screen to show it happened.
  const sourcesByKey = new Map<string, Attributed[]>();
  for (const entry of attributed) {
    const key = personalOpponentKey(entry.input);
    if (key === null) continue;
    const group = sourcesByKey.get(key);
    if (group) group.push(entry);
    else sourcesByKey.set(key, [entry]);
  }

  // One roster player's subset through the same grouping gives that player's
  // record, form, recent window and measures against each opponent.
  const byPlayer = new Map<string, PersonalOpponentMatchInput[]>();
  for (const entry of attributed) {
    const own = byPlayer.get(entry.rosterPlayerId);
    if (own) own.push(entry.input);
    else byPlayer.set(entry.rosterPlayerId, [entry.input]);
  }
  const facedByKey = new Map<string, TeamOpponentFacedBy[]>();
  for (const [playerId, own] of byPlayer) {
    const player = rosterById.get(playerId)!;
    const name = player.name.trim() || UNNAMED_PLAYER;
    for (const opponent of groupPersonalOpponents(own, season)) {
      const entry: TeamOpponentFacedBy = {
        playerId,
        name,
        firstName: firstNameOf(name),
        photoUrl: player.photoUrl,
        wins: opponent.wins,
        losses: opponent.losses,
        played: opponent.played,
        analyzed: opponent.analyzed,
        form: opponent.form,
        recent: withPlayer(opponent.recent),
        measures: opponent.measures,
      };
      const list = facedByKey.get(opponent.key);
      if (list) list.push(entry);
      else facedByKey.set(opponent.key, [entry]);
    }
  }

  const scoutedByKey = groupFilmSeats(
    [...scouted].sort((a, b) => byDateDescending(a.date, b.date)),
  );

  // The whole set through it gives the team rows, already sorted by last
  // match.
  const faced = groupPersonalOpponents(
    attributed.map((a) => a.input),
    season,
  ).map((opponent): TeamOpponent => {
    const sources = [...(sourcesByKey.get(opponent.key) ?? [])]
      .sort((a, b) => byDateDescending(a.input.date, b.input.date))
      .map((a) => a.source);
    const program =
      sources.find((s) => s.opponent_program)?.opponent_program ?? null;
    const school = program
      ? null
      : (sources
          .map((s) => tidy(s.opponent_school))
          .find((typed) => typed !== "") ?? null);

    return {
      ...opponent,
      program,
      school,
      unattached:
        !program && !school && sources.some((s) => s.opponent_unattached),
      recent: withPlayer(opponent.recent),
      matchIds: sources.map((s) => s.id),
      editableMatchIds:
        viewerId === null
          ? []
          : sources.filter((s) => s.created_by === viewerId).map((s) => s.id),
      facedBy: (facedByKey.get(opponent.key) ?? []).sort(
        (a, b) => b.played - a.played || a.name.localeCompare(b.name),
      ),
      scoutingOnly: false,
      ...filmOf([]),
    };
  });

  // Each person on film goes onto the faced row that is them (`facedRowFor`:
  // school plus name, within this team) or, failing one, becomes a row of
  // their own. The whole list keeps `groupPersonalOpponents`' order: last
  // match, then name.
  const facedByName = new Map<string, TeamOpponent[]>();
  for (const opponent of faced) {
    const key = normalizedPersonName(opponent.name);
    const same = facedByName.get(key);
    if (same) same.push(opponent);
    else facedByName.set(key, [opponent]);
  }
  const claimsByFacedKey = new Map<string, FilmClaim[]>();
  const scoutingOnly: TeamOpponent[] = [];
  for (const [key, seats] of scoutedByKey) {
    const sorted = [...seats].sort((a, b) => byDateDescending(a.date, b.date));
    const name = sorted.map((s) => s.name).find((n) => n !== "") ?? "";
    const said = schoolOfSeats(sorted);
    const row = facedRowFor(name, said, facedByName);
    if (!row) {
      scoutingOnly.push(scoutingOnlyOpponent(key, seats));
      continue;
    }
    const claim: FilmClaim = { key, seats, said };
    const claims = claimsByFacedKey.get(row.key);
    if (claims) claims.push(claim);
    else claimsByFacedKey.set(row.key, [claim]);
  }
  for (const row of faced) {
    const claims = claimsByFacedKey.get(row.key);
    if (!claims) continue;
    // Two different people on film cannot both be the one person met: nobody
    // is picked, and each keeps their own row and their own profile.
    if (filmClaimsConflict(claims)) {
      for (const claim of claims) {
        scoutingOnly.push(scoutingOnlyOpponent(claim.key, claim.seats));
      }
      continue;
    }
    const seats = claims
      .flatMap((claim) => claim.seats)
      .sort((a, b) => byDateDescending(a.date, b.date));
    Object.assign(row, filmOf(seats));
    // How they play is a fact about the person, not a figure: where no meeting
    // said it, the newest film that does fills it, so the row and the profile
    // it opens cannot differ. A meeting's own answer always stands.
    row.hand ??= seats.find((seat) => seat.hand)?.hand ?? null;
    row.backhand ??= seats.find((seat) => seat.backhand)?.backhand ?? null;
  }
  const opponents =
    scoutingOnly.length === 0
      ? faced
      : [...faced, ...scoutingOnly].sort(
          (a, b) =>
            byDateDescending(a.lastMatch.date, b.lastMatch.date) ||
            a.name.localeCompare(b.name),
        );

  return { opponents, totals: teamOpponentTotals(opponents, unattributed) };
}

/**
 * The page totals, over exactly the rows the table lists. A scouting-only row
 * is one of the opponents and its school one of the programs, but it adds no
 * match: `played` and `analyzed` are zero on it.
 */
export function teamOpponentTotals(
  opponents: readonly TeamOpponent[],
  unattributed = 0,
): TeamOpponentTotals {
  const programs = new Set<string>();
  let matches = 0;
  let analyzed = 0;
  for (const opponent of opponents) {
    matches += opponent.played;
    analyzed += opponent.analyzed;
    if (opponent.program) programs.add(`id:${opponent.program.id}`);
    else if (opponent.school) {
      programs.add(`name:${normalizedPersonName(opponent.school)}`);
    }
  }
  return {
    opponents: opponents.length,
    programs: programs.size,
    matches,
    analyzed,
    unattributed,
  };
}
