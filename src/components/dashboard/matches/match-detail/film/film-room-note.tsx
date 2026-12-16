"use client";

import { Play } from "lucide-react";
import { useCallback, useState } from "react";

import { PersonAvatar } from "@/components/ui/person-avatar";
import type {
  NoteAuthor,
  NoteAuthorRole,
  PointNote,
} from "@/lib/data/point-notes";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";

import type { BoardAnchor, BoardPosition, BoardSize } from "./board-position";

/**
 * Two things the fullscreen room draws over the film on the left (canvas
 * rows P and R, chosen by Cj 2026-12-15):
 *
 * - **The playlist's opening (O1a).** A playlist that has a note opens with
 *   its name, its note and who wrote it, over a dark fade, until a point
 *   starts. A playlist with no note opens as the room always has.
 * - **A point's note (D4).** While a point plays, the latest note on it from
 *   the program's staff: the words, then one line of the author's avatar,
 *   their name and "· N reply" when anyone answered. No label, no date, no
 *   link — replies are read and written on the This point card. Read-only
 *   here (plan, Known gaps).
 *
 * Presentational, plus the pure rules the room and the Video tab decide by.
 * Nothing here loads: the notes are the Video tab's `usePointNotes`, the
 * playlist is the report's. Where the note sits beyond "under the court on
 * the left" — moving it, a switch to hide it — is T13. It imports nothing
 * heavier than the avatar: the Video tab's main chunk carries its rules.
 */

/* ── Who counts as staff ─────────────────────────────────────────────────── */

/**
 * The authors whose notes the room shows: those whose role on the match is
 * owner, coach or staff (`point_note_author_roles` — their `program_members`
 * role in the match's program, or `owner` for a personal match's creator).
 * A player's note never shows. Roles that failed to load (`null`) make an
 * empty set: no note is drawn rather than one guessed at.
 */
export type StaffAuthors = ReadonlySet<string>;

const STAFF_ROLES = new Set<string>(["owner", "coach", "staff"]);

export function staffAuthorsOf(
  roles: ReadonlyMap<string, NoteAuthorRole | null> | null,
): StaffAuthors {
  const ids = new Set<string>();
  if (!roles) return ids;
  for (const [id, role] of roles)
    if (role && STAFF_ROLES.has(role)) ids.add(id);
  return ids;
}

/** "Coach", "Staff", "Owner" for a byline's suffix; null for anyone else. */
export function staffRoleLabel(
  role: NoteAuthorRole | null | undefined,
): string | null {
  if (!role || !STAFF_ROLES.has(role)) return null;
  return role.charAt(0).toUpperCase() + role.slice(1);
}

function isStaff(staff: StaffAuthors, authorId: string): boolean {
  return staff.has(authorId);
}

/**
 * One point's latest staff note, and how many notes came after it — the
 * replies. Null when nobody on staff has written on the point.
 */
