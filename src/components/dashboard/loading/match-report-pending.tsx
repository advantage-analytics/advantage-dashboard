"use client";

import type { ReactNode } from "react";
import { ChevronDown, Plus, SlidersHorizontal } from "lucide-react";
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
import {
  REPORT_VIEWS,
  type ReportView,
} from "@/components/dashboard/matches/match-detail/report-view";
import {
  VIEW_ICONS,
  viewRowClass,
} from "@/components/dashboard/matches/match-detail/report-view-switcher";
import { FACT_ICONS } from "@/components/dashboard/matches/match-detail/report-fact-icons";
import type { FactShape } from "@/components/dashboard/matches/match-detail/report-facts-memory";
import {
  NoFilm,
  offersVideo,
} from "@/components/dashboard/matches/match-detail/film/film-empty-state";
import {
  PLAYLIST_CAPTION,
  PLAYLIST_LIST,
  PLAYLIST_ROW,
  PLAYLIST_ROWS_COPY,
} from "@/components/dashboard/matches/match-detail/report-playlist-rows";
import { InsightFoot } from "@/components/dashboard/matches/match-detail/insight-mark";
import {
  INSIGHT_SURFACE,
  InsightEmpty,
} from "@/components/dashboard/matches/match-detail/report-insight-card";
import { LegendMark } from "@/components/dashboard/matches/match-detail/legend-swatch";
import { SampleSendOwnMatch } from "@/components/dashboard/onboarding/sample-title";
import { PlaceholderMomentum } from "@/components/dashboard/shared/placeholder-momentum";
import { StatePill } from "@/components/ui/state-pill";
import { cn } from "@/lib/utils";
import type { CheckStanding } from "@/components/dashboard/matches/match-detail/film/check-bar";
import { CheckBarPending } from "./check-bar-pending";
import { COVER_PLAY_CLASS, CoverPlayFace } from "./cover-play";
import { CheckFirstPending } from "./check-first-pending";
import { FilmFramePending } from "./film-frame-pending";
import { PendingBar, PendingRegion } from "./pending";
import { useRecalledWallShape, type WallShape } from "./wall-shape-memory";

/**
 * The match report's skeletons (Carbon loading pattern: a skeleton for a
 * container that is about to fill, drawing the chrome the page already
 * knows — the view names, the eyebrows, the group labels — and bars only
 * where values will land).
 *
 * Three consumers, one set of parts:
 *
 *   `(detail)/loading.tsx`      → `MatchReportPending` (via `match-report-skeleton.tsx`),
 *                                 the whole page while `[matchId]/layout.tsx`
 *                                 awaits the match
 *   `[matchId]/page.tsx`        → `VisualizationsPanePending` / `FilmPanePending`
 *                                 (via `film-pane-loading.tsx`)
 *                                 as the two code-split views' `loading`
 *   `film/film-player.tsx`      → `FilmFramePending` (`film-frame-pending.tsx`)
 *                                 over the element while a credential is re-signed
 *
 * The Statistics parts (`InsightPending`, `StatisticsRowPending`) are also
 * the team player profile's (`player-profile-pending.tsx`), whose Statistics
 * tab draws the report's row class for class.
 *
 * Every pane mirrors the loaded view's own row/column geometry
 * (`statistics-view.tsx`, `viz-wall.tsx`, `film-tab.tsx`) so nothing jumps
 * when the data lands. Conditional parts — the unpublished notice, the
 * saved-views band, the entry actions — are NOT drawn: a bar that then
 * vanishes is a layout shift, and the skeleton cannot know. The insight card
 * IS drawn: every match with points shows it, as a summary or as its empty.
 *
 * Nothing here reads a provider: `loading.tsx` sits outside the layout that
 * mounts `MatchDataProvider`, so the rail's scoreboard is bars, never names.
 * Passing empty names to the real `RailScoreboard` would draw its "untagged"
 * dashes — a statement about the match, not about the request.
 */

/* ── Rail ──────────────────────────────────────────────────────────────── */

/**
 * `RailScoreboard`'s geometry: a label row, two player rows and a caption, each
 * a line of the text it stands for, so the rail under it does not move.
 */
function ScoreboardPending() {
  return (
    <div className="px-3">
      <div
        className="flex flex-col gap-[14px] border-b border-[var(--border-hairline)]"
        style={{ padding: "18px 13px 20px" }}
      >
        <div className="text-micro flex h-[1.4em] items-center gap-2">
          <PendingBar className="h-2.5 w-10" />
          <div className="flex-1" />
          <PendingBar className="h-2.5 w-10" />
        </div>
        <div className="flex flex-col gap-[11px]">
          {[0, 1].map((row) => (
            <div
              key={row}
              className="flex h-[1.5em] items-center gap-[7px] text-[13px]"
            >
              <PendingBar className="w-28" />
              <div className="flex-1" />
              <PendingBar className="w-12" />
            </div>
          ))}
        </div>
        <div className="text-micro flex h-[1.4em] items-center">
          <PendingBar className="h-2.5 w-40" />
        </div>
      </div>
    </div>
  );
}

/**
 * The switcher's three rows, drawn as plain `div`s: real labels and icons
 * (known chrome), the incoming view's row washed active, nothing focusable
 * and nothing announced — the page is not interactive yet.
 */
function SwitcherPending({
  active,
  playlists,
  eye = false,
  views,
}: {
  active: ReportView;
  /** The views this reader has, where it is not all of them. */
  views?: readonly ReportView[];
  /** Staff of the match's team: the open row ends in the players' eye. */
  eye?: boolean;
  playlists?: PlaylistsShape | null;
}) {
  // An open list carries the wash, and the Video row keeps its dark label.
  const nested = Boolean(playlists) && active === "film";
  return (
    <div className="px-3 pt-2.5" aria-hidden="true">
      <div className="flex flex-col gap-0.5">
        {REPORT_VIEWS.filter(
          (view) => !views || views.includes(view.value),
        ).map((view) => {
          const Icon = VIEW_ICONS[view.value];
          return (
            <div
              key={view.value}
              className={cn(
                viewRowClass(view.value === active && !nested),
                nested && view.value === "film" && "text-[var(--ink-900)]",
                "cursor-default",
              )}
            >
              <span className="flex size-10 shrink-0 items-center justify-center">
                <Icon className="size-4" strokeWidth={1.5} aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1 truncate text-left">
                {view.label}
              </span>
              {/* A bar: whether players may open the view is not known. */}
              {eye && view.value === active && view.value !== "film" && (
                <span
                  data-eye-pending=""
                  className="mr-[7px] flex size-[26px] shrink-0 items-center justify-center"
                >
                  <PendingBar className="size-[15px] rounded-full" />
                </span>
              )}
            </div>
          );
        })}
      </div>
      {playlists && nested && <PlaylistRowsPending {...playlists} />}
    </div>
  );
}

