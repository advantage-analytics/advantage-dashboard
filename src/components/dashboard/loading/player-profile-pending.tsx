"use client";

import { useRecalledInsightShape } from "./insight-shape-memory";
import {
  useRecalledMatchScope,
  useRecalledProfileFrame,
} from "./profile-shape-memory";
import { SeasonCardsPendingRules } from "./season-cards-memory";
import { useRecalledWallShape } from "./wall-shape-memory";
import { useParams } from "next/navigation";
import { ScatterChart, Table2, type LucideIcon } from "lucide-react";
import {
  MatchReportFrame,
  MatchReportPane,
  MatchReportRail,
  MatchReportRailFooter,
  MatchReportSpacer,
} from "@/components/dashboard/matches/match-detail/match-report";
import {
  MatchReportTitleActions,
  MatchReportTitleRow,
} from "@/components/dashboard/matches/match-detail/report-title-row";
import { viewRowClass } from "@/components/dashboard/matches/match-detail/report-view-switcher";
import { useProfileView } from "@/components/dashboard/team/player-profile/profile-frame";
import {
  PROFILE_VIEWS,
  profileViewLabel,
  type ProfileView,
} from "@/components/dashboard/team/player-profile/profile-view";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { cn } from "@/lib/utils";
import { isProgramStaff } from "@/lib/workspace/types";
import {
  InsightPending,
  WALL_KEYS,
  WallPending,
  StatisticsRowPending,
} from "./match-report-pending";
import { PendingBar, PendingRegion } from "./pending";
import { useRecalledSeasonShape } from "./season-shape-memory";

/**
 * The team player profile's skeletons (design Q — the match report's frame
 * with a player in the scoreboard's slot). Carbon's loading pattern, as the
 * report's (`match-report-pending.tsx`): the chrome the page already knows
 * renders as itself — the view names on the rail, the pane's `<h1>`, the
 * cards' eyebrows and the head-to-head group labels — and only what is
 * arriving is a bar.
 *
 * Three consumers:
 *
 *   `roster/[playerId]/loading.tsx` → `PlayerProfileSkeleton`, the whole page
 *                                     while the profile and roster reads land
 *   `statistics/loading.tsx`        → `PlayerProfileSkeleton rail="personal"`,
 *                                     the personal Statistics page: the same
 *                                     frame, its rail's block the personal
 *                                     one (avatar and name, no facts list)
 *   `team/statistics/loading.tsx`   → `PlayerProfileSkeleton rail="team"`,
 *                                     the team Statistics page: the crest
 *                                     square, name and squad line, Record and
 *                                     Roster, and three links (Matches,
 *                                     Players, Opponents)
 *   `roster/[playerId]/page.tsx`    → `ProfileStatisticsPanePending` and
 *                                     `ProfileVisualizationsPanePending` as
 *                                     the two bodies' Suspense fallbacks, and
 *                                     `AnalyzedCountPending` for the facts
 *                                     line's "· N analyzed"
 *
 * The Statistics pane is the report's own parts (`InsightPending`,
 * `StatisticsRowPending`), so the profile and the report cannot drift apart:
 * `profile-statistics-view.tsx` draws the report's row class for class. The
 * Visualizations pane is the redesign wall's shape (`viz-wall.tsx`'s strip
 * and 2×2 grid of `wall-card.tsx` cards).
 *
 * The rail mirrors `profile-rail.tsx`'s spacing — the player block's 18/13/20
 * padding and line heights, the switcher's 40px rows, the Matches and
 * Opponents rows (labels drawn, counts pending),
 * New match's 36px button — so nothing moves when the page lands. The state
 * pill, which the skeleton cannot know about, is not drawn; New match is, since most viewers can record one.
 */

const VIEW_ICONS: Record<ProfileView, LucideIcon> = {
  statistics: Table2,
  visualizations: ScatterChart,
};

/* ── Rail ──────────────────────────────────────────────────────────────── */

/**
 * Whose rail: a roster profile's, or a team's opponent's (`player`), an
 * opponent's in a personal workspace (`opponent`), the personal Statistics
 * page's (`personal`) or the team Statistics page's (`team`).
 */
export type ProfileRailKind = "player" | "opponent" | "personal" | "team";

/**
 * `PlayerIdentity`'s geometry (header D): the 44px avatar top-aligned beside
 * the name (22px line, 1px down) and school line (18px, 3px under it), then
 * the list under a 16px gap: Record (the form strip's 28px slot), Lineup and
 * Plays (18px each, 6px apart), values on the name's edge. All three rows are
 * always drawn and their names are known, so the names are real text. A
 * personal workspace's opponent has no school to name and no lineup.
 */
