"use client";

import { Fragment } from "react";
import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import { cn } from "@/lib/utils";
import {
  OPPONENTS_CARD_PADDING,
  OPPONENTS_GRID_COLS,
  OPPONENTS_MIN_WIDTH,
  OPPONENTS_PAGE_COLUMN,
  OPPONENTS_PAGE_FRAME,
  OPPONENTS_PAGE_GAP,
  OPPONENTS_ROW_BOX,
  OPPONENTS_ROW_FRAME,
  TEAM_OPPONENTS_GRID_COLS,
  TEAM_OPPONENTS_MIN_WIDTH,
  type OpponentsScope,
} from "./opponents-table-layout";
import { OpponentsTableHeader } from "./opponents-table-header";
import { OpponentsToolbarStatic } from "./opponents-toolbar";
import { OpponentsDayZero } from "./opponents-day-zero";
import { useRecalledOpponentsShape } from "./opponents-shape-memory";
import { SCOUTED_GROUP_LABEL } from "./opponents-views";

/**
 * The populated page's frame with the data blanked — the `Suspense` fallback
 * for either Opponents page (`scope`), so nothing moves when the rows arrive.
 *
 * What the page already knows renders as itself: the "Opponents" h1, the
 * toolbar at rest, and the column labels — four on the personal table, six
 * on the team one. Only what is arriving is a
 * bar, and every bar is a `PendingBar` inside the one `PendingRegion`.
 *
 * The h1 sits OUTSIDE the region on purpose. `PendingRegion` hides its
 * contents from assistive technology, and a page whose only heading is hidden
 * has not told a screen reader where it landed.
 */
export function OpponentsSkeleton({
  scope = "personal",
}: {
  scope?: OpponentsScope;
}) {
  const team = scope === "team";
  // The opponent count is only known once the matches have been read and
  // grouped — the read this skeleton waits on — so it comes from memory.
  const { dayZero, rows, scouted, unnamed, programPicker, pager } =
    useRecalledOpponentsShape(scope);
  // Nothing to load into rows last time: draw the page this resolves to.
  if (dayZero) {
    return <OpponentsDayZero scope={scope} unnamedMatches={unnamed} />;
  }
  return (
    <div className={OPPONENTS_PAGE_FRAME}>
      <div className={cn(OPPONENTS_PAGE_COLUMN, OPPONENTS_PAGE_GAP)}>
        {/* Title row — `OpponentsTitleRow`'s geometry: h1, then the 18px
            subline 9px under it. The date fades in with the real row. */}
        <div className="flex items-end gap-2.5">
          <div>
            <h1 className="text-display">Opponents</h1>
            <div className="mt-[9px] flex h-[18px] items-center">
              <PendingBar className="h-3 w-52 rounded-[var(--radius-cell)]" />
            </div>
          </div>
        </div>

        <PendingRegion
          label="opponents"
          innerClassName={cn("flex flex-col", OPPONENTS_PAGE_GAP)}
        >
          <OpponentsToolbarStatic programPicker={programPicker} />

          {/* The table's own card: same inset, same tracks, same row box. */}
          <div
            className="surface-card overflow-x-auto"
            style={{ padding: OPPONENTS_CARD_PADDING }}
          >
            <div
              className={team ? TEAM_OPPONENTS_MIN_WIDTH : OPPONENTS_MIN_WIDTH}
            >
              <OpponentsTableHeader scope={scope} />
              <div>
                {Array.from({ length: rows }, (_, row) => (
                  <Fragment key={row}>
                    {/* The scouted divider's label is chrome the page knows;
                        its count is not, so it is left off. */}
                    {scouted > 0 && row === rows - scouted && (
                      <div className="flex items-center pt-4 pb-2">
                        <span className="eyebrow-sm">
                          {SCOUTED_GROUP_LABEL}
                        </span>
                      </div>
                    )}
                    <div
                      className={cn(OPPONENTS_ROW_FRAME, OPPONENTS_ROW_BOX)}
                      style={
                        team ? TEAM_OPPONENTS_GRID_COLS : OPPONENTS_GRID_COLS
                      }
                    >
                      {team ? <TeamPendingCells /> : <PersonalPendingCells />}
                    </div>
                  </Fragment>
                ))}
              </div>
            </div>
          </div>

          {/* Footer — `ListPager`'s 28px line, and its page buttons when the
              list last ran past one page. */}
          <div className="flex h-7 items-center gap-2">
            <PendingBar className="h-2.5 w-64" />
            <div className="flex-1" />
            {pager && <PendingBar className="h-2.5 w-[84px]" />}
          </div>
        </PendingRegion>
      </div>
    </div>
  );
}

/**
 * Opponent · Plays · Record · Last match — the name, then the three merged
 * cells at the footprint their real content takes (`RecordPending` and
 * `LastMatchPending`, the same bars the team row ends on).
 */
function PersonalPendingCells() {
  return (
    <>
      <PendingBar className="h-3 w-32" />
      <PendingBar className="h-3 w-[104px]" />
      <RecordPending />
      <LastMatchPending />
    </>
  );
}

/** The record beside its ticks: `OpponentRecordCell`'s 26px figure, then 25px. */
function RecordPending() {
  return (
    <span className="flex items-center gap-2.5">
      <PendingBar className="h-3 w-[26px]" />
      <PendingBar className="h-3 w-[25px]" />
    </span>
  );
}

/** The date, the result mark and the score on one line. */
function LastMatchPending() {
  return (
    <span className="flex items-center gap-2.5">
      <PendingBar className="h-3 w-11" />
      <PendingBar className="size-3.5 rounded-full" />
      <PendingBar className="h-3 w-20" />
    </span>
  );
}

/**
 * Opponent · Program · Faced by · Plays · Record · Last played — each cell at
 * the footprint its real content takes: the 26px crest and a name, one 26px
 * face and a first name, "Right · Two-handed", the record beside its ticks,
 * and the date alone.
 */
function TeamPendingCells() {
  return (
    <>
      <PendingBar className="h-3 w-32" />
      <span className="flex items-center gap-2.5">
        <PendingBar className="size-[26px] rounded-[var(--radius-element)]" />
        <PendingBar className="h-3 w-20" />
      </span>
      <span className="flex items-center gap-2">
        <PendingBar className="size-[26px] rounded-full" />
        <PendingBar className="h-3 w-10" />
      </span>
      <PendingBar className="h-3 w-[104px]" />
      <RecordPending />
      <PendingBar className="h-3 w-11" />
    </>
  );
}
