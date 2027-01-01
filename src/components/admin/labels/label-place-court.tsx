"use client";

import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from "react";
import { Link2, ZoomIn } from "lucide-react";
import { CleanCourtOverlay } from "@/components/dashboard/matches/match-detail/film/clean/clean-court-overlay";
import {
  COURT_BODY,
  COURT_FRAME,
  COURT_HEAD,
  COURT_TITLE,
} from "./court-frame";
import { hitterFarAt } from "@/components/dashboard/matches/match-detail/film/clean/clean-ends";
import { Checkbox } from "@/components/ui/checkbox";
import type { MatchShot } from "@/lib/data/match-points-server";
import {
  isLetServe,
  isServeStroke,
  liveShotsInOrder,
  type LabelPoint,
  type LabelShot,
  type LabelStartScore,
} from "@/lib/services/labels/session";
import {
  landingLink,
  nextLiveStroke,
  withFilledLandings,
} from "@/lib/services/labels/volley-link";
import { labelShotValues } from "@/lib/services/labels/edit";
import { scoreServeSideAt } from "@/lib/services/labels/serve-contact-slip";
import { landingMiss } from "@/lib/services/labels/shot-derived";
import { cn } from "@/lib/utils";
import {
  COURT_DRAWN_RATIO,
  COURT_HEIGHT,
  COURT_LENGTH,
  COURT_WIDTH,
  DOUBLES_HALF_WIDTH,
  type CourtPoint,
} from "./court-geometry";
import {
  estimateEnd,
  estimateLabel,
  hitterHalfIn,
  isEstimate,
  type PlacedEnd,
  type PlacementState,
  type PlacementTarget,
} from "./court-placement";
import {
  HALF_ZOOM,
  courtZoomed,
  isSecondPress,
  openingSide,
  setCourtZoomed,
  sideAfter,
  subscribeCourtZoom,
  type CourtPress,
  type SideClue,
} from "./court-zoom";
import { AcceptKeyChip } from "./label-black-parts";
import { LabelCourt, MAX_ZOOM } from "./label-court";
import { RESULT_LABEL, STROKE_LABEL, type SideNames } from "./label-format";
import { RAIL_TONE_CLASS } from "./label-rail-tone";

/** A labelled stroke as the shared court overlay reads it. */
function courtShot(shot: LabelShot, number: number): MatchShot {
  return {
    id: shot.id,
    shotNumber: number,
    isPlayer1: shot.hitter === "p1",
    shotType: shot.stroke ? STROKE_LABEL[shot.stroke] : null,
    spinType: null,
    zone: null,
    result: shot.result ? RESULT_LABEL[shot.result] : null,
    videoTime: shot.videoTime,
    bounceVideoTime: null,
    contactX: shot.contactX,
    contactY: shot.contactY,
    landingX: shot.landingX,
    landingY: shot.landingY,
  };
}

/** Where the lines sit in the console's whole-court drawing, percent. */
const SIDE = (50 * (COURT_WIDTH - 2 * DOUBLES_HALF_WIDTH)) / COURT_WIDTH;
const BACK = (50 * (COURT_HEIGHT - COURT_LENGTH)) / COURT_HEIGHT;
const BOX = { left: SIDE, right: 100 - SIDE, top: BACK, bottom: 100 - BACK };
const NONE: ReadonlyMap<string, MatchShot> = new Map();
const NO_STROKES: [] = [];
const HALVES: [PlacementTarget, string][] = [
  ["contact", "Hit side"],
  ["landing", "Landing side"],
];
/** A quiet button in the court's row of words, and the same one pressed. */
const ROW_BUTTON =
  "cursor-pointer items-center text-[11px] whitespace-nowrap transition-colors duration-200 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none";
const ROW_ON = "bg-white/[0.16] text-white";
const ROW_OFF = "text-white/70 hover:bg-white/[0.08] hover:text-white";

/** The row's two toggles with an icon, Link and Zoom, pressed or not. */
const rowToggle = (on: boolean) =>
  cn(
    "inline-flex h-6 shrink-0 gap-[5px] rounded-[6px] px-2",
    ROW_BUTTON,
    on ? ROW_ON : ROW_OFF,
  );
const rowIcon = (on: boolean) =>
  cn("size-[13px] text-white", !on && "opacity-70");

