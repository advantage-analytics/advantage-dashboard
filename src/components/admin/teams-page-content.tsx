"use client";

import {
  useRecalledAdminTable,
  useRememberAdminTable,
} from "@/components/admin/admin-table-shape";
import { useCallback, useMemo, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { CountPills, FilterMenuPill } from "@/components/admin/admin-cells";
import { PilotsTable } from "@/components/admin/pilots/pilots-table";
import { ConferencesTable } from "@/components/admin/conferences-table";
import { markAdminRowSeen } from "@/app/admin/seen-actions";
import { AdminPage } from "@/components/admin/admin-page";
import { InertButton } from "@/components/admin/inert-button";
import { TeamsTable, TeamsTableSkeleton } from "@/components/admin/teams-table";
import {
  ApprovePilotPopover,
  type ApprovePilotTarget,
} from "@/components/admin/approve-pilot-popover";
import { CreateTeamDialog } from "@/components/admin/create-team-dialog";
import { loadMoreAdminTeams } from "@/components/admin/teams-actions";
import { PendingBar } from "@/components/dashboard/loading/pending";
import { SortTrigger } from "@/components/dashboard/shared/list-toolbar-trigger";
import { FloatMenu, FloatMenuItem } from "@/components/ui/float-menu";
import { actionRejectedWith } from "@/lib/ui/action-rejected";
import { advButton } from "@/lib/ui/adv-button";
import type { AdminPilotRow } from "@/lib/data/admin-pilots-view";
import {
  sortConferences,
  type AdminConferenceRow,
} from "@/lib/data/admin-conferences-view";
import {
  TEAMS_VIEW_PILLS,
  teamsPillView,
  teamsViewParam,
  teamsViewPill,
  type TeamsPageView,
  type TeamsViewPill,
} from "@/components/admin/teams-views";
import type {
  AdminTeamRow,
  AdminTeamsSort,
  AdminTeamsView,
} from "@/lib/data/admin-teams-server";

/**
 * Admin › Teams, everything below the header.
 *
 * ## Where each control's state lives
 *
 * View, sort and the three filters are **URL state**, pushed with
 * `router.push` and re-read by the server page — an admin who has narrowed to
 * "Needs review, D-I, sorted Z–A" can send that link to another admin, and the
 * back button walks the cuts. Only two things are local: the extra keyset
 * pages "Load more" has appended (they belong to the page the URL already
 * names, and putting a cursor chain in the address bar would make the back
 * button undo one page at a time), and which row's approve popover is open.
 *
 * ## The toolbar
 *
 * Three view pills with their counts as text — Programs, Pilot players and
 * Conferences (`teams-views.ts` maps them to and from `?view=`) — then, on
 * Programs, one pill menu per facet (Division and Conference) whose trigger
 * names the current value, so the cut reads off the toolbar and no strip
 * restates it, and sort. AdminTeams (T9) took away the In pilot, Needs review
 * and Whole directory pills: Programs lists the programs on Advantage, and a
 * program that is not is reached through the header's search, as the footnote
 * says. `?view=` still names any of the loader's four views, so an old link
 * keeps working, and the Programs pill stands for whichever it names.
 *
 * Pilot players (`?view=pilots`) is the Pilots page's list (`PilotsTable`,
 * the same component), with its row writes. The facets do not apply to it, so
 * their menus step aside, but the cut stays in the URL (a view is not a
 * filter, law 7) and comes back with Programs.
 *
 * Conferences (`?view=conferences`) is the plain conferences table
 * (`ConferencesTable`, the same component `/admin/conferences` uses), most
 * teams first, whose rows open each conference's page. Search, Missing
 * details, sort and Add conference stay on `/admin/conferences`. As on Pilot
 * players, the facet menus and sort step aside and the cut stays in the URL.
 *
 * ## New since you last looked
 *
 * The server decides which rows are New (`lookAtSurface(adminId, "teams")`,
 * keyed on program id against `claimed_at`) and passes ids only. Opening a
 * row calls `markAdminRowSeen` and clears its dot here at once.
 */

/**
 * Both sorts `listAdminTeams` actually supports, and no more.
 *
 * The loader's keyset pagination is built on the `(school_name, id)` index and
 * its `sort` union is `'name_asc' | 'name_desc'` — there is no by-members or
 * by-claim-date ordering behind this menu, so the menu does not offer one. A
 * third row that silently returned the same rows in the same order would be
 * worse than two honest ones.
 */
const SORT_OPTIONS: { value: AdminTeamsSort; label: string }[] = [
  { value: "name_asc", label: "Name A–Z" },
  { value: "name_desc", label: "Name Z–A" },
];

/** One facet's offered values — raw value for the URL, label for the eye. */
export interface FacetOption {
  value: string;
  label: string;
  /** Programs in the whole directory with this value. */
  count?: number;
}

/** The facet menus' unfiltered option — never a real column value. */
const ANY = "__any";

/** The Programs view's closing line. */
const PROGRAMS_FOOTNOTE =
  "Programs that are not on Advantage yet only appear in search. Conferences are in the account menu.";

/** The facet menus' unfiltered labels — what each pill reads at rest. */
const ALL_DIVISIONS = "All divisions";
const ALL_CONFERENCES = "All conferences";

export interface TeamsFacetOptions {
  divisions: FacetOption[];
  conferences: FacetOption[];
  states: FacetOption[];
}

export type { TeamsPageView };

const VIEW_PILL_LABELS: Record<TeamsViewPill, string> = {
  programs: "Programs",
  pilots: "Pilot players",
  conferences: "Conferences",
};

export interface TeamsCut {
  division: string | null;
  conference: string | null;
  state: string | null;
}

const FACET_KEYS = ["division", "conference", "state"] as const;
type FacetKey = (typeof FACET_KEYS)[number];

export function TeamsPageContent({
  rows: serverRows,
  pilots = [],
  pilotCount = null,
  conferences = [],
  conferenceCount = null,
  freshIds,
  joinedCount,
  viewCounts,
  nextCursor: serverCursor,
  view,
  sort,
  cut,
  facets,
}: {
  rows: AdminTeamRow[];
  /** The pilot players' rows — loaded only for the Pilot players view. */
  pilots?: readonly AdminPilotRow[];
  /** Pilot players in all; null when the count failed. */
  pilotCount?: number | null;
  /** The conferences' rows — loaded only for the Conferences view. */
  conferences?: readonly AdminConferenceRow[];
  /** Conferences in all; null when the count failed. */
  conferenceCount?: number | null;
  /** Ids of the rows that are New since this admin last looked. */
  freshIds: string[];
  /** Programs that joined since the last look, across the directory. */
  joinedCount: number;
  /** Rows per view under the current facets; null when a count failed. */
  viewCounts: Record<AdminTeamsView, number | null>;
  nextCursor: string | null;
  view: TeamsPageView;
  sort: AdminTeamsSort;
  cut: TeamsCut;
  facets: TeamsFacetOptions;
}) {
  const router = useRouter();
  const pathname = usePathname();

  const viewPill = teamsViewPill(view);
  const pilotsView = viewPill === "pilots";
  const conferencesView = viewPill === "conferences";
  // The program view behind the Programs pill and "Load more".
  const programsView: AdminTeamsView =
    viewPill === "programs" ? (view as AdminTeamsView) : "on_advantage";

  // Most teams first, as `/admin/conferences` opens.
  const conferenceRows = useMemo(
    () => sortConferences(conferences, "most_teams"),
    [conferences],
  );

  const [sortOpen, setSortOpen] = useState(false);

  // Rows opened during this visit lose their dot at once; the server learns
  // through `markAdminRowSeen`, fire and forget.
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set());
  const fresh = useMemo(() => {
    const ids = new Set(freshIds);
    for (const id of opened) ids.delete(id);
    return ids;
  }, [freshIds, opened]);
  const openRow = useCallback((row: AdminTeamRow) => {
    setOpened((current) => new Set(current).add(row.id));
    void markAdminRowSeen("teams", row.id).catch(() => {});
  }, []);

  // Pages appended by "Load more", on top of whatever the server rendered. A
  // new server render (any URL change, or `router.refresh()` after a decision)
  // replaces `serverRows`, so the appended pages have to be dropped with it —
  // keyed on the identity of the server page rather than cleared in an effect,
  // which would paint the stale tail for one frame first.
  const [extra, setExtra] = useState<{
    key: string;
    rows: AdminTeamRow[];
    cursor: string | null;
  }>({ key: "", rows: [], cursor: null });
  const [loadingMore, startLoadingMore] = useTransition();
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);

  const pageKey = `${view}|${sort}|${cut.division ?? ""}|${cut.conference ?? ""}|${cut.state ?? ""}|${serverCursor ?? ""}|${serverRows.length}`;
  const appended = extra.key === pageKey ? extra : null;
  const rows = appended ? [...serverRows, ...appended.rows] : serverRows;
  const cursor = appended ? appended.cursor : serverCursor;

  const pushCut = useCallback(
    (
      next: Partial<{ view: TeamsPageView; sort: AdminTeamsSort } & TeamsCut>,
    ) => {
      const params = new URLSearchParams();
      const merged = { view, sort, ...cut, ...next };
      // Defaults stay out of the URL — a first visit and a deliberate reset
      // should produce the same address.
      const viewParam = teamsViewParam(merged.view);
      if (viewParam) params.set("view", viewParam);
      if (merged.sort !== "name_asc") params.set("sort", merged.sort);
      for (const key of FACET_KEYS) {
        const value = merged[key];
        if (value) params.set(key, value);
      }
      // Any change invalidates the cursor chain: `after` names a boundary in
      // the previous ordering, and carrying it into a new one skips rows.
      const query = params.toString();
      router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
    },
    [cut, pathname, router, sort, view],
  );

  const clearFilters = useCallback(() => {
    pushCut({ division: null, conference: null, state: null });
  }, [pushCut]);

  const loadMore = () => {
    if (!cursor || loadingMore) return;
    const key = pageKey;
    setLoadMoreError(null);
    startLoadingMore(async () => {
      const page = await loadMoreAdminTeams({
        view: programsView,
        sort,
        after: cursor,
        filters: {
          division: cut.division ?? undefined,
          conference: cut.conference ?? undefined,
          state: cut.state ?? undefined,
        },
      }).catch(actionRejectedWith("Couldn't load more teams. Try again."));
      // The rows already on screen are good, so this stays beside the button
      // rather than taking the page down with a failed next page.
      if ("ok" in page) {
        setLoadMoreError(page.error);
        return;
      }
      setExtra((current) => {
        const base = current.key === key ? current.rows : [];
        return { key, rows: [...base, ...page.rows], cursor: page.nextCursor };
      });
    });
  };

  /* ── Approve popover ──────────────────────────────────────────────────── */

  // `TeamsTable`'s `onApprove` hands over the row, not the event, so the chip's
  // position is captured here instead: this fires in the capture phase of the
  // same click, before the row's own handler runs, so the rect is the chip's
  // and it is current.
  const chipRect = useRef<DOMRect | null>(null);
  const captureChip = (event: React.MouseEvent<HTMLDivElement>) => {
    const button = (event.target as HTMLElement | null)?.closest("button");
    chipRect.current = button?.getBoundingClientRect() ?? null;
  };

  const [approving, setApproving] = useState<ApprovePilotTarget | null>(null);
  const openApprove = (row: AdminTeamRow) => {
    const claimId = row.pendingClaim?.id;
    const rect = chipRect.current;
    // A row whose plan is `approve` always carries `pendingClaim` (the loader
    // sets them together), so this is a type narrowing rather than a case.
    if (!claimId || !rect) return;
    setApproving({
      claimId,
      teamName: row.name,
      anchorRect: {
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      },
    });
  };

  const hasCut = Boolean(cut.division || cut.conference || cut.state);
  const stateLabel = cut.state
    ? (facets.states.find((o) => o.value === cut.state)?.label ?? cut.state)
    : null;

  const facetOptions = (all: string, options: FacetOption[]) => [
    { value: ANY, label: all },
    ...options.map((option) => ({
      value: option.value,
      label: option.label,
      count: option.count ?? null,
    })),
  ];

  const total = viewCounts[programsView];
  const onAdvantage = viewCounts.on_advantage;

  const pillCounts: Record<TeamsViewPill, number | null> = {
    programs: total ?? null,
    pilots: pilotCount,
    conferences: conferenceCount,
  };
  const viewPills = TEAMS_VIEW_PILLS.map((value) => ({
    value,
    label: VIEW_PILL_LABELS[value],
    count: pillCounts[value],
  }));

  useRememberAdminTable(
    "teams",
    serverRows.length,
    viewPills,
    viewPill === "programs" && !hasCut,
  );

  return (
    <div className="flex flex-col gap-4">
      {/* Title slot — the page's one primary sits here. */}
      <div className="flex flex-wrap items-end gap-4">
        <div className="min-w-0 flex-1">
          <h1 className="text-display">Teams</h1>
          <p className="text-body-sm mt-[9px] tabular-nums">
            {onAdvantage != null
              ? `${onAdvantage.toLocaleString("en-US")} ${onAdvantage === 1 ? "program" : "programs"}${pilotCount ? ` and ${pilotCount.toLocaleString("en-US")} ${pilotCount === 1 ? "pilot player" : "pilot players"}` : ""} ${onAdvantage === 1 && !pilotCount ? "is" : "are"} on Advantage.`
              : "Programs on Advantage."}
            {joinedCount > 0 && ` ${joinedCount} joined since you last looked.`}
          </p>
        </div>
        <CreateTeamButton />
      </div>

      {/* The three views; on Programs, one pill menu per facet, then sort. */}
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <CountPills<TeamsViewPill>
          label="View"
          options={viewPills}
          value={viewPill}
          onChange={(next) => {
            if (next === viewPill) return;
            pushCut({ view: teamsPillView(next) });
          }}
        />
        {viewPill === "programs" && (
          <>
            <FilterMenuPill<string>
              label="Division"
              width={220}
              options={facetOptions(ALL_DIVISIONS, facets.divisions)}
              value={cut.division ?? ANY}
              onChange={(next) =>
                pushCut({ division: next === ANY ? null : next })
              }
            />
            <FilterMenuPill<string>
              label="Conference"
              width={280}
              options={facetOptions(ALL_CONFERENCES, facets.conferences)}
              value={cut.conference ?? ANY}
              onChange={(next) =>
                pushCut({ conference: next === ANY ? null : next })
              }
            />
            <div className="flex-1" />

            <FloatMenu
              open={sortOpen}
              onOpenChange={setSortOpen}
              label="Sort teams"
              width={196}
              trigger={
                <SortTrigger aria-expanded={sortOpen} engaged={sortOpen}>
                  {SORT_OPTIONS.find((o) => o.value === sort)?.label}
                </SortTrigger>
              }
            >
              {SORT_OPTIONS.map((option) => (
                <FloatMenuItem
                  key={option.value}
                  label={option.label}
                  chosen={option.value === sort}
                  onSelect={() => {
                    setSortOpen(false);
                    pushCut({ sort: option.value });
                  }}
                />
              ))}
            </FloatMenu>
          </>
        )}
      </div>

      {pilotsView ? (
        <PilotsTable rows={pilots} />
      ) : conferencesView ? (
        <ConferencesTable
          rows={conferenceRows}
          emptyTitle="No conferences yet"
        />
      ) : (
        <>
          <div onClickCapture={captureChip}>
            <TeamsTable
              rows={rows}
              emptyTitle={
                hasCut ? "No teams fit this filter" : "No teams in this view"
              }
              emptyAction={
                hasCut
                  ? { label: "Clear filters", onClick: clearFilters }
                  : undefined
              }
              onApprove={openApprove}
              freshIds={fresh}
              onOpenRow={openRow}
            />
          </div>

          {rows.length > 0 && (
            <p className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--ink-600)] tabular-nums">
              <span>
                {total != null
                  ? `Showing ${rows.length.toLocaleString("en-US")} of ${total.toLocaleString("en-US")} ${total === 1 ? "program" : "programs"}`
                  : `Showing ${rows.length.toLocaleString("en-US")} programs`}
                {stateLabel && ` in ${stateLabel}`}
              </span>
              {stateLabel && (
                <button
                  type="button"
                  onClick={() => pushCut({ state: null })}
                  className="font-medium text-[var(--blue)] transition-colors duration-[var(--duration-hover)] hover:text-[var(--blue-hover)]"
                >
                  Clear state
                </button>
              )}
            </p>
          )}

          {cursor && (
            <div className="flex flex-col items-center gap-2">
              {loadMoreError && (
                <p role="alert" className="text-[12px] text-[var(--danger)]">
                  {loadMoreError}
                </p>
              )}
              <button
                type="button"
                className={advButton("outline", "sm")}
                onClick={loadMore}
                disabled={loadingMore}
              >
                {loadingMore ? "Loading…" : "Load more"}
              </button>
            </div>
          )}
        </>
      )}

      <p className="text-[12px] text-[var(--ink-600)]">
        {pilotsView
          ? "Video hours are set per account. Pilots are added on the Pilots page, in the account menu."
          : conferencesView
            ? "Search, Missing details and Add conference are on the Conferences page, in the account menu."
            : PROGRAMS_FOOTNOTE}
      </p>

      <ApprovePilotPopover
        target={approving}
        onClose={() => setApproving(null)}
        // The decided row is now wrong on screen — the server page re-renders,
        // the chip goes, and an approved program's facts line gains "Pilot".
        onDecided={() => router.refresh()}
      />
    </div>
  );
}

