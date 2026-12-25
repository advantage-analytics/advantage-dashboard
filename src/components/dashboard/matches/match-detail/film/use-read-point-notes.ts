"use client";

import { useEffect } from "react";

import { useMatchNews } from "@/components/dashboard/matches/match-news-context";

/** Long enough to have seen the note, not merely passed its point. */
export const NOTE_READ_AFTER_MS = 1500;

/**
 * Takes a point's blue dot away once its notes have been on screen for a
 * moment. `pointId` is the point whose notes are drawn, null while they are
 * not: still loading, or put away in the fullscreen room by "Show notes".
 */
export function useReadPointNotes(pointId: string | null): void {
  const { pointIds, markRead } = useMatchNews();
  const reading = pointId !== null && pointIds.has(pointId) ? pointId : null;
  useEffect(() => {
    if (!reading) return;
    const timer = window.setTimeout(
      () => markRead({ pointId: reading }),
      NOTE_READ_AFTER_MS,
    );
    return () => window.clearTimeout(timer);
  }, [reading, markRead]);
}
