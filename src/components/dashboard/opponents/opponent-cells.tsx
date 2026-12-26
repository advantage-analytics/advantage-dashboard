"use client";

import { Binoculars, ChevronRight } from "lucide-react";
import { ResultMark } from "@/components/dashboard/result-mark";
import { ScoreLine } from "@/components/dashboard/score-line";
import { FormStrip } from "@/components/dashboard/shared/form-strip";
import { EmptyMark } from "@/components/ui/empty-mark";
import type { FormBar } from "@/lib/data/form-bar";
import type { PersonalOpponent } from "@/lib/data/personal-opponents";
import { formatMatchDayShortYear } from "@/lib/data/match-day";
import { playedSets } from "@/lib/ui/score-format";
import { cn } from "@/lib/utils";
import { opponentPlaysLabel } from "./opponent-style";

/**
 * The merged cells of the Opponents tables — the name, Plays, Record and Last
 * match — each one grid cell holding what the eight-column table spread over
 * two or three tracks.
 *
 * Shared, not private to either table: the team table draws them in its six
 * columns and the personal table in its four, and a cell drawn twice drifts
 * by a pixel within a week. Every absence is the one `EmptyMark`, on the same x as the column's
 * real values. Clipped text truncates bare, and the profile one click away
 * states it in full (`reference/chrome.md`).
 *
 * A row opens the opponent's profile, so its cells are plain text; the form
 * bars are the one link inside it, each to its own match.
 */

/** How many ticks the Form strip holds — the grouping's own five-match window. */
export const OPPONENT_FORM_SLOTS = 5;

const NAME = "truncate text-[13px] font-medium text-[var(--ink-900)]";

/**
 * Opponent — plain text, since the row is already the link to their profile
 * (`reference/tables.md` law 3, the roster row's rule).
 *
 * `scouted` is the team table's scouting-only row (design frame 2a‴): the name is followed by
 * Lucide's `Binoculars` — the app's one glyph for scouting, as `ScoutingBadge`
 * draws it — at 13px in ink-400, decorative, with its meaning in words for a
 * screen reader. The name truncates first; the glyph never shrinks.
 */
export function OpponentNameCell({
  name,
  scouted = false,
}: {
  name: string;
  scouted?: boolean;
}) {
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      <span className={cn(NAME, "min-w-0")}>{name}</span>
      {scouted && (
        <>
          <Binoculars
            data-scouted-mark
            aria-hidden="true"
            strokeWidth={1.5}
            className="size-[13px] shrink-0 text-[var(--ink-400)]"
          />
          <span className="sr-only">Scouted on film, not yet faced</span>
        </>
      )}
    </span>
  );
}

/** Plays — "Right · Two-handed"; the noun is the header's, the cell qualifies. */
export function OpponentPlaysCell({
  hand,
  backhand,
}: Pick<PersonalOpponent, "hand" | "backhand">) {
  const plays = opponentPlaysLabel(hand, backhand);
  return (
    <span className="min-w-0 truncate text-[12px] text-[var(--ink-600)]">
      {plays ?? <EmptyMark label="Hand and backhand not recorded" />}
    </span>
  );
}

/**
 * Record — wins then losses, with the last five meetings beside the figure
 * they explain. An undecided meeting is in neither figure, which is why the
 * two need not sum to `played`. The figure holds a 26px floor so the ticks
 * start on one x down the column for any record up to "10-9".
 */
export function OpponentRecordCell({
  wins,
  losses,
  bars,
}: Pick<PersonalOpponent, "wins" | "losses"> & {
  bars: readonly FormBar[];
}) {
  return (
    <span className="flex items-center gap-2.5">
      <span className="tabular min-w-[26px] text-[13px] whitespace-nowrap text-[var(--ink-900)]">
        <span aria-hidden="true">
          {wins}-{losses}
        </span>
        <span className="sr-only">
          {wins} won, {losses} lost
        </span>
      </span>
      <FormStrip bars={bars} slots={OPPONENT_FORM_SLOTS} />
    </span>
  );
}

/**
 * Last match — the date, the result and the score on one line, plain text in a
 * row that is already a link. The form bars beside it still open each match.
 *
 * The date holds a 52px floor ("Sep 27") so the result glyph sits on one x for
 * every match of the current year; a date carrying its year is wider and
 * pushes its own row's glyph along rather than being clipped. The score is the
 * one part that may truncate.
 *
 * `ResultMark`'s own null means a level dual, which a singles match cannot be,
 * so an undecided result draws the dash and null never reaches it.
 */
export function OpponentLastMatchCell({
  lastMatch,
}: Pick<PersonalOpponent, "lastMatch">) {
  const sets = playedSets(lastMatch.sets);
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span className="tabular min-w-[52px] shrink-0 text-[12px] whitespace-nowrap text-[var(--ink-700)]">
        {lastMatch.date ? (
          formatMatchDayShortYear(lastMatch.date)
        ) : (
          <EmptyMark label="No date" />
        )}
      </span>
      <span className="flex w-3.5 shrink-0 items-center">
        {lastMatch.won === null ? (
          <EmptyMark label="No result yet" />
        ) : (
          <ResultMark won={lastMatch.won} />
        )}
      </span>
      {sets.length > 0 ? (
        <ScoreLine
          sets={sets}
          className="min-w-0 truncate text-[13px] text-[var(--ink-900)]"
        />
      ) : (
        <span>
          <EmptyMark label="No score" />
        </span>
      )}
    </span>
  );
}

/** The record chevron that ends a row of either table: the row opens a page. */
export function OpponentRowChevron() {
  return (
    <ChevronRight
      aria-hidden="true"
      strokeWidth={1.5}
      className="size-[13px] text-[var(--ink-300)] transition-colors duration-[var(--duration-hover)] group-hover/row:text-[var(--ink-900)] group-focus-visible/row:text-[var(--ink-900)]"
    />
  );
}

/**
 * Last played — the team table's date-only cell (the Opponents table "2a‴"):
 * the day of the most recent meeting, with no result mark and no score, as
 * plain text in a row that is already a link.
 *
 * Read through `match-day.ts` — "Sep 28" this year, "Sep 28, 2025" before —
 * never `new Date(date)`. A meeting nobody dated draws the dash.
 */
export function OpponentLastPlayedCell({ date }: { date: string | null }) {
  return (
    <span className="tabular min-w-0 truncate text-[12px] whitespace-nowrap text-[var(--ink-700)]">
      {date ? formatMatchDayShortYear(date) : <EmptyMark label="No date" />}
    </span>
  );
}
