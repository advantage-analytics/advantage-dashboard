/**
 * Who the opponent menu offers besides a line's roster and the teammates:
 * everyone this workspace has played, and the players a team has film of from
 * either seat of a scouting match.
 *
 * Pure rules, so a spec can import them. Both lists come from one read,
 * `opponentsPlayed()`.
 */

import { normalizedPersonName } from "@/lib/data/person-name";
import type { OpponentPlayed } from "@/lib/wizard/actions";

import { opponentStyleOnNaming, type OpponentStyle } from "./opponent-style";
import {
  opponentTeamFromHistory,
  type OpponentTeamFields,
} from "./opponent-team";

/** Both lists, as the menus take them. */
export interface KnownOpponents {
  played: readonly OpponentPlayed[];
  scouted: readonly OpponentPlayed[];
}

const schoolKey = (row: OpponentPlayed) =>
  row.opponentProgram?.id ?? normalizedPersonName(row.opponentSchool ?? "");

const schoolName = (row: OpponentPlayed) =>
  normalizedPersonName(
    row.opponentProgram?.schoolName ?? row.opponentSchool ?? "",
  );

/**
 * The school a seat's form says was answered, for `suggestOpponents`. One that
 * came with the last person remembered says nothing about the next.
 */
export function answeredSchool(
  program: OpponentTeamFields["opponentTeamProgram"] | null,
  school: string | null | undefined,
  source: OpponentTeamFields["opponentTeamSource"],
): { programId?: string | null; name?: string | null } | null {
  return source === "history"
    ? null
    : { programId: program?.id, name: program?.schoolName ?? school };
}

/**
 * The two lists, each person once. Someone both played and scouted is listed
 * as played, unless the two are known to be at different schools: that is two
 * people with one name (`facedRowFor`, `team-opponents.ts`, joins the same
 * way).
 */
export function splitKnownOpponents(rows: readonly OpponentPlayed[]): {
  played: OpponentPlayed[];
  scouted: OpponentPlayed[];
} {
  const played = rows.filter((row) => !row.scouted);
  const byName = new Map(
    played.map((row) => [normalizedPersonName(row.name), row]),
  );
  return {
    played,
    scouted: rows.filter((row) => {
      if (!row.scouted) return false;
      const met = byName.get(normalizedPersonName(row.name));
      if (!met) return true;
      const [a, b] = [schoolKey(met), schoolKey(row)];
      return a !== "" && b !== "" && a !== b;
    }),
  };
}

/**
 * Who a dual line's opponent could be: someone known at the line's school, or
 * at none on record. The same name at another school is another person, and
 * their school on the form would be saved over the line's own.
 */
export function knownAtSchool(
  known: KnownOpponents,
  school: string | null,
): KnownOpponents {
  const line = normalizedPersonName(school ?? "");
  const fits = (row: OpponentPlayed) => ["", line].includes(schoolName(row));
  return {
    played: known.played.filter(fits),
    scouted: known.scouted.filter(fits),
  };
}

/** The most a group offers before there is a school to go by. */
const GROUP_MAX = 5;

/** What a menu offers, by group. */
export interface OpponentSuggestions {
  /** The match's own player has played them. */
  own: OpponentPlayed[];
  /** Only somebody else on the team has. */
  team: OpponentPlayed[];
  scouted: OpponentPlayed[];
}

/**
 * Who a name field offers. The menu is a shortcut, never the whole list:
 *
 * - **Something typed:** the closest few of everyone known, those at the
 *   school already answered first.
 * - **A school answered:** everyone known from that school.
 * - **Neither:** the few this field most likely means. For our player's match
 *   that is who THEY last played; for a scouting seat, who was scouted last.
 */
