"use client";

import { useMemo } from "react";

import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import {
  applyFilmCut,
  type FilmCut,
} from "@/components/dashboard/matches/match-detail/film-cut-context";
import { useMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import { useMatchFilters } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import { useStatisticsLobKeys } from "@/components/dashboard/matches/match-detail/statistics-lob-keys";

/**
 * How many points of the match a chart mark's click opens — the N in its
 * readout's "Watch all N in Video". Counted with the Video tab's own predicate
 * over the whole match, never borrowed from the figure the mark draws: the two
 * can differ on a video-derived match, and the readout must say what the tab
 * will list.
 *
 * Counted once per match, not per render: a card re-renders on every hover, so
 * it hands in its whole table of cuts (a module constant or a memo, or this
 * re-runs) and reads the numbers back by key. The ball-paths file's lobs are
 * laid into the context, as the Video tab does, so a lob cut counts what the
 * tab shows. With no playable video nothing opens, so nothing is counted.
 */
export function useCutCounts<K extends string>(
  cuts: Readonly<Record<K, FilmCut>>,
): Record<K, number> {
  const { points } = useMatchData();
  const { hasPlayableVideo } = useMatchReport().meta;
  const { context } = useMatchFilters();
  const lobKeys = useStatisticsLobKeys();

  return useMemo(() => {
    if (!hasPlayableVideo) return {} as Record<K, number>;
    const ctx = lobKeys ? { ...context, lobKeys } : context;
    return Object.fromEntries(
      Object.entries<FilmCut>(cuts).map(([key, cut]) => [
        key,
        applyFilmCut(points, points, cut, ctx).length,
      ]),
    ) as Record<K, number>;
  }, [hasPlayableVideo, cuts, points, context, lobKeys]);
}
