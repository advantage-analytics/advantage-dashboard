"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Minus, Plus } from "lucide-react";
import { LabelCourt } from "@/components/admin/labels/label-court";
import {
  COURT_HEIGHT,
  COURT_LENGTH,
  COURT_WIDTH,
  DOUBLES_HALF_WIDTH,
} from "@/components/admin/labels/court-geometry";
import {
  estimateLabel,
  isEstimate,
  type PlacedEnd,
} from "@/components/admin/labels/court-placement";
import { CleanCourtOverlay } from "@/components/dashboard/matches/match-detail/film/clean/clean-court-overlay";
import { hitterFarAt } from "@/components/dashboard/matches/match-detail/film/clean/clean-ends";
import { Checkbox } from "@/components/ui/checkbox";
import {
  liveShotsInOrder,
  type LabelPoint,
  type LabelShot,
} from "@/lib/services/labels/session";
import type { MatchShot } from "@/lib/data/match-points-server";
import { NAMES } from "./fixture";

export const STROKE: Record<string, string> = {
  first_serve: "First Serve",
  second_serve: "Second Serve",
  forehand: "Forehand",
  backhand: "Backhand",
  forehand_volley: "Forehand Volley",
  backhand_volley: "Backhand Volley",
  overhead: "Overhead",
};

export function filmShot(shot: LabelShot, number: number): MatchShot {
  return {
    id: shot.id,
    shotNumber: number,
    isPlayer1: shot.hitter === "p1",
    shotType: shot.stroke ? (STROKE[shot.stroke] ?? "Shot") : null,
    spinType: null,
    zone: null,
    result: shot.result
      ? shot.result[0].toUpperCase() + shot.result.slice(1)
      : null,
    videoTime: shot.videoTime,
    bounceVideoTime: null,
    contactX: shot.contactX,
    contactY: shot.contactY,
    landingX: shot.landingX,
    landingY: shot.landingY,
  };
}

/** Where the lines sit in the console's own whole-court drawing, percent. */
const SIDE = (50 * (COURT_WIDTH - 2 * DOUBLES_HALF_WIDTH)) / COURT_WIDTH;
const BACK = (50 * (COURT_HEIGHT - COURT_LENGTH)) / COURT_HEIGHT;
const BOX = { left: SIDE, right: 100 - SIDE, top: BACK, bottom: 100 - BACK };
const NONE: ReadonlyMap<string, MatchShot> = new Map();
const NO_STROKES: [] = [];
const MAX_ZOOM = 4;

/**
 * The console's court panel with Check match's court in it: the whole court
 * stays on screen, the half you click says hit or landing, marks drag, and
 * the net takes a click. The drawing is the console's; the zoom and the
 * estimate box stay.
 */
