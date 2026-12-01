"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { motion, AnimatePresence, useReducedMotion } from "framer-motion";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import { useCoarsePointer } from "@/hooks/use-coarse-pointer";
import { useLongPress } from "@/hooks/use-long-press";
import { cn } from "@/lib/utils";
import type { KpiFormat } from "@/lib/data/performance-server";
import { PlaceholderSparkline } from "./placeholder-sparkline";

// Lazy-loaded so Recharts is only pulled in when a tile actually renders a
// detail popover (home KPI strip) — keeps the shared tile light elsewhere.
const KpiDetailChart = dynamic(() => import("./kpi-detail-chart"), {
  ssr: false,
});

const EASE_CURVE = [0.25, 0.46, 0.45, 0.94] as const;
const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

export function Sparkline({
  data,
  positive,
}: {
  data: number[];
  positive: boolean;
}) {
  const id = useId();
  const shouldReduceMotion = useReducedMotion();
  const width = 80;
  const height = 28;
  const color = positive ? "#5DB955" : "#E51837";

  if (data.length < 2) return null;
  const points = data;

  const padding = 2;
  const min = Math.min(...points);
  const max = Math.max(...points);
  const range = max - min || 1;

  const pts = points.map((v, i) => ({
    x: padding + (i / (points.length - 1)) * (width - padding * 2),
    y: height - padding - ((v - min) / range) * (height - padding * 2),
  }));

  const polylinePoints = pts.map((p) => `${p.x},${p.y}`).join(" ");
  const areaPath = `M ${pts[0].x},${height} ${pts.map((p) => `L ${p.x},${p.y}`).join(" ")} L ${pts[pts.length - 1].x},${height} Z`;

  const lineId = `${id}-line`;
  const areaId = `${id}-area`;

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0"
      aria-hidden="true"
    >
      <defs>
        <linearGradient id={lineId} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" style={{ stopColor: color, stopOpacity: 0.3 }} />
          <stop offset="100%" style={{ stopColor: color, stopOpacity: 1 }} />
        </linearGradient>
        <linearGradient id={areaId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" style={{ stopColor: color, stopOpacity: 0.1 }} />
          <stop offset="100%" style={{ stopColor: color, stopOpacity: 0 }} />
        </linearGradient>
      </defs>
      {/*
        Geometry is static. The entrance animates only `opacity` (area) and
        `pathLength` (line) — both safe numeric props. Animating the `d` /
        `points` attributes directly made framer-motion interpolate the
        attribute strings and emit "Expected moveto / Expected number,
        'undefined'" warnings on every mount.
      */}
      <motion.path
        d={areaPath}
        fill={`url(#${areaId})`}
        initial={shouldReduceMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={
          shouldReduceMotion
            ? { duration: 0 }
            : { duration: 0.8, ease: EASE_OUT, delay: 0.2 }
        }
      />
      <motion.polyline
        points={polylinePoints}
        fill="none"
        stroke={`url(#${lineId})`}
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        initial={shouldReduceMotion ? false : { pathLength: 0 }}
        animate={{ pathLength: 1 }}
        transition={
          shouldReduceMotion ? { duration: 0 } : { duration: 1, ease: EASE_OUT }
        }
      />
    </svg>
  );
}

function ValueTransition({
  valueKey,
  children,
  className,
  delay = 0,
}: {
  valueKey: string;
  children: ReactNode;
  className?: string;
  delay?: number;
}) {
  const shouldReduceMotion = useReducedMotion();

  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.span
        key={valueKey}
        initial={
          shouldReduceMotion
            ? { opacity: 1 }
            : { opacity: 0, y: 6, filter: "blur(2px)" }
        }
        animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
        exit={
          shouldReduceMotion
            ? { opacity: 0, transition: { duration: 0.1 } }
            : {
                opacity: 0,
                y: -6,
                filter: "blur(2px)",
                transition: { duration: 0.2, ease: EASE_OUT },
              }
        }
        transition={{ duration: 0.5, ease: EASE_OUT, delay }}
        className={className}
      >
        {children}
      </motion.span>
    </AnimatePresence>
  );
}

export interface KpiTileTrend {
  change: number;
  changeLabel: string;
  /** When true, a negative change is good (e.g., unforced errors). Flips coloring. */
  lowerIsBetter?: boolean;
}

