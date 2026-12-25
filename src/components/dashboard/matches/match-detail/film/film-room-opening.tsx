"use client";

import { Play } from "lucide-react";
import { useCallback, useState } from "react";

import { PersonAvatar } from "@/components/ui/person-avatar";
import type { NoteAuthorRole } from "@/lib/data/point-notes";
import { pointsWord } from "@/lib/data/match-playlists-logic";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";

/**
 * The playlist's opening in the fullscreen room (board O1a, Cj 2026-12-15). A
 * playlist that has a message opens with its name, the message and who wrote
 * it, over a dark fade, until a point starts. A playlist with no message opens
 * as the room always has. A point's own notes are `film-room-notes.tsx`.
 *
 * Presentational, plus the pure rules the room and the Video tab decide by.
 * It imports nothing heavier than the avatar: the Video tab's main chunk
 * carries its rules.
 */

const STAFF_ROLES = new Set<string>(["owner", "coach", "staff"]);

/** "Coach", "Staff", "Owner" for a byline's suffix; null for anyone else. */
export function staffRoleLabel(
  role: NoteAuthorRole | null | undefined,
): string | null {
  if (!role || !STAFF_ROLES.has(role)) return null;
  return role.charAt(0).toUpperCase() + role.slice(1);
}

/* ── What the room is handed ─────────────────────────────────────────────── */

/** A person on a byline: their name, and their photo or initials. */
export interface RoomPerson {
  name: string;
  initials: string;
  photoUrl: string | null;
  /** "Coach", "Staff" or "Owner" after the name; absent prints no suffix. */
  role?: string | null;
}

/** The opening of the open playlist, or of the whole match. */
export interface RoomPlaylistOpening {
  id: string;
  name: string;
  /** Absent for the whole match, whose name already says it is no playlist. */
  kind?: "all-points";
  note: string;
  pointCount: number;
  /** Who wrote it, when the page knows their name; else no byline. */
  author: RoomPerson | null;
}

/**
 * The opening for a playlist, or null when there is none to show: no
 * playlist, or one whose note is empty (it opens as today).
 */
export function playlistOpeningOf(
  playlist: {
    id: string;
    name: string;
    note: string | null;
    pointIds: readonly string[];
    createdBy: string | null;
  } | null,
  author: RoomPerson | null,
): RoomPlaylistOpening | null {
  const note = playlist?.note?.trim() ?? "";
  if (!playlist || note === "") return null;
  return {
    id: playlist.id,
    name: playlist.name,
    note,
    pointCount: playlist.pointIds.length,
    author,
  };
}

/**
 * The opening for the whole match, or null with nothing written. Unlike a
 * playlist's it is for a room opened from the All points cover only: any other
 * way in is on its way to a point.
 */
export function allPointsOpeningOf(
  body: string | null | undefined,
  pointCount: number,
  author: RoomPerson | null,
): RoomPlaylistOpening | null {
  if (!body) return null;
  return {
    id: "all-points",
    kind: "all-points",
    name: "All points",
    note: body,
    pointCount,
    author,
  };
}

/**
 * Whether the opening shows. It stays until a point starts — the caller's
 * `pointStarted`: the film playing, or the playhead inside a listed point —
 * or `dismiss` is called, and does not come back for that playlist once it
 * has gone. A room that opens on a playing film never shows it. Latched per
 * playlist id, adjusted during render rather than in an effect.
 */
export function useRoomOpening(
  opening: RoomPlaylistOpening | null,
  pointStarted: boolean,
): { shown: boolean; dismiss: () => void } {
  const [goneFor, setGoneFor] = useState<string | null>(null);
  const id = opening?.id ?? null;
  if (id !== null && pointStarted && goneFor !== id) setGoneFor(id);
  const dismiss = useCallback(() => {
    if (id !== null) setGoneFor(id);
  }, [id]);
  return { shown: id !== null && !pointStarted && goneFor !== id, dismiss };
}

/* ── Drawing ─────────────────────────────────────────────────────────────── */

