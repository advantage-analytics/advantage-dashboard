"use client";

import { useEffect, useState, type RefObject } from "react";

/** Where a row stands against the scroller's box. */
export type RowPlace = "in" | "above" | "below";

/**
 * Where the point row `pointId` stands in the rail's scroller: `in` while any
 * part of it shows, else the side it is off. Null with no such row, so whatever
 * waits on it still shows.
 *
 * Two observers, since one reports only a change of its own answer: a jump that
 * carries the row from above the box to below it is never `in` on the way.
 */
export function useRowPlace(
  scrollerRef: RefObject<HTMLDivElement | null> | undefined,
  pointId: string | null,
): RowPlace | null {
  const [seen, setSeen] = useState<{ in: boolean; past: boolean } | null>(null);

  useEffect(() => {
    const scroller = scrollerRef?.current ?? null;
    const row =
      pointId === null || scroller === null
        ? null
        : scroller.querySelector<HTMLElement>(
            `[data-row="point"][data-point-id="${CSS.escape(pointId)}"]`,
          );
    if (!row || typeof IntersectionObserver === "undefined") {
      setSeen(null);
      return;
    }
    const watch = (key: "in" | "past", rootMargin: string) => {
      const observer = new IntersectionObserver(
        (entries) => {
          const now = entries[entries.length - 1]?.isIntersecting ?? false;
          setSeen((was) =>
            was?.[key] === now
              ? was
              : { in: false, past: false, ...was, [key]: now },
          );
        },
        { root: scroller, rootMargin },
      );
      observer.observe(row);
      return observer;
    };
    // `past`: the box stretched up without end, so only a row under it is out.
    const observers = [
      watch("in", "0px"),
      watch("past", "1000000px 0px 0px 0px"),
    ];
    return () => observers.forEach((observer) => observer.disconnect());
  }, [scrollerRef, pointId]);

  if (pointId === null || seen === null) return null;
  return seen.in ? "in" : seen.past ? "above" : "below";
}