/** The rail's rows under Video (`report-playlist-rows.tsx`). */
export interface PlaylistsShape {
  /** How many this match had when it was last open here. */
  count: number;
  /** The viewer may make one, so the list ends in New playlist and says how. */
  manages: boolean;
  /** One of them opens, not All points. */
  open?: boolean;
}

function PlaylistRowsPending({ count, manages, open }: PlaylistsShape) {
  const text = "min-w-0 flex-1 truncate text-[13px]";
  return (
    <>
      <div className={PLAYLIST_LIST}>
        <div
          className={cn(
            PLAYLIST_ROW,
            "gap-2 px-2.5",
            open
              ? "text-[var(--ink-700)]"
              : "bg-[var(--surface-subtle)] font-medium text-[var(--ink-900)]",
          )}
        >
          <span className={text}>{PLAYLIST_ROWS_COPY.allPoints}</span>
          <PendingBar className="h-2 w-5" />
        </div>
        {Array.from({ length: count }, (_, row) => (
          <div key={row} className={cn(PLAYLIST_ROW, "px-2.5")}>
            <PendingBar className={row % 2 ? "w-20" : "w-28"} />
          </div>
        ))}
        {manages && (
          <div className={cn(PLAYLIST_ROW, "gap-2 px-2.5 text-[var(--blue)]")}>
            <Plus className="size-3 shrink-0" strokeWidth={1.5} />
            <span className={text}>{PLAYLIST_ROWS_COPY.newPlaylist}</span>
          </div>
        )}
      </div>
      {manages && (
        <p className={PLAYLIST_CAPTION}>{PLAYLIST_ROWS_COPY.caption}</p>
      )}
    </>
  );
}

/* ── Pane: title row ───────────────────────────────────────────────────── */

const DEFAULT_FACTS: readonly FactShape[] = [
  { kind: "points", width: 112 },
  { kind: "date", width: 71 },
  { kind: "event", width: 128 },
  { kind: "court", width: 100 },
];
/** A match from a file says so last; "Imported" is known before the match. */
export const IMPORTED_FACTS: readonly FactShape[] = [
  ...DEFAULT_FACTS,
  { kind: "status", width: 48 },
];
/** The sample match never changes, so its line and its key are its own. */
const SAMPLE_FACTS: readonly FactShape[] = [
  { kind: "points", width: 110 },
  { kind: "date", width: 72 },
  { kind: "event", width: 134 },
  { kind: "court", width: 103 },
];
const SAMPLE_NAMES = {
  chips: ["w-[57px]", "w-[46px]"],
  won: ["w-[55px]", "w-[45px]"],
  names: ["Avery", "Ellis"],
} as const;
/** "You" and an opponent's surname, whose length is not known yet. */
const DEFAULT_NAMES = {
  chips: ["w-[45px]", "w-[78px]"],
  won: ["w-[45px]", "w-[74px]"],
  /** As long as most surnames, for a key that says both. */
  names: ["Player", "Players"],
} as const;

/**
 * A bar in the place of words the page always has. The words are there, unseen,
 * so the line is as long as the page's and wraps where it does.
 */
function PendingWords({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <span className={cn("relative", className)}>
      <span className="invisible">{children}</span>
      <PendingBar className="absolute inset-x-0 top-1/2 h-2.5 -translate-y-1/2" />
    </span>
  );
}

/** One entry of a chart's key: its 8px mark, then its words. */
function KeyPending({
  mark = "size-2 rounded-[2px]",
  children,
}: {
  mark?: string;
  children: ReactNode;
}) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <PendingBar className={cn("shrink-0", mark)} />
      <PendingWords className="text-micro whitespace-nowrap">
        {children}
      </PendingWords>
    </span>
  );
}

/** Gives way on a narrow row as `report-facts.tsx`'s own line does. */
function FactsPending({ facts }: { facts: readonly FactShape[] }) {
  return (
    <div
      aria-hidden="true"
      className="mt-[9px] flex min-h-[18px] min-w-0 flex-wrap items-center gap-x-3.5 gap-y-1"
    >
      {facts.map(({ kind, width }) => (
        <span
          key={kind}
          data-fact={kind}
          className={cn(
            "text-micro flex h-[1.4em] items-center gap-1.5",
            kind === "event" ? "max-w-max min-w-0 flex-[1_1_64px]" : "shrink-0",
            kind === "points" && "@max-[680px]/title:hidden",
          )}
        >
          {kind === "status" ? (
            <PendingBar className="size-[13px] shrink-0 rounded-full" />
          ) : (
            FACT_ICONS[kind]
          )}
          <span className="min-w-0" style={{ width }}>
            <PendingBar className="h-2.5" />
          </span>
        </span>
      ))}
    </div>
  );
}

/**
 * The real `<h1>` — the view's name is known before the match is — over the
 * facts line: each fact's own icon beside a bar for its words. A match opened
 * before draws the facts it had, at their widths; a first visit draws the
 * four most matches have. A check mark is a claim about the match, so
 * its fact is bars alone. The actions are 32px squares, as many as the page
 * will draw: Ask, and the more menu for who may do something with the match.
 */
function TitleRowPending({
  view,
  actionCount = 1,
  actions = Array.from({ length: actionCount }, (_, i) => (
    <PendingBar key={i} className="size-8 rounded-[var(--radius-element)]" />
  )),
  sample = false,
  facts = sample ? SAMPLE_FACTS : DEFAULT_FACTS,
}: {
  view: ReportView;
  facts?: readonly FactShape[];
  actionCount?: number;
  /** The admin's read-only report has two of its own. */
  actions?: ReactNode;
  /** The sample report says so beside its title. */
  sample?: boolean;
}) {
  const label =
    REPORT_VIEWS.find((v) => v.value === view)?.label ?? REPORT_VIEWS[0].label;
  const title = (
    <h1
      className="text-title-lg whitespace-nowrap"
      style={{ letterSpacing: "-0.3px" }}
    >
      {label}
    </h1>
  );
  return (
    <MatchReportTitleRow>
      <div className="min-w-0">
        {sample ? (
          <div className="flex items-center gap-2.5">
            {title}
            <StatePill className="shrink-0">Sample match</StatePill>
          </div>
        ) : (
          title
        )}
        <FactsPending facts={facts} />
      </div>
      <MatchReportTitleActions>{actions}</MatchReportTitleActions>
    </MatchReportTitleRow>
  );
}

