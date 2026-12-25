"use client";

import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

import {
  NOTE_MAX_LENGTH,
  normalizeNoteBody,
} from "@/lib/data/point-notes-logic";
import type { NoteAuthor, PointNote } from "@/lib/data/point-notes";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";
import { PersonAvatar } from "@/components/ui/person-avatar";
import { useOptionalWorkspace } from "@/components/dashboard/workspace-provider";

import {
  BASE_BOARD_INSETS,
  type BoardAnchor,
  type BoardPosition,
  type BoardSize,
} from "./board-position";
import { isSubmitKey, NOTE_CHAT_COPY } from "./note-chat";
import { SnugText } from "./snug-text";
import { useReadPointNotes } from "./use-read-point-notes";

/**
 * A point's notes in the fullscreen room (Cj 2026-12-25): dark bubbles that
 * slide in from the left under the court while the point plays, at most two
 * at a time, and are gone before it ends. Paused, the newest stay and the
 * viewer's next one waits under them: an empty bubble that grows with its
 * words (`NoteDraft`).
 *
 * Everyone is on the left here, the viewer's own marked "You": the film is
 * the page and the notes keep to its edge. Who has seen a note, deleting one
 * and the older ones are the This point card's.
 */

/** The point notes the room reads, as the Video tab loaded them. */
export interface RoomNotes {
  status: "loading" | "ready" | "error";
  notes: readonly PointNote[];
  authors: ReadonlyMap<string, NoteAuthor>;
  viewerId: string | null;
  onSend: (pointId: string, body: string) => void;
  onResend: (noteId: string) => void;
}

/* ── When ────────────────────────────────────────────────────────────────── */

/** The first is in by here, at the latest; earlier on a short point. */
const FIRST_AT_SECONDS = 0.5;
/** Every note is gone by this part of the point. */
const GONE_BY = 0.9;
/** The least time between one note and the next. */
const STEP_SECONDS = 1.6;
const AT_ONCE = 2;

/**
 * Which of a point's notes are up `elapsed` seconds into it: `[from, to)` over
 * the notes, oldest first. They arrive one by one, evenly, a third pushing the
 * oldest out; a point too short for all of them shows its newest one or two.
 */
export function notesWhilePlaying(
  count: number,
  duration: number,
  elapsed: number,
): [from: number, to: number] {
  const start = Math.min(duration * 0.05, FIRST_AT_SECONDS);
  const end = duration * GONE_BY;
  if (count === 0 || elapsed < start || elapsed >= end) return [0, 0];
  const fits = Math.max(1, Math.floor((end - start) / STEP_SECONDS) - 1);
  const shown = Math.min(count, fits);
  const step = (end - start) / (shown + 1);
  const arrived = Math.min(shown, Math.floor((elapsed - start) / step) + 1);
  const first = count - shown;
  return [first + Math.max(0, arrived - AT_ONCE), first + arrived];
}

/* ── Where ───────────────────────────────────────────────────────────────── */

/** One object in the room's stack, at rest: its corner, pixels and size. */
export interface RoomStackObject {
  anchor: BoardAnchor;
  position: BoardPosition;
  size: BoardSize;
}

/**
 * What the notes rest against: the board, and the court card while it is shown
 * (null with the court off). Null for an object not yet measured.
 */
export interface RoomStack {
  board: RoomStackObject | null;
  court: RoomStackObject | null;
}

const NOTE_GAP = 20;
const NOTES_WIDTH = 350;
const FIELD_HEIGHT = 40;
/** The match's name over the transport starts here; the notes stop short of it. */
const TRANSPORT_HEIGHT = 130;
/** A one-line bubble and the space under it. */
const BUBBLE_STEP = 56;

/**
 * The notes' box: under the court card, or under the board with the court
 * off, growing away from the corner those rest in, on their outer edge. Edges
 * rather than a top and a left, so nothing has to be measured to grow upwards.
 * `height` is what is left before the transport.
 */
