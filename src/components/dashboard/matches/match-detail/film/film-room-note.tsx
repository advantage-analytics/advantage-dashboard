"use client";

import { Play } from "lucide-react";
import { useCallback, useId, useRef, useState } from "react";

import { PersonAvatar } from "@/components/ui/person-avatar";
import type {
  NoteAuthor,
  NoteAuthorRole,
  PointNote,
} from "@/lib/data/point-notes";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";

import {
  BASE_BOARD_INSETS,
  anchorPosition,
  clampBoardPosition,
  type BoardAnchor,
  type BoardInsets,
  type BoardPosition,
  type BoardSize,
} from "./board-position";
import { ANCHOR_LABEL, SETTLE_CLASS, useCornerDrag } from "./use-corner-drag";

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
 * playlist is the report's. Where the note sits (T13): in the room's stack
 * under the court card, or under the board with the court off, and movable
 * on the room's one mechanic (`use-corner-drag.ts`). The "Show notes" switch
 * lives in the transport. It imports nothing heavier than the avatar and that
 * hook: the Video tab's main chunk carries its rules.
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

/* ── Placement ───────────────────────────────────────────────────────── */

/** The gap between the court card (or the board) and the note under it. */
const NOTE_GAP = 20;
/** The note's column: the scoreboard's width on the D4 board. */
export const ROOM_NOTE_WIDTH = 320;
/** Where the note sits with nothing to stack under and no corner of its own. */
const NOTE_FALLBACK = { left: 24, top: 24 } as const;

/** Where the note's own corner is remembered, once the viewer has moved it. */
export const ROOM_NOTE_ANCHOR_STORAGE_KEY = "film-room:note-anchor";

/** One object in the room's stack, at rest: its corner, pixels and size. */
export interface RoomStackObject {
  anchor: BoardAnchor;
  position: BoardPosition;
  size: BoardSize;
}

/**
 * The room's stack the note joins: the board, and the court card while it is
 * shown (null with the court off). Null for an object not yet measured.
 */
export interface RoomStack {
  board: RoomStackObject | null;
  court: RoomStackObject | null;
}

/**
 * What the note stacks against in a corner: the court when it rests there,
 * else the board when it does — or, for a note with no corner of its own,
 * the foot of the stack wherever it is (the court, or the board with the
 * court off). Null for a corner nothing else rests in.
 */
function stackFoot(
  stack: RoomStack,
  corner: BoardAnchor | null,
): RoomStackObject | null {
  if (corner === null) return stack.court ?? stack.board;
  if (stack.court?.anchor === corner) return stack.court;
  if (stack.board?.anchor === corner) return stack.board;
  return null;
}

/**
 * The note stacked against one object: 20px under it in a top corner, 20px
 * above it in a bottom one (the stack grows away from its corner, as the
 * court does from the board), on the column's outer edge — the board's left
 * edge on the left (T2b), its right edge on the right.
 */
export function noteStackSlot(
  above: RoomStackObject,
  note: BoardSize,
  room: BoardSize,
): BoardPosition {
  const [row, column] = above.anchor.split("-") as [
    "top" | "bottom",
    "left" | "right",
  ];
  const left =
    column === "left"
      ? above.position.left
      : above.position.left + above.size.width - note.width;
  const top =
    row === "top"
      ? above.position.top + above.size.height + NOTE_GAP
      : above.position.top - NOTE_GAP - note.height;
  return clampBoardPosition({ left, top }, note, room);
}

/**
 * Where the note rests. With no corner of its own (`null`, a viewer who never
 * moved it) it is the foot of the room's stack: under the court card, or
 * under the board with the court off (T2c). Dropped into a corner the board
 * or the court rests in, it stacks against that object rather than over it;
 * dropped into an empty corner, it takes that corner with the board's
 * clearances.
 */
export function noteRest(
  noteAnchor: BoardAnchor | null,
  stack: RoomStack,
  note: BoardSize,
  room: BoardSize,
  insets: BoardInsets = BASE_BOARD_INSETS,
): BoardPosition {
  const foot = stackFoot(stack, noteAnchor);
  if (foot) return noteStackSlot(foot, note, room);
  if (noteAnchor === null)
    return clampBoardPosition({ ...NOTE_FALLBACK }, note, room);
  return anchorPosition(noteAnchor, note, room, insets);
}

/** Before the first measurement: under the stack's foot, assuming a left column. */
function noteFallback(stack: RoomStack): BoardPosition {
  const foot = stack.court ?? stack.board;
  if (!foot) return { ...NOTE_FALLBACK };
  return {
    left: foot.position.left,
    top: foot.position.top + foot.size.height + NOTE_GAP,
  };
}

/**
 * The fade behind the note, kept on the note's side of the room and as wide
 * as it needs to reach past the note: 520px for a note in either top corner
 * (D4), wider as it is moved in towards the middle.
 */
const NOTE_FADE_MIN = 520;
/** How far the fade runs on past the note's far edge (24 + 320 + 176 = 520). */
const NOTE_FADE_PAST = 176;

