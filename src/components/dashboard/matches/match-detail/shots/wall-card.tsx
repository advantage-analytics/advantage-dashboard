"use client";

import {
  useRef,
  useState,
  type ComponentProps,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import Link from "next/link";
import type { DistanceUnit } from "@/lib/format/distance";
import {
  ChartReadout,
  readoutAlign,
} from "@/components/dashboard/matches/match-detail/chart-readout";
import { CourtArt } from "./court-art";
import { APRON_FILL } from "./court-colors";
import { CARD_ART } from "./court-geometry";
import type { CourtSection } from "./court-sections";
import {
  heatCourtSpot,
  readCourtSpot,
  spotReadout,
  type CourtSpot,
} from "./court-spot";
import type { PlacedHeatSpot } from "./heat-layer";
import type { Chart, Cut, VizBandZones, VizDot, VizResult } from "./viz-model";
import type { VizState } from "./viz-url";
import { viewIdentityKey } from "./viz-url";
import { useVizState } from "./use-viz-state";
import { courtTileDomId } from "./viz-court-transition";
import {
  wallCountLabel,
  wallSegmentReadout,
  type WallSegment,
  type WallSummary,
} from "./wall-summary";
import { prefersReducedMotion } from "@/components/dashboard/shared/use-reduced-motion";
import { useTweenedNumber } from "./use-tweened-number";

/**
 * One of the wall's four default cards (canvas W5, card D3 "Court first ·
 * split bar"): the court runs to the card's edges, and the footer under it
 * carries a 16px title, the count with its unit, a 6px split bar of the
 * card's statistics rows and its key. The whole card is one link (Enter
 * opens it); hovering a segment of the bar shows the dark readout
 * (`ChartReadout`) with that segment's win rate against the card's average.
 *
 * Every figure comes from `summary` (`wall-summary.ts`), built from the same
 * `computeViz` result the court draws — nothing is counted here.
 *
 * Attribution (guardrails §4): won/lost is relative to the card's subject,
 * whose side was resolved once by `useMatchSides()` in `viz-wall.tsx`.
 */

/** The bar's shades, darkest first — the player's own blue steps
 *  (`--viz-you*`, the codebase's data-viz palette; charts only). A fourth
 *  row (errors whose landing read in) takes grey. */
const SEGMENT_FILLS = [
  "var(--viz-you)",
  "var(--viz-you-mid)",
  "var(--viz-you-light)",
  "var(--ink-300)",
];

/**
 * The art box: every card, Serve included, is one shape (`CARD_ART`) capped
 * at 300px, with its court's net and baseline level with the card beside it.
 * Cards keep their natural height (the wall's grid is `items-start`).
 */
const ART_MAX_H = 300;

const CARD_CLASS =
  "relative flex flex-col rounded-[var(--radius-card)] border border-[var(--border-hairline)] bg-[var(--surface-card)] shadow-[var(--shadow-card)] transition-[border-color,box-shadow] duration-[var(--duration-hover)] ease-[var(--ease-primary)] hover:border-[var(--border-medium)] hover:shadow-[var(--shadow-card-emphasis)] motion-reduce:transition-none";

function isPlainLeftClick(e: MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

export function WallCard({
  name,
  playerName,
  playerLabel,
  cut,
  dots,
  summary,
  href,
  navigateState,
  as = "link",
  ariaDescribedBy,
  nameAdornment,
  chart = "scatter",
  zones,
  bandZones,
  sections,
  unit = "ft",
}: {
  name: string;
  /** A small glyph after the name — a saved view's "shared with team" mark. */
  nameAdornment?: ReactNode;
  playerName: string;
  /** The player switch's word for them ("You", a surname) — the bar readout's
   *  row. */
  playerLabel: string;
  cut: Cut;
  dots: VizDot[];
  /** How the court draws them: marks unless the card is over enough matches
   *  (`seasonCardChart`). */
  chart?: Chart;
  /** The Zones court's own figures: Serve's, a banded court's, or an
   *  Approaches or Errors court's. */
  zones?: VizResult["zoneStats"];
  bandZones?: VizBandZones | null;
  sections?: CourtSection[] | null;
  /** The viewer's distance unit, for the heat map's label. */
  unit?: DistanceUnit;
  summary: WallSummary;
  href: string;
  navigateState: VizState;
  /**
   * `"static"`: the same card as a focusable `<div role="group">`, not a
   * link — a saved view while the Saved wall is in reorder mode, where the
   * card is dragged and a click must not open it.
   */
  as?: "link" | "static";
  /** Describes a static card: the reorder hint. */
  ariaDescribedBy?: string;
}) {
  const { setState } = useVizState();
  const ownKey = viewIdentityKey(navigateState);
  const domId = ownKey !== null ? courtTileDomId(ownKey) : undefined;
  const [spot, setSpot] = useState<PlacedSpot | null>(null);
  const courtRef = useRef<HTMLDivElement>(null);

  // Switching players keeps the card mounted (the wall keys it by cut), so
  // the court crossfades: the last player's marks fade out over the new
  // player's, which fade in (`CourtMark`), and the figures below count
  // across. Only a PLAYER change does this — a card whose dots merely
  // recompute must not flash. Reduced motion: the marks just swap.
  const [shownPlayer, setShownPlayer] = useState(playerName);
  const [leaving, setLeaving] = useState<{
    dots: VizDot[];
    n: number;
  } | null>(null);
  const [shownDots, setShownDots] = useState(dots);
  if (shownDots !== dots) setShownDots(dots);
  if (shownPlayer !== playerName) {
    setShownPlayer(playerName);
    setLeaving(
      // Only marks cross-fade: two washes over each other read as a third.
      prefersReducedMotion() || chart !== "scatter"
        ? null
        : { dots: shownDots, n: (leaving?.n ?? 0) + 1 },
    );
  }
  const shownCount = useTweenedNumber(summary.count) ?? summary.count;
  const shownTotal = useTweenedNumber(summary.total) ?? summary.total;

  // A plain click opens the lightbox over the wall through the store (no
  // navigation, so the wall keeps its scroll); a modified click is left to
  // the link, so a card still opens in a new tab.
  function handleClick(e: MouseEvent<HTMLAnchorElement>): void {
    if (!isPlainLeftClick(e)) return;
    e.preventDefault();
    setState(navigateState);
  }

  function handleHeatSpot(placed: PlacedHeatSpot | null): void {
    const box = courtRef.current?.parentElement?.getBoundingClientRect();
    if (placed === null || box === undefined) return setSpot(null);
    const left = placed.clientX - box.left;
    setSpot({
      spot: heatCourtSpot(placed.field, placed.spot, unit),
      left,
      top: placed.clientY - placed.radiusPx - box.top,
      height: 2 * placed.radiusPx,
      across: (100 * left) / box.width,
      gap: 12,
    });
  }

  const label = `${name}, ${playerName}: ${summary.countLabel}${
    summary.countNote ? `, ${summary.countNote}` : ""
  }${summary.handNote ? `, ${summary.handNote}` : ""}`;
  const courtProps = {
    cut,
    chart,
    zones: zones ?? undefined,
    bandZones,
    sections,
    labels: chart === "zones",
    fill: true,
    card: true,
  } satisfies Partial<ComponentProps<typeof CourtArt>>;

  const body = (
    <>
      {spot !== null && (
        <CourtSpotReadout spot={spot} cut={cut} playerLabel={playerLabel} />
      )}
      <div
        ref={courtRef}
        className="flex w-full flex-1 flex-col justify-center overflow-hidden rounded-t-[var(--radius-card)]"
        style={{ backgroundColor: APRON_FILL }}
        // Only the court answers: off a zone or the heat map, nothing is said.
        onPointerOver={(e) => setSpot(placedSpot(e))}
        onPointerLeave={() => setSpot(null)}
      >
        <div
          data-viz-court-art="true"
          className="relative w-full"
          style={{
            aspectRatio: `${CARD_ART.w} / ${CARD_ART.h}`,
            maxHeight: ART_MAX_H,
          }}
        >
          <CourtArt
            {...courtProps}
            dots={dots}
            onHeatSpot={handleHeatSpot}
            // Absolutely placed so the box's own aspect alone sets the
            // card's height, whatever the svg inside it would ask for.
            className="absolute inset-0 block h-full w-full"
          />
          {leaving !== null && (
            // The last player's court, over the new one, fading out. Its
            // lines sit exactly on the new court's, so only its marks are
            // seen to go. Inert and hidden: it is a picture of what was.
            <div
              key={leaving.n}
              aria-hidden="true"
              inert
              // Its marks are fresh nodes: without `[&_*]:animate-none` they
              // would run `CourtMark`'s own fade-IN from nothing, under a
              // container fading out, and never be seen to go. Only the
              // overlay's own animation ends it — a child's bubbles here too.
              className="pointer-events-none absolute inset-0 animate-out duration-[var(--duration-hover)] fade-out-0 fill-mode-forwards [&_*]:animate-none"
              onAnimationEnd={(e) => {
                if (e.target === e.currentTarget) setLeaving(null);
              }}
            >
              <CourtArt
                {...courtProps}
                dots={leaving.dots}
                className="absolute inset-0 block h-full w-full"
              />
            </div>
          )}
        </div>
      </div>
      <div className="flex flex-col gap-1 border-t border-[var(--border-hairline)] px-5 pt-[14px] pb-[18px]">
        <div className="flex min-w-0 items-baseline gap-3">
          <h3
            className="m-0 min-w-0 flex-1 truncate text-[16px] leading-[1.25] font-normal"
            style={{ letterSpacing: "-0.4px", color: "var(--ink-900)" }}
          >
            {name}
          </h3>
          {nameAdornment}
          <span
            className="shrink-0 text-[11px] whitespace-nowrap tabular-nums"
            style={{ color: "var(--ink-600)" }}
          >
            {wallCountLabel(
              cut,
              shownCount,
              shownTotal,
              summary.count === summary.total,
            )}
          </span>
        </div>
        {summary.countNote !== null && (
          // The approaches card's points with no landing: counted beside
          // the name, drawn nowhere — said here so the court can't read as
          // disagreeing with the count.
          <p
            data-wall-count-note=""
            className="m-0 text-right text-[11px] tabular-nums"
            style={{ color: "var(--ink-600)" }}
          >
            {summary.countNote}
          </p>
        )}
        {(summary.segments.length > 0 || summary.notDrawn === 0) && (
          // No segments because nothing counted was drawn (an approaches
          // card with no landings): no bar at all — an empty grey track
          // beside "7 approaches" reads as "you hit none". The note above
          // says why.
          <SplitBar summary={summary} cut={cut} playerLabel={playerLabel} />
        )}
        {/* Left aligned under the bar it keys, wrapping when narrow. The
            bar's own readout says what the split is; a screen reader is told
            here. */}
        <div data-wall-keys="" className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
          <span className="sr-only">{summary.keyLead}</span>
          {summary.segments.map((segment, i) => (
            <span
              key={segment.key}
              className="inline-flex items-center gap-[6px] text-[11px]"
              style={{ color: "var(--ink-600)" }}
            >
              <span
                aria-hidden="true"
                className="size-2 rounded-[2px]"
                style={{ backgroundColor: SEGMENT_FILLS[i] }}
              />
              {segment.label === "Inside the baseline"
                ? "Inside"
                : segment.label}{" "}
              <TweenedCount value={segment.count} />
            </span>
          ))}
        </div>
        {summary.handNote !== null && (
          // The wing keys above rest on the opponent's hand; where the
          // match does not record it they read it as right-handed. Said
          // under the keys it qualifies, in the count note's quiet voice.
          <p
            data-wall-hand-note=""
            className="m-0 text-[11px]"
            style={{ color: "var(--ink-600)" }}
          >
            {summary.handNote}
          </p>
        )}
      </div>
    </>
  );

  if (as === "static") {
    return (
      <div
        id={domId}
        tabIndex={0}
        role="group"
        aria-label={label}
        aria-describedby={ariaDescribedBy}
        className={CARD_CLASS}
      >
        {body}
      </div>
    );
  }

  return (
    <Link
      href={href}
      // A click is answered in the page, never by this URL: a wall of these
      // would prefetch the report it is already on, once per card.
      prefetch={false}
      id={domId}
      onClick={handleClick}
      aria-label={label}
      className={CARD_CLASS}
    >
      {body}
    </Link>
  );
}

/** The zone or heat map spot under the pointer, and where it sits on the card. */
interface PlacedSpot {
  spot: CourtSpot;
  left: number;
  top: number;
  height: number;
  /** How far across the card its middle is, 0–100. */
  across: number;
  /** Between the spot and its label. */
  gap: number;
}

function placedSpot(e: PointerEvent<HTMLDivElement>): PlacedSpot | null {
  const read = readCourtSpot(e.target);
  const card = e.currentTarget.parentElement?.getBoundingClientRect();
  if (read === null || card === undefined) return null;
  const box = read.element.getBoundingClientRect();
  const left = box.left + box.width / 2 - card.left;
  return {
    spot: read.spot,
    left,
    top: box.top - card.top,
    height: box.height,
    across: (100 * left) / card.width,
    gap: 6,
  };
}

function CourtSpotReadout({
  spot: { spot, left, top, height, across, gap },
  cut,
  playerLabel,
}: {
  spot: PlacedSpot;
  cut: Cut;
  playerLabel: string;
}) {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute z-20 w-0"
      style={{ left, top, height }}
    >
      <ChartReadout
        open
        offset={gap}
        align={readoutAlign(across)}
        {...spotReadout(spot, cut, playerLabel)}
      />
    </span>
  );
}

/**
 * The 6px split bar: one segment per row with anything in it, widths in
 * proportion to the counts, 2px apart. Hover a segment → the others fade to
 * 40% and the dark readout names it. Purely visual (`aria-hidden`): the key
 * under it carries the same counts as text.
 */
function SplitBar({
  summary,
  cut,
  playerLabel,
}: {
  summary: WallSummary;
  cut: Cut;
  playerLabel: string;
}) {
  const [hovered, setHovered] = useState<number | null>(null);
  const filled = summary.segments
    .map((segment, i) => ({ segment, i }))
    .filter(({ segment }) => segment.count > 0);
  const whole = summary.count;

  const placed = filled.map(({ segment, i }, n) => {
    const before = filled
      .slice(0, n)
      .reduce((sum, f) => sum + f.segment.count, 0);
    const start = whole === 0 ? 0 : (100 * before) / whole;
    const end = whole === 0 ? 0 : (100 * (before + segment.count)) / whole;
    return { segment, i, start, end };
  });
  const active = placed.find((p) => p.i === hovered) ?? null;

  return (
    <span
      data-wall-split-bar="true"
      className="relative mt-[10px] block"
      aria-hidden="true"
    >
      <span className="flex h-[6px] gap-[2px] overflow-hidden rounded-[3px]">
        {placed.length === 0 ? (
          <i
            className="block h-full flex-1"
            style={{ backgroundColor: "var(--surface-subtle)" }}
          />
        ) : (
          placed.map(({ segment, i }) => (
            <i
              key={segment.key}
              onPointerEnter={() => setHovered(i)}
              onPointerLeave={() =>
                setHovered((current) => (current === i ? null : current))
              }
              className="block h-full transition-opacity duration-[var(--duration-hover)] motion-reduce:transition-none"
              style={{
                flex: `${segment.count} 1 0`,
                backgroundColor: SEGMENT_FILLS[i],
                opacity: hovered === null || hovered === i ? 1 : 0.4,
              }}
            />
          ))
        )}
      </span>
      {active && (
        <SegmentReadout
          summary={summary}
          segment={active.segment}
          start={active.start}
          end={active.end}
          cut={cut}
          playerLabel={playerLabel}
        />
      )}
    </span>
  );
}

function SegmentReadout({
  summary,
  segment,
  start,
  end,
  cut,
  playerLabel,
}: {
  summary: WallSummary;
  segment: WallSegment;
  start: number;
  end: number;
  cut: Cut;
  playerLabel: string;
}) {
  const centre = (start + end) / 2;
  // Centred on its segment, except near the card's edges, where it hangs
  // from the segment's outer end so it never runs off the card.
  const align = centre < 20 ? "start" : centre > 80 ? "end" : "center";
  const anchor =
    align === "start"
      ? { left: `${start}%` }
      : align === "end"
        ? { right: `${100 - end}%` }
        : { left: `${centre}%` };
  return (
    <span className="absolute top-0 h-[6px] w-0" style={anchor}>
      <ChartReadout
        open
        align={align}
        offset={10}
        {...wallSegmentReadout(cut, summary, segment, playerLabel)}
      />
    </span>
  );
}

/** A key segment's count, counting to a new value with the card's own. */
function TweenedCount({ value }: { value: number }) {
  const shown = useTweenedNumber(value) ?? value;
  return (
    <span className="tabular-nums" style={{ color: "var(--ink-900)" }}>
      {shown}
    </span>
  );
}