export function latestStaffNote(
  notes: readonly PointNote[],
  staff: StaffAuthors,
): { note: PointNote; replies: number } | null {
  const ordered = [...notes].sort((a, b) =>
    a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0,
  );
  for (let i = ordered.length - 1; i >= 0; i--) {
    const note = ordered[i];
    if (note && isStaff(staff, note.authorId)) {
      return { note, replies: ordered.length - 1 - i };
    }
  }
  return null;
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

/**
 * The point notes the room reads, as the Video tab loaded them. Absent on a
 * read-only report and outside the match's workspace, where none are loaded.
 */
export interface RoomNotes {
  status: "loading" | "ready" | "error";
  notes: readonly PointNote[];
  authors: ReadonlyMap<string, NoteAuthor>;
  viewerId: string | null;
  staff: StaffAuthors;
}

/** The open playlist's opening, or null for All points or a note-less playlist. */
export interface RoomPlaylistOpening {
  id: string;
  name: string;
  note: string;
  pointCount: number;
  /** Who wrote it, when the page knows their name; else no byline. */
  author: RoomPerson | null;
}

/** The note the room draws on a point, ready to render. */
export interface RoomPointNote {
  body: string;
  author: RoomPerson;
  replies: number;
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
 * What to draw for the point playing, or null for nothing. Loading and a
 * failed read draw nothing too: a skeleton over footage reads as a broken
 * film, and the This point card is where a failed read is offered again.
 */
export function roomPointNote(
  notes: RoomNotes | undefined,
  pointId: string | null,
): RoomPointNote | null {
  if (!notes || notes.status !== "ready" || !pointId) return null;
  const latest = latestStaffNote(
    notes.notes.filter((n) => n.pointId === pointId),
    notes.staff,
  );
  if (!latest) return null;
  const known = notes.authors.get(latest.note.authorId) ?? null;
  const mine = latest.note.authorId === notes.viewerId;
  return {
    body: latest.note.body,
    author: {
      // The This point card's names: the viewer's own reads "You".
      name: mine ? "You" : (known?.name ?? "Teammate"),
      initials: known?.initials ?? "?",
      photoUrl: known?.avatarUrl ?? null,
    },
    replies: latest.replies,
  };
}

/** "1 reply", "3 replies". */
export function replyCount(n: number): string {
  return `${n} ${n === 1 ? "reply" : "replies"}`;
}

/** "1 point", "9 points". */
function pointCount(n: number): string {
  return `${n} ${n === 1 ? "point" : "points"}`;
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

/* ── Placement ───────────────────────────────────────────────────────────── */

/** The gap between the court card (or the board) and the note under it. */
const NOTE_GAP = 20;
/** The note's column: the scoreboard's width on the D4 board. */
export const ROOM_NOTE_WIDTH = 320;
/** Where the note sits when the board is not in the top-left column. */
const NOTE_FALLBACK = { left: 24, top: 24 } as const;

/**
 * Under the court card's resting place in the board's top-left column, or
 * under the board with the court off. Any other board corner leaves that
 * column empty, so the note takes its top. Moving it is T13.
 */
export function roomNoteSlot(
  board: {
    anchor: BoardAnchor;
    position: BoardPosition;
    size: BoardSize;
  } | null,
  /** The court card's height (`FILM_COURT_SIZE`), or null with the court off. */
  courtHeight: number | null,
): BoardPosition {
  if (!board || board.anchor !== "top-left") return { ...NOTE_FALLBACK };
  const boardFoot = board.position.top + board.size.height;
  // `courtSlot`'s 28px gap under the board, then the court's pinned box.
  const foot = courtHeight === null ? boardFoot : boardFoot + 28 + courtHeight;
  return { left: board.position.left, top: foot + NOTE_GAP };
}

/* ── Drawing ─────────────────────────────────────────────────────────────── */

/** Legibility over footage: a tight shadow and a soft halo (board D4). */
const ON_FILM_TEXT_SHADOW =
  "0 1px 2px rgba(0,0,0,0.85), 0 0 14px rgba(0,0,0,0.55)";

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
}: {
  opening: RoomPlaylistOpening;
  onPlayFirst: () => void;
}) {
  return (
    <>
      <div
        aria-hidden="true"
        data-film-room-fade="opening"
        className="pointer-events-none absolute inset-y-0 left-0 w-[780px] max-w-full"
        style={{
          background:
            "linear-gradient(to right, rgba(0,0,0,0.84), rgba(0,0,0,0.66) 48%, rgba(0,0,0,0))",
        }}
      />
      <section
        aria-label="Playlist"
        data-film-room-opening={opening.id}
        // Centred in the room above the transport block (its 140px foot).
        className="pointer-events-none absolute top-0 bottom-[140px] left-16 flex w-[420px] max-w-[calc(100%-128px)] flex-col justify-center"
      >
        <p className="eyebrow" style={{ color: "var(--on-dark-muted)" }}>
          Playlist · {pointCount(opening.pointCount)}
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
 * A point's note while it plays (D4): the words, then one line — avatar,
 * name, and the reply count only when there are replies. A soft fade sits
 * behind it on the left. It takes no pointer: a click there is still a click
 * on the film.
 */
export function FilmRoomNote({
  note,
  at,
}: {
  note: RoomPointNote;
  at: BoardPosition;
}) {
  return (
    <>
      <div
        aria-hidden="true"
        data-film-room-fade="note"
        className="pointer-events-none absolute inset-y-0 left-0 w-[520px] max-w-full"
        style={{
          background:
            "linear-gradient(to right, rgba(0,0,0,0.66), rgba(0,0,0,0.36) 50%, rgba(0,0,0,0))",
        }}
      />
      <section
        aria-label="Note on this point"
        data-film-room-note=""
        className="pointer-events-none absolute max-w-[calc(100%-48px)]"
        style={{ left: at.left, top: at.top, width: ROOM_NOTE_WIDTH }}
      >
        <p
          className="text-[14px] leading-[1.65] tracking-[0.1px] text-pretty whitespace-pre-line text-[var(--on-dark-strong)]"
          style={{ textShadow: ON_FILM_TEXT_SHADOW }}
        >
          {note.body}
        </p>
        <p
          data-film-room-note-author=""
          className="mt-2 flex items-center gap-1.5"
        >
          <PersonAvatar
            initials={note.author.initials}
            photoUrl={note.author.photoUrl}
            className={cn("size-[18px] text-[9px]", DARK_AVATAR)}
          />
          <span
            className="text-micro truncate"
            style={{ color: "var(--on-dark)", textShadow: ON_FILM_TEXT_SHADOW }}
          >
            {note.author.name}
            {note.replies > 0 && (
              <span style={{ color: "var(--on-dark-muted)" }}>
                {" · "}
                {replyCount(note.replies)}
              </span>
            )}
          </span>
        </p>
      </section>
    </>
  );
}
