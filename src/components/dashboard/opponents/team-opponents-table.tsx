"use client";

import { LIST_TRACK_TRANSITION } from "@/components/dashboard/matches/match-list-layout";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { ProgramCrest } from "@/components/dashboard/settings/teams/program-crest";
import { EmptyMark } from "@/components/ui/empty-mark";
import { opponentRowHref } from "./scouted-profile-href";
import type { TeamOpponent } from "@/lib/data/team-opponents";
import { cn } from "@/lib/utils";
import { FacedByStack } from "./faced-by-stack";
import {
  OpponentLastPlayedCell,
  OpponentNameCell,
  OpponentPlaysCell,
  OpponentRecordCell,
} from "./opponent-cells";
import { opponentFormBars } from "./opponent-form-links";
import { opponentRowId } from "./opponents-table";
import { SCOUTED_GROUP_LABEL } from "./opponents-views";
import { OpponentsTableHeader } from "./opponents-table-header";
import {
  OPPONENTS_CARD_PADDING,
  OPPONENTS_ROW_BOX,
  OPPONENTS_ROW_FRAME,
  opponentRowControl,
  opponentRowLink,
  opponentRowWash,
  TEAM_OPPONENTS_MIN_WIDTH,
  TEAM_OPPONENTS_MIN_WIDTH_COMPACT,
  teamOpponentsGrid,
} from "./opponents-table-layout";

/**
 * The team Opponents table: one card, six tracks, a 52px row per opponent
 * player the program has faced (`reference/tables.md` law 9 — a hairline under
 * the header only, none between rows, the hover wash as the row's boundary).
 *
 * Opponent · Program · Faced by · Plays · Record · Last played
 *
 * The row behaves exactly as the personal table's: an opponent is a CONTAINER
 * row (law 3), so it peeks in the drawer; the whole row takes the click, the
 * selected one keeps its wash, and it is focusable, with Enter or Space opening
 * it. The links inside it travel and stop their own clicks. A form bar's
 * readout also names which of ours played that match.
 *
 * ── Scouted, not yet faced ──────────────────────────────────────────────────
 * Somebody seen only on scouting film (`TeamOpponent.scoutingOnly`) is listed
 * last, under Roster's own divider — an `eyebrow-sm` label, 16px above and 8px
 * below, no rule — reading "Scouted, not yet faced · N" (design frame 2a‴).
 * The page already orders them last (`applyOpponentCut`); this only draws the
 * break. Their name carries the binoculars, and Faced by and Record are the
 * dash: nobody on the roster has met them, so there is no face and no record.
 *
 * Beside the open drawer (`compact`) Program and Plays slide shut; the drawer
 * states both under the name. Their cells stay in the DOM — the six tracks
 * are what lets the browser interpolate the shift — and are clipped by their
 * own `min-w-0 overflow-hidden` at zero width.
 */
export function TeamOpponentsTable({
  opponents,
  selectedKey,
  onToggle,
  onOpen,
  empty,
  compact = false,
}: {
  /** The rows to draw, already chipped, filtered and sorted by the page. */
  opponents: readonly TeamOpponent[];
  /** `TeamOpponent.key` of the row the drawer is showing, if any. */
  selectedKey: string | null;
  /**
   * A row was pressed: open its drawer, or close it when it is the selected
   * one. `viaKeyboard` is true for Enter/Space on the row.
   */
  onToggle: (key: string, viaKeyboard: boolean) => void;
  /**
   * A row that opens a page (`opponentRowHref`) was pressed, with ⌘ or Ctrl
   * asking for a new tab.
   */
  onOpen: (href: string, newTab: boolean) => void;
  /**
   * What the body shows when a chip or filter leaves no rows — a
   * `TableEmptyBody`, drawn under the column headers so an empty cut never
   * swaps the table for a line on the bare page.
   */
  empty?: React.ReactNode;
  /** The drawer is open beside the table: Program and Plays collapse. */
  compact?: boolean;
}) {
  return (
    <section
      aria-label="Opponents"
      className="surface-card overflow-x-auto"
      style={{ padding: OPPONENTS_CARD_PADDING }}
    >
      <div
        className={cn(
          compact ? TEAM_OPPONENTS_MIN_WIDTH_COMPACT : TEAM_OPPONENTS_MIN_WIDTH,
          LIST_TRACK_TRANSITION,
        )}
      >
        <OpponentsTableHeader scope="team" compact={compact} />
        {opponents.length === 0 ? (
          empty
        ) : (
          <TeamOpponentRows
            opponents={opponents}
            selectedKey={selectedKey}
            onToggle={onToggle}
            onOpen={onOpen}
            compact={compact}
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
  selectedKey,
  onToggle,
  onOpen,
  compact,
}: {
  opponents: readonly TeamOpponent[];
  selectedKey: string | null;
  onToggle: (key: string, viaKeyboard: boolean) => void;
  onOpen: (href: string, newTab: boolean) => void;
  compact: boolean;
}) {
  const faced = opponents.filter((o) => !o.scoutingOnly);
  const scouted = opponents.filter((o) => o.scoutingOnly);
  const row = (opponent: TeamOpponent) => (
    <TeamOpponentRow
      key={opponent.key}
      opponent={opponent}
      selected={opponent.key === selectedKey}
      onToggle={onToggle}
      onOpen={onOpen}
      compact={compact}
    />
  );
  return (
    <div>
      {faced.map(row)}
      {scouted.length > 0 && (
        <>
          <ScoutedDivider count={scouted.length} />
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
  selected,
  onToggle,
  onOpen,
  compact,
}: {
  opponent: TeamOpponent;
  selected: boolean;
  compact: boolean;
  onToggle: (key: string, viaKeyboard: boolean) => void;
  onOpen: (href: string, newTab: boolean) => void;
}) {
  const grid = teamOpponentsGrid(compact);
  const href = opponentRowHref(opponent);

  return (
    <div
      id={opponentRowId(opponent.key)}
      {...(href
        ? opponentRowLink(href, onOpen)
        : opponentRowControl(opponent.key, selected, onToggle))}
      className={cn(
        OPPONENTS_ROW_FRAME,
        OPPONENTS_ROW_BOX,
        grid.className,
        LIST_TRACK_TRANSITION,
        "cursor-pointer",
        opponentRowWash(selected),
      )}
      style={grid.style}
    >
      <OpponentNameCell
        name={opponent.name}
        scouted={opponent.scoutingOnly}
        profileHref={href}
      />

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

      <OpponentPlaysCell
        hand={opponent.hand}
        backhand={opponent.backhand}
        short
      />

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

      <OpponentLastPlayedCell lastMatch={opponent.lastMatch} />
    </div>
  );
}

/**
 * Program — the 26px crest and the school's full name on one line; the name
 * truncates in its 200px track and keeps the whole name in its hover tooltip
 * (the DS `ChromeTooltip`, never a native `title`; the drawer states it in
 * full too).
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
