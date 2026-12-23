"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { FILM_CARD, type CourtFrame } from "./film-court";
import { ROOM_EASE_ENTER, reducedMotionNow } from "./film-motion";

/**
 * The court card going between its two drawings: the room's compact one, and
 * Check match's with the run-off (`ROOM_COURT`, `CLEAN_COURT`).
 *
 * Both are drawn at one scale, so nothing about the court itself changes: its
 * lines keep their size, and the card opens around them to show the ground
 * behind the baselines, then closes back in. The card takes its new size at
 * once (the room places it by that, `use-corner-drag.ts`) and what is seen is
 * played on top: the plate behind it by its own size, the court, the header's
 * end and the legend each carried from where they stood. On the corner glide's
 * own curve and length (`SETTLE_CLASS`), so a card parked in a bottom or right
 * corner holds the edge it is parked against.
 */
const COURT_MORPH: KeyframeAnimationOptions = {
  duration: 360,
  easing: ROOM_EASE_ENTER,
};
/** How long the last drawing's guides take to go. */
const GUIDES_OUT_MS = 160;

/** Where the court sits in the card: past its padding, and under the header. */
const COURT_LEFT = FILM_CARD.pad;
const COURT_TOP = FILM_CARD.pad + FILM_CARD.header + FILM_CARD.gap;

/** A card as it is on screen, px: its size, and its court's top left line. */
interface CardView {
  width: number;
  height: number;
  corner: { x: number; y: number };
  scale: number;
}

const cornerIn = (frame: CourtFrame) => ({
  x: (frame.box.left / 100) * frame.width,
  y: (frame.box.top / 100) * frame.height,
});

/** A card at rest. */
export function courtView(frame: CourtFrame, scale: number): CardView {
  const corner = cornerIn(frame);
  return {
    width: (frame.width + FILM_CARD.around.width) * scale,
    height: (frame.height + FILM_CARD.around.height) * scale,
    corner: {
      x: (COURT_LEFT + corner.x) * scale,
      y: (COURT_TOP + corner.y) * scale,
    },
    scale,
  };
}

/**
 * The card part of the way from one view to another. Every part of the move
 * runs straight from its start to its end, so this is what is on screen.
 */
export function courtMidway(
  from: CardView,
  to: CardView,
  progress: number,
): CardView {
  const mix = (a: number, b: number) => a + (b - a) * progress;
  return {
    width: mix(from.width, to.width),
    height: mix(from.height, to.height),
    corner: {
      x: mix(from.corner.x, to.corner.x),
      y: mix(from.corner.y, to.corner.y),
    },
    scale: mix(from.scale, to.scale),
  };
}

/**
 * Where each part of a card drawn as `frame` at `scale` starts, to look as
 * `from` did: in the card's own px, before its scale.
 */
export function courtMorph(from: CardView, frame: CourtFrame, scale: number) {
  const to = courtView(frame, scale);
  const corner = cornerIn(frame);
  const zoom = from.scale / scale;
  return {
    plate: { width: from.width / scale, height: from.height / scale },
    court: {
      x: from.corner.x / scale - COURT_LEFT - corner.x * zoom,
      y: from.corner.y / scale - COURT_TOP - corner.y * zoom,
      zoom,
    },
    /** The header's end and the foot's note, across; the foot, down. */
    end: (from.width - to.width) / scale,
    foot: (from.height - to.height) / scale,
  };
}

/** The refs of the parts that move, and the guides on their way out. */
export function useCourtMorph(frame: CourtFrame, scale = 1) {
  const plateRef = useRef<HTMLSpanElement>(null);
  const courtRef = useRef<HTMLDivElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const footRef = useRef<HTMLDivElement>(null);
  const noteRef = useRef<HTMLSpanElement>(null);
  const last = useRef<{ frame: CourtFrame; view: CardView } | null>(null);

  const [guides, setGuides] = useState<{
    frame: CourtFrame;
    leaving: readonly number[];
  }>({ frame, leaving: [] });
  if (guides.frame !== frame) {
    setGuides({
      frame,
      leaving: guides.frame.guides.filter((m) => !frame.guides.includes(m)),
    });
  }
  useEffect(() => {
    if (guides.leaving.length === 0) return;
    const gone = window.setTimeout(
      () => setGuides((g) => ({ ...g, leaving: [] })),
      GUIDES_OUT_MS,
    );
    return () => window.clearTimeout(gone);
  }, [guides.leaving]);

  useLayoutEffect(() => {
    const was = last.current;
    last.current = { frame, view: courtView(frame, scale) };
    const plate = plateRef.current;
    const court = courtRef.current;
    // A window resized scales the card too, and that is no change of drawing.
    if (!was || was.frame === frame || !plate || !court) return;
    if (reducedMotionNow()) return;
    const start = courtMorph(was.view, frame, scale);
    const slide = (el: HTMLElement | null, from: string) =>
      el?.animate([{ transform: from }, { transform: "none" }], COURT_MORPH);
    const moves = [
      plate.animate(
        [
          {
            width: `${start.plate.width}px`,
            height: `${start.plate.height}px`,
          },
          {
            width: `${plate.offsetWidth}px`,
            height: `${plate.offsetHeight}px`,
          },
        ],
        COURT_MORPH,
      ),
      court.animate(
        [
          {
            transformOrigin: "0 0",
            transform: `translate(${start.court.x}px, ${start.court.y}px) scale(${start.court.zoom})`,
          },
          { transformOrigin: "0 0", transform: "translate(0, 0) scale(1)" },
        ],
        COURT_MORPH,
      ),
      slide(endRef.current, `translateX(${start.end}px)`),
      slide(noteRef.current, `translateX(${start.end}px)`),
      slide(footRef.current, `translateY(${start.foot}px)`),
      // The ground is there before what is written on it.
      ...[
        ...court.querySelectorAll("[data-court-guide]:not([data-leaving])"),
      ].map((guide) =>
        guide.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: 200,
          delay: 140,
          fill: "backwards",
        }),
      ),
    ];
    return () => {
      // Turned round halfway, the next one starts from what is on screen. Told
      // by the clock, not measured: a card that is scaled for a short window
      // is a new element (`Scaled`), and this one has left the page.
      const [first] = moves;
      const progress =
        first?.playState === "running"
          ? first.effect?.getComputedTiming().progress
          : null;
      if (progress != null) {
        last.current = {
          frame,
          view: courtMidway(was.view, courtView(frame, scale), progress),
        };
      }
      for (const move of moves) move?.cancel();
    };
  }, [frame, scale]);

  return {
    plateRef,
    courtRef,
    endRef,
    footRef,
    noteRef,
    leaving: guides.leaving,
  };
}
