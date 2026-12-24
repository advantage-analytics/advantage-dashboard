"use client";

import { trackOpponentCutChange } from "./opponents-analytics";
import { useMemo, useState } from "react";
import Link from "next/link";
import { Brain } from "lucide-react";
import { ListPager } from "@/components/dashboard/shared/list-pager";
import { TableEmptyBody } from "@/components/dashboard/shared/table-empty-body";
import type { PersonalOpponentsData } from "@/lib/data/personal-opponents-server";
import { cn } from "@/lib/utils";
import { OpponentsFilterStrip } from "./opponents-filter-strip";
import { OpponentsTable } from "./opponents-table";
import {
  OPPONENTS_PAGE_COLUMN,
  OPPONENTS_PAGE_FRAME,
  OPPONENTS_PAGE_GAP,
} from "./opponents-table-layout";
import { useRememberOpponentsRows } from "./opponents-shape-memory";
import { OpponentsTitleRow } from "./opponents-title-row";
import { OpponentsToolbar } from "./opponents-toolbar";
import {
  applyOpponentCut,
  describeOpponentFilters,
  emptyOpponentCut,
  hasOpponentFilters,
  NO_OPPONENT_FILTERS,
  OPPONENTS_PAGE_SIZE,
  personalAnalyzedLine,
  personalOpponentsSubline,
  RESTING_OPPONENT_CUT,
  type OpponentCut,
} from "./opponents-views";
import { useOpponentsPaging } from "./use-opponents-paging";
import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";

/**
 * The populated personal Opponents page: title row, toolbar, the table card
 * and the footer line — the one list-page shape (`reference/tables.md`).
 *
 * A client component because it owns the cut (which view chip, which filter,
 * which sort), applied here to the rows the loader already sent. A row opens
 * the opponent's profile, as on the team page; the peek drawer that sat beside
 * this table is retired, and its saved `?opponent=` links redirect (`page.tsx`).
 */
export function OpponentsPageContent({
  opponents,
  totals,
}: Pick<PersonalOpponentsData, "opponents" | "totals">) {
  const [cut, setCut] = useState<OpponentCut>(RESTING_OPPONENT_CUT);

  /**
   * `visibleOpponents` is the table's rows in the order it draws them. `inView`
   * is how many the chip alone holds, which the filter's "N of M" reads against.
   */
  const { visible: visibleOpponents, inView } = useMemo(
    () => applyOpponentCut(opponents, cut),
    [opponents, cut],
  );
  // Teach the page's loading skeleton how many rows to hold open next visit.
  useRememberOpponentsRows("personal", opponents);

  const { page, pageRows, shortBy, rootRef, turnTo, openRow } =
    useOpponentsPaging({ rows: visibleOpponents, cut });

  /** Every chip, filter and sort change comes through here. */
  const applyCut = (patch: Partial<OpponentCut>) => {
    const next = { ...cut, ...patch };
    trackOpponentCutChange("opponents_personal", cut, next);
    setCut(next);
  };

  const filtered = hasOpponentFilters(cut.filters);
  const clearFilters = () => applyCut({ filters: NO_OPPONENT_FILTERS });
  const emptyCut = emptyOpponentCut(cut);
  const shown = visibleOpponents.length;

  return (
    <div className={OPPONENTS_PAGE_FRAME}>
      <div
        ref={rootRef}
        className={cn(OPPONENTS_PAGE_COLUMN, OPPONENTS_PAGE_GAP)}
      >
        <OpponentsTitleRow subline={personalOpponentsSubline(totals)} />
        <OpponentsToolbar
          view={cut.view}
          onViewChange={(view) => applyCut({ view })}
          filters={cut.filters}
          onFiltersChange={(filters) => applyCut({ filters })}
          sort={cut.sort}
          onSortChange={(sort) => applyCut({ sort })}
          resultCount={shown}
          totalCount={inView}
        />

        <OpponentsFilterStrip
          description={filtered ? describeOpponentFilters(cut.filters) : null}
          shown={shown}
          inView={inView}
          onClear={clearFilters}
        />

        {/* A cut that leaves nothing keeps the card and its header row and
            says so in the body; the title row, chips and footer do not move. */}
        <div>
          <OpponentsTable
            opponents={pageRows}
            onOpen={openRow}
            empty={
              <TableEmptyBody
                icon={Brain}
                title={emptyCut.title}
                action={{
                  label: emptyCut.action.label,
                  onClick: () => applyCut(emptyCut.action.undo),
                }}
              />
            }
          />
          {/* A short last page keeps the page numbers where the pointer left
              them. 52px is the table's row. */}
          {shortBy > 0 && (
            <div
              aria-hidden="true"
              className="hidden lg:block"
              style={{ height: shortBy * 52 }}
            />
          )}
        </div>

        <div className="flex items-center gap-4">
          <div className="min-w-0 flex-1">
            <ListPager
              page={page}
              pageSize={OPPONENTS_PAGE_SIZE}
              total={shown}
              noun={`opponents · ${personalAnalyzedLine(totals)}`}
              whole={`${shown} of ${totals.opponents} ${totals.opponents === 1 ? "opponent" : "opponents"} · ${personalAnalyzedLine(totals)}`}
              onPage={turnTo}
            />
          </div>
          <Link
            href="/dashboard/statistics"
            className={`${TEXT_ACTION_CLASS} whitespace-nowrap`}
          >
            Open Statistics
          </Link>
        </div>
      </div>
    </div>
  );
}
