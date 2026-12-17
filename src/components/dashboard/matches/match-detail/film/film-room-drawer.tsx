"use client";

import { useEffect, useState } from "react";

import type { MatchPoint } from "@/lib/data/match-points-server";
import { cn } from "@/lib/utils";

import type { FilmListFilters } from "./film-list-filters";
import type { ShotStop } from "./film-shots";
import type { PointFocus } from "./film-timeline";
import { PointList } from "./point-list";

/**
 * The fullscreen room's points drawer (H2 frame R3).
 *
 * It is the 320px sheet and nothing more: the surface, its left hairline and
 * shadow, and the slide. What it holds is `PointList` on `tone="dark"` — the
 * same list the report column draws, the same rows, the same menu, the same
 * three zero states — so the room has no second list to keep in step. The
 * phase-1 duplicate that used to live here (a dark copy with its own tabs and
 * its own Shots list) is gone; the playing point unfolds its shots inside the
 * list instead, and Advanced opens in this column through the list's own
 * branch rather than as a modal over the film (R4).
 *
 * Advanced's open flag is held here, not by the room: it is the drawer's own
 * view state, and keeping it here means the room re-rendering four times a
 * second while the film plays never touches it. The filters themselves are
 * the film tab's (`filmFilters`), the same object the report column's list
 * gets, so a pick in either list is the cut both walk.
 */
export interface FilmRoomDrawerProps {
  /** `open` slides in; `closing` slides out, then `onExited` unmounts it.
   *  Flipping `closing` back to `open` turns the slide around mid-flight. */
  state: "open" | "closing";
  onExited: () => void;
  /** The 26px header glyph the drawer alone has: collapses the sheet. */
  onCollapse: () => void;
  /** Every point on the match — the filter universe and the count's denominator. */
  allPoints: MatchPoint[];
  /** The applied cut: the same array the shell's list gets. */
  visiblePoints: MatchPoint[];
  /** The list's filter layers — the same object the report column gets. */
  filmFilters: FilmListFilters;
  activePointId: string | null;
  /** Film-clock window of the playing point; the progress rule reads `--film-t`. */
  activeStart: number;
  activeEnd: number;
  onSelect: (point: MatchPoint) => void;
  /** Absent on a read-only report; the list then draws no bookmark buttons. */
  onToggleSaved?: (pointId: string) => void;
  /** Every timed shot on the film clock; only the playing point's unfold. */
  shotStops: ShotStop[];
  activeShotId: string | null;
  onSelectShot: (stop: ShotStop) => void;
  /** Follow-or-hold, the room's pass-through from `FilmRoom` to the list. */
  pointFocus: PointFocus;
  displayedPointId: string | null;
  onHoldPoint: (pointId: string | null) => void;
  onFollow: () => void;
  /** The playing point and its place in the cut: the pill's inputs. */
  nowPlaying: { id: string; index: number | null } | null;
  /**
   * The phone room's sheet: `width` px on screen, its list drawn at `scale`
   * (CSS `zoom`, so rows and their tap areas shrink together and stay at
   * least 44px). Absent, the 320px sheet at full size.
   */
  compact?: { width: number; scale: number };
  /**
   * Clean match (prototype): the sheet's width, what it holds instead of the
   * point list, and the bar under either. A width change while the sheet is
   * open is a 250ms move of its left edge. Absent, it is the 320px points
   * drawer it always was.
   */
  width?: number;
  content?: React.ReactNode;
  footer?: React.ReactNode;
}

