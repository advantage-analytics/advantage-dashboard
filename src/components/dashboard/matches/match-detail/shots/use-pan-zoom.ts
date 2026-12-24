"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  VIEWER_COURT,
  viewerFullCourtTransform,
  viewerInitialTransform,
  viewerPanLimits,
  type FrameCut,
} from "./court-geometry";
import {
  BUTTON_STEP,
  GLIDE_MS,
  ZOOM_MAX,
  centreOn,
  glideEase,
  glideFrame,
  panBy,
  stageCentreArtPoint,
  wheelDeltaPx,
  wheelZoomFactor,
  zoomAbout,
  type PanZoom,
  type Size,
} from "./pan-zoom";
import { prefersReducedMotion } from "@/components/dashboard/shared/use-reduced-motion";
import type { Cut } from "./viz-model";

/**
 * React around the pure reducer (`pan-zoom.ts`) for the fullscreen court
 * viewer: measures the stage, seeds the transform from
 * `viewerInitialTransform(cut, stage)`, and turns pointer drags, the wheel and
 * the slab's buttons into `panBy`/`zoomAbout` calls.
 *
 * Per the plan's Global Constraints this state is SESSION state — a
 * `useState` here, never the URL. Nothing in this hook touches
 * `viz-url.ts`.
 *
 * Gestures that start inside `[data-chrome]` (the translucent slabs, the
 * menus they open) are ignored, so dragging a slab or scrolling a menu never
 * moves the court underneath it.
 */

const ART: Size = VIEWER_COURT.artPx;

/**
 * A pointer has to travel this far (Manhattan distance, in stage px) before
 * the gesture counts as a drag. Below it the press is a CLICK — no pointer
 * capture, no `panning`, so a plain click on a mark no longer blinks its
 * readout off and back on. Above it the drag begins from the press's own
 * origin, so nothing is lost to the dead zone.
 */
const DRAG_DEAD_ZONE_PX = 4;

export interface PanZoomApi {
  /** The current transform — `translate(px, py) scale(z)` on the pan layer. */
  t: PanZoom;
  /** The stage's measured size; `{w:0,h:0}` before the first measurement. */
  stage: Size;
  /** True from the moment a press passes `DRAG_DEAD_ZONE_PX` until it ends —
   *  NOT from pointer-down, so a click is not a drag. */
  panning: boolean;
  /** At the end of the zoom range, where another step does nothing. */
  atMinZoom: boolean;
  atMaxZoom: boolean;
  zoomIn: () => void;
  zoomOut: () => void;
  /** Back to `viewerInitialTransform(cut, stage)` — the cut's 100% — the `0`
   *  key. */
  fit: () => void;
  /** Out to `viewerFullCourtTransform(stage)` — the "Full court" button. */
  fullCourt: () => void;
  /**
   * Glide so the art point `point` (`viewerArtPoint` px at z=1) sits at the
   * stage's centre: `GLIDE_MS`, ease-out `cubic-bezier(0.16, 1, 0.3, 1)`,
   * zooming in to `minZ` on the way when the court is further out than that
   * (the zoom is kept otherwise). Under `prefers-reduced-motion: reduce` it
   * jumps. Any other change to the transform — a drag, the wheel, a pinch, a
   * zoom button or key, a re-fit — cancels a glide in flight, so the two
   * never fight.
   */
  glideTo: (
    point: { x: number; y: number },
    minZ: number,
    /** A ceiling on the glide's zoom, above which the court is zoomed back
     *  out — for a target that must stay whole on the stage (an Approaches
     *  pair). Defaults to no ceiling. */
    maxZ?: number,
  ) => void;
  /** One arrow-key step, in stage pixels. */
  nudge: (dx: number, dy: number) => void;
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerMove: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerUp: (e: ReactPointerEvent<HTMLDivElement>) => void;
}

function isChrome(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest("[data-chrome]") !== null;
}

