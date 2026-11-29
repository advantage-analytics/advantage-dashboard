"use client";

import Link from "next/link";
import { Binoculars, ChevronRight } from "lucide-react";
import { ResultMark } from "@/components/dashboard/result-mark";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { ScoreLine } from "@/components/dashboard/score-line";
import { FormStrip } from "@/components/dashboard/shared/form-strip";
import { EmptyMark } from "@/components/ui/empty-mark";
import type { FormBar } from "@/lib/data/form-bar";
import {
  UNKNOWN_OPPONENT_NAME,
  type PersonalOpponent,
} from "@/lib/data/personal-opponents";
import { formatMatchDayShortYear } from "@/lib/data/match-day";
import { playedSets } from "@/lib/ui/score-format";
import { opponentMatchesHref } from "./opponent-drawer-shared";
import { opponentPlaysLabel, opponentPlaysShort } from "./opponent-style";

/**
 * The merged cells of the Opponents tables — the name, Plays, Record and Last
 * match — each one grid cell holding what the eight-column table spread over
 * two or three tracks.
 *
 * Shared, not private to either table: the team table draws them in its six
 * columns and the personal table in its four, and a cell drawn twice drifts
 * by a pixel within a week. Every absence is the one `EmptyMark`, on the same x as the column's
 * real values. Clipped text truncates bare and the drawer, one click away,
 * states it in full (`reference/chrome.md`); the one exception is the team
 * table's Plays shorthand, whose tooltip spells out what "R · 2H" abbreviates.
 *
 * The row peeks; the links inside it travel. Each stops its click at the link,
 * and each hugs its content, so the slack in a track still opens the drawer.
 * `prefetch={false}` because a table of these would prefetch up to seven pages
 * a row the moment it scrolled into view.
 */

/** How many ticks the Form strip holds — the grouping's own five-match window. */
export const OPPONENT_FORM_SLOTS = 5;

/**
 * Opponent — the name a reader scans for, ink at rest and blue on hover, the
 * way the name reads on Matches and Roster. It opens Matches searched for this
 * opponent, where the drawer's "View matches" goes. An opponent the roster
 * has met has no page of their own; a scouted player does — the scouting
 * profile — so on a row that opens it (`opponentRowHref`) the name is the
 * same link, `profileHref`.
 * A group nobody named has nothing to search for, so it stays plain text.
 *
 * `scouted` is the team table's scouting-only row (design frame 2a‴): the
 * name is followed by Lucide's `Binoculars` — the app's one glyph for
 * scouting, as `ScoutingBadge` draws it — at 13px in ink-400, decorative,
 * with its meaning in words for a screen reader. The name still truncates
 * first; the glyph never shrinks.
 */
export function OpponentNameCell({
  name,
  scouted = false,
  profileHref = null,
}: {
  name: string;
  scouted?: boolean;
  profileHref?: string | null;
}) {
  const label =
    name === UNKNOWN_OPPONENT_NAME && !profileHref ? (
      <span className="min-w-0 truncate text-[13px] font-medium text-[var(--ink-900)]">
        {name}
      </span>
    ) : (
      <Link
        href={profileHref ?? opponentMatchesHref(name)}
        prefetch={false}
        onClick={(event) => event.stopPropagation()}
        className="w-fit max-w-full min-w-0 truncate rounded-[var(--radius-cell)] text-[13px] font-medium text-[var(--ink-900)] transition-colors duration-[var(--duration-hover)] hover:text-[var(--blue)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
      >
        {name}
      </Link>
    );
  if (!scouted) return label;
  return (
    <span className="flex min-w-0 items-center gap-1.5">
      {label}
      <Binoculars
        data-scouted-mark
        aria-hidden="true"
        strokeWidth={1.5}
        className="size-[13px] shrink-0 text-[var(--ink-400)]"
      />
      <span className="sr-only">Scouted on film, not yet faced</span>
    </span>
  );
}

/**
 * Plays — "Right · Two-handed"; the noun is the header's, the cell qualifies.
 * `short` is the team table's 76px track: "R · 2H", with the full words
 * ("Right-handed · Two-handed backhand") in its hover tooltip and for a
 * screen reader. The DS tooltip, not a native `title` (the repo forbids it).
 */