export function ProposedCourt({
  rows,
  point,
  shotId,
  placed,
  onPlace,
  onNet,
  onEstimate,
}: {
  rows: readonly LabelPoint[];
  point: LabelPoint | null;
  shotId: string | null;
  placed: PlacedEnd | null;
  onPlace: (
    shotId: string,
    end: "contact" | "landing",
    at: { x: number; y: number },
    dragged: boolean,
  ) => void;
  onNet: (shotId: string, x: number) => void;
  onEstimate: (end: PlacedEnd, estimate: boolean) => void;
}) {
  const live = point ? liveShotsInOrder(point, false) : [];
  const at = live.findIndex((s) => s.id === shotId);
  const shot = at === -1 ? null : live[at];
  const { scroller, zoom, zoomTo } = useCourtScroll();

  // The overlay does not say whether a mark was dragged or a place clicked,
  // and only a click goes on to the next shot.
  const press = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const watch = {
    onPointerDownCapture: (e: PointerEvent) => {
      press.current = { x: e.clientX, y: e.clientY };
      dragged.current = false;
    },
    onPointerUpCapture: (e: PointerEvent) => {
      const from = press.current;
      dragged.current =
        from !== null && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 3;
    },
  };

  const end =
    placed && live.some((s) => s.id === placed.shotId)
      ? { ...placed, placed: true }
      : shot
        ? { shotId: shot.id, target: "landing" as const, placed: false }
        : null;
  const endShot = end ? live.find((s) => s.id === end.shotId) : undefined;
  const hitter = shot?.hitter ? NAMES[shot.hitter] : "the hitter";

  return (
    <div
      data-court-panel=""
      className="flex min-h-0 flex-1 flex-col [--rail-amber:rgba(252,211,77,1)]"
    >
      <div className="flex h-[34px] min-w-0 shrink-0 flex-col gap-0.5">
        <span className="truncate text-[13px] leading-[16px] font-medium text-white">
          {shot
            ? `Shot ${at + 1} · ${STROKE[shot.stroke ?? ""] ?? "Shot"} · ${hitter}`
            : "Pick a shot"}
        </span>
        <span className="truncate text-[10px] leading-[13px] text-white/55">
          {shot
            ? `Click ${hitter}’s half for the hit, the other half for the landing, or the net`
            : "Click a shot in the list, or press ↓"}
        </span>
      </div>
      <div className="relative my-2 min-h-0 flex-1">
        <div
          ref={scroller}
          data-proposed-court=""
          className="absolute inset-0 [scrollbar-width:none] overflow-auto"
        >
          <div
            {...watch}
            className="relative mx-auto"
            style={{
              height: `${zoom * 100}%`,
              aspectRatio: `${COURT_WIDTH} / ${COURT_HEIGHT}`,
            }}
          >
            <div className="[container-type:size] pointer-events-none absolute inset-0 [&_[data-court-zoom]]:hidden">
              <LabelCourt strokes={NO_STROKES} view="whole" />
            </div>
            <CleanCourtOverlay
              shots={
                shot
                  ? [shot, live[at + 1]]
                      .filter((s) => s !== undefined)
                      .map((s, i) => filmShot(s, at + 1 + i))
                  : live.map((s, i) => filmShot(s, i + 1))
              }
              hitterFar={shot ? hitterFarAt(rows, shot.id) : null}
              originals={NONE}
              selectedId={shot?.id ?? null}
              youIsPlayer1
              youLow
              box={BOX}
              onPlace={(id, which, where) =>
                onPlace(id, which, where, dragged.current)
              }
              onNet={onNet}
            />
          </div>
        </div>
        <span
          role="group"
          aria-label="Court zoom"
          className="absolute top-0 right-0 flex items-center gap-0.5 rounded-[7px] bg-white/[0.08] p-0.5"
        >
          {(
            [
              ["Zoom out", Minus, 1 / 1.5, zoom <= 1],
              ["Zoom in", Plus, 1.5, zoom >= MAX_ZOOM],
            ] as const
          ).map(([label, Icon, by, off]) => (
            <button
              key={label}
              type="button"
              aria-label={label}
              disabled={off}
              onClick={() => zoomTo(zoom * by)}
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded-[6px] text-white/70 transition-colors duration-200 hover:bg-white/[0.12] hover:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:cursor-default disabled:opacity-40"
            >
              <Icon className="size-3.5" strokeWidth={1.6} aria-hidden />
            </button>
          ))}
        </span>
      </div>
      <div className="flex h-6 shrink-0 items-center justify-between gap-3 text-[11px] text-white/70">
        {end && endShot ? (
          <label className="flex min-w-0 cursor-pointer items-center gap-[7px]">
            <Checkbox
              checked={isEstimate(endShot.unclear, end.target)}
              onChange={(on) => onEstimate(end, on)}
            />
            <span className="truncate">
              {estimateLabel(end, live.indexOf(endShot) + 1)}
            </span>
          </label>
        ) : (
          <span />
        )}
        <span className="flex shrink-0 items-center gap-3 text-[10px] text-white/55">
          <span className="inline-flex items-center gap-[5px]">
            <span
              aria-hidden
              className="size-[7px] rounded-full border-[1.5px] border-current"
            />
            Hit
          </span>
          <span className="inline-flex items-center gap-[5px]">
            <span aria-hidden className="size-1.5 rounded-full bg-current" />
            Lands
          </span>
        </span>
      </div>
    </div>
  );
}

/**
 * Zoom by drawing the court bigger in a scroller: a pinch or ⌃ scroll zooms
 * about the pointer, a plain scroll pans, and the marks keep their size.
 */
function useCourtScroll() {
  const scroller = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const now = useRef(1);
  const keep = useRef<{ y: number; at: number } | null>(null);
  const zoomTo = (next: number, clientY?: number) => {
    const el = scroller.current;
    if (!el) return;
    const to = Math.min(
      MAX_ZOOM,
      Math.max(1, Math.abs(next - 1) < 0.02 ? 1 : next),
    );
    const rect = el.getBoundingClientRect();
    const y = clientY === undefined ? rect.height / 2 : clientY - rect.top;
    keep.current = { y, at: (el.scrollTop + y) / el.scrollHeight };
    now.current = to;
    setZoom(to);
  };
  const latest = useRef(zoomTo);
  useEffect(() => {
    latest.current = zoomTo;
    const el = scroller.current;
    if (!el || !keep.current) return;
    el.scrollTop = keep.current.at * el.scrollHeight - keep.current.y;
    keep.current = null;
  });
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const by = Math.max(-20, Math.min(20, e.deltaY));
      latest.current(now.current * Math.exp(-by / 60), e.clientY);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  return { scroller, zoom, zoomTo };
}