export interface KpiTileProps {
  label: string;
  value: string;
  /** Optional sparkline data. Hidden if fewer than 2 points. */
  sparkline?: number[];
  /** Optional trend readout. When absent, either `hintText` or a spacer is rendered. */
  trend?: KpiTileTrend;
  /** Fallback line shown in trend slot when `trend` is absent (e.g., "1 more match for trends"). */
  hintText?: string;
  /** Index used for entrance stagger delay. */
  index?: number;
  /** Skip entrance animation (e.g., already animated once). */
  skipAnimation?: boolean;
  /** Secondary small line under the value (e.g., "6-4, 7-5" subtext). Mutually exclusive with trend. */
  subtext?: string;
  /** When provided, the tile becomes a link to this href with hover/focus affordances. */
  href?: string;
  /**
   * Per-match series for the hover-preview chart. When present alongside `href`,
   * hovering the tile reveals a detailed graph popover (click still navigates).
   */
  detail?: { value: number; date: string; opponent: string }[];
  /** Value formatting hint passed to the detail chart's tooltip/axis. */
  format?: KpiFormat;
  /**
   * Draw the grey placeholder curve while `sparkline` has fewer than two
   * points — a tile holding its first value, with "1 more match for a
   * trend" beneath. Keeps the tile's silhouette the same at zero, one and
   * many matches; the day-zero strip draws the same curve. Off by default so
   * a tile that simply has no series (match detail) stays blank.
   */
  ghostSparkline?: boolean;
}

const MotionLink = motion.create(Link);

export function KpiTile({
  label,
  value,
  sparkline,
  trend,
  hintText,
  index = 0,
  skipAnimation = false,
  subtext,
  href,
  detail,
  format,
  ghostSparkline = false,
}: KpiTileProps) {
  const hasDetail = !!detail && detail.length > 0;
  const [detailOpen, setDetailOpen] = useState(false);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (openTimer.current) clearTimeout(openTimer.current);
      if (closeTimer.current) clearTimeout(closeTimer.current);
    };
  }, []);

  const coarse = useCoarsePointer();
  const press = useLongPress(() => setDetailOpen(true));

  const handleDetailEnter = () => {
    if (closeTimer.current) clearTimeout(closeTimer.current);
    // Short dwell so a quick pass over the tile/label doesn't pop the chart.
    openTimer.current = setTimeout(() => setDetailOpen(true), 150);
  };
  const handleDetailLeave = () => {
    if (openTimer.current) clearTimeout(openTimer.current);
    closeTimer.current = setTimeout(() => setDetailOpen(false), 80);
  };

  const isNeutral = trend?.change === 0;
  const isGood = trend
    ? trend.lowerIsBetter
      ? trend.change <= 0
      : trend.change >= 0
    : true;
  const trendColor = isNeutral
    ? "text-[var(--ink-600)]"
    : isGood
      ? "text-[#5DB955]"
      : "text-[#E51837]";
  const arrow = !trend ? "" : isNeutral ? "→" : trend.change > 0 ? "↑" : "↓";

  const sharedMotion = {
    initial: skipAnimation ? false : { opacity: 0, y: 8 },
    animate: { opacity: 1, y: 0 },
    transition: { duration: 0.3, ease: EASE_CURVE, delay: index * 0.05 },
    "aria-label": trend
      ? `${label}: ${value}, ${trend.change === 0 ? "unchanged" : trend.change > 0 ? "up" : "down"} ${Math.abs(trend.change).toFixed(1)} ${trend.changeLabel}`
      : `${label}: ${value}`,
  } as const;

  // `.adv-kpi`: flex:1, min-width 0, 12px gap, 20px padding, overflow hidden.
  const baseClass =
    "flex-1 flex flex-col gap-3 px-5 py-5 min-w-0 overflow-hidden";
  const linkClass = href
    ? "cursor-pointer hover:bg-[#FAFAFA] transition-colors duration-[var(--duration-hover)] focus-visible:outline-none"
    : hasDetail
      ? "hover:bg-[#FAFAFA] transition-colors duration-[var(--duration-hover)]"
      : "";

  const content = (
    <>
      {/* One line, always, so the tile's height never changes with its
          width — `KpiTileStrip` drops to four and then three tiles before
          any default label would run out of room. `truncate` is the
          backstop for a custom pick like "BREAK POINTS CONVERTED" in a
          narrow tile: an ellipsis rather than the clip that used to cut
          "SERVICE GAMES WON" to "SERVICE GAME", which read as a different
          statistic. */}
      <p className="eyebrow-sm max-w-full truncate">{label}</p>
      <div className="flex items-end overflow-hidden">
        <ValueTransition
          valueKey={value}
          className="inline-block text-[28px] leading-none font-light tracking-[-0.5px] text-[var(--ink-900)] tabular-nums"
        >
          {value}
        </ValueTransition>
        {sparkline && sparkline.length >= 2 ? (
          <>
            {/* Uncapped: the DS's `.adv-kpi-spark{margin-left:auto}` pushes the
                sparkline to the tile's right edge. A 48px cap used to hold it
                beside the value, which only coincided with the design at one
                tile width. */}
            <div aria-hidden className="flex-1" />
            <Sparkline data={sparkline} positive={isGood} />
          </>
        ) : ghostSparkline ? (
          <>
            <div aria-hidden className="flex-1" />
            <PlaceholderSparkline index={index} />
          </>
        ) : null}
      </div>
      {trend ? (
        <div className="flex items-center gap-1.5 overflow-hidden">
          {/* Arrow and magnitude share one 11px/500 run (`.adv-kpi-trend`);
              the glyph was a separate 10px/600 weight before. */}
          <ValueTransition
            valueKey={arrow}
            className={`inline-block text-[11px] font-medium ${trendColor}`}
            delay={0.1}
          >
            {arrow}
          </ValueTransition>
          <ValueTransition
            valueKey={`${trend.change}`}
            className={`inline-block text-[11px] font-medium ${trendColor}`}
            delay={0.1}
          >
            {Math.abs(trend.change)}
          </ValueTransition>
          <span className="text-[10px] font-normal text-[var(--ink-600)]">
            {trend.changeLabel}
          </span>
        </div>
      ) : subtext ? (
        <p className="truncate text-[10px] font-normal text-[var(--ink-600)] tabular-nums">
          {subtext}
        </p>
      ) : hintText ? (
        <p className="text-[10px] font-normal text-[var(--ink-600)]">
          {hintText}
        </p>
      ) : (
        <div aria-hidden className="h-[15px]" />
      )}
    </>
  );

  // A finger cannot hover, so on a coarse pointer the detail chart peeks on
  // press-and-hold instead, as `/design/ipad`'s PeekTile does: a tap still
  // follows the link, a hold opens the chart and does not navigate, and a
  // press outside closes it (the Popover's own dismissal). The hover pair is
  // dropped there too — iOS fires `mouseenter` from a tap, which would pop
  // the chart 150ms into a navigation. With a mouse, hover is untouched.
  const hoverHandlers = !hasDetail
    ? {}
    : coarse
      ? press
      : { onMouseEnter: handleDetailEnter, onMouseLeave: handleDetailLeave };

  const tileEl = href ? (
    <MotionLink
      href={href}
      {...sharedMotion}
      className={`${baseClass} ${linkClass}`}
      {...hoverHandlers}
    >
      {content}
    </MotionLink>
  ) : (
    <motion.div
      {...sharedMotion}
      className={`${baseClass} ${linkClass}`}
      {...hoverHandlers}
    >
      {content}
    </motion.div>
  );

  if (!hasDetail) return tileEl;

  return (
    <Popover open={detailOpen} onOpenChange={setDetailOpen}>
      <PopoverAnchor asChild>{tileEl}</PopoverAnchor>
      <PopoverContent
        side="top"
        align="center"
        sideOffset={8}
        className="w-auto"
        onOpenAutoFocus={(e) => e.preventDefault()}
        // Keeps the chart open while a mouse crosses onto it. Not on a finger:
        // the compatibility `mouseleave` a later tap fires would close it on
        // an 80ms timer of its own.
        {...(coarse
          ? {}
          : {
              onMouseEnter: handleDetailEnter,
              onMouseLeave: handleDetailLeave,
            })}
      >
        <KpiDetailChart label={label} points={detail} format={format} />
      </PopoverContent>
    </Popover>
  );
}