/**
 * `stageRef` is the CALLER's ref on the stage element, passed in rather than
 * created and returned here: a hook that returns a ref inside its result
 * object makes every later property read of that object a ref access during
 * render as far as the React Compiler rules are concerned, and the whole API
 * goes red. The caller already owns the element, so it owns the ref.
 */
export function usePanZoom(
  /** The frame the court opens on. */
  cut: FrameCut,
  /** Whose court it is. Two charts may share a frame; a switch between them
   *  still opens on it afresh. */
  chartCut: Cut,
  stageRef: React.RefObject<HTMLDivElement | null>,
  /** Fired once, when a press turns into a real drag — the court uses it to
   *  drop whichever mark was under the cursor, so the readout doesn't snap
   *  back to a mark that is no longer there when the drag ends. Must be
   *  referentially stable. */
  onDragStart?: () => void,
  /**
   * The band editor holds the court still. While `true` the transform is
   * frozen where it is — no pointer pan, no wheel zoom, and
   * `zoomIn`/`zoomOut`/`fit`/`nudge` are no-ops — so a divider drag can never
   * move the court out from under the handle, and the editor's px→ft
   * conversions stay valid for the whole edit. (A stage RESIZE still re-fits:
   * losing the court off-screen would be worse, and the handles are
   * positioned from the current zoom on every render, so they follow.)
   */
  locked = false,
  /** Where the court's marks are drawn (viewBox points), so panning reaches
   *  the furthest. Must be referentially stable. */
  marks?: readonly { x: number; y: number }[],
): PanZoomApi {
  const [stage, setStage] = useState<Size>({ w: 0, h: 0 });
  const [t, setT] = useState<PanZoom>({ z: 1, px: 0, py: 0 });
  const [panning, setPanning] = useState(false);
  const limits = useMemo(
    () => viewerPanLimits(cut, stage, marks),
    [cut, stage, marks],
  );

  /* ── Glide ─────────────────────────────────────────────────────────────── */

  // The transform as of the last commit, for a glide to start from: a glide
  // starts in an event handler, where reading state would be a stale closure.
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);
  const glideRef = useRef<number | null>(null);
  const cancelGlide = useCallback(() => {
    if (glideRef.current !== null) {
      cancelAnimationFrame(glideRef.current);
      glideRef.current = null;
    }
  }, []);
  useEffect(() => cancelGlide, [cancelGlide]);

  const dragRef = useRef<{
    id: number;
    /** Last position a delta was measured from. */
    x: number;
    y: number;
    /** Past the dead zone: this press is a drag. */
    active: boolean;
  } | null>(null);

  /* ── Measure the stage ─────────────────────────────────────────────────── */

  // A LAYOUT effect, so the stage is measured and the initial transform is
  // seeded before the browser paints. In a plain `useEffect` the viewer
  // painted one frame at z=1 pinned to the top-left and then jumped to the
  // centred fit — a visible sideways pop on every open, worse on the contact
  // cuts where the seed zoom is 1.6x. Safe here: this hook only ever runs in
  // a client-only component (`ssr: false`), so there is no server render to
  // warn about.
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    // The stage's own layout size, never its size on screen: a transform on
    // an ancestor would otherwise seed the 100% framing for a stage a
    // fraction of its size. The
    // fractional on-screen rect is kept whenever it agrees with the layout
    // size (no transform), as before.
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const transformed =
        Math.abs(rect.width - el.offsetWidth) > 1 ||
        Math.abs(rect.height - el.offsetHeight) > 1;
      const w = transformed ? el.offsetWidth : rect.width;
      const h = transformed ? el.offsetHeight : rect.height;
      setStage((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [stageRef]);

  /* ── Seed / re-fit ─────────────────────────────────────────────────────── */

  // Seed the cut's 100% framing (`viewerInitialTransform`) on the first
  // measure and whenever the frame or the chart's cut changes. A stage that only RESIZES (the
  // filter strip appearing over it, a window resize) re-fits only a court
  // still at its 100% framing or at Full court; a court the reader has zoomed or panned keeps
  // its zoom and the art point at the stage's centre, so a filter or chart
  // change never throws the reader's view away. A zero-sized stage (the
  // first render, before layout) would seed a degenerate transform, so it
  // waits.
  const seededRef = useRef<{
    cut: FrameCut;
    chartCut: Cut;
    stage: Size;
  } | null>(null);
  useLayoutEffect(() => {
    if (stage.w === 0 || stage.h === 0) return;
    const seeded = seededRef.current;
    seededRef.current = { cut, chartCut, stage };
    cancelGlide();
    if (seeded === null || seeded.cut !== cut || seeded.chartCut !== chartCut) {
      setT(viewerInitialTransform(cut, stage));
      return;
    }
    // A court still at one of its two framings — its 100% or Full court —
    // re-fits that framing to the new stage; any other view keeps its zoom
    // and the art point at the stage's centre.
    const t = tRef.current;
    const at = (a: PanZoom) =>
      Math.abs(t.z / a.z - 1) < 0.005 &&
      Math.abs(t.px - a.px) < 0.5 &&
      Math.abs(t.py - a.py) < 0.5;
    if (at(viewerInitialTransform(cut, seeded.stage))) {
      setT(viewerInitialTransform(cut, stage));
    } else if (at(viewerFullCourtTransform(seeded.stage))) {
      setT(viewerFullCourtTransform(stage));
    } else {
      // A stage that grew has a higher floor: never left further out than it.
      const z = Math.max(t.z, viewerPanLimits(cut, stage).minZ);
      setT(centreOn(stageCentreArtPoint(t, seeded.stage), z, ART, stage));
    }
  }, [cut, chartCut, stage, cancelGlide]);

  const fit = useCallback(() => {
    if (locked || stage.w === 0 || stage.h === 0) return;
    cancelGlide();
    setT(viewerInitialTransform(cut, stage));
  }, [cut, stage, locked, cancelGlide]);

  const fullCourt = useCallback(() => {
    if (locked || stage.w === 0 || stage.h === 0) return;
    cancelGlide();
    setT(viewerFullCourtTransform(stage));
  }, [stage, locked, cancelGlide]);

  const glideTo = useCallback(
    (point: { x: number; y: number }, minZ: number, maxZ = Infinity) => {
      if (locked || stage.w === 0 || stage.h === 0) return;
      cancelGlide();
      const from = tRef.current;
      const to = centreOn(
        point,
        Math.min(Math.max(from.z, minZ), maxZ),
        ART,
        stage,
      );
      if (prefersReducedMotion()) {
        setT(to);
        return;
      }
      const start = performance.now();
      const step = (now: number) => {
        const k = Math.min(1, Math.max(0, (now - start) / GLIDE_MS));
        setT(glideFrame(from, to, glideEase(k), ART, stage));
        glideRef.current = k < 1 ? requestAnimationFrame(step) : null;
      };
      glideRef.current = requestAnimationFrame(step);
    },
    [stage, locked, cancelGlide],
  );

  /* ── Zoom ──────────────────────────────────────────────────────────────── */

  // Buttons and the +/− keys zoom about the stage's centre; only the wheel
  // zooms about a cursor.
  const zoomByFactor = useCallback(
    (factor: number) => {
      if (locked || stage.w === 0 || stage.h === 0) return;
      cancelGlide();
      const centre = { x: stage.w / 2, y: stage.h / 2 };
      setT((prev) => zoomAbout(prev, factor, centre, limits, stage));
    },
    [limits, stage, locked, cancelGlide],
  );

  const zoomIn = useCallback(() => zoomByFactor(BUTTON_STEP), [zoomByFactor]);
  const zoomOut = useCallback(
    () => zoomByFactor(1 / BUTTON_STEP),
    [zoomByFactor],
  );

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    if (stage.w === 0 || stage.h === 0) return;
    const anchorOf = (clientX: number, clientY: number) => {
      const rect = el.getBoundingClientRect();
      return { x: clientX - rect.left, y: clientY - rect.top };
    };
    // The trackpad vocabulary of every canvas tool: two fingers DRAG the
    // court, a pinch ZOOMS it about the fingers. A trackpad pinch reaches the
    // page as a wheel event with `ctrlKey` set (Chrome, Firefox, Edge), so
    // that — and a deliberate ctrl/cmd + wheel — is the zoom; every other
    // wheel event is a two-finger scroll and pans 1:1. No easing on either:
    // this is direct manipulation, and the court must stay under the fingers.
    const onWheel = (e: WheelEvent) => {
      if (isChrome(e.target)) return;
      // Non-passive, so the page behind the portal never scrolls (or
      // browser-zooms) under the gesture — `{ passive: false }` on the
      // listener is what makes this legal, which is why it isn't React's
      // `onWheel`. Swallowed even while locked, for the same reason.
      e.preventDefault();
      if (locked) return;
      cancelGlide();
      if (e.ctrlKey || e.metaKey) {
        const factor = wheelZoomFactor(wheelDeltaPx(e.deltaY, e.deltaMode));
        const anchor = anchorOf(e.clientX, e.clientY);
        setT((prev) => zoomAbout(prev, factor, anchor, limits, stage));
        return;
      }
      const dx = wheelDeltaPx(e.deltaX, e.deltaMode);
      const dy = wheelDeltaPx(e.deltaY, e.deltaMode);
      // Shift + a vertical-only wheel is the mouse's horizontal scroll.
      const [panX, panY] = e.shiftKey && dx === 0 ? [dy, 0] : [dx, dy];
      setT((prev) => panBy(prev, -panX, -panY, limits, stage));
    };

    // Safari never sets `ctrlKey` for a trackpad pinch — it fires its own
    // `gesture*` events carrying a cumulative `scale`. Same zoom, fed the
    // ratio between successive events.
    type GestureEvent = Event & {
      scale: number;
      clientX: number;
      clientY: number;
    };
    let lastScale = 1;
    const onGestureStart = (e: Event) => {
      if (isChrome(e.target)) return;
      e.preventDefault();
      lastScale = 1;
    };
    const onGestureChange = (e: Event) => {
      if (isChrome(e.target)) return;
      e.preventDefault();
      if (locked) return;
      const g = e as GestureEvent;
      if (!(g.scale > 0)) return;
      cancelGlide();
      const factor = g.scale / lastScale;
      lastScale = g.scale;
      const anchor = anchorOf(g.clientX, g.clientY);
      setT((prev) => zoomAbout(prev, factor, anchor, limits, stage));
    };
    el.addEventListener("gesturestart", onGestureStart, { passive: false });
    el.addEventListener("gesturechange", onGestureChange, { passive: false });
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
    };
    // Re-attached whenever the stage resizes, so the handler always clamps
    // against the CURRENT stage — cheaper than a ref read during render,
    // which the React Compiler rules (rightly) reject.
  }, [limits, stage, stageRef, locked, cancelGlide]);

  /* ── Pan ───────────────────────────────────────────────────────────────── */

  const nudge = useCallback(
    (dx: number, dy: number) => {
      if (locked || stage.w === 0 || stage.h === 0) return;
      cancelGlide();
      setT((prev) => panBy(prev, dx, dy, limits, stage));
    },
    [limits, stage, locked, cancelGlide],
  );

  /**
   * Touch: every finger on the stage, by pointer id. One finger drags (the
   * mouse path below); two fingers pinch — the court zooms by the change in
   * their spread and travels with their midpoint, both in the same frame, so
   * the two art points under the fingers stay under them.
   */
  const touchesRef = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<{ dist: number; midX: number; midY: number } | null>(
    null,
  );

  const pinchState = () => {
    const [a, b] = [...touchesRef.current.values()];
    return {
      dist: Math.hypot(a.x - b.x, a.y - b.y),
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
    };
  };

  // The press is only RECORDED here. Capture and `panning` wait for the dead
  // zone, below — a press that never moves is a click on whatever is under it.
  const onPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (locked || e.button !== 0 || isChrome(e.target)) return;
      if (e.pointerType === "touch") {
        // A third (or later) contact never joins the gesture. Tracking it
        // anyway would let ITS pointerup take the "a pinch finger lifted"
        // branch below and end the pinch even though the two fingers doing
        // the actual pinching never lifted.
        if (touchesRef.current.size >= 2) return;
        touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (touchesRef.current.size === 2) {
          // The second finger turns the gesture into a pinch: the one-finger
          // drag stands down, and both fingers are captured so the pinch
          // survives a finger sliding off the stage.
          dragRef.current = null;
          for (const id of touchesRef.current.keys()) {
            e.currentTarget.setPointerCapture(id);
          }
          pinchRef.current = pinchState();
          cancelGlide();
          setPanning(true);
          onDragStart?.();
          return;
        }
      }
      dragRef.current = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        active: false,
      };
    },
    [locked, onDragStart, cancelGlide],
  );

  const onPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLDivElement>) => {
      if (locked) return;
      if (touchesRef.current.has(e.pointerId)) {
        touchesRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      }
      const pinch = pinchRef.current;
      if (pinch !== null && touchesRef.current.size === 2) {
        const next = pinchState();
        const rect = e.currentTarget.getBoundingClientRect();
        const anchor = { x: next.midX - rect.left, y: next.midY - rect.top };
        const factor = pinch.dist > 0 ? next.dist / pinch.dist : 1;
        const dx = next.midX - pinch.midX;
        const dy = next.midY - pinch.midY;
        pinchRef.current = next;
        setT((prev) =>
          panBy(
            zoomAbout(prev, factor, anchor, limits, stage),
            dx,
            dy,
            limits,
            stage,
          ),
        );
        return;
      }
      const drag = dragRef.current;
      if (drag === null || drag.id !== e.pointerId) return;
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (!drag.active) {
        if (Math.abs(dx) + Math.abs(dy) <= DRAG_DEAD_ZONE_PX) return;
        // Crossed the dead zone: NOW it is a drag. The pan below still starts
        // from the press's own origin, so the first few pixels aren't dropped.
        drag.active = true;
        cancelGlide();
        e.currentTarget.setPointerCapture(e.pointerId);
        setPanning(true);
        onDragStart?.();
      }
      drag.x = e.clientX;
      drag.y = e.clientY;
      setT((prev) => panBy(prev, dx, dy, limits, stage));
    },
    [limits, stage, onDragStart, locked, cancelGlide],
  );

  const onPointerUp = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (touchesRef.current.delete(e.pointerId) && pinchRef.current !== null) {
      // A finger lifted mid-pinch: the pinch ends, and the finger still down
      // does NOT inherit a drag — it would jump by the distance between the
      // two fingers. It can start a fresh drag with its next press.
      pinchRef.current = null;
      dragRef.current = null;
      if (touchesRef.current.size === 0) setPanning(false);
      return;
    }
    if (touchesRef.current.size === 0 && pinchRef.current === null) {
      // The last finger of an ended pinch.
      const drag = dragRef.current;
      if (drag === null) {
        setPanning(false);
        return;
      }
    }
    const drag = dragRef.current;
    if (drag === null || drag.id !== e.pointerId) return;
    dragRef.current = null;
    if (drag.active) setPanning(false);
  }, []);

  return {
    t,
    stage,
    panning,
    atMinZoom: t.z <= limits.minZ * 1.001,
    atMaxZoom: t.z >= ZOOM_MAX * 0.999,
    zoomIn,
    zoomOut,
    fit,
    fullCourt,
    glideTo,
    nudge,
    onPointerDown,
    onPointerMove,
    onPointerUp,
  };
}