export function OpponentPlaysCell({
  hand,
  backhand,
  short = false,
}: Pick<PersonalOpponent, "hand" | "backhand"> & { short?: boolean }) {
  if (short) {
    const plays = opponentPlaysShort(hand, backhand);
    if (!plays) {
      return (
        <span className="min-w-0 truncate text-[12px] text-[var(--ink-600)]">
          <EmptyMark label="Hand and backhand not recorded" />
        </span>
      );
    }
    return (
      <span className="flex min-w-0">
        <ChromeTooltip label={plays.title} side="top">
          <span className="tabular min-w-0 truncate text-[12px] text-[var(--ink-600)]">
            <span aria-hidden="true">{plays.label}</span>
            <span className="sr-only">{plays.title}</span>
          </span>
        </ChromeTooltip>
      </span>
    );
  }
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
 * Last match — the date, the result and the score on one line, which is how
 * the drawer already writes a match, as one link to its report.
 *
 * The date holds a 52px floor ("Sep 27") so the result glyph sits on one x for
 * every match of the current year; a date carrying its year is wider and
 * pushes its own row's glyph along rather than being clipped. The score is the
 * one part that may truncate.
 *
 * The trailing chevron is the DS's mark for a record that travels
 * (`reference/tables.md` law 3), and it is what tells this cell from the row:
 * the row opens the drawer, this leaves the page. It fades in with the row and
 * goes from ink-300 to ink-900 on the link. It sits just outside the link's
 * flow, in the row's padding, so it takes no width from a long score and nothing
 * shifts. No hover on touch, so there it simply stays.
 *
 * `ResultMark`'s own null means a level dual, which a singles match cannot be,
 * so an undecided result draws the dash and null never reaches it.
 */
export function OpponentLastMatchCell({
  lastMatch,
}: Pick<PersonalOpponent, "lastMatch">) {
  const sets = playedSets(lastMatch.sets);
  return (
    <Link
      href={`/dashboard/matches/${lastMatch.id}`}
      prefetch={false}
      onClick={(event) => event.stopPropagation()}
      className="group/last relative flex w-fit max-w-full min-w-0 items-center gap-2.5 rounded-[var(--radius-cell)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
    >
      <span className="sr-only">Open last match:</span>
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
      <ChevronRight
        aria-hidden
        strokeWidth={1.5}
        className="absolute top-1/2 left-full ml-1.5 size-[13px] -translate-y-1/2 text-[var(--ink-300)] opacity-0 transition-[opacity,color] duration-[var(--duration-hover)] group-hover/last:text-[var(--ink-900)] group-hover/row:opacity-100 group-focus-visible/last:text-[var(--ink-900)] group-focus-visible/last:opacity-100 group-focus-visible/row:opacity-100 touch:opacity-100"
      />
    </Link>
  );
}

/**
 * Last played — the team table's date-only cell (the Opponents table "2a‴"):
 * the day of the most recent meeting, with no result mark and no score, as
 * one link to that match's report. The drawer, one click away, carries the
 * result and the score.
 *
 * Read through `match-day.ts` — "Sep 28" this year, "Sep 28, 2025" before —
 * never `new Date(date)`. A meeting nobody dated draws the dash. The trailing
 * chevron is `OpponentLastMatchCell`'s, for the same reason: the row opens
 * the drawer, this leaves the page.
 */
export function OpponentLastPlayedCell({
  lastMatch,
}: {
  lastMatch: Pick<PersonalOpponent["lastMatch"], "id" | "date">;
}) {
  return (
    <Link
      href={`/dashboard/matches/${lastMatch.id}`}
      prefetch={false}
      onClick={(event) => event.stopPropagation()}
      className="group/last relative flex w-fit max-w-full min-w-0 items-center rounded-[var(--radius-cell)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
    >
      <span className="sr-only">Open last match:</span>
      <span className="tabular min-w-0 truncate text-[12px] whitespace-nowrap text-[var(--ink-700)]">
        {lastMatch.date ? (
          formatMatchDayShortYear(lastMatch.date)
        ) : (
          <EmptyMark label="No date" />
        )}
      </span>
      <ChevronRight
        aria-hidden
        strokeWidth={1.5}
        className="absolute top-1/2 left-full ml-1.5 size-[13px] -translate-y-1/2 text-[var(--ink-300)] opacity-0 transition-[opacity,color] duration-[var(--duration-hover)] group-hover/last:text-[var(--ink-900)] group-hover/row:opacity-100 group-focus-visible/last:text-[var(--ink-900)] group-focus-visible/last:opacity-100 group-focus-visible/row:opacity-100 touch:opacity-100"
      />
    </Link>
  );
}
