"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { reducedMotionNow } from "./film-motion";
import {
  REFOLLOW_JUMP_INSET_PX,
  REFOLLOW_JUMP_WINDOW_MS,
} from "./use-follow-scroll";

/** As long as a well takes to unfold (`film-shot-well-open`), or to fold. */
const SWITCH_MS = 250;

const easeOut = (t: number) => 1 - (1 - t) ** 4;

/**
 * Where the newly open row should come to rest, in viewport px: where it is,
 * unless it and its shots would not be in the box there. A point taller than
 * the box keeps its row at the top.
 */
export function switchRest(
  row: { top: number; height: number },
  wellHeight: number,
  box: { top: number; bottom: number },
): number {
  const lowest = box.bottom - row.height - wellHeight;
  return Math.max(box.top, Math.min(row.top, lowest));
}

/**
 * One point's shots giving way to another's: the one left folds shut while
 * the one reached unfolds, and the row reached holds its place on screen.
 * Both heights are moving, so for that quarter second this owns the
 * scroller's offset: each frame puts the row where it should stand, over
 * `useFollowScroll`'s own scroll, which aims at where things were.
 * The viewer's own scroll ends it. Returns the point folding shut, if any.
 */
export function usePointSwitch({
  on,
  scroller,
  openId,
  held,
}: {
  on: boolean;
  scroller: React.RefObject<HTMLElement | null>;
  openId: string | null;
  held: boolean;
}): string | null {
  const [shown, setShown] = useState<{
    id: string | null;
    closing: string | null;
  }>({ id: openId, closing: null });
  if (shown.id !== openId) {
    setShown({
      id: openId,
      closing: on && !reducedMotionNow() ? shown.id : null,
    });
  }
  const { closing } = shown;
  useEffect(() => {
    if (closing === null) return;
    const shut = window.setTimeout(
      () => setShown((was) => ({ ...was, closing: null })),
      SWITCH_MS,
    );
    return () => window.clearTimeout(shut);
  }, [closing, openId]);

  // Letting go of a hold puts the playing row at the top, as the follow does.
  const wasHeldRef = useRef(held);
  const jumpUntilRef = useRef(0);
  useLayoutEffect(() => {
    if (wasHeldRef.current && !held) {
      jumpUntilRef.current = performance.now() + REFOLLOW_JUMP_WINDOW_MS;
    }
    wasHeldRef.current = held;
  }, [held]);

  useLayoutEffect(() => {
    const box = scroller.current;
    if (closing === null || openId === null || !box) return;
    const row = box.querySelector<HTMLElement>(`[data-point-id="${openId}"]`);
    if (!row) return;
    const well = row.parentElement?.querySelector<HTMLElement>(
      `[data-well-of="${openId}"] :is([data-shot-well], [data-clean-open-point]) > *`,
    );
    const frame = box.getBoundingClientRect();
    const at = row.getBoundingClientRect();
    const from = at.top;
    const to =
      performance.now() < jumpUntilRef.current
        ? frame.top + REFOLLOW_JUMP_INSET_PX
        : switchRest(at, well?.scrollHeight ?? 0, frame);
    const start = performance.now();
    let raf = 0;
    const step = () => {
      const t = Math.min(1, (performance.now() - start) / SWITCH_MS);
      const off =
        row.getBoundingClientRect().top - (from + (to - from) * easeOut(t));
      if (Math.abs(off) >= 0.5) box.scrollTop += off;
      if (t < 1) raf = requestAnimationFrame(step);
      else stop();
    };
    const stop = () => {
      cancelAnimationFrame(raf);
      for (const e of ["wheel", "touchmove", "pointerdown"]) {
        box.removeEventListener(e, stop);
      }
    };
    for (const e of ["wheel", "touchmove", "pointerdown"]) {
      box.addEventListener(e, stop, { passive: true });
    }
    raf = requestAnimationFrame(step);
    return stop;
  }, [closing, openId, scroller]);

  return closing;
}
