"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  pointsWord,
  type MatchPlaylist,
} from "@/lib/data/match-playlists-logic";
import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";

import { usePlaylistWrites } from "./add-to-playlist-menu";
import {
  PlaylistRemovalContext,
  usePlaylistRemoval,
  type PlaylistRemoval,
} from "./playlist-removal-context";
import { useExpireWhenIdle } from "./use-expire-when-idle";

/** The writing side of `playlist-removal-context.ts`, and the strip's line. */
const NONE: readonly string[] = [];
const noop = () => {};

export function PlaylistRemovalProvider({
  playlist,
  children,
}: {
  playlist: MatchPlaylist | null;
  children: React.ReactNode;
}) {
  const writes = usePlaylistWrites();
  const playlistId = playlist?.id ?? null;
  const [line, setLine] = useState<{
    playlistId: string | null;
    removed: readonly string[];
    failed: boolean;
  }>({ playlistId: null, removed: NONE, failed: false });
  // Another playlist opened: what was taken out of the last one is not said
  // over it.
  const here = line.playlistId === playlistId;
  const removed = here ? line.removed : NONE;

  const latest = useRef({ writes, playlistId });
  useEffect(() => {
    latest.current = { writes, playlistId };
  }, [writes, playlistId]);

  const remove = useCallback((pointId: string) => {
    const { writes, playlistId } = latest.current;
    if (!writes || !playlistId) return;
    setLine((prev) => ({
      playlistId,
      removed: [
        ...(prev.playlistId === playlistId ? prev.removed : NONE),
        pointId,
      ],
      failed: false,
    }));
    void writes.removePlaylistPoint(playlistId, pointId).then((result) => {
      if (result.ok) return;
      setLine((prev) => ({
        ...prev,
        removed: prev.removed.filter((id) => id !== pointId),
        failed: true,
      }));
    });
  }, []);

  const settle = useCallback(
    () => setLine({ playlistId: null, removed: NONE, failed: false }),
    [],
  );

  const failed = here && line.failed;
  const value = useMemo<PlaylistRemoval | null>(
    () =>
      writes && playlistId
        ? {
            remove,
            removed,
            failed,
            undo: () => {
              settle();
              void writes
                .addPlaylistPoints(playlistId, removed)
                .then((result) => {
                  // Still out: offer Undo again, with any taken out since.
                  if (result.ok) return;
                  setLine((prev) => ({
                    playlistId,
                    removed:
                      prev.playlistId === playlistId
                        ? [...removed, ...prev.removed]
                        : removed,
                    failed: false,
                  }));
                });
            },
            settle,
          }
        : null,
    [writes, playlistId, remove, removed, failed, settle],
  );
  return (
    <PlaylistRemovalContext value={value}>{children}</PlaylistRemovalContext>
  );
}

/** "Removed 1 point · Undo", at the end of the playlist's strip. */
export function PlaylistRemovalLine() {
  const removal = usePlaylistRemoval();
  const root = useRef<HTMLSpanElement>(null);
  const removed = removal?.removed ?? NONE;
  const failed = removal?.failed ?? false;
  const settle = removal?.settle ?? noop;
  const shown = removed.length > 0 || failed;

  // `removed` is the count's own clock: another point starts it again.
  useExpireWhenIdle(root, shown ? removed : null, settle);

  if (!shown || !removal) return null;
  return (
    <span
      ref={root}
      data-playlist-removal=""
      className="card-swap inline-flex h-4 items-center gap-1.5 text-[12px] leading-4 whitespace-nowrap text-[var(--ink-700)]"
    >
      {removed.length === 0 ? (
        "That point couldn’t be removed. Try again."
      ) : (
        <>
          Removed {pointsWord(removed.length)}
          <span aria-hidden="true" className="text-[var(--ink-400)]">
            ·
          </span>
          <button
            type="button"
            onClick={removal.undo}
            className={TEXT_ACTION_CLASS}
          >
            Undo
          </button>
        </>
      )}
    </span>
  );
}
