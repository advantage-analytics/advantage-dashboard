"use client";

import { useCallback, useState } from "react";

/** The card was asked for the cover over this point (null: before any). */
interface NoteRequest {
  playlistId: string;
  pointId: string | null;
}

/**
 * The Video tab's ask for the playlist's cover in the This point card.
 *
 * Opening a playlist pauses on its first point and asks the card for the
 * cover over it (`showFor`, Cj 2026-12-16), so the note is the first thing
 * read. The ask holds while that point is the one under the playhead
 * (`isPlaylistNoteRequested`) and lapses on its own when another plays; a
 * step, Play or "Go to the first point" drops it (`clear`). While points
 * play, the card's own strip carries the note, and its "Read" brings the
 * cover back (film-point-card.tsx).
 */
export function usePlaylistNoteRequest() {
  const [request, setRequest] = useState<NoteRequest | null>(null);

  const clear = useCallback(() => setRequest(null), []);

  /** Ask for the cover over `pointId` (null: before any point plays). */
  const showFor = useCallback(
    (playlistId: string, pointId: string | null) =>
      setRequest({ playlistId, pointId }),
    [],
  );

  return { request, clear, showFor };
}

/** The ask holds while the point it was made over still plays. */
export function isPlaylistNoteRequested(
  request: NoteRequest | null,
  openPlaylistId: string | null,
  activePointId: string | null,
): boolean {
  return (
    request !== null &&
    request.playlistId === openPlaylistId &&
    request.pointId === activePointId
  );
}