function PlayerBlockPending({
  rail,
  school = true,
}: {
  rail: ProfileRailKind;
  /** A player with no school to name has no line under the name. */
  school?: boolean;
}) {
  if (rail === "personal") return <PersonalBlockPending />;
  if (rail === "team") return <TeamBlockPending />;
  return (
    <div className="px-3">
      <div
        className="flex flex-col gap-4 border-b border-[var(--border-hairline)]"
        style={{ padding: "18px 13px 20px" }}
      >
        <div className="flex items-start gap-3">
          <PendingBar className="size-11 shrink-0 rounded-full" />
          <div className="flex min-w-0 flex-1 flex-col gap-[3px] pt-px">
            <div className="flex h-[22px] items-center">
              <PendingBar className="h-3 w-32" />
            </div>
            {rail === "player" && school && (
              <div className="flex h-[18px] items-center">
                <PendingBar className="h-2.5 w-24" />
              </div>
            )}
          </div>
        </div>
        <div className="grid grid-cols-[56px_minmax(0,1fr)] items-center gap-y-1.5 text-[12px] leading-[18px] text-[var(--ink-600)]">
          <span>Record</span>
          <div className="flex h-7 items-center gap-2">
            <PendingBar className="h-2.5 w-8" />
            <PendingBar className="h-3 w-16" />
          </div>
          {rail === "player" && (
            <>
              <span>Lineup</span>
              <div className="flex h-[18px] items-center">
                <PendingBar className="h-2.5 w-16" />
              </div>
            </>
          )}
          <span>Plays</span>
          <div className="flex h-[18px] items-center">
            <PendingBar className="h-2.5 w-28" />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * `PersonalPlayerBlock`'s geometry (`profile-rail.tsx`): the 44px avatar
 * beside the name's 22px line, in the same 18/13/20 slot, and nothing under
 * them — the personal rail has no facts list. No school line either: the
 * skeleton cannot know whether there is one, and most viewers have none.
 */
function PersonalBlockPending() {
  return (
    <div className="px-3">
      <div
        className="border-b border-[var(--border-hairline)]"
        style={{ padding: "18px 13px 20px" }}
      >
        <div className="flex items-start gap-3">
          <PendingBar className="size-11 shrink-0 rounded-full" />
          <div className="flex min-w-0 flex-1 flex-col gap-[3px] pt-px">
            <div className="flex h-[22px] items-center">
              <PendingBar className="h-3 w-32" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * `TeamProfileRail`'s block (`profile-rail.tsx`): the 44px crest square
 * (10px radius — a workspace, never a circle) beside the name's 22px line
 * and the squad line's 18px, then the list's two rows, Record (the 28px row)
 * and Roster, their names real text and their values bars.
 */
function TeamBlockPending() {
  return (
    <div className="px-3">
      <div
        className="flex flex-col gap-4 border-b border-[var(--border-hairline)]"
        style={{ padding: "18px 13px 20px" }}
      >
        <div className="flex items-start gap-3">
          <PendingBar className="size-11 shrink-0 rounded-[var(--radius-element)]" />
          <div className="flex min-w-0 flex-1 flex-col gap-[3px] pt-px">
            <div className="flex h-[22px] items-center">
              <PendingBar className="h-3 w-32" />
            </div>
            <div className="flex h-[18px] items-center">
              <PendingBar className="h-2.5 w-20" />
            </div>
          </div>
        </div>
        <div className="grid grid-cols-[56px_minmax(0,1fr)] items-center gap-y-1.5 text-[12px] leading-[18px] text-[var(--ink-600)]">
          <span>Record</span>
          <div className="flex h-7 items-center">
            <PendingBar className="h-2.5 w-24" />
          </div>
          <span>Roster</span>
          <div className="flex h-[18px] items-center">
            <PendingBar className="h-2.5 w-16" />
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * Statistics · Visualizations as plain `div`s drawn by the real
 * `viewRowClass`: real labels and icons, the incoming view washed active,
 * nothing focusable and nothing announced — the page is not interactive yet.
 */
function SwitcherPending({ active }: { active: ProfileView }) {
  return (
    <div className="flex flex-col gap-0.5 px-3 pt-2.5" aria-hidden="true">
      {PROFILE_VIEWS.map((view) => {
        const Icon = VIEW_ICONS[view.value];
        return (
          <div
            key={view.value}
            className={cn(
              viewRowClass(view.value === active),
              "cursor-default",
            )}
          >
            <span className="flex size-10 shrink-0 items-center justify-center">
              <Icon className="size-4" strokeWidth={1.5} aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1 truncate text-left">
              {view.label}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** The two quiet links on one 13px line ("12 matches ›  9 opponents ›"). */
function RailLinksPending({ rail }: { rail: ProfileRailKind }) {
  // `profile-rail.tsx`'s hairline and its two 40px rows. The labels are chrome
  // the page already knows, so they render as themselves; only the counts are
  // arriving. Plain `div`s: nothing here is a link until the page lands.
  return (
    <>
      <div className="mx-6 mt-2.5 h-px bg-[var(--border-hairline)]" />
      <PendingRegion
        label="player links"
        innerClassName="flex flex-col gap-0.5 px-3 pt-2.5"
      >
        {(rail === "team"
          ? ["Matches", "Players", "Opponents"]
          : rail === "opponent"
            ? ["Matches"]
            : ["Matches", "Opponents"]
        ).map((label) => (
          <div
            key={label}
            className="flex h-10 items-center gap-2 px-3 text-[13px] text-[var(--nav-fg)]"
          >
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <PendingBar className="h-2.5 w-4" />
          </div>
        ))}
      </PendingRegion>
    </>
  );
}

/* ── Pane ──────────────────────────────────────────────────────────────── */

/**
 * The facts line's "· N analyzed" while the season loads: the separator and
 * one bar, sized to the clause it stands for so the line does not move when
 * the count lands. The page's own `<Suspense>` fallback, and drawn the same
 * way in the route skeleton.
 */
export function AnalyzedCountPending() {
  return (
    <span
      role="status"
      aria-label="Loading analyzed count"
      className="flex items-center gap-1"
    >
      <span aria-hidden="true">·</span>
      <PendingBar className="h-2.5 w-14" />
    </span>
  );
}

/**
 * The title row's "N of M matches" picker while the season loads
 * (`profile-match-scope.tsx`): one bar in a 32px box the button's width, so
 * Ask and ⋯ do not move when it lands. The page's own `<Suspense>` fallback,
 * and drawn the same way in the route skeleton.
 */
export function MatchScopePickerPending() {
  // A season with nothing analyzed has no picker to wait for.
  if (useRecalledMatchScope() === false) return null;
  return (
    <PendingRegion
      label="match picker"
      className="flex h-8 w-[118px] shrink-0 items-center px-2.5"
      innerClassName="w-full"
    >
      <PendingBar className="h-2.5 w-full" />
    </PendingRegion>
  );
}

/**
 * The real `<h1>` — the view's name is in the URL before the player is
 * loaded — over the facts line ("N matches" a bar, then the analyzed clause),
 * with the row's icon buttons as 32px squares: Ask, which every viewer has,
 * then ⋯ for a viewer with something to edit (`actions`).
 */
function TitleRowPending({
  view,
  actions,
}: {
  view: ProfileView;
  actions: number;
}) {
  return (
    <MatchReportTitleRow>
      <div className="min-w-0">
        <h1
          className="text-title-lg whitespace-nowrap"
          style={{ letterSpacing: "-0.3px" }}
        >
          {profileViewLabel(view)}
        </h1>
        <div
          className="text-micro tabular mt-[9px] flex min-h-[18px] items-center gap-1"
          style={{ color: "var(--ink-700)" }}
        >
          <PendingRegion label="match count" className="flex items-center">
            <PendingBar className="h-2.5 w-14" />
          </PendingRegion>
          <AnalyzedCountPending />
        </div>
      </div>
      <MatchReportTitleActions>
        {/* The buttons' own 4px gap (`ProfileActions`). */}
        <div className="flex items-center gap-1">
          <MatchScopePickerPending />
          {Array.from({ length: actions }, (_, i) => (
            <PendingBar
              key={i}
              className="size-8 rounded-[var(--radius-button)]"
            />
          ))}
        </div>
      </MatchReportTitleActions>
    </MatchReportTitleRow>
  );
}

/**
 * `profile-statistics-view.tsx`: the insight slot — the report's
 * `INSIGHT_SURFACE` with the real engine credit and no fold toggle, as
 * `ProfileInsightEmpty` draws it — then the report's widgets row: the season
 * Head to head and Differential beside the four charts, 1:1 from 720px of
 * pane, with Game profile where the report draws its tracker.
 */
export function ProfileStatisticsPanePending() {
  const { split, net } = useRecalledSeasonShape();
  const insight = useRecalledInsightShape();
  return (
    <PendingRegion label="statistics" className="shrink-0">
      {/* Each box at the height the loaded page last gave it. */}
      <SeasonCardsPendingRules />
      <div data-season-pending="" className="flex flex-col gap-4">
        <InsightPending toggle={false} {...insight} />
        <StatisticsRowPending profile judged={split} net={net} />
      </div>
    </PendingRegion>
  );
}

/** The strip and cards before this page's wall was ever drawn here. */
const FIRST_WALL = {
  chips: [65, 59, 50, 82],
  legend: [60, 60, 27, 32, 58, 60],
  cards: WALL_KEYS,
};

/**
 * `profile-visualizations-view.tsx`: the wall's strip (`Default | Saved`,
 * `You | Opponent`, then the legend's marks, on a row of their own where they
 * do not fit) over its cards, two by two from 640px of pane. The report's
 * own wall (`WallPending`). The widths, and which cards there are,
 * are the ones this page last drew (`wall-shape-memory.ts`).
 */
export function ProfileVisualizationsPanePending() {
  return <WallPending shape={useRecalledWallShape() ?? FIRST_WALL} />;
}

/* ── The page ──────────────────────────────────────────────────────────── */

/**
 * The whole profile, pending: the page's bounded box, the rail and the pane
 * for `view` — the Statistics pane or the Visualizations wall, each the
 * shape the loaded page draws under the title row. Pure props — what the
 * offline spec renders; `PlayerProfileSkeleton` reads the URL.
 */
export function PlayerProfilePending({
  view,
  rail = "player",
  actions = 1,
  block,
  foot = true,
  school = true,
}: {
  view: ProfileView;
  /** Whose rail (`ProfileRailKind`). */
  rail?: ProfileRailKind;
  /** The title row's icon buttons: Ask alone, or Ask and ⋯. */
  actions?: number;
  /** The player block's height last time, border included. */
  block?: number;
  /** Whether the rail ends in a button. */
  foot?: boolean;
  /** Whether a school stands under the name. */
  school?: boolean;
}) {
  return (
    <div className="flex h-[calc(100dvh-var(--header-h))] w-full flex-col overflow-hidden bg-white">
      <MatchReportFrame>
        <MatchReportRail
          label={rail === "team" ? "Team summary" : "Player summary"}
        >
          <PendingRegion
            label={rail === "team" ? "team summary" : "player summary"}
          >
            <div
              className="grid"
              style={block ? { height: block, overflow: "hidden" } : undefined}
            >
              <PlayerBlockPending rail={rail} school={school} />
            </div>
          </PendingRegion>
          <SwitcherPending active={view} />
          <RailLinksPending rail={rail} />
          <MatchReportSpacer />
          {foot && (
            <MatchReportRailFooter>
              <PendingBar className="h-9 rounded-[var(--radius-button)]" />
            </MatchReportRailFooter>
          )}
        </MatchReportRail>
        <MatchReportPane>
          <TitleRowPending view={view} actions={actions} />
          <div className="flex flex-1 flex-col gap-4">
            {view === "statistics" ? (
              <ProfileStatisticsPanePending />
            ) : (
              <ProfileVisualizationsPanePending />
            )}
          </div>
        </MatchReportPane>
      </MatchReportFrame>
    </div>
  );
}

/**
 * The route skeleton: `PlayerProfilePending` for the view in `?tab=`, read
 * the way the loaded switcher and title read it (`useProfileView`), so a
 * statistics table under a "Visualizations" title is never promised.
 */
export function PlayerProfileSkeleton({
  rail = "player",
}: {
  rail?: ProfileRailKind;
}) {
  const { active, viewer } = useWorkspace();
  const { playerId } = useParams<{ playerId?: string }>();
  // What this page last drew outranks the guesses below.
  const seen = useRecalledProfileFrame();
  // Who gets ⋯: the viewer on their own page, and whoever may edit the
  // player it is about. The team's own page edits nobody.
  const edits =
    rail === "personal" ||
    rail === "opponent" ||
    (rail === "player" &&
      (isProgramStaff(active) ||
        playerId === active.myPlayerId ||
        playerId === viewer.id));
  return (
    <PlayerProfilePending
      view={useProfileView()}
      rail={rail}
      actions={seen?.actions ?? (edits ? 2 : 1)}
      block={seen?.block}
      foot={seen?.foot}
      school={seen?.school}
    />
  );
}
