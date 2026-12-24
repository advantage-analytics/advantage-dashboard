"use client";
import { SortTrigger } from "@/components/dashboard/shared/list-toolbar-trigger";
import { FloatMenu, FloatMenuItem } from "@/components/ui/float-menu";

import {
  useState,
  useMemo,
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
} from "react";
import { useSearchParams, usePathname } from "next/navigation";
import { motion, AnimatePresence } from "framer-motion";
import { GalleryHorizontalEnd } from "lucide-react";
import { AppliedFilterStrip } from "@/components/dashboard/shared/applied-filter-strip";
import { EmptyMatches } from "./empty-matches";
import { TableEmptyBody } from "@/components/dashboard/shared/table-empty-body";
import { ScoutingEmptyBody } from "@/components/dashboard/shared/scouting-empty-body";
import type { DisplayMatch } from "@/lib/data/matches-list-types";
import type { DraftRowData } from "./draft-row";
import {
  isAnalysisReady,
  isInFlight,
  isLiveUpdating,
  matchListGroup,
} from "@/lib/data/match-analysis";
import {
  useLiveMatchAnalysis,
  withLiveAnalysis,
} from "@/hooks/use-live-match-analysis";
import { compareMatchDays } from "@/lib/data/match-day";
import { isScoutingMatch } from "@/lib/matches/match-type";
import { matchesFilterGroups } from "@/lib/data/match-filters";
import { normalizedPersonName } from "@/lib/data/person-name";
import {
  playedByRosterPlayer,
  ROSTER_PLAYER_PARAM,
  rosterPlayerCutName,
} from "@/lib/data/roster-player-cut";
import {
  OPPONENT_MATCHES_PARAM,
  type OpponentMatchesCut,
} from "@/lib/data/opponent-profile";
import { providers } from "@/lib/providers";
import { useUnseenReportIds } from "@/lib/ui/seen-reports";
import { MatchesGrid, type SortField, type SortDir } from "./matches-grid";
import {
  MatchesFilterPanel,
  type FilterOption,
  type FilterPanelSection,
} from "./matches-filter-panel";
import {
  LifecycleChips,
  matchViews,
  type LifecycleValue,
} from "./lifecycle-chips";
import {
  compareByLastChange,
  compareByUpload,
  isNewUpload,
  NEW_UPLOAD_DAYS,
  uploadedAt,
  uploadedLabel,
} from "@/lib/data/match-change";
import { ListPager } from "@/components/dashboard/shared/list-pager";
import { restoreListScroll, scrollListToTop } from "./list-scroll";
import {
  datesNeedYear,
  matchesListShape,
  MATCHES_PAGE_SIZE,
} from "./match-list-layout";
import { rememberMatchesShape } from "./matches-shape-memory";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { isProgramStaff } from "@/lib/workspace/types";
import { foldDrafts, matchIdsWithJob } from "@/lib/wizard/draft-target";

function providerName(id: string): string {
  return providers.find((p) => p.id === id)?.name ?? id;
}

interface MatchesPageContentProps {
  matches: DisplayMatch[];
  /** Reports opened on this account; null when that could not be read. */
  openedIds?: readonly string[] | null;
  /** The viewer's saved drafts in this workspace, newest first. */
  drafts?: DraftRowData[];
  /** Signed-in user, for the live job subscription. Absent = no subscription. */
  userId?: string;
  /** Which workspace this list belongs to. Only the empty state reads it. */
  scope?: "personal" | "team";
  /** The team list's cut to one opponent's matches (`?versus=`), or null. */
  opponentCut?: OpponentMatchesCut | null;
}

type FilterKey =
  | "result"
  | "matchType"
  | "courtType"
  | "source"
  | "analysis"
  /** Team scope only — see `FILTER_GROUPS`. */
  | "player"
  /** A scouting axis (who you played), not a lifecycle one — grouped apart in the panel. */
  | "hand"
  | "backhand";

/**
 * Whether a stored filter value and a chip mean the same thing.
 *
 * Exact for every group but `player`, whose values are people's names and so
 * answer to the same rule the list itself filters by. The chip list keeps ONE
 * raw spelling per person, so a value stored from a different spelling — an
 * older bookmark, or a newer upload that changed which spelling wins the label
 * — would otherwise render its chip unchecked while the list stayed filtered,
 * and clicking it would append a second filter rather than clearing the first.
 *
 * Values stay raw rather than normalized so URLs written before this still
 * resolve; the normalization happens on comparison instead.
 */
function sameValue(key: FilterKey, a: string, b: string): boolean {
  return key === "player"
    ? normalizedPersonName(a) === normalizedPersonName(b)
    : a === b;
}

const FILTER_KEYS: FilterKey[] = [
  "result",
  "matchType",
  "courtType",
  "source",
  "analysis",
  "player",
  "hand",
  "backhand",
];

/**
 * Collapses the nine job statuses into the four buckets a player actually
 * filters by. This is the analysis queue's filter, folded into the chip row
 * that was already here. The grouping decision itself lives in
 * `matchListGroup()` (`match-analysis.ts`), which a spec can pin directly.
 */
function analysisGroup(match: DisplayMatch): string | null {
  return matchListGroup(match.analysis);
}