export function KpiTileStrip({
  children,
  collapse = false,
  ariaLabel,
}: {
  children: ReactNode;
  /**
   * Names the region for a screen reader — "Season summary", "Program
   * summary". Without it the strip is a run of unlabelled tile groups with
   * nothing saying what they are a summary OF, which is most of the meaning
   * on a page whose first screen is this strip.
   */
  ariaLabel?: string;
  /**
   * Show fewer tiles rather than narrower ones as the strip loses width.
   *
   * A tile needs 184px to hold "BREAK POINTS SAVED", Home's longest label, on
   * one line inside its 20px padding. With this on, the fifth tile goes below
   * 920px of strip and the fourth below 736px — so every tile keeps the same
   * height at every width, which is the point: a label that wrapped made the
   * whole strip a row taller on a tablet and nowhere else.
   *
   * A container query, not a media query, because the sidebar takes either
   * 64px or 232px of the window: the same 1280px window holds five tiles with
   * the rail and four with the panel open. Hidden tiles stay mounted, so a
   * customised selection survives a resize; the strip only decides what fits.
   *
   * Off by default, and off for match detail — a strip of four whose labels
   * run to "First serve points won" would start dropping statistics from the
   * page a player opened to read them. There the label ellipsizes instead.
   *
   * The rule itself is `.adv-kpi-strip` in globals.css: it needs a container
   * query over `nth-child`, which is one composition Tailwind's variants drop
   * on the floor.
   */
  collapse?: boolean;
}) {
  return (
    <div
      role={ariaLabel ? "group" : undefined}
      aria-label={ariaLabel}
      // `cn`, not a template literal with a trailing space: the Prettier
      // Tailwind plugin trims class strings, and once ate the space that kept
      // `adv-kpi-strip` and `bg-white` apart (82e7bf6a) — the strip lost its
      // white card and never collapsed, with nothing looking broken in code.
      className={cn(
        "overflow-hidden rounded-[var(--radius-card)] border border-[#F3F3F3] bg-white shadow-card",
        collapse && "adv-kpi-strip",
      )}
    >
      <div className="flex flex-wrap sm:flex-nowrap">{children}</div>
    </div>
  );
}
