"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

import { NOTE_MAX_LENGTH } from "@/lib/data/point-notes-logic";
import type { NoteAuthor, PointNote } from "@/lib/data/point-notes";
import { cn } from "@/lib/utils";
import { PersonAvatar } from "@/components/ui/person-avatar";
import { useOptionalWorkspace } from "@/components/dashboard/workspace-provider";

import {
  BASE_BOARD_INSETS,
  type BoardAnchor,
  type BoardPosition,
  type BoardSize,
} from "./board-position";
import { NotesGlyph } from "./film-glyphs";
import { NOTE_CHAT_COPY, NoteField } from "./note-chat";
import { SnugText } from "./snug-text";
import { useReadPointNotes } from "./use-read-point-notes";

/**
 * A point's notes in the fullscreen room (Cj 2026-12-25): dark bubbles that
 * slide in from the left under the court while the point plays, at most two
 * at a time, and are gone before it ends. Paused, the newest stay with a small
 * button to add one, which brings the whole conversation to the middle of the
 * film to write in (`talking`). Escape, a press on the film or playing sends
 * it back.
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
const BUTTON_HEIGHT = 32;
/** The conversation in the middle: its widest, and the least space around it. */
const TALK_WIDTH = 440;
const TALK_MARGIN = 24;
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

/**
 * Whether a conversation of these notes may be taller than `height`, judged by
 * its words: too tall scrolls, and a scroller would cut off the notes on
 * their way to the middle, so it is one only then.
 */
export function talkOverflows(
  bodies: readonly string[],
  height: number,
): boolean {
  const lines = (body: string) =>
    body
      .split("\n")
      .reduce((n, line) => n + Math.max(1, Math.ceil(line.length / 45)), 0);
  // 27px of name and padding, and the 8px between two.
  const tall = bodies.reduce((sum, body) => sum + lines(body) * 20 + 35, 0);
  return tall + 40 > height;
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
  /** Offers to add one when paused; off while the match is being checked. */
  canWrite: boolean;
  stack: RoomStack;
  room: BoardSize;
}) {
  const still = useReducedMotion();
  const viewer = useOptionalWorkspace()?.viewer ?? null;
  const place = notesPlace(stack, room);
  const ready = place !== null && notes.status === "ready";

  // The point the conversation is in the middle for, until the film moves on.
  const [talkingOn, setTalkingOn] = useState<string | null>(null);
  if (talkingOn !== null && (playing || talkingOn !== pointId || !canWrite)) {
    setTalkingOn(null);
  }
  const talking = talkingOn === pointId && !playing && canWrite;

  const here = notes.notes.filter((n) => n.pointId === pointId);
  // Paused, as many of the newest as fit over the button: two under the court,
  // three with the court away. Talking, all of them.
  const height = place?.height ?? 0;
  const button = canWrite && !playing && !talking && height >= BUTTON_HEIGHT;
  const fits = Math.max(
    1,
    Math.floor((height - (button ? BUTTON_HEIGHT : 0)) / BUBBLE_STEP),
  );
  const [from, to] = playing
    ? notesWhilePlaying(here.length, duration, elapsed)
    : [
        talking
          ? 0
          : Math.max(0, here.length - Math.min(fits, stack.court ? 2 : 3)),
        here.length,
      ];
  const scrolls =
    talking &&
    talkOverflows(
      here.map((n) => n.body),
      room.height - TRANSPORT_HEIGHT - TALK_MARGIN,
    );

  const listRef = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (scrolls && list) list.scrollTop = list.scrollHeight;
  }, [scrolls, here.length]);

  // Closed by hand, focus goes back to the button that opened it.
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [handBack, setHandBack] = useState(false);
  const stopTalking = () => {
    setTalkingOn(null);
    setHandBack(true);
  };
  useEffect(() => {
    if (handBack) buttonRef.current?.focus({ preventScroll: true });
  }, [handBack]);
  // Before the room's own Escape, which would leave full screen.
  useEffect(() => {
    if (!talking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      setTalkingOn(null);
      setHandBack(true);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [talking]);
  useReadPointNotes(ready && to > from ? pointId : null);
  if (!ready) return null;

  const talkWidth = Math.min(TALK_WIDTH, room.width - TALK_MARGIN * 2);
  return (
    <>
      <AnimatePresence>
        {talking && (
          <motion.div
            key="veil"
            data-room-veil=""
            aria-hidden="true"
            onClick={stopTalking}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.24, ease: EASE }}
            className="pointer-events-auto absolute inset-0 bg-black/50"
          />
        )}
      </AnimatePresence>
      <section
        aria-label="Notes on this point"
        data-film-room-notes={
          talking ? "talking" : playing ? "playing" : "paused"
        }
        // The film under it keeps every click that is not a control's.
        className={cn(
          "pointer-events-none absolute flex flex-col items-start",
          talking && "justify-center",
        )}
        style={
          talking
            ? {
                top: TALK_MARGIN,
                bottom: TRANSPORT_HEIGHT,
                left: (room.width - talkWidth) / 2,
                width: talkWidth,
              }
            : { ...place.style, width: NOTES_WIDTH }
        }
      >
        <ul
          ref={listRef}
          className={cn(
            "flex w-full flex-col items-start gap-2",
            scrolls && "pointer-events-auto min-h-0 overflow-y-auto",
          )}
        >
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
                  className="flex max-w-full shrink-0 items-end gap-2"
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
                        talking ? "block" : "line-clamp-4",
                        "max-w-full text-[13px] leading-5 break-words whitespace-pre-line",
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
        {button && (
          <button
            ref={buttonRef}
            type="button"
            onClick={() => {
              setHandBack(false);
              setTalkingOn(pointId);
            }}
            className={cn(
              "note-word-in focus-room pointer-events-auto inline-flex h-8 cursor-pointer items-center gap-2 rounded-[var(--radius-element)] bg-[rgba(13,13,13,0.8)] pr-3 pl-2.5 text-[12px] font-medium text-white transition-colors duration-[var(--duration-hover)] hover:bg-[rgba(38,38,38,0.92)]",
              // Under the bubbles, past their pictures, or the corner's edge.
              here.length > 0 && "mt-2 ml-[30px]",
            )}
          >
            <span aria-hidden="true" className="size-3.5">
              <NotesGlyph on />
            </span>
            Add a note
          </button>
        )}
        {talking && (
          <motion.div
            initial={{ opacity: 0, y: still ? 0 : 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.36, ease: EASE }}
            className={cn(
              "pointer-events-auto shrink-0",
              here.length > 0 ? "mt-3 ml-[30px] w-[calc(100%-30px)]" : "w-full",
            )}
          >
            <NoteField
              tone="film"
              autoFocus
              placeholder="Add a note…"
              maxLength={NOTE_MAX_LENGTH}
              onSend={(body) => notes.onSend(pointId, body)}
            />
          </motion.div>
        )}
      </section>
    </>
  );
}