const ANALYSIS_GROUP_ORDER = ["In progress", "Ready", "Failed", "Not analyzed"];

interface ActiveFilter {
  key: FilterKey;
  value: string;
}

/**
 * Design 18a's three fixed 2-option facets — segmented, not checklists, so
 * they're single-select by construction (see `matches-filter-panel.tsx`).
 * `HAND_OPTIONS`/`BACKHAND_OPTIONS` also back `describeFilters`'s scouting
 * sentence below, which needs the same value → phrase mapping.
 */
const RESULT_OPTIONS: FilterOption[] = [
  { value: null, label: "All" },
  { value: "Won", label: "Won" },
  { value: "Loss", label: "Lost" },
];
const HAND_OPTIONS: FilterOption[] = [
  { value: null, label: "Any" },
  { value: "right", label: "Right" },
  { value: "left", label: "Left" },
];
const BACKHAND_OPTIONS: FilterOption[] = [
  { value: null, label: "Any" },
  { value: "one-handed", label: "One-hand" },
  { value: "two-handed", label: "Two-hand" },
];

/** For every facet's stored value → its human label, used uniformly by `describeFilters`. */
function displayValueFor(key: FilterKey, value: string): string {
  if (key === "result")
    return RESULT_OPTIONS.find((o) => o.value === value)?.label ?? value;
  const group = FILTER_GROUPS.find((g) => g.key === key);
  return group?.displayValue ? group.displayValue(value) : value;
}

/**
 * The applied-filter strip's sentence. Hand + backhand together get the
 * curated scouting phrase; anything else falls back to a plain joined list of
 * each facet's own display label — honest, if less like a sentence, rather
 * than a template guessing at combinations it was never written for.
 */
function describeFilters(filters: ActiveFilter[]): string {
  const hand = filters.find((f) => f.key === "hand")?.value;
  const backhand = filters.find((f) => f.key === "backhand")?.value;
  const rest = filters.filter((f) => f.key !== "hand" && f.key !== "backhand");
  const parts: string[] = [];

  if (hand && backhand) {
    parts.push(
      `${hand === "left" ? "Left" : "Right"}-handed opponents with a ${backhand === "one-handed" ? "one" : "two"}-handed backhand`,
    );
  } else if (hand) {
    parts.push(`${hand === "left" ? "Left" : "Right"}-handed opponents`);
  } else if (backhand) {
    parts.push(
      `Opponents with a ${backhand === "one-handed" ? "one" : "two"}-handed backhand`,
    );
  }

  parts.push(...rest.map((f) => displayValueFor(f.key, f.value)));
  return parts.join(" · ");
}

/**
 * The open, data-driven checklist facets only — Result/Hand/Backhand moved to
 * the fixed segmented constants above, since a segmented control needs a
 * known-ahead-of-time option list, not one read off the matches.
 */
const FILTER_GROUPS: {
  key: FilterKey;
  label: string;
  getValues: (matches: DisplayMatch[]) => string[];
  displayValue?: (val: string) => string;
  /** Omitted outside a team workspace — a personal list is one player already. */
  teamOnly?: boolean;
}[] = [
  {
    // First, because inside a program "who" is the question asked before any
    // other. The list shows the whole squad — every member reads the program's
    // matches, staff and player alike — and until now the only way to read one
    // person's season was to scroll.
    // It reads `player1` because that is the program's side of the row —
    // `recordResult` and the wizard store it there, and `toTeamSide` turns a
    // row that does not — plus `player2` when that seat is a teammate too
    // (`rosterNames`).
    key: "player",
    label: "Roster",
    teamOnly: true,
    // Deduplicated by the app's name rule, not by raw string: a season
    // recorded under both "Dana Brooks" and "Dana  Brooks" otherwise offers two
    // chips that render identically — HTML collapses the double space — and
    // each shows half her matches with nothing on screen saying so. The label
    // keeps the first spelling seen; the filter below compares by the same rule,
    // so either spelling's rows come back under the one chip.
    getValues: (matches) => {
      const byName = new Map<string, string>();
      for (const m of matches) {
        for (const name of rosterNames(m)) {
          const key = normalizedPersonName(name);
          if (key && !byName.has(key)) byName.set(key, name);
        }
      }
      return [...byName.values()].sort((a, b) =>
        normalizedPersonName(a).localeCompare(normalizedPersonName(b)),
      );
    },
  },
  {
    key: "matchType",
    label: "Match type",
    getValues: (matches) =>
      [...new Set(matches.map((m) => m.matchType))].sort(),
  },
  {
    key: "courtType",
    label: "Court",
    getValues: (matches) =>
      [
        ...new Set(matches.map((m) => m.courtType).filter(Boolean) as string[]),
      ].sort(),
  },
  {
    key: "source",
    label: "Source",
    getValues: (matches) =>
      [
        ...new Set(
          matches.map((m) => m.sourceProvider).filter(Boolean) as string[],
        ),
      ].sort(),
    displayValue: providerName,
  },
  {
    key: "analysis",
    label: "Analysis",
    getValues: (matches) => {
      const present = new Set(
        matches.map(analysisGroup).filter(Boolean) as string[],
      );
      // Fixed order — these are pipeline stages, so alphabetising them would
      // scramble the sequence a reader expects.
      return ANALYSIS_GROUP_ORDER.filter((group) => present.has(group));
    },
  },
];

