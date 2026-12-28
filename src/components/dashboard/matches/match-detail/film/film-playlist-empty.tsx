"use client";

import { ListVideo } from "lucide-react";

import { advButton } from "@/lib/ui/adv-button";

import { PLAYLIST_EMPTY } from "./film-list-filters";

/**
 * An open playlist with no points yet (board 3c), in the point list's body
 * under its header — the empty film's own composition at the list's width:
 * the playlist glyph, the rule, what to do, and one way out.
 *
 * Not a filter result: nothing is hiding the points, there are none, so it
 * teaches the two ways in (Add to playlist on a point, or on a filter) and
 * offers "Go to All points", where both are done. The words are
 * `PLAYLIST_EMPTY` (`film-list-filters.ts`), which the room's drawer reads
 * too. Without `onLeave` (no report to close the playlist in) no button is
 * drawn.
 *
 * Its own file, beside `film-empty-state.tsx` whose composition it repeats,
 * because the point list imports it: that file reads the match data and
 * `next/link`, which the list's offline harnesses do not mount.
 */
export function FilmPlaylistEmptyState({ onLeave }: { onLeave?: () => void }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-7 pt-10 pb-[72px] text-center">
      <ListVideo
        className="h-7 w-7 text-[var(--ink-300)]"
        strokeWidth={1.5}
        aria-hidden="true"
      />
      <div className="h-px w-6 bg-[var(--border-medium)]" aria-hidden="true" />

      <div className="flex max-w-[240px] flex-col items-center gap-2">
        <h2 className="text-title" style={{ fontSize: "16px" }}>
          {PLAYLIST_EMPTY.title}
        </h2>
        <p
          className="text-body-sm [text-wrap:pretty]"
          style={{ color: "var(--ink-600)" }}
        >
          {PLAYLIST_EMPTY.body}
        </p>
      </div>

      {onLeave && (
        <div className="flex items-center gap-3.5 pt-1">
          <button
            type="button"
            onClick={onLeave}
            className={advButton("primary", "md")}
          >
            {PLAYLIST_EMPTY.action}
          </button>
        </div>
      )}
    </div>
  );
}