/**
 * The page's primary, and the dialog behind it.
 *
 * The dialog owns its own reset and its own two steps, so all this holds is
 * whether it is open.
 */
function CreateTeamButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        className={advButton("primary", "md")}
        onClick={() => setOpen(true)}
      >
        Create team
      </button>
      <CreateTeamDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

/** A no-op for the skeleton's inert controls. */
function ignore() {}

/**
 * Admin › Teams while the page loads (`app/admin/teams/loading.tsx`), in the
 * default Programs view — `?view=pilots` and `?view=conferences` share the
 * route and land on this too. The title, the primary, the three view pills,
 * the Division and Conference menus and the sort as the loaded page opens
 * them, inert and without counts; the table's real column labels over rows
 * of bars; and the view's closing line. The lede and the "Showing" line
 * carry counts, so they are bars.
 */
export function TeamsPageSkeleton() {
  const { rows, pills } = useRecalledAdminTable("teams");
  return (
    <AdminPage>
      <div className="flex flex-col gap-4">
        <div className="flex flex-wrap items-end gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="text-display">Teams</h1>
            <PendingBar className="mt-3 mb-[3px] h-3 w-72" />
          </div>
          <InertButton variant="primary" size="md">
            Create team
          </InertButton>
        </div>

        <div inert className="mt-2 flex flex-wrap items-center gap-3">
          <CountPills<TeamsViewPill>
            label="View"
            held
            options={pills(
              TEAMS_VIEW_PILLS.map((value) => ({
                value,
                label: VIEW_PILL_LABELS[value],
              })),
            )}
            value="programs"
            onChange={ignore}
          />
          <FilterMenuPill<string>
            label="Division"
            width={220}
            options={[{ value: ANY, label: ALL_DIVISIONS }]}
            value={ANY}
            onChange={ignore}
          />
          <FilterMenuPill<string>
            label="Conference"
            width={280}
            options={[{ value: ANY, label: ALL_CONFERENCES }]}
            value={ANY}
            onChange={ignore}
          />
          <div className="flex-1" />
          <SortTrigger>{SORT_OPTIONS[0].label}</SortTrigger>
        </div>

        <TeamsTableSkeleton rows={rows} />
        <PendingBar className="my-[3px] h-3 w-44" />
        <p className="text-[12px] text-[var(--ink-600)]">{PROGRAMS_FOOTNOTE}</p>
      </div>
    </AdminPage>
  );
}
