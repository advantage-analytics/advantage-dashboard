import { opponentProfileHref } from "@/lib/data/opponent-profile";
import type { PersonalOpponent } from "@/lib/data/personal-opponents";
import { cn } from "@/lib/utils";
import {
  OpponentLastMatchCell,
  OpponentNameCell,
  OpponentPlaysCell,
  OpponentRecordCell,
  OpponentRowChevron,
} from "./opponent-cells";
import { opponentFormBars } from "./opponent-form-links";
import {
  OPPONENTS_CARD_PADDING,
  OPPONENTS_GRID_COLS,
  OPPONENTS_MIN_WIDTH,
  OPPONENTS_ROW_BOX,
  OPPONENTS_ROW_FRAME,
  OPPONENTS_ROW_WASH,
  opponentRowLink,
} from "./opponents-table-layout";
import { OpponentsTableHeader } from "./opponents-table-header";

/**
 * The room a short last page leaves under either table, so the page numbers
 * stay where the pointer left them. 52px is the table's row
 * (`OPPONENTS_ROW_BOX`).
 */
export function OpponentsPageSpacer({ shortBy }: { shortBy: number }) {
  if (shortBy <= 0) return null;
  return (
    <div
      aria-hidden="true"
      className="hidden lg:block"
      style={{ height: shortBy * 52 }}
    />
  );
}

/** The row's DOM id. */
export function opponentRowId(key: string): string {
  // A group key holds a colon and may hold spaces; an id may not hold a space.
  return `opponent-row-${encodeURIComponent(key)}`;
}

/**
 * The personal Opponents table: one card, four tracks, a 52px row per
 * opponent (`reference/tables.md` law 9 — no hairline under the header
 * or between rows, and the hover wash as the row's boundary).
 *
 * Opponent · Plays · Record · Last match
 *
 * The cells are the shared ones in `opponent-cells.tsx`, so this page and the
 * team's cannot drift. An opponent is a RECORD row (law 3), as on the team
 * table: it opens their profile and carries the record chevron. A form bar is
 * still its own link, to the match it stands for.
 *
 * Every cell that can be unknown draws the one `EmptyMark`, on the same x as
 * the column's real values — a style nobody recorded, a meeting with no
 * score, an outcome nobody is yet known to have won.
 */
export function OpponentsTable({
  opponents,
  onOpen,
  empty,
}: {
  /** One page of rows, already chipped, filtered and sorted. */
  opponents: readonly PersonalOpponent[];
  /** A row was pressed, with ⌘ or Ctrl asking for a new tab. */
  onOpen: (href: string, newTab: boolean) => void;
  /**
   * What the body shows when a chip or filter leaves no rows — a
   * `TableEmptyBody`. It is drawn under the column headers: the card and its
   * labels stay, so an empty cut never swaps the table for a line on the
   * bare page.
   */
  empty?: React.ReactNode;
}) {
  return (
    <section
      aria-label="Opponents"
      className="surface-card overflow-x-auto"
      style={{ padding: OPPONENTS_CARD_PADDING }}
    >
      <div className={OPPONENTS_MIN_WIDTH}>
        <OpponentsTableHeader />
        {opponents.length === 0 ? (
          empty
        ) : (
          <div>
            {opponents.map((opponent) => (
              <OpponentRow
                key={opponent.key}
                opponent={opponent}
                onOpen={onOpen}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function OpponentRow({
  opponent,
  onOpen,
}: {
  opponent: PersonalOpponent;
  onOpen: (href: string, newTab: boolean) => void;
}) {
  return (
    <div
      id={opponentRowId(opponent.key)}
      {...opponentRowLink(opponentProfileHref(opponent), onOpen)}
      className={cn(OPPONENTS_ROW_FRAME, OPPONENTS_ROW_BOX, OPPONENTS_ROW_WASH)}
      style={OPPONENTS_GRID_COLS}
    >
      <OpponentNameCell name={opponent.name} />

      <OpponentPlaysCell hand={opponent.hand} backhand={opponent.backhand} />

      <OpponentRecordCell
        wins={opponent.wins}
        losses={opponent.losses}
        bars={opponentFormBars(opponent.form, opponent.recent)}
      />

      <OpponentLastMatchCell lastMatch={opponent.lastMatch} />

      <OpponentRowChevron />
    </div>
  );
}
