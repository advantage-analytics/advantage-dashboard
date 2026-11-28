import { useEffect, useState } from "react";
import { normalizedPersonName } from "@/lib/data/person-name";
import { createClient } from "@/lib/supabase/client";
import {
  scoreSetsFrom,
  type RawMatchScore,
  type ScoreLineSet,
} from "@/lib/ui/score-format";

/**
 * The team opponent drawer's "Scouting film" group — what it reads and how
 * one film becomes a row. No JSX, so a spec can import the row mapping.
 *
 * The loader hands the drawer only the film's ids (`TeamOpponent.
 * scoutingMatchIds`, newest first): the drawer's head-to-head is built from
 * meetings alone, and nothing on the table needs a film's score. So the group
 * reads its rows when the drawer opens, through the browser client — RLS
 * decides what comes back exactly as it does for the page, and `can_read_match`
 * admits scouting film to staff only. Read-only; never the service role.
 */

/** The `matches` columns one film row needs. */
export const SCOUTING_FILM_COLUMNS =
  "id, date, player1_name, player2_name, scouted_player1_id, opponent_player_id, tournament_name, score";

/** A `matches` row as `SCOUTING_FILM_COLUMNS` selects it. */
export interface ScoutingFilmDbRow {
  id: string;
  date: string | null;
  player1_name: string | null;
  player2_name: string | null;
  scouted_player1_id: string | null;
  opponent_player_id: string | null;
  tournament_name: string | null;
  score: RawMatchScore | null;
}

/** One film in the drawer, read from the opponent's side of the net. */
export interface ScoutingFilmRow {
  id: string;
  date: string | null;
  /** Who the opponent was filmed against, as typed; null when unnamed. */
  against: string | null;
  /** The event or tournament, trimmed; null when unnamed. */
  event: string | null;
  /** The opponent's games first. Stored order when their seat is unknown. */
  sets: ScoreLineSet[];
}

/**
 * Which seat of a film is this opponent: 1, 2, or null when neither matches.
 * The grouping key's own rule (`scoutedSeats` in `team-opponents.ts`) —
 * `id:<registry id>` against each seat's registry id, else
 * `name:<normalised name>` against each seat's name — so the seat found here
 * is the one that put the film on this opponent.
 */
export function scoutedSeatOf(
  row: Pick<
    ScoutingFilmDbRow,
    | "scouted_player1_id"
    | "opponent_player_id"
    | "player1_name"
    | "player2_name"
  >,
  opponentKey: string,
): 1 | 2 | null {
  if (opponentKey.startsWith("id:")) {
    const id = opponentKey.slice(3);
    if (row.scouted_player1_id === id) return 1;
    if (row.opponent_player_id === id) return 2;
    return null;
  }
  if (opponentKey.startsWith("name:")) {
    const name = opponentKey.slice(5);
    if (
      !row.scouted_player1_id &&
      normalizedPersonName(row.player1_name) === name
    )
      return 1;
    if (
      !row.opponent_player_id &&
      normalizedPersonName(row.player2_name) === name
    )
      return 2;
  }
  return null;
}

/**
 * The rows, in the order the loader gave the ids (newest first). An id RLS
 * did not return is left out — it is not this viewer's to see.
 */
export function scoutingFilmRows(
  rows: readonly ScoutingFilmDbRow[],
  orderedIds: readonly string[],
  opponentKey: string,
): ScoutingFilmRow[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return orderedIds.flatMap((id): ScoutingFilmRow[] => {
    const row = byId.get(id);
    if (!row) return [];
    const seat = scoutedSeatOf(row, opponentKey);
    const other =
      seat === 1 ? row.player2_name : seat === 2 ? row.player1_name : null;
    return [
      {
        id: row.id,
        date: row.date,
        against: other?.trim().replace(/\s+/g, " ") || null,
        event: row.tournament_name?.trim() || null,
        sets: scoreSetsFrom(row.score, { swap: seat === 2 }),
      },
    ];
  });
}

/** `undefined` while loading; then the rows, or the error sentence. */
export type ScoutingFilmState =
  | undefined
  | { rows: ScoutingFilmRow[]; error: null }
  | { rows: null; error: string };

export const SCOUTING_FILM_ERROR = "Couldn’t load scouting film.";

/**
 * Read once per opponent and kept for the page's life, so stepping ↑↓ back to
 * an opponent is a state change, not a round trip. An error is not kept:
 * opening the drawer again tries again.
 */
const filmCache = new Map<string, ScoutingFilmRow[]>();

/**
 * The opponent's scouting film rows. Settles on every path: rows on success,
 * the one-line error on a refusal or a thrown request. Pass no ids and it
 * reads nothing — the drawer draws no group then.
 */
export function useScoutingFilm(
  opponentKey: string,
  matchIds: readonly string[],
): ScoutingFilmState {
  const cacheKey = `${opponentKey}|${matchIds.join(",")}`;
  const [loaded, setLoaded] = useState<{
    key: string;
    state: Exclude<ScoutingFilmState, undefined>;
  } | null>(null);

  useEffect(() => {
    if (matchIds.length === 0 || filmCache.has(cacheKey)) return;
    let cancelled = false;
    const settle = (state: Exclude<ScoutingFilmState, undefined>) => {
      if (state.rows) filmCache.set(cacheKey, state.rows);
      if (!cancelled) setLoaded({ key: cacheKey, state });
    };
    const ids = [...matchIds];
    Promise.resolve()
      .then(() =>
        createClient()
          .from("matches")
          .select(SCOUTING_FILM_COLUMNS)
          .in("id", ids),
      )
      .then(({ data, error }) =>
        settle(
          error
            ? { rows: null, error: SCOUTING_FILM_ERROR }
            : {
                rows: scoutingFilmRows(
                  (data ?? []) as unknown as ScoutingFilmDbRow[],
                  ids,
                  opponentKey,
                ),
                error: null,
              },
        ),
      )
      .catch(() => settle({ rows: null, error: SCOUTING_FILM_ERROR }));
    return () => {
      cancelled = true;
    };
    // `cacheKey` carries both the opponent and its ids.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey]);

  if (matchIds.length === 0) return { rows: [], error: null };
  const cached = filmCache.get(cacheKey);
  if (cached) return { rows: cached, error: null };
  return loaded?.key === cacheKey ? loaded.state : undefined;
}