/** `PersonAvatar` on the dark ground: the room's 14% white chip. */
const DARK_AVATAR = "bg-white/[0.14] text-[var(--on-dark-strong)]";

/**
 * The opening (O1a): the left third over a dark fade, vertically centred in
 * the room above the transport. "Play the first point" is the one control;
 * the drawer's list is the other way in.
 */
export function FilmRoomOpening({
  opening,
  onPlayFirst,
  leaving = false,
}: {
  opening: RoomPlaylistOpening;
  onPlayFirst: () => void;
  /**
   * The room keeps it for its 200ms fade out (globals.css
   * `.room-opening-*`): drawn, but inert and out of the accessibility tree.
   */
  leaving?: boolean;
}) {
  const out = leaving ? "" : undefined;
  return (
    <>
      <div
        aria-hidden="true"
        data-film-room-fade="opening"
        data-leaving={out}
        className="room-opening-wash pointer-events-none absolute inset-y-0 left-0 w-[780px] max-w-full"
        style={{
          background:
            "linear-gradient(to right, rgba(0,0,0,0.84), rgba(0,0,0,0.66) 48%, rgba(0,0,0,0))",
        }}
      />
      <section
        aria-label={opening.kind ? opening.name : "Playlist"}
        data-film-room-opening={opening.id}
        data-leaving={out}
        inert={leaving}
        aria-hidden={leaving ? true : undefined}
        // Centred in the room above the transport block (its 140px foot).
        className="room-opening-text pointer-events-none absolute top-0 bottom-[140px] left-16 flex w-[420px] max-w-[calc(100%-128px)] flex-col justify-center"
      >
        <p className="eyebrow" style={{ color: "var(--on-dark-muted)" }}>
          {!opening.kind && "Playlist · "}
          {pointsWord(opening.pointCount)}
        </p>
        <h2
          className="text-display mt-2 text-balance"
          // The type classes pin a colour and sit outside Tailwind's layers,
          // so a colour utility beside one loses: inline, as the boards do.
          style={{ color: "white" }}
        >
          {opening.name}
        </h2>
        <p className="mt-4 text-[14px] leading-[1.6] text-pretty whitespace-pre-line text-[var(--on-dark-strong)]">
          {opening.note}
        </p>
        {opening.author && (
          <p data-film-room-byline="" className="mt-3 flex items-center gap-2">
            <PersonAvatar
              initials={opening.author.initials}
              photoUrl={opening.author.photoUrl}
              className={cn("size-[22px] text-[9px]", DARK_AVATAR)}
            />
            <span
              className="text-micro"
              style={{ color: "var(--on-dark-strong)" }}
            >
              {opening.author.name}
            </span>
            {opening.author.role && (
              <span
                className="text-micro"
                style={{ color: "var(--on-dark-muted)" }}
              >
                · {opening.author.role}
              </span>
            )}
          </p>
        )}
        <div className="mt-7 flex items-center gap-4">
          <button
            type="button"
            onClick={onPlayFirst}
            className={cn(advButton("primary", "md"), "pointer-events-auto")}
          >
            <Play
              aria-hidden="true"
              className="size-[11px]"
              fill="currentColor"
              strokeWidth={1.5}
            />
            Play the first point
          </button>
          <span className="text-micro" style={{ color: "var(--on-dark)" }}>
            or pick a point from the list
          </span>
        </div>
      </section>
    </>
  );
}

/**
 * Whether a point has started, for the opening (`useRoomOpening`): the film
 * playing, or the playhead in a listed point — except the playlist's first
 * point while the Video tab's card was on the cover (`coverUp`), where
 * opening a playlist parks the film (Cj 2026-12-16). Play, or a step on to
 * another point, starts it.
 */
export function roomPointStarted({
  playing,
  activePointId,
  listedIds,
  coverUp,
}: {
  playing: boolean;
  activePointId: string | null;
  listedIds: readonly string[];
  coverUp: boolean;
}): boolean {
  if (playing) return true;
  if (activePointId === null || !listedIds.includes(activePointId)) {
    return false;
  }
  return !(coverUp && activePointId === listedIds[0]);
}