/* ─── Sort dropdown ─── */
const SORT_OPTIONS: { field: SortField; label: string }[] = [
  { field: "date", label: "Date" },
  { field: "uploaded", label: "Upload date" },
  { field: "updated", label: "Recently updated" },
  { field: "event", label: "Event" },
  { field: "opponent", label: "Opponent" },
  { field: "result", label: "Result" },
];

/** Newest first by nature: choosing one again has nothing useful to reverse. */
function isOneWay(field: SortField): boolean {
  return field === "updated" || field === "uploaded";
}

/** New is read by when a match arrived; every other view by the day it was played. */
function defaultSort(view: LifecycleValue): SortField {
  return view === "new" ? "uploaded" : "date";
}

function SortDropdown({
  sortField,
  sortDir,
  onSort,
}: {
  sortField: SortField;
  sortDir: SortDir;
  onSort: (field: SortField) => void;
}) {
  const [open, setOpen] = useState(false);

  const activeLabel =
    SORT_OPTIONS.find((o) => o.field === sortField)?.label ?? "Date";
  const dirLabel =
    sortField === "date"
      ? sortDir === "asc"
        ? "Oldest"
        : "Newest"
      : sortDir === "asc"
        ? "A–Z"
        : "Z–A";
  // One quiet phrase, the canvas register: "Newest first" for the default date
  // sort, "{Field} A–Z" for the text fields. "Recently updated" is a phrase
  // already.
  const sortPhrase =
    sortField === "uploaded"
      ? "Latest upload"
      : sortField === "updated"
        ? activeLabel
        : sortField === "date"
          ? sortDir === "asc"
            ? "Oldest first"
            : "Newest first"
          : `${activeLabel} ${dirLabel}`;

  // The chosen row is marked by FloatMenu's blue check, as on Schedule. Its
  // second line carries the direction the old ↑/↓ glyph did, and that
  // choosing it again reverses it — `onSort` flips the active field.
  const chosenNote = `${sortField === "date" ? sortPhrase : dirLabel} · Again to reverse`;

  return (
    <FloatMenu
      open={open}
      onOpenChange={setOpen}
      width={172}
      sideOffset={6}
      label="Sort options"
      trigger={
        <SortTrigger aria-expanded={open} aria-haspopup="menu" engaged={open}>
          {sortPhrase}
        </SortTrigger>
      }
    >
      {SORT_OPTIONS.map((opt) => {
        const chosen = sortField === opt.field;
        return (
          <FloatMenuItem
            key={opt.field}
            label={opt.label}
            description={
              chosen && !isOneWay(opt.field) ? chosenNote : undefined
            }
            chosen={chosen}
            onSelect={() => {
              onSort(opt.field);
              setOpen(false);
            }}
          />
        );
      })}
    </FloatMenu>
  );
}

function draftCount(count: number): string {
  return `${count} ${count === 1 ? "draft" : "drafts"}`;
}

/** The Scouting pill's empty line, on a program with no film yet. */
const MATCHES_SCOUTING_LINE =
  "Upload a match between two players you'll face. The film lands here, and both players get a profile under Opponents.";

/** The chip's own name, as a heading reads it. */
const LIFECYCLE_NOUN: Record<Exclude<LifecycleValue, "all">, string> = {
  new: "new uploads",
  team: "team matches",
  "in-progress": "matches in progress",
  scouting: "scouting film",
};

/** What the footer's range counts: "1–10 of 19 new uploads". */
const FOOTER_NOUN: Record<LifecycleValue, string> = {
  all: "matches",
  ...LIFECYCLE_NOUN,
  // Film is counted in matches, though a heading calls it film.
  scouting: "scouting matches",
};

/**
 * What the table's empty body says when the chip, the search and the filters
 * leave no matches: the cut, named, and the one link that undoes the
 * narrowest part of it.
 *
 * The heading names the chip and the search but not the filters: those can
 * run to four facets, and the applied strip right above the table already
 * spells them out in full. Only reachable with something applied — an empty
 * workspace is day zero, which returns before the table renders.
 */
function emptyCutCopy({
  lifecycle,
  query,
  hasFilters,
  clearCut,
  showAll,
}: {
  lifecycle: LifecycleValue;
  query: string;
  hasFilters: boolean;
  clearCut: () => void;
  showAll: () => void;
}): Pick<React.ComponentProps<typeof TableEmptyBody>, "title" | "action"> {
  const noun = lifecycle === "all" ? "matches" : LIFECYCLE_NOUN[lifecycle];

  if (!hasFilters && !query) {
    return {
      title:
        lifecycle === "new"
          ? `No uploads in the last ${NEW_UPLOAD_DAYS} days`
          : `No ${noun}`,
      action: { label: "Show all matches", onClick: showAll },
    };
  }
  return {
    title:
      query && !hasFilters
        ? `No ${noun} for “${query}”`
        : `No ${noun} fit this filter`,
    action: {
      label: hasFilters ? "Clear filters" : "Clear search",
      onClick: clearCut,
    },
  };
}

