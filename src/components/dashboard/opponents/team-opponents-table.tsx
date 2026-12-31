"use client";

import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { ProgramCrest } from "@/components/dashboard/settings/teams/program-crest";
import { EmptyMark } from "@/components/ui/empty-mark";
import { opponentProfileHref } from "@/lib/data/opponent-profile";
import type { TeamOpponent } from "@/lib/data/team-opponents";
import { cn } from "@/lib/utils";
import { FacedByStack } from "./faced-by-stack";
import {
  OpponentLastPlayedCell,
  OpponentNameCell,
  OpponentPlaysCell,
  OpponentRecordCell,
  OpponentRowChevron,
} from "./opponent-cells";
import { opponentFormBars } from "./opponent-form-links";
import { opponentRowId } from "./opponents-table";
import { SCOUTED_GROUP_LABEL } from "./opponents-views";
import { OpponentsTableHeader } from "./opponents-table-header";
import {
  OPPONENTS_CARD_PADDING,
  OPPONENTS_ROW_BOX,
  OPPONENTS_ROW_FRAME,
  OPPONENTS_ROW_WASH,
  opponentRowLink,
  TEAM_OPPONENTS_GRID_COLS,
  TEAM_OPPONENTS_MIN_WIDTH,
} from "./opponents-table-layout";

/**
 * The team Opponents table: one card, six tracks, a 52px row per opponent
 * player the program has faced (`reference/tables.md` law 9 — no hairline
 * under the header or between rows, the hover wash as the row's boundary).
 *
 * Opponent · Program · Faced by · Plays · Record · Last played
 *
 * An opponent is a RECORD row (law 3): it opens their profile, as a roster row
 * opens the player's, and carries the record chevron. The name and the date are
 * plain text; a form bar is still its own link, to the match it stands for, and
 * its readout also names which of ours played it.
 *
 * ── Scouted, not yet faced ──────────────────────────────────────────────────
 * Somebody seen only on scouting film (`TeamOpponent.scoutingOnly`) is listed
 * last, under Roster's own divider — an `eyebrow-sm` label, 16px above and 8px
 * below, no rule — reading "Scouted, not yet faced · N" (design frame 2a‴).
 * The page already orders them last (`applyOpponentCut`); this only draws the
 * break, on every page that holds one, with the whole group's count. Their name carries the binoculars, and Faced by and Record are the
 * dash: nobody on the roster has met them, so there is no face and no record.
 */
export function TeamOpponentsTable({
  opponents,
  scoutedCount,
  onOpen,
  empty,
}: {
  /** One page of rows, already chipped, filtered and sorted. */
  opponents: readonly TeamOpponent[];
  /** Scouting-only rows across every page; defaults to those in `opponents`. */
  scoutedCount?: number;
  /** A row was pressed, with ⌘ or Ctrl asking for a new tab. */
  onOpen: (href: string, newTab: boolean) => void;
  /**
   * What the body shows when a chip or filter leaves no rows — a
   * `TableEmptyBody`, drawn under the column headers so an empty cut never
   * swaps the table for a line on the bare page.
   */
  empty?: React.ReactNode;
}) {
  return (
    // `relative` keeps the cells' screen-reader labels inside this scroll box.
    // They are absolutely positioned, so without it they widen the page.
    <section
      aria-label="Opponents"
      className="surface-card relative overflow-x-auto"
      style={{ padding: OPPONENTS_CARD_PADDING }}
    >
      <div className={TEAM_OPPONENTS_MIN_WIDTH}>
        <OpponentsTableHeader scope="team" />
        {opponents.length === 0 ? (
          empty
        ) : (
          <TeamOpponentRows
            opponents={opponents}
            scoutedCount={scoutedCount}
            onOpen={onOpen}
          />
        )}
      </div>
    </section>
  );
}

/**
 * The faced rows, then — when there are any — the scouted divider and the
 * scouting-only rows. Partitioned again here rather than trusted from the
 * input's order, so a caller that forgot to group cannot draw a scouted row
 * above the divider.
 */