export function FilmRoomDrawer({
  state,
  onExited,
  onCollapse,
  allPoints,
  visiblePoints,
  filmFilters,
  activePointId,
  activeStart,
  activeEnd,
  onSelect,
  onToggleSaved,
  shotStops,
  activeShotId,
  onSelectShot,
  pointFocus,
  displayedPointId,
  onHoldPoint,
  onFollow,
  nowPlaying,
  compact,
  width = 320,
  content,
  footer,
}: FilmRoomDrawerProps) {
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // The drawer mounts off-canvas and slides in on the next frame. A CSS
  // transition (not a keyframe) carries both directions, so a close caught
  // mid-open, or a reopen caught mid-close, turns around from wherever the
  // sheet is instead of snapping to an end and starting over.
  const [arrived, setArrived] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setArrived(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const shown = arrived && state === "open";

  return (
    <aside
      aria-label="Points"
      // The room's enter/exit fade catches every `data-film-chrome` node, so
      // the sheet leaves with the rest of the chrome rather than after it.
      data-film-chrome=""
      data-state={shown ? "open" : "closed"}
      // A pressed row or shot takes no focus, and clears what held it. The
      // room's arrows walk the film without moving focus, so a row kept from
      // its click would still answer Enter, and send the film back to it, long
      // after the film moved on; a transport button left focused would answer
      // it too. The room's keys are on `window`, and its Tab ring re-enters
      // from `body`. Tabbing to a row still focuses it, with its ring on show.
      onMouseDown={(e) => {
        if (
          e.target instanceof Element &&
          e.target.closest("[data-point-id], [data-shot-id]")
        ) {
          e.preventDefault();
          if (document.activeElement instanceof HTMLElement) {
            document.activeElement.blur();
          }
        }
      }}
      // The fast path back to `closed`: the room also runs a timer, because a
      // page that stops painting never delivers this event.
      onTransitionEnd={(e) => {
        if (e.target === e.currentTarget && state === "closing") onExited();
      }}
      // `zoom` scales the layout box too, so the width is given pre-zoom.
      style={
        compact
          ? { width: compact.width / compact.scale, zoom: compact.scale }
          : { width }
      }
      className={cn(
        "focus-on-dark absolute inset-y-0 right-0 flex max-w-full flex-col bg-[rgba(13,13,13,0.88)] shadow-[inset_1px_0_0_rgba(255,255,255,0.1),-24px_0_48px_-12px_rgba(0,0,0,0.45)]",
        // The room is edge to edge (`viewportFit: "cover"`): the list clears
        // the status bar and the home indicator. Every inset is 0 on a desktop.
        "pt-[env(safe-area-inset-top)] pr-[env(safe-area-inset-right)] pb-[env(safe-area-inset-bottom)]",
        // A solid sheet travelling in from the edge: no fade, so it reads as
        // one surface arriving over the film rather than dissolving onto it.
        // In on the room's expo curve; out quicker, accelerating off-screen.
        // Reduced motion keeps the state change as a short fade, no travel.
        "transition-[translate] motion-reduce:transition-opacity motion-reduce:duration-[var(--duration-hover)]",
        // The cleaning list is wider: the left edge slides over the film on
        // its own 250ms, beside whatever the translate is doing.
        "motion-safe:[transition-property:translate,width]",
        // Cleaning is reading and editing: the film must not show through it.
        content && "bg-[rgba(13,13,13,0.96)]",
        shown
          ? "translate-x-0 duration-[420ms] ease-[var(--ease-out-expo)] motion-safe:[transition-duration:420ms,250ms] motion-reduce:opacity-100"
          : "translate-x-full duration-[260ms] ease-[cubic-bezier(0.32,0,0.67,0)] motion-reduce:translate-x-0 motion-reduce:opacity-0",
      )}
    >
      {content ?? (
        <div className="flex min-h-0 flex-1 flex-col">
          <PointList
            allPoints={allPoints}
            visiblePoints={visiblePoints}
            filmFilters={filmFilters}
            advancedOpen={advancedOpen}
            onAdvancedOpenChange={setAdvancedOpen}
            activePointId={activePointId}
            activeStart={activeStart}
            activeEnd={activeEnd}
            onSelect={onSelect}
            onToggleSaved={onToggleSaved}
            tone="dark"
            spaceIsPlayPause
            onCollapse={onCollapse}
            shotStops={shotStops}
            activeShotId={activeShotId}
            onSelectShot={onSelectShot}
            pointFocus={pointFocus}
            displayedPointId={displayedPointId}
            onHoldPoint={onHoldPoint}
            onFollow={onFollow}
            nowPlaying={nowPlaying}
          />
        </div>
      )}
      {footer}
    </aside>
  );
}