/**
 * The court panel while a stroke is selected and the console may write: Check
 * match's court (`CleanCourtOverlay`) over the console's drawing. The whole
 * court stays on screen; the half a click is on says hit or landing, a click on
 * a mark replaces it like any other, and the net takes a click. Over a spot
 * outside a serve's box the pointer says by how much (`landingMiss`), the
 * other box included: which one is the serve's is read off its hit, or off the
 * score until that is placed. Only the
 * selected stroke is drawn, as in Check match. With nothing selected the
 * console draws `LabelCourtPanel` instead, whose marks follow the film.
 *
 * One row of words above it: which stroke, then only what applies to it. The
 * pointer says hit or landing, so nothing else explains the court.
 *
 * Zoom (court-zoom.ts) shows one half bigger: the hitter's for the hit, then
 * the other for the landing. Hit side and Landing side turn it by hand, and so
 * does Z, which turns Zoom on first; ⇧Z turns it off. Only with a stroke
 * selected.
 */
export function LabelPlaceCourt({
  points,
  point,
  names,
  placement,
  startScore = null,
  adScoring = true,
  ghosts = true,
  placedEnd = null,
  notice = null,
  landingOnly = false,
  hovered = false,
  zoomKeyRef,
  onLandingLink,
  onEstimate,
  onPlace,
  onNet,
}: {
  /** Every row: where each player stands is read off the game so far. */
  points: readonly LabelPoint[];
  point: LabelPoint;
  names: SideNames;
  placement: PlacementState;
  startScore?: LabelStartScore | null;
  adScoring?: boolean;
  /** Whether the site's removed strokes are drawn as ghosts, unnumbered. */
  ghosts?: boolean;
  /** The end the last click placed, which the estimate box speaks for. */
  placedEnd?: PlacedEnd | null;
  /** "Landing placed · next: shot 4 contact", for a screen reader. */
  notice?: string | null;
  /** The next landing moves alone, not the volley hit from it. */
  landingOnly?: boolean;
  /**
   * No stroke is selected: the pointer is on the court while the film plays.
   * It stays whole then, or it would resize and turn under the pointer.
   */
  hovered?: boolean;
  /** Filled with what Z (`off` for ⇧Z) does here; true once it did. */
  zoomKeyRef?: RefObject<(off: boolean) => boolean>;
  onLandingLink?: () => void;
  onEstimate?: (estimate: boolean) => void;
  onPlace: (end: PlacementTarget, at: CourtPoint) => void;
  onNet: (x: number) => void;
}) {
  const live = useMemo(() => {
    const byId = new Map(
      withFilledLandings(point, ghosts).map((shot) => [shot.id, shot]),
    );
    return liveShotsInOrder(point, ghosts).map((s) => byId.get(s.id) ?? s);
  }, [point, ghosts]);
  const at = live.findIndex((s) => s.id === placement.shotId);
  const shot = at === -1 ? null : live[at];
  const shotId = shot?.id ?? null;
  const far = useMemo(
    () => (shotId ? hitterFarAt(points, shotId, startScore) : null),
    [points, shotId, startScore],
  );
  // Where the score stands the server, for a serve whose hit is not placed.
  const stands = useMemo(() => {
    if (shot?.contactX != null || far === null) return null;
    const side = scoreServeSideAt(points, point.id, adScoring, startScore);
    if (!side) return null;
    // Deuce is right of the mark, which is −x from the far end.
    return {
      contact_x: (side === "deuce") === far ? -1 : 1,
      contact_y: far ? COURT_LENGTH : 0,
    };
  }, [points, point.id, shot?.contactX, far, adScoring, startScore]);
  const zoomOn = useSyncExternalStore(
    subscribeCourtZoom,
    courtZoomed,
    () => false,
  );
  const zoomed = zoomOn && !hovered;
  const [side, setSide] = useCourtSide(shotId, {
    target: placement.target,
    contactX: shot?.contactX ?? null,
    landingX: shot?.landingX ?? null,
  });
  useEffect(() => {
    if (!zoomKeyRef || hovered) return;
    zoomKeyRef.current = (off) => {
      if (off) setCourtZoomed(false);
      else if (!zoomOn) setCourtZoomed(true);
      else setSide(side === "contact" ? "landing" : "contact");
      return true;
    };
    return () => {
      zoomKeyRef.current = () => false;
    };
  });
  const hitterTop = far ?? hitterHalfIn(placement) === "far";
  const { scroller, zoom } = useCourtScroll(
    zoomed
      ? {
          key: `${shotId}:${side}`,
          top: side === "contact" ? hitterTop : !hitterTop,
        }
      : null,
  );

  const pressed = useRef<CourtPress | null>(null);

  const end = onEstimate
    ? estimateEnd(
        placement,
        placedEnd,
        live.map((s) => s.id),
      )
    : null;
  const endAt = end ? live.findIndex((s) => s.id === end.shotId) : -1;
  const estimated =
    end !== null && endAt !== -1 && isEstimate(live[endAt].unclear, end.target);
  // Only about something: an end just placed, or one already an estimate.
  const estimateShown =
    end !== null && endAt !== -1 && (end.placed || estimated);

  const stored = point.shots.find((s) => s.id === shotId);
  const following = shotId ? nextLiveStroke(point, shotId, ghosts) : null;
  const link = stored ? landingLink(stored, following) : null;
  const linkOn = link !== null && link !== "apart" && !landingOnly;
  const nextNumber = at + 2;

  return (
    <div data-court-panel="" className={cn(COURT_FRAME, RAIL_TONE_CLASS.dark)}>
      <div className={COURT_HEAD}>
        <span data-court-title="" className={cn(COURT_TITLE, "mr-auto")}>
          {[
            `Shot ${at + 1}`,
            shot?.stroke ? STROKE_LABEL[shot.stroke] : null,
            shot?.hitter ? names[shot.hitter] : null,
            shot && isLetServe(shot) ? "let" : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <span data-court-subtitle="" aria-live="polite" className="sr-only">
          {notice ?? (landingOnly ? "Next click moves the landing only" : null)}
        </span>
        {/* Only where the row has nothing else to say. */}
        {zoomed || estimateShown || link !== null ? null : (
          <span
            data-court-shift-hint=""
            className="flex shrink-0 items-center text-[11px] leading-4 whitespace-nowrap text-white/50"
          >
            Hold to switch hit and landing
            <AcceptKeyChip letter="⇧" />
          </span>
        )}
        {estimateShown && onEstimate ? (
          <label
            data-court-estimate-box=""
            data-court-estimate-placed={end.placed ? "" : undefined}
            className="flex shrink-0 cursor-pointer items-center gap-[7px] text-[11px] leading-4 whitespace-nowrap text-white/75"
          >
            <Checkbox checked={estimated} onChange={onEstimate} />
            {estimateLabel(end, endAt === at ? null : endAt + 1)}
          </label>
        ) : null}
        {link !== null && onLandingLink ? (
          <button
            type="button"
            aria-pressed={linkOn}
            data-court-link=""
            onClick={onLandingLink}
            className={rowToggle(linkOn)}
          >
            <Link2
              className={rowIcon(linkOn)}
              strokeWidth={1.6}
              aria-hidden="true"
            />
            {`${linkOn ? "Linked" : "Link"} to shot ${nextNumber}`}
          </button>
        ) : null}
        {/* Its key, while the row has the room. */}
        {zoomed && !estimateShown && link === null ? (
          <span data-court-zoom-key="" className="flex shrink-0">
            <AcceptKeyChip letter="Z" />
          </span>
        ) : null}
        {zoomed ? (
          <span
            role="group"
            aria-label="Half of the court shown"
            data-court-sides=""
            className="inline-flex h-6 shrink-0 items-center rounded-[6px] bg-white/[0.06] p-[2px]"
          >
            {HALVES.map(([end, label]) => (
              <button
                key={end}
                type="button"
                aria-pressed={side === end}
                data-court-side={end}
                onClick={() => setSide(end)}
                className={cn(
                  "inline-flex h-5 rounded-[4px] px-2",
                  ROW_BUTTON,
                  side === end ? ROW_ON : ROW_OFF,
                )}
              >
                {label}
              </button>
            ))}
          </span>
        ) : null}
        {hovered ? null : (
          <button
            type="button"
            aria-pressed={zoomed}
            data-court-zoom=""
            onClick={() => setCourtZoomed(!zoomed)}
            className={rowToggle(zoomed)}
          >
            <ZoomIn
              className={rowIcon(zoomed)}
              strokeWidth={1.6}
              aria-hidden="true"
            />
            Zoom
          </button>
        )}
      </div>
      <div className={cn("relative", COURT_BODY)}>
        <div
          ref={scroller}
          data-place-court=""
          onPointerDownCapture={(e) => {
            const press = { time: e.timeStamp, x: e.clientX, y: e.clientY };
            if (zoomed && isSecondPress(pressed.current, press)) {
              e.stopPropagation();
            }
            pressed.current = press;
          }}
          className="[container-type:size] absolute inset-0 flex [scrollbar-width:none] overflow-auto"
        >
          <div
            className="relative m-auto shrink-0"
            style={{
              // As tall as the panel, unless its width runs out first.
              width: `calc(min(100cqw, 100cqh * ${COURT_DRAWN_RATIO.toFixed(4)}) * ${zoom})`,
              aspectRatio: COURT_DRAWN_RATIO.toFixed(4),
            }}
          >
            <div className="[container-type:size] pointer-events-none absolute inset-0">
              <LabelCourt strokes={NO_STROKES} view="whole" />
            </div>
            <CleanCourtOverlay
              shots={shot ? [courtShot(shot, at + 1)] : []}
              hitterFar={far}
              // Where nothing says which half is the hitter's, a zoomed click
              // places the end the pressed side names.
              target={zoomed ? side : placement.target}
              originals={NONE}
              selectedId={shotId}
              youIsPlayer1
              youLow
              box={BOX}
              replaces
              missOf={
                shot && isServeStroke(shot.stroke)
                  ? (at) =>
                      landingMiss({
                        ...labelShotValues(shot),
                        ...stands,
                        landing_x: at.x,
                        landing_y: at.y,
                      })
                  : undefined
              }
              onPlace={(_id, which, where) => onPlace(which, where)}
              onNet={(_id, x) => onNet(x)}
            />
          </div>
        </div>
      </div>
    </div>
  );
}

/** The half Zoom shows for this stroke, and the labeller's own pick of it. */
function useCourtSide(shotId: string | null, clue: SideClue) {
  const [state, setState] = useState(() => ({
    shotId,
    clue,
    side: openingSide(clue),
  }));
  const { target, contactX, landingX } = state.clue;
  let side = state.side;
  if (
    state.shotId !== shotId ||
    target !== clue.target ||
    contactX !== clue.contactX ||
    landingX !== clue.landingX
  ) {
    side =
      state.shotId === shotId ? sideAfter(state.clue, clue) : openingSide(clue);
    setState({ shotId, clue, side });
  }
  const setSide = (next: PlacementTarget) =>
    setState({ shotId, clue, side: next });
  return [side, setSide] as const;
}

/**
 * Zoom by drawing the court bigger in a scroller: a pinch or ⌃ scroll zooms
 * about the pointer, a plain scroll pans, and the marks keep their size. With
 * a `half`, the court starts at `HALF_ZOOM` on that half, and goes back there
 * whenever its `key` changes; the pinch then zooms in from it.
 */
function useCourtScroll(half: { key: string; top: boolean } | null) {
  const base = half ? HALF_ZOOM : 1;
  const view = half ? `${half.key}:${half.top}` : null;
  const scroller = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(base);
  const [shown, setShown] = useState(view);
  if (shown !== view) {
    setShown(view);
    setZoom(base);
  }
  const now = useRef(base);
  const keep = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const zoomTo = (next: number, client?: { x: number; y: number }) => {
    const el = scroller.current;
    if (!el) return;
    const to = Math.min(
      MAX_ZOOM,
      Math.max(base, Math.abs(next - base) < 0.02 * base ? base : next),
    );
    const rect = el.getBoundingClientRect();
    const x = client ? client.x - rect.left : rect.width / 2;
    const y = client ? client.y - rect.top : rect.height / 2;
    // The spot under the pointer, as a share of the drawing, not of the
    // scroller: until the drawing fills it there is ground on both sides.
    const drawn = el.firstElementChild!.getBoundingClientRect();
    keep.current = {
      x,
      y,
      left: (rect.left + x - drawn.left) / drawn.width,
      top: (rect.top + y - drawn.top) / drawn.height,
    };
    now.current = to;
    setZoom(to);
  };
  // Before paint, so the court never shows the other half first; and again
  // when the panel is resized, unless the labeller has zoomed further in.
  const top = half?.top ?? null;
  useLayoutEffect(() => {
    const el = scroller.current;
    now.current = base;
    if (!el || view === null || top === null) return;
    const show = () => {
      if (now.current !== base) return;
      el.scrollTop = top ? 0 : el.scrollHeight;
      el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
    };
    show();
    const resized = new ResizeObserver(show);
    resized.observe(el);
    return () => resized.disconnect();
  }, [view, top, base]);
  const latest = useRef(zoomTo);
  useEffect(() => {
    latest.current = zoomTo;
    const el = scroller.current;
    if (!el || !keep.current) return;
    const { x, y, left, top } = keep.current;
    const rect = el.getBoundingClientRect();
    const drawn = el.firstElementChild!.getBoundingClientRect();
    el.scrollLeft += drawn.left + left * drawn.width - (rect.left + x);
    el.scrollTop += drawn.top + top * drawn.height - (rect.top + y);
    keep.current = null;
  });
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      const by = Math.max(-20, Math.min(20, e.deltaY));
      latest.current(now.current * Math.exp(-by / 60), {
        x: e.clientX,
        y: e.clientY,
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);
  return { scroller, zoom };
}
