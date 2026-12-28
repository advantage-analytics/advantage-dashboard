import { useLayoutEffect, type RefObject } from "react";

import { reducedMotionNow } from "./film-motion";

/** The sheet's own width transition, so the rows land as it does. */
const TURN: KeyframeAnimationOptions = {
  duration: 420,
  easing: "cubic-bezier(0.23, 1, 0.32, 1)",
};

interface WellShape {
  at: number;
  height: number;
  tops: Map<string, number>;
}

/** How the well that just unmounted stood, for the one replacing it. */
let left: WellShape | null = null;

function shapeOf(inner: HTMLElement): WellShape {
  const box = inner.getBoundingClientRect();
  const tops = new Map<string, number>();
  for (const row of inner.querySelectorAll<HTMLElement>("[data-shot-id]")) {
    tops.set(row.dataset.shotId!, row.getBoundingClientRect().top - box.top);
  }
  return { at: performance.now(), height: box.height, tops };
}

/**
 * The open point's shots, as the room's list turns from watching to cleaning
 * or back. Cleaning can hold more between the rows (a picked shot's tray, a
 * question), so each row travels from where it stood in the other well and
 * the well's height goes with them, rather than both jumping.
 * `ref` is the well's outer element; `still` says it was already open.
 */
export function useWellTurn(
  ref: RefObject<HTMLElement | null>,
  still: boolean,
): void {
  useLayoutEffect(() => {
    const inner = ref.current?.firstElementChild as HTMLElement | null;
    if (!inner) return;
    const was = left;
    left = null;
    if (
      still &&
      was &&
      performance.now() - was.at < 1000 &&
      !reducedMotionNow()
    ) {
      const now = shapeOf(inner);
      if (Math.abs(now.height - was.height) > 0.5) {
        inner.animate(
          [{ height: `${was.height}px` }, { height: `${now.height}px` }],
          TURN,
        );
      }
      for (const row of inner.querySelectorAll<HTMLElement>("[data-shot-id]")) {
        const from = was.tops.get(row.dataset.shotId!);
        const to = now.tops.get(row.dataset.shotId!);
        if (from === undefined || to === undefined) continue;
        if (Math.abs(from - to) < 0.5) continue;
        row.animate(
          [{ transform: `translateY(${from - to}px)` }, { transform: "none" }],
          TURN,
        );
      }
    }
    return () => {
      left = shapeOf(inner);
    };
    // Mount and unmount only: `still` is what it was when the well appeared.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
