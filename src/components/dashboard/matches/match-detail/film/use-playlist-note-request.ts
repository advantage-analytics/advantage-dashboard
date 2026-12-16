"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

import type { MatchPlaylist } from "@/lib/data/match-playlists-logic";

import { usePlaylistWrites } from "./add-to-playlist-menu";

/** The strip asked for the note over this point (null: before any point). */
interface NoteRequest {
  playlistId: string;
  pointId: string | null;
}

/**
 * The strip's "Playlist note" and the This point card, joined.
 *
 * The note lives in the card: it is the card's body before a point plays,
 * and staff edit it there. While a point plays, the strip's action asks the
 * card to show the note again over that point and brings the card into view
 * (reduced motion jumps). The ask lapses on its own once another point plays
 * (`isPlaylistNoteRequested`); a step or "Go to the first point" drops it
 * (`clear`).
 *
 * `openPlaylistNote` is offered only where there is something to show: a
 * note, or staff who can write one. A player in a playlist with no note gets
 * no action.
 *
 * The film tab reads the playing point long after it builds the filter
 * object that carries `openPlaylistNote`, so the point reaches the callback
 * through `syncActivePoint` and a ref: the callback keeps its identity while
 * the film plays.
 */
export function usePlaylistNoteRequest(
  openPlaylist: MatchPlaylist | null,
  /** Holds the card: `section[aria-label="This point"]` is found inside it. */
  containerRef: RefObject<HTMLElement | null>,
) {
  const [request, setRequest] = useState<NoteRequest | null>(null);
  const activePointIdRef = useRef<string | null>(null);
  const canWrite = usePlaylistWrites() !== null;
  const playlistId = openPlaylist?.id ?? null;
  const offered =
    openPlaylist !== null && (openPlaylist.note !== null || canWrite);

  const ask = useCallback(() => {
    if (!playlistId) return;
    setRequest({ playlistId, pointId: activePointIdRef.current });
    const card = containerRef.current?.querySelector<HTMLElement>(
      'section[aria-label="This point"]',
    );
    if (!card) return;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    card.scrollIntoView({
      block: "nearest",
      behavior: reduced ? "auto" : "smooth",
    });
  }, [playlistId, containerRef]);

  const clear = useCallback(() => setRequest(null), []);

  /**
   * Opening a playlist shows its note (Cj, 2026-12-16): the Video tab calls
   * this once it has cued the playlist's first point, so the note holds over
   * that point until another plays, exactly as the strip's ask does. Not
   * gated on `offered`: a note-less playlist's card falls back to the point
   * on its own (`PlaylistNoteBody` draws nothing for a player).
   */
  const showFor = useCallback(
    (forPlaylistId: string, pointId: string | null) =>
      setRequest({ playlistId: forPlaylistId, pointId }),
    [],
  );

  return {
    openPlaylistNote: offered ? ask : undefined,
    request,
    clear,
    showFor,
    activePointIdRef,
  };
}

/** Keeps the request's view of the playing point current. */
export function useSyncActivePoint(
  ref: RefObject<string | null>,
  activePointId: string | null,
): void {
  useEffect(() => {
    ref.current = activePointId;
  }, [ref, activePointId]);
}

/** The strip's ask holds while the point it was made over still plays. */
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
