import { useEffect, useState } from "react";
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
  "id, date, player1_name, player2_name, tournament_name, score";

/** A `matches` row as `SCOUTING_FILM_COLUMNS` selects it. */
export interface ScoutingFilmDbRow {
  id: string;
  date: string | null;
  player1_name: string | null;
  player2_name: string | null;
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
 * The rows, in the order the loader gave the ids (newest first). An id RLS
 * did not return is left out — it is not this viewer's to see.
 *
 * `seats` is `TeamOpponent.scoutingSeats`: which seat of each film is this
 * opponent, decided once by the loader that put the film on their row. It is
 * not re-derived here from a name or an id, so a player who is both faced and
 * scouted (whose row key is the meeting's, not the film's) still reads from
 * their own side. A film with no seat listed keeps the stored order and
 * names nobody across the net.
 */
export function scoutingFilmRows(
  rows: readonly ScoutingFilmDbRow[],
  orderedIds: readonly string[],
  seats: Readonly<Record<string, 1 | 2>>,
): ScoutingFilmRow[] {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return orderedIds.flatMap((id): ScoutingFilmRow[] => {
    const row = byId.get(id);
    if (!row) return [];
    const seat = seats[id] ?? null;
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
 * Read once per opponent per loader answer, so stepping ↑↓ back to an
 * opponent is a state change, not a round trip.
 *
 * Keyed on the `scoutingMatchIds` array itself, not on what it holds. The
 * drawer is handed the loader's own objects, so the array is the same one for
 * as long as the page shows that answer, and a route refresh (an edited
 * score, a pick in "Plays for") delivers new ones: the old entries are then
 * unreachable and the film is read again. A key built from the ids could not
 * tell the two apart, and kept an edited score on screen until a reload. An
 * error is not kept: opening the drawer again tries again.
 */
const filmCache = new WeakMap<readonly string[], ScoutingFilmRow[]>();

/** The rows already read for this loader answer, if any. */
export function cachedScoutingFilm(
  matchIds: readonly string[],
): ScoutingFilmRow[] | undefined {
  return filmCache.get(matchIds);
}

/** Keep the rows for as long as the page holds this loader answer. */
export function rememberScoutingFilm(
  matchIds: readonly string[],
  rows: ScoutingFilmRow[],
): void {
  filmCache.set(matchIds, rows);
}

/**
 * The opponent's scouting film rows. Settles on every path: rows on success,
 * the one-line error on a refusal or a thrown request. Pass no ids and it
 * reads nothing — the drawer draws no group then.
 *
 * `matchIds` and `seats` are `TeamOpponent.scoutingMatchIds` and
 * `.scoutingSeats` as the loader handed them over, never a copy: the array's
 * identity is what says which answer the rows belong to.
 */
export function useScoutingFilm(
  matchIds: readonly string[],
  seats: Readonly<Record<string, 1 | 2>>,
): ScoutingFilmState {
  const [loaded, setLoaded] = useState<{
    key: readonly string[];
    state: Exclude<ScoutingFilmState, undefined>;
  } | null>(null);

  useEffect(() => {
    if (matchIds.length === 0 || cachedScoutingFilm(matchIds)) return;
    let cancelled = false;
    const settle = (state: Exclude<ScoutingFilmState, undefined>) => {
      if (state.rows) rememberScoutingFilm(matchIds, state.rows);
      if (!cancelled) setLoaded({ key: matchIds, state });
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
                  seats,
                ),
                error: null,
              },
        ),
      )
      .catch(() => settle({ rows: null, error: SCOUTING_FILM_ERROR }));
    return () => {
      cancelled = true;
    };
    // `seats` arrives with `matchIds`, in the same loader answer.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchIds]);

  if (matchIds.length === 0) return { rows: [], error: null };
  const cached = cachedScoutingFilm(matchIds);
  if (cached) return { rows: cached, error: null };
  return loaded?.key === matchIds ? loaded.state : undefined;
}