/** A stable "no drafts", so the default does not bust every memo keyed on it. */
const NO_DRAFTS: DraftRowData[] = [];

/* ─── Main content ─── */
/** A match with no analysis job, or one that has finished, has a report to read. */
function hasReadableReport(m: DisplayMatch) {
  return !m.analysis || isAnalysisReady(m.analysis.status);
}

/**
 * The program's players on a team row, for the Roster facet: seat one —
 * which `toTeamSide` makes the program's side — and seat two too when it is
 * also on the roster (a match between teammates), so filtering by either
 * teammate finds it whichever of them the viewer's turn put first. Scouting
 * film seats nobody of ours.
 */
function rosterNames(m: DisplayMatch): string[] {
  if (isScoutingMatch(m)) return [];
  return m.player2.profileId
    ? [m.player1.name, m.player2.name]
    : [m.player1.name];
}

export function MatchesPageContent({
  matches: serverMatches,
  openedIds = null,
  drafts: allDrafts = NO_DRAFTS,
  userId,
  scope = "personal",
  opponentCut: initialOpponentCut = null,
}: MatchesPageContentProps): React.JSX.Element {
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const { active } = useWorkspace();
  const workspaceId = active.id;
  // Scouting film is read by program staff alone, so only they get its pill.
  const canScout = isProgramStaff(active);

  // Live job state, merged over what the server rendered. Without this the bar
  // is a snapshot from page load — a long upload appears frozen, and a job that
  // finishes while the tab is open never says so.
  //
  // Merged before everything below so filtering, sorting and grouping all see
  // the live status: a job that fails mid-view should leave the "In progress"
  // group without a refresh, not just change colour.
  // Only subscribe when there is something to follow. Otherwise every visit to
  // this page holds a WebSocket and a 25-second heartbeat for a channel that
  // will never deliver a message, against a per-project connection cap.
  //
  // Trade-off: a match that enters flight from ANOTHER tab will not light up
  // here without a refresh. Acceptable — uploads start from this app, in the
  // tab the user is already looking at.
  // isLiveUpdating, not isInFlight. A match parked at `processed` is in flight
  // but nothing will move it until Phase 2 ships, so subscribing for it would
  // hold the socket described above open forever rather than briefly.
  const hasInFlight = serverMatches.some(
    (m) =>
      m.analysis &&
      // The channel carries the viewer's own jobs alone: a teammate's moves on
      // the next load, so it is no reason to open one.
      !m.analysis.uploadedByOther &&
      isLiveUpdating(m.analysis.status),
  );
  const livePatches = useLiveMatchAnalysis({
    by: "user",
    userId: hasInFlight ? userId : undefined,
  });
  const matches = useMemo(() => {
    if (livePatches.size === 0) return serverMatches;
    return serverMatches.map((m) => {
      const patch = livePatches.get(m.id);
      if (!patch || !m.analysis) return m;
      return { ...m, analysis: withLiveAnalysis(m.analysis, patch) };
    });
  }, [serverMatches, livePatches]);

  // A draft that fills a listed match (an "Add video" started from a scored
  // line) is more work on that match, not a second one: it folds onto the
  // match's row — a Draft pill there, "Continue" in its lifecycle cell — and
  // only the rest list as draft rows. `drafts` below means the standalone ones;
  // `listedDrafts` is those of them the current view shows.
  //
  // Unless that match's video already went in (it carries a job): then the
  // draft is stale and shows nowhere. Read off the live-merged `matches`, so a
  // job that lands while the page is open retires the draft without a refresh.
  // Keyed on the job-carrying ids as one string, not on `matches`: a progress
  // tick replaces that array without changing which matches carry a job, and
  // refolding on every tick would hand every draft consumer a new reference.
  const staleKey = matchIdsWithJob(matches).join(" ");
  const { standalone: drafts, byMatchId: foldedDrafts } = useMemo(
    () =>
      foldDrafts(
        allDrafts,
        serverMatches.map((m) => m.id),
        staleKey ? staleKey.split(" ") : [],
      ),
    [allDrafts, serverMatches, staleKey],
  );

  // Teach the route's loading boundary this workspace's list shape, so the next
  // client-side visit draws its skeleton at the size the rows will arrive at.
  useEffect(() => {
    rememberMatchesShape(
      workspaceId,
      matchesListShape(
        serverMatches.map((m) => m.date),
        drafts.map((d) => d.matchDate),
      ),
    );
  }, [workspaceId, serverMatches, drafts]);

  /* Layout is decided by the viewport alone — there is no view control any
     more. Seven columns need the width, so under 1024px the same matches render
     as cards instead. That choice is made in CSS inside MatchesGrid, so it
     needs no state, no listener, and no URL parameter here. */

  // No search box in the filter row — the header owns search (⌘K), and a
  // second control here was the drift Pb2 removed (Updated Design System
  // 19g). The command palette still lands on this page with `?q=<name>` for
  // an opponent or event it found, so the query survives as a cut this list
  // states in words in the applied-filter strip, with the same "Clear filter"
  // as any other. It has no input of its own.
  const [search, setSearch] = useState(() => searchParams.get("q") || "");
  // The player profile's "N matches" link (`roster-player-cut.ts`): one
  // roster player in either seat. Team list only; it has no panel control,
  // so the applied strip is where it is stated and cleared.
  const [rosterPlayer, setRosterPlayer] = useState<string | null>(() =>
    scope === "team" ? searchParams.get(ROSTER_PLAYER_PARAM) || null : null,
  );
  // The opponent profile's "Matches" link: exactly the matches that page is
  // about, as the server resolved its id (`opponentMatchesCut`). Like the
  // player's cut above it has no panel control, so the strip states it.
  const [opponentCut, setOpponentCut] = useState(initialOpponentCut);
  const [lifecycle, setLifecycle] = useState<LifecycleValue>(() => {
    const asked = searchParams.get("lifecycle");
    return matchViews(canScout).find((view) => view === asked) ?? "all";
  });
  const [sortField, setSortField] = useState<SortField>(
    () => (searchParams.get("sort") as SortField) || defaultSort(lifecycle),
  );
  const [sortDir, setSortDir] = useState<SortDir>(
    () => (searchParams.get("dir") as SortDir) || "desc",
  );
  const [filters, setFilters] = useState<ActiveFilter[]>(() => {
    const result: ActiveFilter[] = [];
    for (const key of FILTER_KEYS) {
      for (const value of searchParams.getAll(key)) {
        // Deduplicated on the way in, by the same rule the chips use. A URL
        // written before the Player chips collapsed to one spelling per person
        // can carry both — `?player=Dana+Brooks&player=Dana++Brooks` — and two
        // entries for one chip make the badge out-count the checked chips and
        // render two pills that look identical in the empty state.
        if (
          result.some((f) => f.key === key && sameValue(key, f.value, value))
        ) {
          continue;
        }
        result.push({ key, value });
      }
    }
    return result;
  });
  // What "the last 7 days" is counted from: one moment for the whole visit, so
  // a row never leaves New while someone is reading it.
  const [openedAt] = useState(() => Date.now());

  // The page belongs to the cut it was turned in: any change to what is listed
  // or its order starts again at page 1, with no effect to run after the fact.
  const cutKey = JSON.stringify([
    search,
    rosterPlayer,
    opponentCut?.profileId,
    filters,
    lifecycle,
    sortField,
    sortDir,
  ]);
  const [turned, setTurned] = useState(() => ({
    cutKey,
    page: Math.max(1, Math.floor(Number(searchParams.get("page"))) || 1),
  }));
  // Written back, not only read past: a cut left and returned to starts at page
  // 1 as well.
  if (turned.cutKey !== cutKey) setTurned({ cutKey, page: 1 });
  const askedPage = turned.cutKey === cutKey ? turned.page : 1;

  function selectView(view: LifecycleValue) {
    setLifecycle(view);
    // Each view opens in its own order; one the reader chose stays put, and so
    // does "Oldest first" between two views that share a default.
    const [from, to] = [defaultSort(lifecycle), defaultSort(view)];
    if (from !== to && sortField === from) {
      setSortField(to);
      setSortDir("desc");
    }
  }
  const readyMatchIds = useMemo(
    () => matches.filter(hasReadableReport).map((m) => m.id),
    [matches],
  );
  const unseenIds = useUnseenReportIds(readyMatchIds, openedIds);

  // Track newly created match for highlight animation
  const [newMatchId, setNewMatchId] = useState<string | null>(null);

  useEffect(() => {
    function handleMatchCreated(e: Event) {
      const matchId = (e as CustomEvent<{ matchId: string }>).detail?.matchId;
      if (matchId) {
        setNewMatchId(matchId);
        // Clear highlight after animation completes
        const timer = setTimeout(() => setNewMatchId(null), 2000);
        return () => clearTimeout(timer);
      }
    }
    window.addEventListener("match-created", handleMatchCreated);
    return () =>
      window.removeEventListener("match-created", handleMatchCreated);
  }, []);

  // Filter matches
  const filtered = useMemo(() => {
    let result = matches;

    // The palette's `?q=` — two needles, because one query names two kinds of
    // thing. Names go through the app's own rule so a row stored as
    // "Dana  Brooks" is reachable by her name; tournament and round are not
    // people and keep the plain contains. The plain needle is trimmed either
    // way — a trailing space used to empty the whole list.
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      const person = normalizedPersonName(search);
      result = result.filter(
        (m) =>
          (m.tournamentName?.toLowerCase().includes(q) ?? false) ||
          normalizedPersonName(m.player1.name).includes(person) ||
          normalizedPersonName(m.player2.name).includes(person) ||
          (m.round?.toLowerCase().includes(q) ?? false),
      );
    }

    if (rosterPlayer) {
      result = result.filter((m) => playedByRosterPlayer(m, rosterPlayer));
    }

    if (opponentCut) {
      const ids = new Set(opponentCut.matchIds);
      result = result.filter((m) => ids.has(m.id));
    }

    // Alternatives within a facet, intersection across facets.
    result = result.filter((match) =>
      matchesFilterGroups(match, filters, (m, filter) => {
        switch (filter.key) {
          case "result":
            // A scouting match has no side of ours: neither won nor lost.
            if (isScoutingMatch(m)) return false;
            return filter.value === "Won"
              ? m.score.winner === "player1"
              : m.score.winner === "player2";
          case "matchType":
            return m.matchType === filter.value;
          case "courtType":
            return m.courtType === filter.value;
          case "source":
            return m.sourceProvider === filter.value;
          case "analysis":
            return analysisGroup(m) === filter.value;
          case "hand":
            return m.player2Hand === filter.value;
          case "backhand":
            return m.player2Backhand === filter.value;
          case "player":
            return rosterNames(m).some(
              (name) =>
                normalizedPersonName(name) ===
                normalizedPersonName(filter.value),
            );
          default:
            return true;
        }
      }),
    );

    // Lifecycle — independent of the panel (v3's Data Table law 6): chips
    // answer "what's the state of this match", the panel answers everything
    // else, and the two never gate on the same predicate.
    if (lifecycle === "new") {
      result = result.filter((m) => isNewUpload(m, openedAt));
    } else if (lifecycle === "in-progress") {
      result = result.filter(
        (m) => !!m.analysis && isInFlight(m.analysis.status),
      );
    } else if (lifecycle === "scouting") {
      result = result.filter((m) => isScoutingMatch(m));
    } else if (lifecycle === "team") {
      result = result.filter((m) => !isScoutingMatch(m));
    }

    return result;
  }, [
    matches,
    search,
    rosterPlayer,
    opponentCut,
    filters,
    lifecycle,
    openedAt,
  ]);

  // A filtered view is its own screen (v3's Data Table law 8), so a draft stays
  // only if it answers the cut. It can answer the palette's `?q=` with what it
  // has so far, by the same two needles as a match. It cannot answer a facet or
  // a lifecycle view: it has no result yet, no upload to be new, and no analysis
  // in flight.
  const listedDrafts = useMemo(() => {
    if (
      filters.length > 0 ||
      rosterPlayer ||
      opponentCut ||
      lifecycle !== "all"
    ) {
      return NO_DRAFTS;
    }
    if (!search.trim()) return drafts;
    const q = search.trim().toLowerCase();
    const person = normalizedPersonName(search);
    return drafts.filter(
      (d) =>
        (d.eventLabel?.toLowerCase().includes(q) ?? false) ||
        normalizedPersonName(d.playerName ?? "").includes(person) ||
        normalizedPersonName(d.opponentName ?? "").includes(person),
    );
  }, [drafts, search, rosterPlayer, opponentCut, filters, lifecycle]);

  // Sort matches
  const sorted = useMemo(() => {
    const copy = [...filtered];
    if (sortField === "updated") {
      return copy.sort((a, b) => compareByLastChange(a, b, scope));
    }
    if (sortField === "uploaded") return copy.sort(compareByUpload);
    copy.sort((a, b) => {
      // A scouting match has no result to rank, so the Result sort leaves it
      // out of the order: after every decided row, in either direction.
      if (sortField === "result") {
        const aScout = isScoutingMatch(a);
        const bScout = isScoutingMatch(b);
        if (aScout !== bScout) return aScout ? 1 : -1;
        if (aScout) return compareMatchDays(b.date, a.date);
      }
      let cmp = 0;
      switch (sortField) {
        case "date":
          // `date` is the printed day ("September 28, 2026"); `match-day.ts`
          // reads it back, so the order is by day and never by a parser.
          cmp = compareMatchDays(a.date, b.date);
          break;
        case "opponent":
          cmp = a.player2.name.localeCompare(b.player2.name);
          break;
        case "event":
          // A match with no event sorts after every named one, ascending.
          if (a.tournamentName === null || b.tournamentName === null) {
            cmp =
              a.tournamentName === b.tournamentName
                ? 0
                : a.tournamentName === null
                  ? 1
                  : -1;
          } else {
            cmp = a.tournamentName.localeCompare(b.tournamentName);
          }
          break;
        case "result": {
          const aWin = a.score.winner === "player1" ? 1 : 0;
          const bWin = b.score.winner === "player1" ? 1 : 0;
          cmp = aWin - bWin;
          break;
        }
      }
      return sortDir === "asc" ? cmp : -cmp;
    });
    return copy;
  }, [filtered, sortField, sortDir, scope]);

  // Drafts and matches page together, drafts first, so a page is always the
  // same height. A page past the end (an old link, a list that shrank) is the
  // last one.
  const rowCount = listedDrafts.length + sorted.length;
  const pageCount = Math.max(1, Math.ceil(rowCount / MATCHES_PAGE_SIZE));
  const page = Math.min(askedPage, pageCount);
  const from = (page - 1) * MATCHES_PAGE_SIZE;
  const pageDrafts = listedDrafts.slice(from, from + MATCHES_PAGE_SIZE);
  const pageMatches = sorted.slice(
    Math.max(0, from - listedDrafts.length),
    Math.max(0, from + MATCHES_PAGE_SIZE - listedDrafts.length),
  );
  const shortBy =
    pageCount > 1
      ? MATCHES_PAGE_SIZE - pageDrafts.length - pageMatches.length
      : 0;

  const showUploaded = sortField === "uploaded";
  // Read off the whole list, never the cut, the page or the order on screen:
  // one old date anywhere keeps the wide Date track, so every column holds its
  // x as the reader moves between the pills.
  const needsYear = useMemo(
    () =>
      datesNeedYear(
        matches.map((m) => m.date),
        drafts.map((d) => d.matchDate),
      ) ||
      matches.some((m) => {
        const at = uploadedAt(m);
        return at !== null && uploadedLabel(at, openedAt).includes(",");
      }),
    [matches, drafts, openedAt],
  );

  function turnTo(next: number) {
    setTurned({ cutKey, page: next });
    if (rootRef.current) scrollListToTop(rootRef.current);
  }

  // Back from a report: to the row it was opened from.
  const rootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (rootRef.current) restoreListScroll(rootRef.current);
  }, []);

  // Sync state to URL
  const isInitialMount = useRef(true);
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }
    const params = new URLSearchParams();
    if (search) params.set("q", search);
    if (rosterPlayer) params.set(ROSTER_PLAYER_PARAM, rosterPlayer);
    if (opponentCut) params.set(OPPONENT_MATCHES_PARAM, opponentCut.profileId);
    if (sortField !== defaultSort(lifecycle)) params.set("sort", sortField);
    if (sortDir !== "desc") params.set("dir", sortDir);
    if (lifecycle !== "all") params.set("lifecycle", lifecycle);
    for (const f of filters) params.append(f.key, f.value);
    if (page > 1) params.set("page", String(page));
    // `?messages=open` is the shell's support dialog, not this page's state:
    // rebuilding the query without it would close the dialog under the user.
    const messages = new URLSearchParams(window.location.search).get(
      "messages",
    );
    if (messages) params.set("messages", messages);
    const query = params.toString();
    window.history.replaceState(
      null,
      "",
      `${pathname}${query ? `?${query}` : ""}`,
    );
  }, [
    search,
    rosterPlayer,
    opponentCut,
    sortField,
    sortDir,
    filters,
    lifecycle,
    page,
    pathname,
  ]);

  function toggleSort(field: SortField) {
    if (sortField === field) {
      if (isOneWay(field)) return;
      setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    } else {
      setSortField(field);
      setSortDir(field === "date" || isOneWay(field) ? "desc" : "asc");
    }
  }

  const toggleFilter = useCallback((key: FilterKey, value: string) => {
    setFilters((prev) => {
      const exists = prev.some(
        (f) => f.key === key && sameValue(key, f.value, value),
      );
      if (exists)
        return prev.filter(
          (f) => !(f.key === key && sameValue(key, f.value, value)),
        );
      return [...prev, { key, value }];
    });
  }, []);

  /**
   * A segmented facet's click always replaces, never toggles — that's what
   * keeps Result/Hand/Backhand single-select. Selecting the neutral option
   * ("All"/"Any", `value === null`) just clears the key.
   */
  const selectSegment = useCallback((key: FilterKey, value: string | null) => {
    setFilters((prev) => {
      const withoutKey = prev.filter((f) => f.key !== key);
      return value === null ? withoutKey : [...withoutKey, { key, value }];
    });
  }, []);

  const segmentedValue = useCallback(
    (key: FilterKey) => filters.find((f) => f.key === key)?.value ?? null,
    [filters],
  );

  const clearFilters = useCallback(() => setFilters([]), []);

  const isFilterActive = useCallback(
    (key: FilterKey, value: string) =>
      filters.some((f) => f.key === key && sameValue(key, f.value, value)),
    [filters],
  );

  // Values are read off the matches, so a category with nothing to offer drops
  // out of the panel rather than opening onto an empty list. Order matches
  // design 18a: Player (team scope) → Result → the data-driven checklists →
  // Analysis → Opponent last, behind its own divider.
  const filterSections: FilterPanelSection<FilterKey>[] = useMemo(() => {
    const checklistSection = (
      group: (typeof FILTER_GROUPS)[number],
    ): FilterPanelSection<FilterKey> | null => {
      if (group.teamOnly && scope !== "team") return null;
      const values = group.getValues(matches);
      if (values.length === 0) return null;
      return {
        label: group.label,
        checklist: { key: group.key, values, displayValue: group.displayValue },
      };
    };

    const byKey = new Map(FILTER_GROUPS.map((g) => [g.key, g]));
    const sections: FilterPanelSection<FilterKey>[] = [];

    const playerSection = checklistSection(byKey.get("player")!);
    if (playerSection) sections.push(playerSection);

    sections.push({
      label: "Result",
      segmented: [{ key: "result", options: RESULT_OPTIONS }],
    });

    for (const key of ["matchType", "courtType", "source"] as const) {
      const section = checklistSection(byKey.get(key)!);
      if (section) sections.push(section);
    }

    const analysisSection = checklistSection(byKey.get("analysis")!);
    if (analysisSection) sections.push(analysisSection);

    const handHasData = matches.some((m) => m.player2Hand);
    const backhandHasData = matches.some((m) => m.player2Backhand);
    if (handHasData || backhandHasData) {
      sections.push({
        label: "Opponent",
        segmented: [
          ...(handHasData
            ? [
                {
                  key: "hand" as FilterKey,
                  rowLabel: "Hand",
                  options: HAND_OPTIONS,
                },
              ]
            : []),
          ...(backhandHasData
            ? [
                {
                  key: "backhand" as FilterKey,
                  rowLabel: "Backhand",
                  options: BACKHAND_OPTIONS,
                },
              ]
            : []),
        ],
      });
    }

    return sections;
  }, [matches, scope]);

  // Whether the strip has anything to state. The palette's query is a cut the
  // same as any facet, and the strip is the one place it is visible.
  const hasCut =
    filters.length > 0 ||
    search.trim().length > 0 ||
    rosterPlayer !== null ||
    opponentCut !== null;
  const clearCut = () => {
    clearFilters();
    setSearch("");
    setRosterPlayer(null);
    setOpponentCut(null);
  };
  const rosterPlayerName = rosterPlayer
    ? (rosterPlayerCutName(matches, rosterPlayer) ?? "this player")
    : null;

  // A draft is a match in flight and keeps the list (v3's Data Table law 8).
  if (matches.length === 0 && drafts.length === 0) {
    return <EmptyMatches scope={scope} />;
  }

  // The strip and the footer count matches; the draft rows above them are
  // stated beside the count so the two add up to the rows on screen. With no
  // match to count, the strip counts the drafts instead of "0 of 0".
  const listedDraftsNote =
    listedDrafts.length > 0 ? ` · ${draftCount(listedDrafts.length)}` : "";

  return (
    <div ref={rootRef} className="flex flex-col gap-[18px]">
      {/* Toolbar — the view pills left; Filters and the sort right. Nothing
          else lives in this row (19g). Wraps on medium screens. */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <LifecycleChips
          active={lifecycle}
          onSelect={selectView}
          showScouting={canScout}
        />

        <div className="flex items-center gap-2">
          <MatchesFilterPanel
            sections={filterSections}
            hasActive={filters.length > 0}
            isChecklistActive={isFilterActive}
            onToggleChecklist={toggleFilter}
            segmentedValue={segmentedValue}
            onSelectSegment={selectSegment}
            onClear={clearFilters}
            resultCount={sorted.length}
            totalCount={matches.length}
          />

          <SortDropdown
            sortField={sortField}
            sortDir={sortDir}
            onSort={toggleSort}
          />
        </div>
      </div>

      {/* Applied-filter strip — the panel closes on apply, this states the cut
          in words. Never chips, never a badge (v3's Data Table law 6). It
          unfolds and folds in the column's 18px gap rather than popping, so
          the table eases down and back up with it. */}
      <AppliedFilterStrip
        kind="matches"
        gap={18}
        sentence={
          hasCut
            ? [
                ...(rosterPlayerName ? [`Played by ${rosterPlayerName}`] : []),
                ...(opponentCut ? [`With ${opponentCut.name}`] : []),
                ...(search.trim() ? [`Matching “${search.trim()}”`] : []),
                ...(filters.length > 0 ? [describeFilters(filters)] : []),
              ].join(" · ")
            : null
        }
        count={
          matches.length === 0
            ? `${listedDrafts.length} of ${draftCount(drafts.length)}`
            : `${sorted.length} of ${matches.length}${listedDraftsNote}`
        }
        action="Clear filter"
        onClear={clearCut}
      />

      {/* Table / Grid */}
      <div>
        <MatchesGrid
          matches={pageMatches}
          drafts={pageDrafts}
          needsYear={needsYear}
          showUploaded={showUploaded}
          foldedDrafts={foldedDrafts}
          scope={scope}
          newMatchId={newMatchId}
          unseenIds={unseenIds}
          showChange={sortField === "updated"}
          // A cut that leaves nothing keeps the table — headers and card — and
          // says so in its body (see `TableEmptyBody`).
          empty={
            // The Scouting pill on a program with no film at all is a feature
            // not used yet, not an empty cut: say what film is for and offer
            // the upload, as Opponents › Source › Scouting does.
            lifecycle === "scouting" && !matches.some(isScoutingMatch) ? (
              <ScoutingEmptyBody description={MATCHES_SCOUTING_LINE} />
            ) : (
              <TableEmptyBody
                icon={GalleryHorizontalEnd}
                {...emptyCutCopy({
                  lifecycle,
                  query: search.trim(),
                  hasFilters:
                    filters.length > 0 ||
                    rosterPlayer !== null ||
                    opponentCut !== null,
                  clearCut,
                  showAll: () => {
                    clearCut();
                    selectView("all");
                  },
                })}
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

      {/* Footer — which rows these are, and the way to the others. */}
      {(sorted.length > 0 || pageCount > 1) && (
        <div data-matches-footer="">
          <ListPager
            page={page}
            pageSize={MATCHES_PAGE_SIZE}
            total={rowCount}
            noun={
              listedDrafts.length > 0
                ? "matches and drafts"
                : FOOTER_NOUN[lifecycle]
            }
            whole={`${sorted.length} ${sorted.length === 1 ? "match" : "matches"}${listedDraftsNote}`}
            onPage={turnTo}
          />
        </div>
      )}
    </div>
  );
}
