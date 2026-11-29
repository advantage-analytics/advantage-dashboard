"use client";

import Link from "next/link";
import { Binoculars, ChevronRight } from "lucide-react";
import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import { ScoreLine } from "@/components/dashboard/score-line";
import { RECENT_MATCH_GRID } from "@/components/dashboard/team/player-drawer-layout";
import { EmptyMark } from "@/components/ui/empty-mark";
import { playedSets } from "@/lib/ui/score-format";
import { cn } from "@/lib/utils";
import { rowDate } from "./opponent-drawer-shared";
import {
  useScoutingFilm,
  type ScoutingFilmState,
} from "./opponent-scouting-film";

/** The eyebrow, so the drawer and its spec name the group one way. */
export const SCOUTING_FILM_LABEL = "Scouting film";

/** The record row's own geometry — the head-to-head rows above it. */
const ROW_CLS =
  "-mx-2 grid h-9 items-center gap-2.5 rounded-[var(--radius-element)] px-2";

/**
 * "Scouting film" in the team opponent drawer, directly under the
 * head-to-head (design: the opponent drawer row of the surfaces table, plan
 * step E3). Staff film of this opponent against somebody else: it counts in
 * no figure above it, which is why it is its own group and not more recent
 * matches.
 *
 * Each row is the head-to-head row's grid (`RECENT_MATCH_GRID`) with the
 * result track holding the binoculars instead of a win/loss mark — the result
 * is not the team's, as on the table's Last played cell — then who they were
 * filmed against (the event when that seat is unnamed), the score from the
 * opponent's side, the date and the chevron to the match page.
 *
 * The caller draws this only when the opponent has film
 * (`scoutingMatchIds.length > 0`).
 */
export function ScoutingFilmSection({
  matchIds,
  seats,
  profileHref = null,
}: {
  /** The player's scouting profile (`scoutedProfileHref`); null draws no link. */
  profileHref?: string | null;
  /**
   * `TeamOpponent.scoutingMatchIds`, newest first: the loader's own array,
   * never a copy (`useScoutingFilm` keys its cache on it).
   */
  matchIds: readonly string[];
  /** `TeamOpponent.scoutingSeats`: the opponent's seat in each film. */
  seats: Readonly<Record<string, 1 | 2>>;
}) {
  const state = useScoutingFilm(matchIds, seats);
  return (
    <ScoutingFilmList
      state={state}
      expected={matchIds.length}
      profileHref={profileHref}
    />
  );
}

/** The group for one state of the read — split out so a spec can draw each. */
export function ScoutingFilmList({
  state,
  expected,
  profileHref = null,
}: {
  profileHref?: string | null;
  state: ScoutingFilmState;
  /** How many films the loader counted: the skeleton's row count. */
  expected: number;
}) {
  return (
    <section
      aria-label={SCOUTING_FILM_LABEL}
      data-drawer-group="scouting-film"
      className="flex flex-col gap-0.5"
    >
      <div className="flex items-center pb-2">
        <span className="eyebrow-sm flex-1">{SCOUTING_FILM_LABEL}</span>
        {profileHref && (
          <Link
            href={profileHref}
            className="rounded-sm text-[11px] font-medium text-[var(--blue)] transition-colors duration-[var(--duration-hover)] hover:text-[var(--blue-hover)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
          >
            Scouting profile
          </Link>
        )}
      </div>
      {state === undefined ? (
        <PendingRegion
          label="scouting film"
          innerClassName="flex flex-col gap-0.5"
        >
          {Array.from({ length: Math.max(1, expected) }, (_, i) => (
            <span key={i} className={cn(ROW_CLS, "grid-cols-1")}>
              <PendingBar className="h-3 w-40" />
            </span>
          ))}
        </PendingRegion>
      ) : state.error !== null ? (
        <p className="text-[12px] leading-[1.6] text-[var(--ink-500)]">
          {state.error}
        </p>
      ) : state.rows.length === 0 ? (
        // Every film the page counted was refused on this read.
        <p className="text-[12px] leading-[1.6] text-[var(--ink-500)]">
          No scouting film to show.
        </p>
      ) : (
        state.rows.map((film) => {
          const sets = playedSets(film.sets);
          return (
            <Link
              key={film.id}
              href={`/dashboard/matches/${film.id}`}
              className={cn(
                ROW_CLS,
                "transition-colors duration-[var(--duration-hover)] hover:bg-[var(--surface-muted)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
                RECENT_MATCH_GRID,
              )}
            >
              <Binoculars
                className="size-[13px] text-[var(--ink-400)]"
                strokeWidth={1.5}
                aria-label="Scouting"
              />
              <span className="truncate text-[12px] text-[var(--ink-900)]">
                {film.against
                  ? `vs ${film.against}`
                  : (film.event ?? (
                      <span style={{ color: "var(--ink-400)" }}>
                        No opponent named
                      </span>
                    ))}
              </span>
              {sets.length > 0 ? (
                <ScoreLine
                  sets={sets}
                  className="text-right text-[11px] whitespace-nowrap text-[var(--ink-600)]"
                />
              ) : (
                <span className="text-right">
                  <EmptyMark label="No score" />
                </span>
              )}
              <span className="mono text-right text-[10px] whitespace-nowrap text-[var(--ink-400)]">
                {film.date ? rowDate(film.date) : <EmptyMark label="No date" />}
              </span>
              <ChevronRight
                className="size-3 text-[var(--ink-300)]"
                strokeWidth={1.5}
                aria-hidden
              />
            </Link>
          );
        })
      )}
    </section>
  );
}
