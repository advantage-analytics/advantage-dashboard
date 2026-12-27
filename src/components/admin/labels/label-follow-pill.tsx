"use client";

import { ChevronDown, ChevronUp } from "lucide-react";

import { cn } from "@/lib/utils";
import type { FollowAffordance } from "@/components/dashboard/matches/match-detail/film/film-timeline";
import type { RailTone } from "./label-rail-tone";

/**
 * The pill's shadow and ink on each ground. Dark: the room's inset hairline.
 * Light: the floating shadow, and its words read `--rail-on-accent`
 * (label-rail-tone.ts).
 */
const TONE: Record<RailTone, { shadow: string; ink: string }> = {
  dark: {
    shadow: "shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)]",
    ink: "text-white",
  },
  light: {
    shadow: "shadow-[var(--shadow-floating)]",
    ink: "text-[var(--rail-on-accent)]",
  },
};

/**
 * The film room's return pill (point-list.tsx `FollowPill`): the way back to
 * following once the labeller has held the rail. Pinned to the edge of
 * the rail's scroller the playing point is past, over its rows. The caller renders it only while there is
 * an affordance to show.
 */
export function LabelFollowPill({
  affordance,
  onFollow,
  side = null,
  tone = "dark",
}: {
  affordance: FollowAffordance;
  onFollow: () => void;
  /** The way to the playing point, up the list or down it; null with no row. */
  side?: "top" | "bottom" | null;
  tone?: RailTone;
}) {
  const at = TONE[tone];
  const edge = side ?? "top";
  const Chevron = side === "bottom" ? ChevronDown : ChevronUp;
  return (
    <button
      // A new edge is a new pill: it comes in there rather than jumping.
      key={edge}
      type="button"
      data-label-follow-pill={edge}
      aria-label={affordance.ariaLabel}
      onClick={onFollow}
      className={cn(
        "absolute left-1/2 z-10 inline-flex h-7 -translate-x-1/2 cursor-pointer items-center gap-[7px] rounded-[var(--radius-button)] bg-[rgba(13,13,13,0.72)] px-2.5 text-[11px] font-medium whitespace-nowrap",
        at.ink,
        at.shadow,
        "transition-[background-color,transform] duration-200 ease-[var(--ease-primary)] hover:bg-[rgba(13,13,13,0.9)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none active:scale-[0.97]",
        // It comes in from its own edge (the keyframe reads the sign).
        "film-follow-pill-in",
        edge === "top"
          ? "top-3 [--film-pill-rise:-4px]"
          : "bottom-3 [--film-pill-rise:4px]",
      )}
    >
      {affordance.label}
      {side ? (
        <Chevron
          className="size-3 shrink-0"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      ) : null}
    </button>
  );
}