export function notesPlace(
  stack: RoomStack,
  room: BoardSize,
): { style: React.CSSProperties; height: number } | null {
  const foot = stack.court ?? stack.board;
  if (!foot) return null;
  const [row, column] = foot.anchor.split("-");
  const top = foot.position.top + foot.size.height + NOTE_GAP;
  const bottom = room.height - foot.position.top + NOTE_GAP;
  const across =
    column === "left"
      ? { left: foot.position.left }
      : { right: room.width - foot.position.left - foot.size.width };
  return row === "top"
    ? {
        style: { top, ...across },
        height: room.height - TRANSPORT_HEIGHT - top,
      }
    : {
        style: { bottom, ...across },
        height: room.height - BASE_BOARD_INSETS.top - bottom,
      };
}

/* ── Drawing ─────────────────────────────────────────────────────────────── */

const EASE = [0.23, 1, 0.32, 1] as const;

export function FilmRoomNotes({
  notes,
  pointId,
  duration,
  elapsed,
  playing,
  canWrite,
  stack,
  room,
}: {
  notes: RoomNotes;
  /** The point the film is in. */
  pointId: string;
  /** Its length, and how far in the film is, in seconds. */
  duration: number;
  elapsed: number;
  playing: boolean;
  /** The draft is there when paused; off while the match is being checked. */
  canWrite: boolean;
  stack: RoomStack;
  room: BoardSize;
}) {
  const still = useReducedMotion();
  const viewer = useOptionalWorkspace()?.viewer ?? null;
  const place = notesPlace(stack, room);
  const ready = place !== null && notes.status === "ready";

  const height = place?.height ?? 0;
  const writes = canWrite && !playing && height >= FIELD_HEIGHT;

  const here = notes.notes.filter((n) => n.pointId === pointId);
  // Paused, as many of the newest as fit over the draft: two under the court,
  // three with the court away.
  const fits = Math.max(
    1,
    Math.floor((height - (writes ? FIELD_HEIGHT : 0)) / BUBBLE_STEP),
  );
  const [from, to] = playing
    ? notesWhilePlaying(here.length, duration, elapsed)
    : [
        Math.max(0, here.length - Math.min(fits, stack.court ? 2 : 3)),
        here.length,
      ];

  useReadPointNotes(ready && to > from ? pointId : null);
  if (!ready) return null;

  return (
    <section
      aria-label="Notes on this point"
      data-film-room-notes={playing ? "playing" : "paused"}
      // The film under it keeps every click that is not a control's.
      className="pointer-events-none absolute flex flex-col items-start"
      style={{ ...place.style, width: NOTES_WIDTH }}
    >
      <ul className="flex w-full flex-col items-start gap-2">
        <AnimatePresence mode="popLayout">
          {here.slice(from, to).map((note) => {
            const mine = note.authorId === notes.viewerId;
            const author = notes.authors.get(note.authorId) ?? null;
            // The viewer's own mark comes with the page, so a first note
            // never waits for a picture.
            const mark = mine && viewer ? viewer : author;
            return (
              <motion.li
                key={note.clientKey ?? note.id}
                layout={still ? false : "position"}
                initial={{ opacity: 0, x: still ? 0 : -16 }}
                animate={{
                  opacity: 1,
                  x: 0,
                  transition: { duration: 0.36, ease: EASE },
                }}
                exit={{
                  opacity: 0,
                  x: still ? 0 : -10,
                  transition: { duration: 0.2, ease: "easeIn" },
                }}
                transition={{ duration: 0.36, ease: EASE }}
                data-room-note={note.id}
                className="flex max-w-full items-end gap-2"
              >
                <PersonAvatar
                  initials={mark?.initials ?? "?"}
                  photoUrl={mark?.avatarUrl ?? null}
                  className="size-[22px] bg-[rgba(38,38,38,0.92)] text-[9px] text-[var(--on-dark-strong)]"
                  eager
                />
                <div className="w-fit min-w-0 rounded-[var(--radius-card)] rounded-bl-[var(--radius-cell)] bg-[rgba(13,13,13,0.8)] px-3 pt-1.5 pb-[7px]">
                  <p className="truncate text-[11px] leading-[14px] text-[var(--on-dark)]">
                    {mine ? "You" : (author?.name ?? "Teammate")}
                  </p>
                  {/* The whole of a long one is on the This point card. */}
                  <SnugText
                    className={cn(
                      "line-clamp-4 max-w-full text-[13px] leading-5 break-words whitespace-pre-line",
                      note.delivery === "failed"
                        ? "text-[var(--on-dark-muted)]"
                        : "text-white",
                    )}
                  >
                    {note.body}
                  </SnugText>
                  {note.delivery === "failed" && (
                    <button
                      type="button"
                      onClick={() => notes.onResend(note.id)}
                      className="focus-room pointer-events-auto mt-0.5 cursor-pointer text-[11px] leading-4 font-medium text-[var(--blue)]"
                    >
                      {NOTE_CHAT_COPY.retry}
                    </button>
                  )}
                </div>
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
      {writes && (
        <NoteDraft
          // A new point starts a new one.
          key={pointId}
          viewer={viewer ?? notes.authors.get(notes.viewerId ?? "") ?? null}
          className={here.length > 0 ? "mt-2" : undefined}
          onSend={(body) => notes.onSend(pointId, body)}
        />
      )}
    </section>
  );
}

const DRAFT_PLACEHOLDER = "Type here…";

/**
 * The viewer's next note, already a bubble in the chat: as wide as its words,
 * then as tall, up to five lines. A hidden copy of the words gives it that
 * size, since a textarea has none of its own.
 */
function NoteDraft({
  viewer,
  className,
  onSend,
}: {
  viewer: { initials: string; avatarUrl: string | null } | null;
  className?: string;
  onSend: (body: string) => void;
}) {
  const [draft, setDraft] = useState("");
  const ready = normalizeNoteBody(draft) !== null;
  const send = () => {
    if (!ready) return;
    onSend(draft);
    setDraft("");
  };
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      className={cn("note-word-in flex max-w-full items-end gap-2", className)}
    >
      <PersonAvatar
        initials={viewer?.initials ?? "?"}
        photoUrl={viewer?.avatarUrl ?? null}
        className="size-[22px] bg-[rgba(38,38,38,0.92)] text-[9px] text-[var(--on-dark-strong)]"
        eager
      />
      <div
        data-room-draft=""
        className="pointer-events-auto flex min-h-9 min-w-0 items-end gap-2 rounded-[var(--radius-card)] rounded-bl-[var(--radius-cell)] border border-white/15 bg-[rgba(13,13,13,0.8)] pr-1 pl-[11px] text-[13px] leading-5 transition-[border-color,box-shadow] duration-[var(--duration-hover)] focus-within:border-[var(--field-ring)] focus-within:shadow-[var(--focus-ring-field)]"
      >
        <span className="relative my-[7px] mr-2 block max-h-[100px] min-w-0 overflow-hidden">
          <span
            aria-hidden="true"
            className="invisible block pr-0.5 break-words whitespace-pre-wrap"
          >
            {draft || DRAFT_PLACEHOLDER}
            {/* Holds the line a trailing Shift+Enter opens. */}
            {"\u200b"}
          </span>
          <textarea
            rows={1}
            // The bubble draws the ring; without this the global field ring
            // draws a second one inside it.
            data-focus-ring="none"
            value={draft}
            maxLength={NOTE_MAX_LENGTH}
            placeholder={DRAFT_PLACEHOLDER}
            aria-label="Add a note"
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // Space and the arrows drive the film everywhere else; in here
              // they are text.
              e.stopPropagation();
              if (isSubmitKey(e)) {
                e.preventDefault();
                send();
              } else if (e.key === "Escape") {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
            className="absolute inset-0 size-full resize-none bg-transparent break-words whitespace-pre-wrap text-white outline-none placeholder:text-[var(--on-dark)]"
          />
        </span>
        {ready && (
          <button
            type="submit"
            // The words keep the focus, for the next one.
            onMouseDown={(e) => e.preventDefault()}
            className={cn(
              advButton("primary", "sm"),
              "note-word-in mb-[3px] h-7 shrink-0",
            )}
          >
            {NOTE_CHAT_COPY.send}
          </button>
        )}
      </div>
    </form>
  );
}