/* ── Pane: Statistics ──────────────────────────────────────────────────── */

/**
 * The Head to head table's groups and how many rows each draws
 * (`H2H_GROUPS` in `head-to-head-rows.ts`: Serve 7, Return 4, Points 10).
 * Kept inline so this chunk does not pull in the row configs;
 * `tests/player-profile-pending.spec.ts` pins the counts to them.
 */
export const H2H_GROUP_SHAPE = [
  { title: "Serve", rows: 7 },
  { title: "Return", rows: 4 },
  { title: "Points", rows: 10 },
] as const;

/**
 * The rows both the match report and the player profile's season card leave
 * off the table (`withoutShotKindRows` / `withoutSeasonShotKindRows`: Lob
 * points won, Drop shot points won), both in the Points group. Kept as a
 * number so this chunk does not import the row configs;
 * `tests/differential-card.spec.ts` pins it to the filter.
 *
 * The Points group then draws 8 rows: one Errors row, and Passed the net
 * player. A match whose errors are split draws one more (`judged`), and one
 * known to have no ball flight data, such as an import, one fewer
 * (`!flight`, `withoutUnmeasuredPassRow`). The page hint knows both. Most
 * video matches have a ball-paths file (57 of 64, 2026-11-23); one without
 * settles a row shorter.
 */
export const REPORT_OMITTED_POINT_ROWS = 2;

/**
 * `HeadToHeadTable`'s anatomy: the eyebrow and the group labels are known
 * chrome and render as text; the right micro, the two names and every row
 * are bars. Shared by the report and the player profile, whose season card
 * is the same table with the same rows.
 */
export function HeadToHeadPending({
  judged = false,
  flight = true,
}: {
  /** Its errors are split in two rows, unforced and forced. */
  judged?: boolean;
  /** It may have ball flight data, which the Passed row needs. */
  flight?: boolean;
}) {
  return (
    <section
      aria-label="Head to head"
      className="surface-card flex flex-col"
      style={{ padding: "18px 20px 14px" }}
    >
      <div className="flex h-[29.4px] items-baseline gap-3 pb-[14px]">
        <span className="eyebrow">Head to head</span>
        <div className="flex-1" />
        <PendingBar className="h-2.5 w-24" />
      </div>
      <div className="flex items-center border-b border-[var(--border-hairline)] pb-[11px]">
        <span className="min-w-0 flex-1" />
        {["var(--viz-you)", "var(--viz-opp)"].map((color) => (
          <span
            key={color}
            className="flex h-[18px] w-[64px] shrink-0 items-center justify-end gap-1.5"
          >
            {/* Player marker: known chrome, as in the loaded header. */}
            <LegendMark color={color} />
            <PendingBar className="w-10" />
          </span>
        ))}
      </div>
      {H2H_GROUP_SHAPE.map(({ title, rows }) => (
        <div key={title} className="flex flex-col">
          <div className="flex items-baseline pt-3 pb-0.5">
            <span className="eyebrow-sm" style={{ color: "var(--ink-600)" }}>
              {title}
            </span>
          </div>
          {Array.from(
            {
              length:
                title === "Points"
                  ? rows -
                    REPORT_OMITTED_POINT_ROWS +
                    Number(judged) -
                    Number(!flight)
                  : rows,
            },
            (_, row) => (
              <div key={row} className="flex min-h-[30px] items-center">
                <span className="min-w-0 flex-1">
                  <PendingBar className={row % 2 ? "w-28" : "w-36"} />
                </span>
                <span className="flex w-[64px] shrink-0 justify-end">
                  <PendingBar className="w-8" />
                </span>
                <span className="flex w-[64px] shrink-0 justify-end">
                  <PendingBar className="w-8" />
                </span>
              </div>
            ),
          )}
        </div>
      ))}
    </section>
  );
}

function ChartCardPending({
  eyebrow,
  padding,
  gap,
  className,
  micro = true,
  header = "min-h-[15.4px]",
  children,
}: {
  eyebrow: string;
  /** The header row's height class: a `text-micro` line, or 28px round a button. */
  header?: string;
  /** The right-hand caption: the words it is as long as, else a bar. */
  micro?: boolean | string;
  padding: string;
  /** The loaded card's own column gap — they differ (`gap-2.5` vs `gap-3`). */
  gap: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      aria-label={eyebrow}
      className={cn("surface-card flex flex-col", gap, className)}
      style={{ padding }}
    >
      <div className={cn("flex items-center gap-2", header)}>
        <span className="eyebrow">{eyebrow}</span>
        <div className="flex-1" />
        {typeof micro === "string" ? (
          <PendingWords className="text-micro whitespace-nowrap">
            {micro}
          </PendingWords>
        ) : (
          micro && <PendingBar className="h-2.5 w-20" />
        )}
      </div>
      {children}
    </section>
  );
}

/** One side's name row over its 10px track — How points ended and Net game. */
function SideBarPending({
  bar = "h-2.5",
  children,
}: {
  /** The bar's height class: 10px for How points ended, 14px for Net game. */
  bar?: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex h-[16.5px] items-center gap-2">
        <PendingBar className="h-2.5 w-20" />
        <div className="flex-1" />
        <PendingBar className="h-2.5 w-6" />
      </div>
      <PendingBar className={cn(bar, "rounded-[var(--radius-cell)]")} />
      {children}
    </div>
  );
}

/**
 * Rally length's three bands as `[width share, top share]`: Short, Medium and
 * Long narrowing left to right, each split into the two players' halves.
 */
const RALLY_BANDS_PENDING = [
  [45, 55],
  [35, 50],
  [20, 60],
] as const;

/* The Game profile radar's frame (`season-game-profile-card.tsx`): its
   viewBox, centre and radius, so the skeleton's rings sit where the loaded
   ones land and the figure is exactly as tall. */
const RADAR_W = 420;
const RADAR_H = 250;
const RADAR_CY = 125;
const RADAR_R = 92;

/** Vertex `i` of the six-axis radar at `r` from the centre, "x,y". */
function radarVertex(i: number, r: number): [string, string] {
  const angle = -Math.PI / 2 + (i * Math.PI) / 3;
  return [
    (RADAR_W / 2 + Math.cos(angle) * r).toFixed(1),
    (RADAR_CY + Math.sin(angle) * r).toFixed(1),
  ];
}

function radarRing(share: number): string {
  return Array.from({ length: 6 }, (_, i) =>
    radarVertex(i, RADAR_R * share).join(","),
  ).join(" ");
}

