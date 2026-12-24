"use client";

import { trackOpponentCutChange } from "./opponents-analytics";
import { useMemo, useState } from "react";
import { Brain } from "lucide-react";
import { ListPager } from "@/components/dashboard/shared/list-pager";
import { TableEmptyBody } from "@/components/dashboard/shared/table-empty-body";
import { ScoutingEmptyBody } from "@/components/dashboard/shared/scouting-empty-body";
import type { TeamOpponentsGrouping } from "@/lib/data/team-opponents";
import { cn } from "@/lib/utils";
import { OpponentsFilterStrip } from "./opponents-filter-strip";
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
  initialOpponentCut,
  isScoutingFilmEmpty,
  NO_OPPONENT_FILTERS,
  OPPONENTS_PAGE_SIZE,
  opponentFacedByChoices,
  opponentProgramChoices,
  showsProgramPicker,
  teamAnalyzedLine,
  teamOpponentsFooter,
  teamOpponentsSubline,
  type OpponentCut,
} from "./opponents-views";
import { TeamOpponentsTable } from "./team-opponents-table";
import { useOpponentsPaging } from "./use-opponents-paging";

/**
 * The populated team Opponents page: title row, toolbar, the table card and
 * the footer line — the one list-page shape (`reference/tables.md`), and the
 * personal page's composition over a program's opponents.
 *
 * A client component because it owns the cut (chip, filter, sort — applied
 * here to the rows the loader already sent).
 *
 * ── The cut ─────────────────────────────────────────────────────────────────
 * The four view chips and three sorts are the personal page's. A team adds
 * two cuts a person does not have: the program pill beside the chips (one
 * place at a time, `ProgramPicker`) and a Faced by checklist in the filter
 * panel (one row per roster player on any listed opponent). Both lists are
 * built from every opponent the loader sent, not from the rows a chip leaves,
 * so a row never disappears from under the cursor when the view changes.
 *
 * ── Scouting ────────────────────────────────────────────────────────────────
 * For staff (`canScout`) the panel opens on a Source facet — Any · Faced ·
 * Scouting — and the scouting-only rows draw last under their own divider
 * (`TeamOpponentsTable`). Source set to Scouting while the program holds no
 * scouting film at all is not an empty cut but a feature not used yet, so
 * the body says what scouting is for and offers the upload (design frame 2c),
 * instead of naming a cut. A player reads no scouting film, so they get
 * neither the facet nor the offer.
 *
 * ── A row ───────────────────────────────────────────────────────────────────
 * Opens the opponent's profile (`opponentProfileHref`), ⌘ or Ctrl in a new tab,
 * as a roster row does. The peek drawer that sat beside this table was retired
 * 2026-11-29; its saved `?opponent=` links redirect (`page.tsx`).
 */
export function TeamOpponentsPageContent({
  opponents,
  totals,
  initialFacedBy = null,
  canScout = false,
}: TeamOpponentsGrouping & {
  /**
   * `?facedBy=` from the URL — one roster `playerId` or several. Seeds the
   * Faced-by filter; ids the checklist does not offer are dropped
   * (`initialOpponentCut`).
   */
  initialFacedBy?: string | readonly string[] | null;
  /**
   * The viewer is program staff (`isProgramStaff`): the one audience that
   * reads and uploads scouting film. Offers the Source facet.
   */
  canScout?: boolean;
}) {
  const programChoices = useMemo(
    () => opponentProgramChoices(opponents),
    [opponents],
  );
  const facedByChoices = useMemo(
    () => opponentFacedByChoices(opponents),
    [opponents],
  );

  // Read once, on mount: after that the cut is the toolbar's, not the URL's.
  const [cut, setCut] = useState<OpponentCut>(() =>
    initialOpponentCut({ facedBy: initialFacedBy }, facedByChoices),
  );

  /**
   * `visibleOpponents` is the table's rows in the order it draws them. `inView` is how many
   * the chip and the program hold, which the filter's "N of M" reads against.
   */
  const {
    visible: visibleOpponents,
    inView,
    acrossPrograms,
    byProgram,
  } = useMemo(() => applyOpponentCut(opponents, cut), [opponents, cut]);
  const hasPicker = showsProgramPicker(programChoices);
  const programLabel =
    programChoices.find((c) => c.value === cut.program)?.label ?? null;
  // Teach the page's loading skeleton how many rows to hold open next visit.
  useRememberOpponentsRows("team", opponents, hasPicker);

  const { page, pageRows, shortBy, rootRef, turnTo, openRow } =
    useOpponentsPaging({ rows: visibleOpponents, cut });

  /** Every chip, filter and sort change comes through here. */
  const applyCut = (patch: Partial<OpponentCut>) => {
    const next = { ...cut, ...patch };
    trackOpponentCutChange("opponents_team", cut, next);
    setCut(next);
  };

  const filtered = hasOpponentFilters(cut.filters);
  const clearFilters = () => applyCut({ filters: NO_OPPONENT_FILTERS });
  const emptyCut = emptyOpponentCut(cut, programLabel);
  const shown = visibleOpponents.length;

  return (
    <div className={OPPONENTS_PAGE_FRAME}>
      <div
        ref={rootRef}
        className={cn(OPPONENTS_PAGE_COLUMN, OPPONENTS_PAGE_GAP)}
      >
        <OpponentsTitleRow subline={teamOpponentsSubline(totals)} />
        <OpponentsToolbar
          view={cut.view}
          onViewChange={(view) => applyCut({ view })}
          filters={cut.filters}
          onFiltersChange={(filters) => applyCut({ filters })}
          sort={cut.sort}
          onSortChange={(sort) => applyCut({ sort })}
          resultCount={shown}
          totalCount={inView}
          programPicker={
            hasPicker
              ? {
                  choices: programChoices,
                  value: cut.program,
                  onChange: (program) => applyCut({ program }),
                  counts: byProgram,
                  total: acrossPrograms,
                }
              : undefined
          }
          facedByChoices={facedByChoices}
          sourceFacet={canScout}
        />

        <OpponentsFilterStrip
          description={
            filtered
              ? describeOpponentFilters(cut.filters, {
                  facedBy: facedByChoices,
                })
              : null
          }
          shown={shown}
          inView={inView}
          onClear={clearFilters}
        />

        {/* A cut that leaves nothing keeps the card and its header row and
            says so in the body; the title row, chips and footer do not move. */}
        <div>
          <TeamOpponentsTable
            opponents={pageRows}
            scoutedCount={visibleOpponents.filter((o) => o.scoutingOnly).length}
            onOpen={openRow}
            empty={
              isScoutingFilmEmpty(opponents, cut.filters) ? (
                <ScoutingEmptyBody />
              ) : (
                <TableEmptyBody
                  icon={Brain}
                  title={emptyCut.title}
                  action={{
                    label: emptyCut.action.label,
                    onClick: () => applyCut(emptyCut.action.undo),
                  }}
                />
              )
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

        <ListPager
          page={page}
          pageSize={OPPONENTS_PAGE_SIZE}
          total={shown}
          noun={`opponents · ${teamAnalyzedLine(totals)}`}
          whole={teamOpponentsFooter(shown, totals)}
          onPage={turnTo}
        />
      </div>
    </div>
  );
}
