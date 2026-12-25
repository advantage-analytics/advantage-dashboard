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

const schoolKey = (row: OpponentPlayed) =>
  row.opponentProgram?.id ?? normalizedPersonName(row.opponentSchool ?? "");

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
 * The one person a typed name means. Someone played answers first; a name two
 * scouted players share answers nobody, since picking one would put the wrong
 * school on the match.
 */
export function knownOpponentNamed(
  known: {
    played: readonly OpponentPlayed[];
    scouted: readonly OpponentPlayed[];
  },
  name: string,
): OpponentPlayed | undefined {
  const key = normalizedPersonName(name);
  if (!key) return undefined;
  const same = (row: OpponentPlayed) => normalizedPersonName(row.name) === key;
  const met = known.played.find(same);
  if (met) return met;
  const scouted = known.scouted.filter(same);
  return scouted.length === 1 ? scouted[0] : undefined;
}
