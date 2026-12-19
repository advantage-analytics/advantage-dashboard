"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils";

import { reducedMotionNow } from "../film-motion";

/**
 * The open point's shots in motion (Clean match). Three moves, each saying
 * where something went:
 *
 * - the wash glides from the shot left to the shot picked by hand (`ShotWash`),
 *   never as the film plays from one to the next;
 * - what opens under a shot, and a shot deleted or brought back, folds, so
 *   the rows below travel instead of hopping (`Fold`, `useDrawnShots`);
 * - a word an edit changed fades in, and only that one (`useChangedWord`).
 *
 * Under reduced motion the folds and the glide are cuts, the fades stay.
 */

/** A fold's length, and how long what it hides stays drawn. */
const FOLD_MS = 220;
const GLIDE: KeyframeAnimationOptions = {
  duration: 240,
  easing: "cubic-bezier(0.23, 1, 0.32, 1)",
};

/** Where the last wash stood as it left, for the one replacing it. */
export interface WashPlace {
  at: number;
  top: number;
}

/**
 * The wash behind the picked shot, and its tray. It moves to another shot by
 * being drawn there, from where the last one stood: so a glide caught halfway
 * carries on from where it is.
 */
export function ShotWash({
  lastRef,
}: {
  lastRef: React.RefObject<WashPlace | null>;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const was = lastRef.current;
    lastRef.current = null;
    if (was && performance.now() - was.at < 400 && !reducedMotionNow()) {
      const dy = was.top - el.getBoundingClientRect().top;
      if (Math.abs(dy) > 1) {
        el.animate(
          [{ transform: `translateY(${dy}px)` }, { transform: "none" }],
          GLIDE,
        );
      }
    } else if (!was) {
      el.animate([{ opacity: 0 }, { opacity: 1 }], 150);
    }
    return () => {
      lastRef.current = {
        at: performance.now(),
        top: el.getBoundingClientRect().top,
      };
    };
  }, [lastRef]);
  return (
    <span
      ref={ref}
      aria-hidden="true"
      data-shot-wash=""
      className="pointer-events-none absolute inset-0 -z-10 bg-white/[0.12]"
    />
  );
}

/**
 * Opens and shuts by height. Its content is drawn from the first time it
 * opens until it has finished shutting. `arrives`: opens as it mounts.
 */
export function Fold({
  open,
  arrives = false,
  passes = false,
  children,
}: {
  open: boolean;
  arrives?: boolean;
  /** Open, it clips nothing: the wash glides in and out of it. */
  passes?: boolean;
  children: React.ReactNode;
}) {
  const [drawn, setDrawn] = useState(open);
  if (open && !drawn) setDrawn(true);
  useEffect(() => {
    if (open || !drawn) return;
    const shut = window.setTimeout(() => setDrawn(false), FOLD_MS);
    return () => window.clearTimeout(shut);
  }, [open, drawn]);
  return (
    <div
      inert={!open}
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-[220ms] ease-[var(--ease-out-expo)] motion-reduce:transition-none",
        open ? "grid-rows-[1fr]" : "grid-rows-[0fr] opacity-0",
        arrives && "film-clean-fold-in",
      )}
    >
      <div className={cn("min-h-0", !(open && passes) && "overflow-hidden")}>
        {drawn ? children : null}
      </div>
    </div>
  );
}

/** What a shot's row draws; `row` is a new object once an edit changes it. */
interface ShotItem {
  id: string;
  row: unknown;
}

/** One shot as it is drawn: there, or on its way out, as it last read. */
export interface DrawnShot<T> {
  shot: T;
  leaving: boolean;
  /** Came back, or was made, after the point was opened. */
  arrived: boolean;
}

/**
 * The point's shots, with one just deleted kept in its place while it folds
 * shut, and one brought back marked as arriving.
 */
export function useDrawnShots<T extends ShotItem>(
  shots: readonly T[],
): DrawnShot<T>[] {
  const [drawn, setDrawn] = useState<DrawnShot<T>[]>(() =>
    shots.map((shot) => ({ shot, leaving: false, arrived: false })),
  );
  const now = mergeShots(drawn, shots);
  const changed =
    now.length !== drawn.length ||
    now.some(
      (d, i) =>
        d.shot.row !== drawn[i].shot.row || d.leaving !== drawn[i].leaving,
    );
  if (changed) setDrawn(now);
  const anyLeaving = now.some((d) => d.leaving);
  const gone = now
    .filter((d) => d.leaving)
    .map((d) => d.shot.id)
    .join();
  useEffect(() => {
    if (!anyLeaving) return;
    const out = window.setTimeout(
      () => setDrawn((was) => was.filter((d) => !d.leaving)),
      FOLD_MS,
    );
    return () => window.clearTimeout(out);
  }, [anyLeaving, gone]);
  return now;
}

export function mergeShots<T extends ShotItem>(
  drawn: readonly DrawnShot<T>[],
  shots: readonly T[],
): DrawnShot<T>[] {
  const was = new Map(drawn.map((d) => [d.shot.id, d]));
  const live = new Set(shots.map((s) => s.id));
  const out: DrawnShot<T>[] = shots.map((shot) => {
    const before = was.get(shot.id);
    return {
      shot,
      leaving: false,
      arrived: before ? before.arrived || before.leaving : true,
    };
  });
  // Each one leaving goes back in behind the row it stood under.
  drawn.forEach((d, i) => {
    if (live.has(d.shot.id)) return;
    const above = drawn[i - 1]?.shot.id;
    const at = above ? out.findIndex((o) => o.shot.id === above) + 1 : 0;
    out.splice(at, 0, { ...d, leaving: true });
  });
  return out;
}

/**
 * A key that moves when `word` does, for a span that should fade a changed
 * word in; and whether it has moved, so nothing fades as it first appears.
 */
export function useChangedWord(word: string): {
  key: number;
  changed: boolean;
} {
  const [seen, setSeen] = useState({ word, key: 0 });
  if (seen.word !== word) setSeen({ word, key: seen.key + 1 });
  return { key: seen.key, changed: seen.key > 0 };
}

/** `word`, fading in when an edit changes it. */
export function ChangedWord({
  word,
  children,
}: {
  word: string;
  children?: React.ReactNode;
}) {
  const { key, changed } = useChangedWord(word);
  return (
    <span key={key} className={changed ? "film-changed-word" : undefined}>
      {children ?? word}
    </span>
  );
}