/**
 * The player profile's "Game profile" card: the header at the loaded one's
 * 28px (its swap button may land there), then the radar's four rings and six
 * spokes. Those are known chrome — every state of the card draws them, empty
 * included — so, like the eyebrows, they render as themselves (the loaded
 * `--ink-200` hairlines, no pulse) at the loaded figure's size. Then the
 * two-key legend as bars.
 */
function GameProfilePending() {
  return (
    <ChartCardPending
      eyebrow="Game profile"
      padding="16px 20px 14px"
      gap="gap-2.5"
      header="h-7"
    >
      <svg
        aria-hidden="true"
        viewBox={`0 0 ${RADAR_W} ${RADAR_H}`}
        className="mx-auto block h-auto w-full max-w-[420px]"
      >
        {[0.25, 0.5, 0.75, 1].map((share) => (
          <polygon
            key={share}
            points={radarRing(share)}
            fill="none"
            stroke="var(--ink-200)"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {Array.from({ length: 6 }, (_, i) => {
          const [x2, y2] = radarVertex(i, RADAR_R);
          return (
            <line
              key={i}
              x1={RADAR_W / 2}
              y1={RADAR_CY}
              x2={x2}
              y2={y2}
              stroke="var(--ink-200)"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
          );
        })}
      </svg>
      <div className="flex h-[15.4px] items-center gap-3.5">
        <PendingBar className="h-2.5 w-36" />
        <PendingBar className="h-2.5 w-16" />
      </div>
    </ChartCardPending>
  );
}

/** How points ended's key (`outcomesFor` in `point-endings-body.tsx`). */
const ENDING_KEY = {
  judged: [
    "Winners",
    "Aces",
    "Service winners",
    "Unforced",
    "Forced",
    "Double faults",
  ],
  unjudged: ["Winners", "Aces", "Service winners", "Errors", "Double faults"],
} as const;

/** Net game's key (`net-game-body.tsx`), on a match with no lobs told apart. */
const BOTH_CAME_IN = [true, true] as const;
const NET_KEY = ["Winner", "Their error", "Own error", "Passed or lobbed"];

/**
 * The chart column, in the loaded reading order — Performance tracker (the
 * match report) or Game profile (the player profile) → How points ended →
 * Rally length → Net game (`statistics-view.tsx`,
 * `profile-statistics-view.tsx`). Every eyebrow is real text. The column's
 * classes are the loaded one's, and Rally length and Net game share the
 * column's slack (`flex-1`) as its loaded card does, so the two columns end
 * on one line.
 */
export function ChartColumnPending({
  profile = false,
  judged = true,
  sample = false,
  net = BOTH_CAME_IN,
}: {
  /** Whether each side came to the net at all; most have. */
  net?: readonly [boolean, boolean];
  /** See `StatisticsPanePending`. */
  sample?: boolean;
  /** How points ended has a key for forced errors too. */
  judged?: boolean;
  /** The player profile's column: Game profile in the tracker's place. */
  profile?: boolean;
}) {
  const { names } = sample ? SAMPLE_NAMES : DEFAULT_NAMES;
  const noNet = !net[0] && !net[1];
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-4 *:shrink-0">
      {profile ? (
        <GameProfilePending />
      ) : (
        // 104px figure — the KPI tiles' grey placeholder curve at the
        // tracker's size, so it reads as a line to come rather than a slab —
        // the set-label row, then the legend row.
        <ChartCardPending
          eyebrow="Performance tracker"
          padding="16px 20px 12px"
          gap="gap-2.5"
          // The tracker's header is the eyebrow alone.
          micro={false}
          header="h-[15px]"
        >
          <PlaceholderMomentum />
          <div className="flex h-[15px] items-center justify-center">
            <PendingBar className="h-2.5 w-10" />
          </div>
          <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5">
            {names.map((name, i) => (
              <KeyPending key={i}>{name} ahead</KeyPending>
            ))}
            <KeyPending mark="h-2 w-[18px]">Break of serve</KeyPending>
          </div>
        </ChartCardPending>
      )}
      {/* Two name rows over a 10px track, then the legend — up to six
          entries (a judged match), wrapping as the loaded legend does. */}
      <ChartCardPending
        eyebrow="How points ended"
        micro="Own outcomes"
        padding="16px 20px 14px"
        gap="gap-3"
      >
        <SideBarPending />
        <SideBarPending />
        <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 pt-0.5">
          {ENDING_KEY[judged ? "judged" : "unjudged"].map((label) => (
            <KeyPending key={label}>{label}</KeyPending>
          ))}
        </div>
      </ChartCardPending>
      {/* The band (at least 120px, sharing the column's slack), its
          three labels, then the legend row. */}
      <ChartCardPending
        eyebrow="Rally length"
        micro="4.2 shots average"
        padding="16px 20px 14px"
        gap="gap-3"
        className="min-h-0 flex-1"
      >
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          {/* Three bands of falling width, each split into the two
              players' shares — the mosaic's shape, at its 120px floor and
              growing as the loaded one does. */}
          <div className="flex min-h-[120px] flex-1 gap-0.5">
            {RALLY_BANDS_PENDING.map(([grow, top]) => (
              <div
                key={grow}
                className="flex min-w-0 flex-col gap-0.5"
                style={{ flex: `${grow} 1 0` }}
              >
                {[top, 100 - top].map((share, i) => (
                  <div
                    key={i}
                    className="flex min-h-0"
                    style={{ flex: `${share} 1 0` }}
                  >
                    <PendingBar className="h-full w-full rounded-[2px]" />
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div className="flex h-[16.5px] items-center gap-3">
            <PendingBar className="h-2.5 w-16" />
            <PendingBar className="h-2.5 w-16" />
            <PendingBar className="h-2.5 w-16" />
          </div>
        </div>
        <div className="flex items-center gap-3.5">
          {names.map((name, i) => (
            <KeyPending key={i}>{name} won</KeyPending>
          ))}
          <div className="flex-1" />
          <PendingWords className="text-micro">Width is how often</PendingWords>
        </div>
      </ChartCardPending>
      {/* Per side: the name row, the 14px endings bar, the 6px entries bar
          and the "Came in by" line; then the four-key legend. */}
      <ChartCardPending
        eyebrow="Net game"
        micro="Estimated from movement"
        padding="16px 20px 14px"
        gap="gap-3"
        className={noNet ? undefined : "flex-1 justify-between"}
      >
        {net.map((came, side) => (
          <SideBarPending key={side} bar="h-3.5">
            {came && (
              <>
                <PendingBar className="h-1.5 rounded-[var(--radius-cell)]" />
                <div className="flex h-[16.5px] items-center">
                  <PendingBar className="h-2.5 w-40" />
                </div>
              </>
            )}
          </SideBarPending>
        ))}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-0.5">
          {NET_KEY.map((label) => (
            <KeyPending key={label}>{label}</KeyPending>
          ))}
        </div>
        {/* Nobody came in: the card says so in a line of its own. */}
        {noNet && (
          <div className="flex h-[15.4px] items-center">
            <PendingBar className="h-2.5 w-56" />
          </div>
        )}
      </ChartCardPending>
    </div>
  );
}

/**
 * The Advantage Intelligence card's anatomy (`report-insight-card.tsx`):
 * the engine's mark and name render — that chrome is known before the match
 * is — and the claim and the evidence line pulse. `toggle` draws the
 * report's fold toggle; the profile's season slot has none.
 */
export function InsightPending({
  toggle = true,
  why = false,
  claim = 1,
  description = 2,
}: {
  toggle?: boolean;
  /** Lines each paragraph runs to; the evidence is two on most matches. */
  claim?: number;
  description?: number;
  /** It ends in "Why this", whose 12px word makes the last line taller. */
  why?: boolean;
}) {
  return (
    <section
      aria-label="Advantage Intelligence summary"
      className={INSIGHT_SURFACE}
    >
      <div className="flex flex-col gap-2 p-[16px_20px_12px]">
        <div className="flex flex-col text-[13px]">
          {Array.from({ length: claim }, (_, i) => (
            <div key={i} className="flex h-[1.5em] items-center">
              <PendingBar className="h-3.5 w-[72%]" />
            </div>
          ))}
        </div>
        <div className="flex flex-col text-[11px]">
          {Array.from({ length: description }, (_, i) => {
            const last = i === description - 1;
            return (
              <div
                key={i}
                className={cn(
                  "flex h-[1.6em] items-center",
                  why && last && "text-[12px]",
                )}
              >
                <PendingBar
                  className={cn("h-2.5", last && i > 0 ? "w-[58%]" : "w-[86%]")}
                />
              </div>
            );
          })}
        </div>
        <InsightFoot>
          {toggle && (
            <>
              <div className="flex-1" />
              <PendingBar className="-mr-[5px] size-6 rounded-[var(--radius-element)]" />
            </>
          )}
        </InsightFoot>
      </div>
    </section>
  );
}

/**
 * `differential-card.tsx` (and the profile's `season-differential-card.tsx`,
 * the same anatomy): a name and a signed figure over one bar split at zero,
 * the two counts under it, then the two-key legend. `flex-1` as the loaded
 * card, so it takes the head-to-head column's slack the same way.
 */
function DifferentialPending() {
  return (
    <ChartCardPending
      eyebrow="Differential"
      padding="16px 20px 14px"
      gap="gap-3"
      className="flex-1 justify-between"
    >
      {/* Per side: the name and figure, then a bar split at the zero line —
          errors to the left, winners to the right — and the two counts. */}
      {[
        ["w-[40%]", "w-[55%]"],
        ["w-[70%]", "w-[35%]"],
      ].map(([errors, winners]) => (
        <div key={errors} className="flex flex-col gap-1.5">
          <div className="flex h-[19.5px] items-center gap-2">
            <PendingBar className="h-2.5 w-20" />
            <div className="flex-1" />
            <PendingBar className="h-2.5 w-6" />
          </div>
          <div className="flex h-2.5 gap-0.5">
            <div className="flex min-w-0 flex-1 justify-end">
              <PendingBar
                className={`h-2.5 ${errors} rounded-l-[var(--radius-cell)] rounded-r-none`}
              />
            </div>
            <div className="flex min-w-0 flex-1">
              <PendingBar
                className={`h-2.5 ${winners} rounded-l-none rounded-r-[var(--radius-cell)]`}
              />
            </div>
          </div>
          <div className="flex h-[21px] items-center justify-center gap-3">
            <PendingBar className="h-2.5 w-5" />
            <PendingBar className="h-2.5 w-5" />
          </div>
        </div>
      ))}
      <div className="flex h-[17.4px] items-center gap-3.5 pt-0.5">
        <PendingBar className="h-2.5 w-14" />
        <PendingBar className="h-2.5 w-12" />
      </div>
    </ChartCardPending>
  );
}

/**
 * `statistics-view.tsx`'s widgets row: head-to-head with the Differential
 * under it, and the chart column, 1:1 from 720px of pane, stacked under it.
 * The row stretches (no `items-start`), as the loaded one does.
 * `profile-statistics-view.tsx` draws the same row with Game profile in the
 * tracker's place.
 */
export function StatisticsRowPending({
  profile = false,
  judged,
  flight,
  sample,
  net,
}: {
  net?: readonly [boolean, boolean];
  /** See `StatisticsPanePending`. */
  sample?: boolean;
  /** The errors are split into unforced and forced (`errorSplitJudged`). */
  judged?: boolean;
  /** See `HeadToHeadPending`. */
  flight?: boolean;
  /** The player profile's row (`ChartColumnPending`'s `profile`). */
  profile?: boolean;
}) {
  return (
    <div className="flex shrink-0 flex-col gap-4 @min-[720px]:flex-row">
      <div className="flex min-w-0 flex-1 flex-col gap-4 *:shrink-0">
        <HeadToHeadPending judged={judged} flight={flight} />
        <DifferentialPending />
      </div>
      <ChartColumnPending
        profile={profile}
        judged={judged}
        sample={sample}
        net={net}
      />
    </div>
  );
}

/** `statistics-view.tsx`: the insight card, then the widgets row. */
/**
 * `StatisticsEmpty` (`ReportPaneEmpty`): a heading, its sentence and the one
 * button, for a match that had no points the last time it was opened.
 */
function StatisticsEmptyPending() {
  return (
    <PendingRegion
      label="statistics"
      className="flex flex-1 flex-col"
      innerClassName="flex flex-1 flex-col items-start gap-3 py-8"
    >
      <div className="flex w-full max-w-[56ch] flex-col gap-2">
        <div className="text-title flex h-[1lh] items-center text-[16px]">
          <PendingBar className="h-3.5 w-72 max-w-full" />
        </div>
        <div className="text-body-sm flex flex-col">
          {["w-full", "w-full", "w-2/3"].map((width, i) => (
            <span key={i} className="flex h-[1lh] items-center">
              <PendingBar className={cn("h-2.5", width)} />
            </span>
          ))}
        </div>
      </div>
      <div className="pt-1">
        <PendingBar className="h-8 w-36 rounded-[var(--radius-button)]" />
      </div>
    </PendingRegion>
  );
}

export function StatisticsPanePending({
  summary = true,
  why,
  judged,
  flight,
  sample,
  net,
}: {
  /** Who came to the net last time (`ChartColumnPending`). */
  net?: readonly [boolean, boolean];
  /** The sample match, whose players' names are known. */
  sample?: boolean;
  /** One was written; without it the card already says there is none. */
  summary?: boolean;
  /** See `InsightPending`. */
  why?: boolean;
  /** See `StatisticsRowPending`. */
  judged?: boolean;
  flight?: boolean;
}) {
  return (
    <PendingRegion
      label="statistics"
      className="shrink-0"
      innerClassName="flex flex-col gap-4"
    >
      {summary ? <InsightPending why={why} /> : <InsightEmpty />}
      <StatisticsRowPending
        judged={judged}
        flight={flight}
        sample={sample}
        net={net}
      />
    </PendingRegion>
  );
}

/* ── Pane: Visualizations ──────────────────────────────────────────────── */

/**
 * One wall card (`wall-card.tsx`): the court to the card's edges, then the
 * footer — a 16px title with its count, the 6px split bar and its key. Every
 * card's court, Serve included, is one box (`CARD_ART`) capped at 300px.
 */
export const WALL_ART_PENDING = { aspectRatio: "388 / 270", maxHeight: 300 };
/**
 * The key under each default chart's bar, in the wall's order, with a usual
 * count (`wall-summary.ts`; the contact lines are the default ones, in feet).
 */
export const WALL_KEYS = [
  ["T", "Body", "Wide"],
  ["Crosscourt", "Middle", "Down the line"],
  ["Inside", "0–5 ft behind", "5 ft+ behind"],
  ["Deep", "Mid", "Short"],
];
export function WallCardPending({
  labels,
  notes: [countNote, handNote] = [0, 0],
}: {
  /** The key's words, or how wide each entry was. */
  labels: readonly (string | number)[];
  /** How tall the lines above the bar and under the key were. */
  notes?: readonly [number, number];
}) {
  return (
    <div className="flex flex-col overflow-hidden rounded-[var(--radius-card)] border border-[var(--border-hairline)] bg-[var(--surface-card)] shadow-[var(--shadow-card)]">
      <div className="w-full" style={WALL_ART_PENDING}>
        <PendingBar className="h-full w-full rounded-none" />
      </div>
      <div className="flex flex-col gap-1 border-t border-[var(--border-hairline)] px-5 pt-[14px] pb-[18px]">
        <div className="flex h-[20.5px] items-center justify-between gap-3">
          <PendingBar className="h-3.5 w-28" />
          <PendingBar className="h-2.5 w-14" />
        </div>
        {countNote > 0 && (
          <div
            className="flex items-center justify-end"
            style={{ height: countNote }}
          >
            <PendingBar className="h-2 w-40" />
          </div>
        )}
        <PendingBar className="mt-[10px] h-1.5 rounded-[3px]" />
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          {labels.map((label, i) => (
            <span
              key={i}
              className="inline-flex h-[1.5em] items-center gap-[6px] text-[11px]"
              style={typeof label === "number" ? { width: label } : undefined}
            >
              <PendingBar className="size-2 shrink-0 rounded-[2px]" />
              {typeof label === "number" ? (
                <PendingBar className="h-2 flex-1" />
              ) : (
                <PendingWords className="tabular-nums">{label} 20</PendingWords>
              )}
            </span>
          ))}
        </div>
        {handNote > 0 && (
          <div className="flex items-center" style={{ height: handNote }}>
            <PendingBar className="h-2 w-48" />
          </div>
        )}
      </div>
    </div>
  );
}

/** `WallShape`, or a card's own words where no width was ever measured. */
type WallPendingShape = Omit<WallShape, "cards" | "notes"> & {
  notes?: WallShape["notes"];
  cards: readonly (readonly (string | number)[])[];
};

/** A wall at the size it last had: its strip's widths and its cards. */
export function WallPending({ shape }: { shape: WallPendingShape }) {
  const { chips, legend, cards, notes } = shape;
  // `Default | Saved` comes before the two players, where the wall has it.
  const views = chips.length > 3 ? 2 : 0;
  const chip = (width: number, i: number) => (
    <PendingBar
      key={i}
      className="h-[26px] rounded-[var(--radius-pill)]"
      style={{ width }}
    />
  );
  return (
    <PendingRegion
      label="visualizations"
      className="shrink-0"
      innerClassName="@container flex flex-col gap-[18px]"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {views > 0 && (
          <>
            <div className="flex gap-2">{chips.slice(0, views).map(chip)}</div>
            <span
              aria-hidden="true"
              className="h-4 w-px"
              style={{ backgroundColor: "var(--border-medium)" }}
            />
          </>
        )}
        <div className="flex gap-2">{chips.slice(views).map(chip)}</div>
        <div className="flex-1" />
        <div className="flex flex-wrap items-center gap-x-[14px] gap-y-[6px]">
          {legend.map((width, i) => (
            <span
              key={i}
              className="flex h-[1.5em] items-center gap-1.5 text-[11px]"
              style={{ width }}
            >
              <PendingBar className="size-2 shrink-0 rounded-full" />
              <PendingBar className="h-2 flex-1" />
            </span>
          ))}
        </div>
      </div>
      <div className="grid grid-cols-1 items-start gap-4 @min-[640px]:grid-cols-2">
        {cards.map((labels, i) => (
          <WallCardPending key={i} labels={labels} notes={notes?.[i]} />
        ))}
      </div>
    </PendingRegion>
  );
}

/**
 * The wall (`viz-wall.tsx`): the chip row (Default | Saved · You |
 * Opponent) over four cards, two by two. A `?cut=` link draws the same: the
 * lightbox opens over the wall once the page is there. The saved-views
 * collection is per-workspace and so not drawn. A match opened before draws
 * the wall it had (`wall-shape-memory.ts`): a cut nobody hit has no card.
 */
export function VisualizationsPanePending({
  saved = true,
  sample = false,
}: {
  /** Off on a read-only report, whose wall has no Default | Saved switch. */
  saved?: boolean;
  /** The sample match, whose players' names are known. */
  sample?: boolean;
}) {
  const names = sample ? SAMPLE_NAMES : DEFAULT_NAMES;
  const shape = useRecalledWallShape();
  if (shape) return <WallPending shape={shape} />;
  return (
    <PendingRegion
      label="visualizations"
      innerClassName="@container flex flex-col gap-[18px]"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex h-[26px] items-center gap-2">
          {saved && (
            <>
              <PendingBar className="h-[26px] w-[65px] rounded-full" />
              <PendingBar className="h-[26px] w-[60px] rounded-full" />
              <span className="mx-2 h-4 w-px bg-[var(--border-medium)]" />
            </>
          )}
          {names.chips.map((width) => (
            <PendingBar
              key={width}
              className={cn("h-[26px]", width, "rounded-full")}
            />
          ))}
        </div>
        <div className="flex-1" />
        {/* The marks' key: two players' wins, Out, Ace and the two strokes. */}
        <div className="flex flex-wrap items-center gap-x-[14px] gap-y-[6px]">
          {[...names.won, "w-[18px]", "w-[23px]", "w-[49px]", "w-[51px]"].map(
            (width) => (
              <span
                key={width}
                className="flex h-[1.5em] items-center gap-1.5 text-[11px]"
              >
                <PendingBar className="size-2 rounded-full" />
                <PendingBar className={cn("h-2", width)} />
              </span>
            ),
          )}
        </div>
      </div>
      <div className="grid grid-cols-1 gap-4 @min-[640px]:grid-cols-2">
        {WALL_KEYS.map((labels) => (
          <WallCardPending key={labels[0]} labels={labels} />
        ))}
      </div>
    </PendingRegion>
  );
}

/* ── Pane: Video ───────────────────────────────────────────────────────── */

/** What the Video view opens on, as far as is known before it is here. */
export interface FilmPaneShape {
  /** The list ends in the check bar (`hasCheckBar`); none when unknown. */
  checkBar?: CheckStanding | null;
  /**
   * What the card under the player opens on: the whole list or a playlist
   * (the card's cover), a point the link names, or no point at all, which is
   * every report outside the match's own workspace.
   */
  opening?: "all-points" | "playlist" | "point" | "none";
  /** The viewer may write there, so the card ends in a field. */
  writes?: boolean;
}

/**
 * `film-point-card.tsx`: a 32px tile, a 20px title over an 18px line, the
 * card's actions, and the field at its foot. "All points" is said for real:
 * it is the name of what opens, whatever the match holds.
 */
function PointCardPending({
  opening = "none",
  writes = false,
}: Pick<FilmPaneShape, "opening" | "writes">) {
  const cover = opening === "all-points" || opening === "playlist";
  return (
    <section
      aria-label={
        opening === "all-points"
          ? "All points"
          : cover
            ? "This playlist"
            : "This point"
      }
      className="surface-card flex flex-1 flex-col"
      style={{ padding: "16px 20px" }}
    >
      {opening === "none" ? (
        // `NoPointYet`: its two lines, then "Go to the first point".
        <>
          <div className="mt-2.5 flex shrink-0 items-center gap-3">
            <PendingBar className="size-[30px] shrink-0 rounded-[var(--radius-button)]" />
            <div className="flex min-w-0 flex-1 flex-col items-start gap-px">
              <PendingWords className="text-[13px]">
                No point playing
              </PendingWords>
              <PendingWords className="text-micro">
                Its result and notes show here once a point plays.
              </PendingWords>
            </div>
          </div>
          <span className="mt-3 flex h-[18px] shrink-0 items-center">
            <PendingBar className="h-2.5 w-28" />
          </span>
        </>
      ) : (
        <div className="flex shrink-0 items-center gap-3 border-b border-[var(--border-hairline)] pb-3.5">
          <PendingBar className="size-8 shrink-0 rounded-[var(--radius-element)]" />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="flex h-5 items-center text-[13px] leading-5 font-medium text-[var(--ink-900)]">
              {opening === "all-points" ? (
                "All points"
              ) : (
                <PendingBar className="w-32" />
              )}
            </span>
            <span className="flex h-[18px] items-center">
              <PendingBar className="h-2.5 w-44" />
            </span>
          </div>
          {opening === "all-points" ? (
            <span
              data-play=""
              className={cn(COVER_PLAY_CLASS, "pointer-events-none")}
            >
              <CoverPlayFace />
            </span>
          ) : cover ? (
            // A playlist with nothing in it has none.
            <PendingBar className="h-8 w-[70px] shrink-0 rounded-[var(--radius-element)]" />
          ) : (
            <PendingBar className="h-4 w-20 shrink-0" />
          )}
        </div>
      )}
      {/* What the field keeps above it: the main idea's own least height
          (`main-idea.tsx`), so a short window scrolls as the page will. */}
      <div
        className={cn(
          "flex flex-1 flex-col justify-end",
          opening !== "none" && "mt-3.5",
          cover && "min-h-[132px]",
        )}
      >
        {writes && (
          <PendingBar className="h-10 w-full rounded-[var(--radius-element)]" />
        )}
      </div>
    </section>
  );
}

/**
 * The Video view of a match that came without one (`film-empty-state.tsx`).
 * Only the match's source decides that, so its words are already true; the
 * way to add a video, where there is one, keeps its place.
 */
export function NoFilmPending({ source }: { source: string | null }) {
  return (
    <PendingRegion
      label="video"
      className="flex flex-1 flex-col"
      innerClassName="flex flex-1 flex-col"
    >
      <NoFilm sourceProvider={source}>
        {offersVideo(source) && (
          <>
            <div className="flex items-center gap-3.5 pt-1">
              <PendingBar className="h-9 w-[92px] rounded-[var(--radius-button)]" />
              <PendingBar className="h-2.5 w-32" />
            </div>
            <span className="flex h-[17px] items-center">
              <PendingBar className="h-2.5 w-72" />
            </span>
          </>
        )}
      </NoFilm>
    </PendingRegion>
  );
}

/**
 * `film-tab.tsx`'s room: the player, the card under it and the
 * 320px point list beside them — each drawn on the shipped geometry
 * (`film-point-card.tsx`, `point-list-tone.ts`), so the page does not jump
 * when the chunk lands. What is already known renders for real: the name of
 * the list it opens on and the list's "All points" header.
 */
export function FilmPanePending({
  checkBar = null,
  opening = "none",
  writes = false,
}: FilmPaneShape) {
  return (
    <PendingRegion
      label="video"
      className="flex flex-1 flex-col"
      innerClassName="flex flex-1 flex-col gap-4 @min-[720px]:flex-row"
    >
      <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-4 @max-[720px]:flex-none">
        <FilmFramePending />
        <PointCardPending opening={opening} writes={writes} />
      </div>
      {/* The list column is out of flow beside the player, exactly as
          `film-tab.tsx` draws it, so it takes the row's height and never
          adds to it. Full-bleed rows on 14px sides, as the list draws them. */}
      <div className="relative flex min-h-0 w-full shrink-0 flex-col @min-[720px]:w-[320px] @min-[720px]:self-stretch">
        <section
          aria-label="Point list"
          className="surface-card flex min-h-0 flex-1 flex-col overflow-hidden @min-[720px]:absolute @min-[720px]:inset-0"
        >
          <div className="flex items-center gap-2 px-2.5 pt-[11px] pb-2 shadow-[inset_0_-1px_0_var(--border-hairline)]">
            {/* The filter button (`film-quick-filters.tsx`), which names the
                list: a playlist's own name is not known yet. */}
            <span className="flex h-7 items-center gap-2 px-2 text-[12px] font-medium text-[var(--ink-900)]">
              <SlidersHorizontal
                className="h-[13px] w-[13px] shrink-0 text-[var(--ink-600)]"
                strokeWidth={1.5}
              />
              {opening === "playlist" ? (
                <PendingBar className="h-2.5 w-20" />
              ) : (
                <span>All points</span>
              )}
              <ChevronDown
                className="h-3 w-3 shrink-0 text-[var(--ink-400)]"
                strokeWidth={1.5}
              />
            </span>
            <div className="flex-1" />
            <PendingBar className="h-2.5 w-12" />
          </div>
          {/* What scrolls, once loaded: the foot stays put under it. */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden *:shrink-0">
            <div className="flex items-center px-[14px] pt-[13px] pb-[5px]">
              <span className="flex h-[1.5em] items-center text-[10px]">
                <PendingBar className="h-2 w-24" />
              </span>
              <div className="flex-1" />
              <PendingBar className="h-2 w-20" />
            </div>
            {[0, 1, 2, 3, 4, 5, 6, 7].map((row) => (
              <div
                key={row}
                className="flex min-h-[52px] items-center gap-3 px-[14px] py-1.5"
              >
                <span className="flex w-[34px] shrink-0 justify-center">
                  <PendingBar className="size-[30px] rounded-[var(--radius-button)]" />
                </span>
                <div className="flex flex-col gap-1.5">
                  <PendingBar
                    className={row % 3 === 0 ? "h-3 w-28" : "h-3 w-24"}
                  />
                  <PendingBar
                    className={row % 2 === 0 ? "h-2.5 w-32" : "h-2.5 w-20"}
                  />
                </div>
                <div className="flex-1" />
                <PendingBar className="h-2.5 w-9" />
              </div>
            ))}
          </div>
          {checkBar && (
            <CheckBarPending
              standing={checkBar}
              pointOpen={opening === "point"}
            />
          )}
        </section>
      </div>
    </PendingRegion>
  );
}

/* ── The page ──────────────────────────────────────────────────────────── */

/**
 * The report's frame, pending: the rail and the pane for `view`, with no box
 * around it — the caller bounds it. `readOnly` is the admin's report
 * (`admin/matches/[matchId]`): its rail closes on that line instead of the
 * Share/Ask action, and its title row draws the admin's actions.
 */
export function MatchReportPendingFrame({
  view,
  facts,
  film,
  noFilm,
  playlists,
  eye,
  checkFirst = false,
  actionCount,
  summary,
  noPoints,
  asks,
  judged,
  flight,
  saved,
  sample,
  readOnly,
  net,
  undecided = false,
  views,
}: ReportShape & {
  /** See `SwitcherPending`. */
  views?: readonly ReportView[];
  /** Statistics' cards wait for what `judged`, `flight` and `summary` say. */
  undecided?: boolean;
  readOnly?: { footer: ReactNode; actions: ReactNode };
}) {
  return (
    <MatchReportFrame>
      <MatchReportRail>
        <PendingRegion label="match summary">
          <ScoreboardPending />
        </PendingRegion>
        <SwitcherPending
          active={view}
          playlists={playlists}
          eye={eye}
          views={views}
        />
        <MatchReportSpacer />
        {readOnly?.footer ??
          (sample ? null : (
            <MatchReportRailFooter>
              <PendingBar className="h-9 rounded-[var(--radius-element)]" />
            </MatchReportRailFooter>
          ))}
      </MatchReportRail>
      <MatchReportPane>
        {checkFirst && view !== "film" && <CheckFirstPending />}
        <TitleRowPending
          view={view}
          facts={facts}
          actionCount={actionCount}
          actions={
            readOnly?.actions ?? (sample ? <SampleSendOwnMatch /> : undefined)
          }
          sample={sample}
        />
        {view === "statistics" ? (
          undecided ? null : noPoints ? (
            <StatisticsEmptyPending />
          ) : (
            <StatisticsPanePending
              summary={summary}
              why={asks}
              judged={judged}
              flight={flight}
              sample={sample}
              net={net}
            />
          )
        ) : view === "shots" ? (
          <VisualizationsPanePending
            saved={saved ?? !readOnly}
            sample={sample}
          />
        ) : noFilm ? (
          <NoFilmPending {...noFilm} />
        ) : (
          <FilmPanePending {...film} />
        )}
      </MatchReportPane>
    </MatchReportFrame>
  );
}

/** What is known of the report before the match is here; the rest is default. */
export interface ReportShape {
  view: ReportView;
  /** The facts line this match drew last time, when it is known. */
  facts?: readonly FactShape[];
  /** Who came to the net, when this match drew its card before. */
  net?: readonly [boolean, boolean];
  film?: FilmPaneShape;
  /** The match has no video, and what it came from (null: typed in by hand). */
  noFilm?: { source: string | null } | null;
  /** The rail's rows under Video; null where there are none. */
  playlists?: PlaylistsShape | null;
  /** The viewer sets what the team's players may open (`railPlayerViewsFor`). */
  eye?: boolean;
  /** The first-check notice stands above the title (`CheckFirstPending`). */
  checkFirst?: boolean;
  /** How many icons end the title row. */
  actionCount?: number;
  /** A summary was written for the match; assumed when unknown. */
  summary?: boolean;
  /** The match had no points last time: Statistics is one sentence. */
  noPoints?: boolean;
  /** The report has a way into Ask, so its summary ends in one too. */
  asks?: boolean;
  /** Its errors are split into unforced and forced (`errorSplitJudged`). */
  judged?: boolean;
  /** It may have ball flight data: a video match, never an import. */
  flight?: boolean;
  /** See `VisualizationsPanePending`. */
  saved?: boolean;
  /** The sample match's report, which nobody shares or asks about. */
  sample?: boolean;
}

/**
 * The whole report, pending: `[matchId]/layout.tsx`'s bounded box, the rail
 * and the pane for `view`. Pure props — this is what the offline spec
 * renders — and `match-report-skeleton.tsx` is the one that reads the URL.
 */
export function MatchReportPending(shape: ReportShape) {
  return (
    <div className="flex h-[calc(100dvh-var(--header-h))] w-full flex-col overflow-hidden bg-white">
      <MatchReportPendingFrame {...shape} />
    </div>
  );
}
