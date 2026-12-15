"use client";

import { memo } from "react";

import { AppliedFilterStrip } from "@/components/dashboard/shared/applied-filter-strip";
import type { FilterBandLabels } from "../match-filters/model";
import { draftCountLine } from "../match-filters/panel-draft";
import {
  filmListActive,
  filmListSentence,
  filmPlaylistStrip,
  filmStripAction,
  type FilmListFilters,
} from "./film-list-filters";

const noop = () => {};

/**
 * The Video tab's applied-filter strip — page level, ABOVE the video and the
 * point list (never inside the list's card), and only while something is
 * applied: a shared filter, a statistic's cut or "Saved only".
 *
 * The Matches page strip exactly (`matches/matches-page-content.tsx`, v3's
 * Data Table rule 6): the cut stated in words — never chips, never a badge —
 * middot, "N of M points", and one quiet action. "Clear filter" clears every
 * layer; a statistic's cut on its own reads "Back to all points", the way
 * back from the number the viewer clicked.
 *
 * The fullscreen film room does not draw it: the room has its own chrome, and
 * its points drawer keeps a header "Clear all".
 *
 * An open playlist (board 3) takes the strip over: "Playlist · <name>", any
 * filter applied inside it, "N of M points" and "Playlist note" — a link to
 * the playlist's note, never a clear. The strip is a label for the playlist,
 * so it stays drawn while the playlist is open, filtered or not; leaving the
 * playlist is the rail's All points, or the empty playlist's own action.
 * Filters inside it clear from the list's menu (and its zero state).
 *
 * The strip and its unfold are `AppliedFilterStrip` (shared/), the Matches
 * page's own; this only words the Video tab's layers. It sits in the film
 * column's 16px gap (`film-tab.tsx`, `gap-4`).
 *
 * No `next/navigation` here — the offline spec loads this file through
 * `createLoader()`.
 */
export const FilmFilterStrip = memo(function FilmFilterStrip({
  filmFilters,
  names,
  shown,
  total,
  focusAfterClear,
  bandLabels,
}: {
  filmFilters: FilmListFilters;
  /** Short names, as the list prints them ("G. Revelli"). */
  names: { you: string; opponent: string };
  /** Points the list shows under every layer. */
  shown: number;
  /** Every point on the match. */
  total: number;
  /** Focus the point list's filters trigger (`useFilterRail().focusTrigger`):
   *  it sits after the strip, so the strip's default would miss it. */
  focusAfterClear?: () => boolean;
  /** Contact and Landed in read the viewer's bands. */
  bandLabels?: FilterBandLabels;
}) {
  const playlist = filmPlaylistStrip(filmFilters, names, bandLabels);
  if (playlist) {
    const openNote = filmFilters.openPlaylistNote;
    return (
      <AppliedFilterStrip
        kind="film"
        gap={16}
        lead={{ kind: "Playlist", name: playlist.name }}
        sentence={playlist.filters}
        count={draftCountLine(shown, total)}
        action={openNote ? playlist.action : null}
        actionClears={false}
        onClear={openNote ?? noop}
      />
    );
  }
  return (
    <AppliedFilterStrip
      kind="film"
      gap={16}
      sentence={
        filmListActive(filmFilters)
          ? filmListSentence(filmFilters, names, bandLabels)
          : null
      }
      count={draftCountLine(shown, total)}
      action={filmStripAction(filmFilters)}
      onClear={filmFilters.clearAll}
      focusAfterClear={focusAfterClear}
    />
  );
});
