import { TABLE_CARD_PADDING } from "@/components/dashboard/shared/table-header";
import type { KeyboardEvent, MouseEvent } from "react";

/**
 * The Opponents tables' tracks and page frame — the personal table first, the
 * team table under its own heading below — shared by the populated table, the
 * loading skeleton and the day-zero ghost table: a ghost table never restates
 * its own geometry (`reference/tables.md` → Table page states).
 *
 * Personal: Opponent · Plays · Record · Last match · (chevron)
 *
 * No JSX here, so the skeleton and the day zero can import the grid without
 * pulling the table's client code with it.
 */

// Deviation from Data Table law 1 (2026-10-02, "the last column takes the slack"): the frame (`project/Main.dc.html`) puts the one fluid track FIRST, on Opponent, by the author's instruction.
/**
 * Four labelled tracks, the team table's own widths for the three merged cells
 * (`opponent-cells.tsx`): Plays 130px ("Right · Two-handed"), Record 92px
 * (the figure beside its five ticks), Last match 190px (date · result ·
 * score, "Nov 12 ✓ 6-4, 3-6, 7-5" whole; a longer tiebreak score truncates),
 * then the record chevron's own 13px: every row opens the opponent's profile.
 */
export const OPPONENTS_GRID_TEMPLATE =
  "minmax(160px,1fr) 130px 92px 190px 13px";

export const OPPONENTS_GRID_COLS = {
  gridTemplateColumns: OPPONENTS_GRID_TEMPLATE,
} as const;

/* ── The team table ──────────────────────────────────────────────────────── */

/**
 * Opponent · Program · Faced by · Plays · Record · Last played · (chevron)
 *
 * Six labelled tracks, one line per row (the Opponents table "2a‴"), then the
 * record chevron's own 13px: every row opens the opponent's profile.
 *
 * All six grow together from their floors (2026-11-30). One fluid Opponent
 * track took every spare pixel — 500px of it at 1440 with the sidebar
 * collapsed — which put a blank between a name and its facts and still cut
 * school names off. Program gets the largest share: its values are the longest
 * and the ones that truncate. The floors are what each column needs: a full
 * school name in Program, spelled-out "Right · Two-handed" in Plays (as the
 * profile and the personal table word it), the figure beside its five ticks in
 * Record, and the date alone in Last played.
 *
 * Sized to fit a 1280 laptop with the 232px sidebar pinned: the page column
 * is 1048px, less its 2 × 56px padding, the card's 2 × 24px inset and its two
 * 1px borders = 886px inside the card. The floor is 170 + 193 + 114 + 114 +
 * 100 + 84 + 13 = 788px plus six 16px gaps = 884px ≤ 886px, so the whole row
 * shows without a sideways scroll. `tests/opponents-table-layout.spec.ts`
 * holds the sum.
 */
export const TEAM_OPPONENTS_GRID_TEMPLATE =
  "minmax(170px,1.15fr) minmax(193px,1.3fr) minmax(114px,0.8fr) minmax(114px,0.75fr) minmax(100px,0.65fr) minmax(84px,0.5fr) 13px";

export const TEAM_OPPONENTS_GRID_COLS = {
  gridTemplateColumns: TEAM_OPPONENTS_GRID_TEMPLATE,
} as const;

/** One header label per team track, in track order; the chevron's has none. */
export const TEAM_OPPONENTS_COLUMNS = [
  "Opponent",
  "Program",
  "Faced by",
  "Plays",
  "Record",
  "Last played",
] as const;

/** The team tracks' floor: 788px of minimums plus six 16px gaps. */
export const TEAM_OPPONENTS_MIN_WIDTH = "min-w-[884px]";

/** Which of the two tables a shared piece — header, skeleton, ghost — draws. */
export type OpponentsScope = "personal" | "team";

/** The row's grid and its 16px column gap; header, rows and ghost rows alike. */
export const OPPONENTS_ROW_FRAME = "grid items-center gap-x-4";

/** One header label per track, in track order; the chevron's has none. */
export const OPPONENTS_COLUMNS = [
  "Opponent",
  "Plays",
  "Record",
  "Last match",
] as const;

/** The table card's inset: 2px above the header, 24px sides, 8px under the rows. */
export const OPPONENTS_CARD_PADDING = TABLE_CARD_PADDING;

/**
 * The tracks' own floor — 585px of minimums plus four 16px gaps — so a narrow
 * window scrolls the card rather than crushing a track.
 */
export const OPPONENTS_MIN_WIDTH = "min-w-[649px]";

/** A 52px row, washed on an 8px-inset rounded box: 24px card inset − 16px. */
export const OPPONENTS_ROW_BOX =
  "-mx-4 h-[52px] rounded-[var(--radius-element)] px-4";

/**
 * The row's hover and focus wash. A form bar has a hover of its own
 * (`data-own-hover`) and takes the row's wash away while it holds the pointer,
 * so one hover shows at a time. `group/row` is what darkens the chevron.
 */
export const OPPONENTS_ROW_WASH =
  "group/row cursor-pointer hover:bg-[var(--surface-muted)] focus-visible:bg-[var(--surface-muted)] focus-visible:outline-none [&:has([data-own-hover]:hover)]:bg-transparent";

/**
 * A row of either table, which opens the opponent's profile: the
 * roster row's contract. A click goes there, ⌘/Ctrl-click opens a new tab, Enter or Space with the
 * row itself focused goes there too; a link inside travels on its own.
 */
export function opponentRowLink(
  href: string,
  onOpen: (href: string, newTab: boolean) => void,
) {
  return {
    role: "row",
    tabIndex: 0,
    "data-row-href": href,
    onClick: (event: MouseEvent<HTMLElement>) =>
      onOpen(href, event.metaKey || event.ctrlKey),
    onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
      if (event.target !== event.currentTarget) return;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        onOpen(href, event.metaKey || event.ctrlKey);
      }
    },
  };
}

/**
 * The page's white ground, and the padded column inside it. Two elements, not
 * one, as on Matches and Roster.
 */
export const OPPONENTS_PAGE_FRAME =
  "flex w-full flex-1 bg-[var(--surface-card)]";
export const OPPONENTS_PAGE_COLUMN =
  "flex min-w-0 flex-1 flex-col px-8 pt-5 pb-8 xl:px-14";

/** The gap between title row, toolbar, card and footer. */
export const OPPONENTS_PAGE_GAP = "gap-[18px]";