export function noteFade(
  at: BoardPosition,
  note: BoardSize,
  room: BoardSize | null,
): { side: "left" | "right"; width: number } {
  const right = room !== null && at.left + note.width / 2 > room.width / 2;
  const reach = right ? (room?.width ?? 0) - at.left : at.left + note.width;
  return {
    side: right ? "right" : "left",
    width: Math.max(NOTE_FADE_MIN, Math.round(reach + NOTE_FADE_PAST)),
  };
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
  onBack,
  leaving = false,
}: {
  opening: RoomPlaylistOpening;
  onPlayFirst: () => void;
  /**
   * Brought back by the note line's "Read" over a point (Cj 2026-12-16): the
   * one control returns to that point instead of starting the playlist.
   */
  onBack?: () => void;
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
        aria-label="Playlist"
        data-film-room-opening={opening.id}
        data-leaving={out}
        inert={leaving}
        aria-hidden={leaving ? true : undefined}
        // Centred in the room above the transport block (its 140px foot).
        className="room-opening-text pointer-events-none absolute top-0 bottom-[140px] left-16 flex w-[420px] max-w-[calc(100%-128px)] flex-col justify-center"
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
            onClick={onBack ?? onPlayFirst}
            className={cn(advButton("primary", "md"), "pointer-events-auto")}
          >
            <Play
              aria-hidden="true"
              className="size-[11px]"
              fill="currentColor"
              strokeWidth={1.5}
            />
            {onBack ? "Back to this point" : "Play the first point"}
          </button>
          {!onBack && (
            <span className="text-micro" style={{ color: "var(--on-dark)" }}>
              or pick a point from the list
            </span>
          )}
        </div>
      </section>
    </>
  );
}

/**
 * The open playlist's note as one line in the room (A): the writer's avatar,
 * "Playlist note." and the first line, then "Read", which pauses and brings
 * the opening back over this point. The notice strip's anatomy on film: 11px
 * at 1.6, one line never wrapped, the lead in the strong ink. Its button
 * keeps the press to itself, so it neither starts a drag of the stack nor
 * counts as a click on the film.
 */
function RoomPlaylistLine({
  opening,
  onRead,
  spaced,
}: {
  opening: RoomPlaylistOpening;
  onRead: () => void;
  /** Under a point's note: a little air between the two. */
  spaced: boolean;
}) {
  return (
    <div
      data-film-room-playlist-line=""
      className={cn(
        "flex items-center gap-2 text-[11px] leading-[1.6]",
        spaced && "mt-3",
      )}
      style={{ textShadow: ON_FILM_TEXT_SHADOW }}
    >
      {opening.author ? (
        <PersonAvatar
          initials={opening.author.initials}
          photoUrl={opening.author.photoUrl}
          className={cn("size-[18px] shrink-0 text-[9px]", DARK_AVATAR)}
        />
      ) : null}
      {/* Not stretched: "Read" sits right after the words, not at the far
          edge of the note's column. */}
      <p className="min-w-0 truncate" style={{ color: "var(--on-dark)" }}>
        <span
          className="font-medium"
          style={{ color: "var(--on-dark-strong)" }}
        >
          Playlist note.
        </span>{" "}
        {opening.note}
      </p>
      <button
        type="button"
        aria-label="Read the playlist note"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onRead();
        }}
        className="focus-room shrink-0 cursor-pointer font-medium underline underline-offset-2"
        style={{ color: "var(--on-dark-strong)" }}
      >
        Read
      </button>
    </div>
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

/**
 * The room's "Read" state (A): which playlist's opening was asked for over a
 * point, and whether the film has been seen paused since. Read pauses the
 * film and asks in one click, but the room hears the pause a moment later,
 * so the opening closes on the film playing only after that pause was seen.
 * The same object back means no change.
 */
export type RoomReading = { id: string; paused: boolean } | null;

export function readingStep(
  reading: RoomReading,
  openingId: string | null,
  playing: boolean,
): RoomReading {
  if (reading === null) return null;
  if (openingId !== reading.id) return null;
  if (!reading.paused && !playing) return { id: reading.id, paused: true };
  if (reading.paused && playing) return null;
  return reading;
}

/** The fade's width follows the note into its corner on the same glide. */
const FADE_SETTLE_CLASS =
  "transition-[width] duration-[360ms] ease-[var(--ease-out-expo)] motion-reduce:transition-none";

/**
 * A point's note while it plays (D4): the words, then one line — avatar,
 * name, and the reply count only when there are replies. A soft fade sits
 * behind it on its side of the room and moves with it.
 *
 * It moves on the room's one mechanic (`use-corner-drag.ts`): dragged, or
 * nudged by the arrow keys once focused, with a ghost of the corner it will
 * land in, and its corner remembered under its own key. Until the viewer
 * drops it somewhere it has no corner (`data-note-anchor="follow"`) and
 * stacks under the court card, or under the board with the court off.
 *
 * The note itself is the handle, and it takes the pointer only for a drag: a
 * press that does not travel 3px is a click, and a click on the note is
 * still a click on the film — `onTogglePlay`, as the video's own.
 */
