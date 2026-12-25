"use client";

import { useCallback, useState } from "react";

/** The card was asked for a cover over this point (null: before any). */
export interface CoverRequest {
  /** The open playlist, or null for All points. */
  playlistId: string | null;
  pointId: string | null;
}

/**
 * The Video tab's ask for a cover in the This point card: the open
 * playlist's, or All points'.
 *
 * Opening a list pauses on its first point and asks the card for the cover
 * over it (`showFor`, Cj 2026-12-16), so the main idea is the first thing
 * read. The ask holds while that point is the one under the playhead
 * (`isCoverRequested`) and lapses on its own when another plays; a step, Play
 * or the film playing drops it (`clear`). The list's own row in the rail
 * brings the cover back.
 */
export function useCoverRequest() {
  const [request, setRequest] = useState<CoverRequest | null>(null);

  const clear = useCallback(() => setRequest(null), []);

  /** Ask for the cover over `pointId` (null: before any point plays). */
  const showFor = useCallback(
    (playlistId: string | null, pointId: string | null) =>
      setRequest({ playlistId, pointId }),
    [],
  );

  return { request, clear, showFor };
}

/** The ask holds while the point it was made over still plays. */
export function isCoverRequested(
  request: CoverRequest | null,
  openPlaylistId: string | null,
  activePointId: string | null,
): boolean {
  return (
    request !== null &&
    request.playlistId === openPlaylistId &&
    request.pointId === activePointId
  );
}

/**
 * Whether the card is on a cover: asked for, or before any point plays. An
 * open playlist always has one; All points has `allPoints`.
 */
export function isCoverUp({
  request,
  openPlaylistId,
  activePointId,
  allPoints,
}: {
  request: CoverRequest | null;
  openPlaylistId: string | null;
  activePointId: string | null;
  /**
   * "none" where All points has no cover (a share link); "asked" when the tab
   * is on its way to a point, so only the rail's row brings it up.
   */
  allPoints: "none" | "asked" | "open";
}): boolean {
  if (openPlaylistId === null && allPoints === "none") return false;
  if (isCoverRequested(request, openPlaylistId, activePointId)) return true;
  return (
    activePointId === null && (openPlaylistId !== null || allPoints === "open")
  );
}