function TeamOpponentRows({
  opponents,
  scoutedCount,
  onOpen,
}: {
  opponents: readonly TeamOpponent[];
  scoutedCount?: number;
  onOpen: (href: string, newTab: boolean) => void;
}) {
  const faced = opponents.filter((o) => !o.scoutingOnly);
  const scouted = opponents.filter((o) => o.scoutingOnly);
  const row = (opponent: TeamOpponent) => (
    <TeamOpponentRow key={opponent.key} opponent={opponent} onOpen={onOpen} />
  );
  return (
    <div>
      {faced.map(row)}
      {scouted.length > 0 && (
        <>
          <ScoutedDivider count={scoutedCount ?? scouted.length} />
          {scouted.map(row)}
        </>
      )}
    </div>
  );
}

/**
 * Roster's bench divider, carrying the group's name and size: the
 * `eyebrow-sm` label with 16px above and 8px below and no hairline. A list
 * row, not a heading — it labels the rows under it, as the bench line does.
 */
export function ScoutedDivider({ count }: { count: number }) {
  return (
    <div
      data-scouted-divider
      className="flex items-center pt-4 pb-2 select-none"
    >
      <span className="eyebrow-sm">
        {SCOUTED_GROUP_LABEL} · {count}
      </span>
    </div>
  );
}

function TeamOpponentRow({
  opponent,
  onOpen,
}: {
  opponent: TeamOpponent;
  onOpen: (href: string, newTab: boolean) => void;
}) {
  return (
    <div
      id={opponentRowId(opponent.key)}
      {...opponentRowLink(opponentProfileHref(opponent), onOpen)}
      className={cn(OPPONENTS_ROW_FRAME, OPPONENTS_ROW_BOX, OPPONENTS_ROW_WASH)}
      style={TEAM_OPPONENTS_GRID_COLS}
    >
      <OpponentNameCell name={opponent.name} scouted={opponent.scoutingOnly} />

      <ProgramCell
        program={opponent.program}
        school={opponent.school}
        unattached={opponent.unattached}
      />

      {/* Faced by — clipped to its track, so a long first name truncates.
          A scouted row was faced by nobody: the dash, not an empty stack. */}
      <span className="flex min-w-0 items-center">
        {opponent.scoutingOnly ? (
          <EmptyMark label="Not yet faced" />
        ) : (
          <FacedByStack players={opponent.facedBy} />
        )}
      </span>

      <OpponentPlaysCell hand={opponent.hand} backhand={opponent.backhand} />

      {opponent.scoutingOnly ? (
        // Film is not a meeting: no record to state, and no 0-0 to misread.
        <span className="min-w-0">
          <EmptyMark label="No record, not yet faced" />
        </span>
      ) : (
        <OpponentRecordCell
          wins={opponent.wins}
          losses={opponent.losses}
          bars={opponentFormBars(
            opponent.form,
            opponent.recent,
            (match) =>
              opponent.facedBy.find(
                (player) => player.playerId === match.rosterPlayerId,
              )?.name ?? null,
          )}
        />
      )}

      <OpponentLastPlayedCell date={opponent.lastMatch.date} />

      <OpponentRowChevron />
    </div>
  );
}

/**
 * Program — the 26px crest and the school's full name on one line; the name
 * truncates in its 200px track and keeps the whole name in its hover tooltip
 * (the DS `ChromeTooltip`, never a native `title`).
 *
 * Three cases, not two. A directory program draws its crest, or its short
 * code on the grey tile. A school somebody typed that is not in the directory
 * is still where the opponent plays: it draws the same tile from the typed
 * name's initials — it has no short code and no crest to offer — beside the
 * name as typed. Only an opponent with neither draws the dash.
 */
function ProgramCell({
  program,
  school,
  unattached,
}: Pick<TeamOpponent, "program" | "school" | "unattached">) {
  const name = program?.schoolName ?? school;
  // An answer, not a gap: the word, with no crest and no dash.
  if (!name && unattached) {
    return (
      <span className="min-w-0 truncate text-[12px] text-[var(--ink-600)]">
        Unattached
      </span>
    );
  }
  if (!name) {
    return (
      <span className="min-w-0 overflow-hidden">
        <EmptyMark label="No team" />
      </span>
    );
  }
  return (
    <span className="flex min-w-0 items-center gap-2.5 overflow-hidden">
      <ProgramCrest
        name={name}
        crestUrl={program?.crestUrl ?? null}
        shortCode={program?.shortCode ?? null}
        size={26}
      />
      <ChromeTooltip label={name} side="top" wrap>
        <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--ink-600)]">
          {name}
        </span>
      </ChromeTooltip>
    </span>
  );
}