export function FilmRoomNote({
  note,
  stack,
  onTogglePlay,
  playlistLine,
}: {
  /** The point's note, or null when only the playlist's line rides here. */
  note: RoomPointNote | null;
  /**
   * The open playlist's one line (A, Cj 2026-12-16), under the point's note
   * in the same stack, so it moves and hides with it.
   */
  playlistLine?: {
    opening: RoomPlaylistOpening;
    onRead: () => void;
  } | null;
  /** The board and the court the note stacks under. Memoize it. */
  stack: RoomStack;
  /** A plain click on the note plays or pauses the film. */
  onTogglePlay?: () => void;
}) {
  const hintId = useId();
  const rest = useCallback(
    (at: BoardAnchor | null, size: BoardSize, room: BoardSize) =>
      noteRest(at, stack, size, room, BASE_BOARD_INSETS),
    [stack],
  );
  const announce = useCallback(
    (at: BoardAnchor) => `Note in the ${ANCHOR_LABEL[at]} corner.`,
    [],
  );
  const move = useCornerDrag({
    storageKey: ROOM_NOTE_ANCHOR_STORAGE_KEY,
    // Null, not a corner: a viewer who never moved the note sees it in the
    // stack, wherever the board and the court are.
    defaultAnchor: null,
    rest,
    fallback: noteFallback(stack),
    announce,
  });
  const size = move.sizes?.self ?? { width: ROOM_NOTE_WIDTH, height: 0 };
  const fade = noteFade(move.position, size, move.sizes?.room ?? null);

  // Where the press began, so a click that is really the end of a drag does
  // not also play or pause the film. Null for a press that continued a
  // keyboard hold: that one is finishing a move.
  const press = useRef<{ x: number; y: number } | null>(null);

  return (
    <>
      <div
        aria-hidden="true"
        data-film-room-fade="note"
        data-fade-side={fade.side}
        className={cn(
          "pointer-events-none absolute inset-y-0 max-w-full",
          fade.side === "left" ? "left-0" : "right-0",
          !move.free && move.placed && FADE_SETTLE_CLASS,
        )}
        style={{
          width: fade.width,
          background: `linear-gradient(to ${fade.side === "left" ? "right" : "left"}, rgba(0,0,0,0.66), rgba(0,0,0,0.36) 50%, rgba(0,0,0,0))`,
        }}
      />
      {move.ghost && (
        <div
          aria-hidden="true"
          data-film-note-ghost=""
          className={cn(
            "pointer-events-none absolute rounded-[var(--radius-element)] bg-white/[0.06] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.28)]",
            SETTLE_CLASS,
          )}
          style={{
            left: move.ghost.left,
            top: move.ghost.top,
            width: size.width,
            height: size.height,
          }}
        />
      )}
      <section
        {...move.containerProps}
        aria-label="Note on this point"
        aria-describedby={hintId}
        data-film-room-note=""
        data-note-anchor={move.anchorAttr}
        className={cn(
          "absolute max-w-[calc(100%-48px)] touch-none rounded-[var(--radius-element)] select-none",
          move.free
            ? "cursor-grabbing"
            : cn("cursor-grab", move.placed && SETTLE_CLASS),
          // Held is the focus outline at full weight, as on the board (R6).
          move.held && "shadow-[var(--focus-ring)]",
        )}
        style={{
          left: move.position.left,
          top: move.position.top,
          width: ROOM_NOTE_WIDTH,
        }}
        onPointerDown={(e) => {
          press.current =
            e.button === 0 && !move.held
              ? { x: e.clientX, y: e.clientY }
              : null;
          move.handleProps.onPointerDown(e);
        }}
        onPointerMove={move.handleProps.onPointerMove}
        onPointerUp={move.handleProps.onPointerUp}
        onPointerCancel={move.handleProps.onPointerCancel}
        onLostPointerCapture={move.handleProps.onLostPointerCapture}
        onClick={(e) => {
          const from = press.current;
          press.current = null;
          if (!from) return;
          if (Math.hypot(e.clientX - from.x, e.clientY - from.y) >= 3) return;
          onTogglePlay?.();
        }}
      >
        <span id={hintId} className="sr-only">
          Drag the note to move it, or press the arrow keys to nudge it 8 pixels
          at a time — 40 with Shift. Space picks it up and drops it into the
          nearest corner; Escape cancels the move.
        </span>
        <span aria-live="polite" className="sr-only">
          {move.announcement && (
            <span key={move.announcement.seq}>{move.announcement.text}</span>
          )}
        </span>
        {note && (
          <>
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
                style={{
                  color: "var(--on-dark)",
                  textShadow: ON_FILM_TEXT_SHADOW,
                }}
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
          </>
        )}
        {playlistLine && (
          <RoomPlaylistLine
            opening={playlistLine.opening}
            onRead={playlistLine.onRead}
            spaced={note !== null}
          />
        )}
      </section>
    </>
  );
}
