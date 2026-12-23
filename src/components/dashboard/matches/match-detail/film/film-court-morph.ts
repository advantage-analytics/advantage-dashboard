"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import type { CourtFrame } from "./film-court";
import { reducedMotionNow } from "./film-motion";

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
export const COURT_MORPH: KeyframeAnimationOptions = {
  duration: 360,
  easing: "cubic-bezier(0.23, 1, 0.32, 1)", // --ease-out-expo
};
/** How long the last drawing's guides take to go. */
const GUIDES_OUT_MS = 160;

/** Inside the card: its padding, and the header's row and gap above the court. */
const COURT_LEFT = 8;
const COURT_TOP = 35;
/** The card beyond the court it holds. */
const CARD_AROUND = { width: 16, height: 69 };

/** A card as it is on screen, px: its size, and its court's top left line. */
export interface CourtView {
  width: number;
  height: number;
  corner: { x: number; y: number };
  scale: number;
}

const cornerIn = (frame: CourtFrame) => ({
  x: (frame.box.left / 100) * frame.width,
  y: (frame.box.top / 100) * frame.height,
});

export function courtView(frame: CourtFrame, scale: number): CourtView {
  const corner = cornerIn(frame);
  return {
    width: (frame.width + CARD_AROUND.width) * scale,
    height: (frame.height + CARD_AROUND.height) * scale,
    corner: {
      x: (COURT_LEFT + corner.x) * scale,
      y: (COURT_TOP + corner.y) * scale,
    },
    scale,
  };
}

/**
 * Where each part of a card drawn as `frame` at `scale` starts, to look as
 * `from` did: in the card's own px, before its scale.
 */
export function courtMorph(from: CourtView, frame: CourtFrame, scale: number) {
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
  const last = useRef<{ frame: CourtFrame; view: CourtView } | null>(null);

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
      endRef.current?.animate(
        [{ transform: `translateX(${start.end}px)` }, { transform: "none" }],
        COURT_MORPH,
      ),
      noteRef.current?.animate(
        [{ transform: `translateX(${start.end}px)` }, { transform: "none" }],
        COURT_MORPH,
      ),
      footRef.current?.animate(
        [{ transform: `translateY(${start.foot}px)` }, { transform: "none" }],
        COURT_MORPH,
      ),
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
      // Turned round halfway, the next one starts from what is on screen.
      if (moves[0]?.playState === "running" && last.current) {
        const {
          a: zoom,
          e: x,
          f: y,
        } = new DOMMatrix(getComputedStyle(court).transform);
        const corner = cornerIn(frame);
        last.current.view = {
          width: plate.offsetWidth * scale,
          height: plate.offsetHeight * scale,
          corner: {
            x: (COURT_LEFT + x + corner.x * zoom) * scale,
            y: (COURT_TOP + y + corner.y * zoom) * scale,
          },
          scale: scale * zoom,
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