export function suggestOpponents(
  known: KnownOpponents,
  ask: {
    /** What is typed. */
    term: string;
    /** The school answered by hand, or null. */
    school: { programId?: string | null; name?: string | null } | null;
    /** The match's own player, or null on a scouting seat. */
    player: { id: string | null; name: string } | "viewer" | null;
    /** A name never to offer: the other seat's. */
    except?: string;
  },
): OpponentSuggestions {
  const needle = normalizedPersonName(ask.term);
  const except = normalizedPersonName(ask.except ?? "");
  const askedName = normalizedPersonName(ask.school?.name ?? "");
  const atSchool = (row: OpponentPlayed) =>
    (!!ask.school?.programId &&
      row.opponentProgram?.id === ask.school.programId) ||
    (askedName !== "" && schoolName(row) === askedName);
  const hasSchool = !!ask.school?.programId || askedName !== "";

  const cut = (rows: readonly OpponentPlayed[]) => {
    const left = rows.filter((row) => {
      const key = normalizedPersonName(row.name);
      if (except && key === except) return false;
      return needle ? key.includes(needle) : !hasSchool || atSchool(row);
    });
    if (!needle) return hasSchool ? left : left.slice(0, GROUP_MAX);
    return [
      ...left.filter(atSchool),
      ...left.filter((row) => !atSchool(row)),
    ].slice(0, GROUP_MAX);
  };

  const own: OpponentPlayed[] = [];
  const team: OpponentPlayed[] = [];
  for (const row of known.played) {
    if (ask.player === "viewer") {
      own.push(row);
      continue;
    }
    const mine = ask.player ? playedByOne(row, ask.player) : null;
    if (mine) own.push({ ...row, ...mine });
    else team.push(row);
  }
  own.sort((a, b) => b.lastDate.localeCompare(a.lastDate));

  const open = needle !== "" || hasSchool;
  return {
    own: cut(own),
    team: open ? cut(team) : [],
    scouted: open || ask.player === null ? cut(known.scouted) : [],
  };
}

/** One player's own count and last day against an opponent, or null. */
function playedByOne(
  row: OpponentPlayed,
  player: { id: string | null; name: string },
): Pick<OpponentPlayed, "matches" | "lastDate"> | null {
  const name = normalizedPersonName(player.name);
  const theirs = row.by.filter((p) =>
    p.playerId && player.id
      ? p.playerId === player.id
      : name !== "" && normalizedPersonName(p.name) === name,
  );
  if (theirs.length === 0) return null;
  return {
    matches: theirs.reduce((sum, p) => sum + p.matches, 0),
    lastDate:
      theirs
        .map((p) => p.lastDate)
        .sort()
        .at(-1) ?? "",
  };
}

/**
 * The one person a typed name means. A name two known people share answers
 * nobody, since picking one would put the wrong school on the match.
 */
export function knownOpponentNamed(
  known: KnownOpponents,
  name: string,
): OpponentPlayed | undefined {
  const key = normalizedPersonName(name);
  if (!key) return undefined;
  const same = [...known.played, ...known.scouted].filter(
    (row) => normalizedPersonName(row.name) === key,
  );
  return same.length === 1 ? same[0] : undefined;
}

/**
 * What naming a scouting seat changes besides its name. Null keeps the field.
 *
 * - The same name as before changes nothing, unless a row was picked: two
 *   people can share it.
 * - Someone we know brings their school, hand and backhand.
 * - Someone we do not loses only what was remembered for the last person.
 *   Answers given by hand stay, so fixing a spelling costs nothing.
 */
export function seatOnNaming(input: {
  heldName: string;
  name: string;
  picked?: OpponentPlayed;
  /** Who the typed name means, where that may be used. */
  remembered?: OpponentPlayed;
  team: OpponentTeamFields;
  style: Pick<OpponentStyle, "hand" | "backhand">;
  styleSource: string | undefined;
}): { team: OpponentTeamFields | null; style: OpponentStyle | null } {
  const held = normalizedPersonName(input.heldName);
  if (!input.picked && held === normalizedPersonName(input.name))
    return { team: null, style: null };
  const row = input.picked ?? input.remembered;
  const styleRemembered = input.styleSource === "history";
  return {
    team: opponentTeamFromHistory(input.team, row),
    style:
      row || styleRemembered
        ? opponentStyleOnNaming({
            current: input.style,
            enteredBeforeName: held === "" && !styleRemembered,
            remembered: row,
          })
        : null,
  };
}
