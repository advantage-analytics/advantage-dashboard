"use client";

import { createContext, use } from "react";

/**
 * Taking points out of the open playlist. The minus is on the point's own row
 * (`point-list.tsx`) and what happened, with Undo, is said on the strip that
 * names the playlist (`film-filter-strip.tsx`), so the two share this.
 *
 * No question first: a point leaves at once and Undo puts it back. Several
 * taken out in a row are one line and one Undo.
 *
 * Apart from the provider (`playlist-removal.tsx`), which writes: the point
 * list is drawn where there are no playlists at all, and only reads this.
 */
export interface PlaylistRemoval {
  /** Stable, so the memoized rows hold still. */
  remove: (pointId: string) => void;
  removed: readonly string[];
  failed: boolean;
  undo: () => void;
  /** The line has been up long enough. */
  settle: () => void;
}

export const PlaylistRemovalContext = createContext<PlaylistRemoval | null>(
  null,
);

/** Null on All points, on a read-only report and for who may not write. */
export function usePlaylistRemoval(): PlaylistRemoval | null {
  return use(PlaylistRemovalContext);
}
