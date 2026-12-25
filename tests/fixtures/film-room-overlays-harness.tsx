import { useEffect, useMemo, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

import {
  FilmRoomNotes,
  type RoomNotes,
  type RoomStack,
} from "@/components/dashboard/matches/match-detail/film/film-room-notes";
import {
  FilmRoomOpening,
  playlistOpeningOf,
  useRoomOpening,
} from "@/components/dashboard/matches/match-detail/film/film-room-opening";
import {
  readNotesOn,
  writeNotesOn,
} from "@/components/dashboard/matches/match-detail/film/film-room-prefs";
import { FilmTransport } from "@/components/dashboard/matches/match-detail/film/film-transport";
import {
  MatchNewsProvider,
  useMatchNews,
} from "@/components/dashboard/matches/match-news-context";
import { TooltipProvider } from "@/components/ui/tooltip";
import { parseMatchNews } from "@/lib/data/match-news";
import type { NoteAuthor, PointNote } from "@/lib/data/point-notes";

/**
 * The film room's two overlays, each in a black room-sized box. The opening
 * (`film-room-opening.tsx`) runs on the room's own `useRoomOpening`, with
 * "Start a point" / "Pause" standing in for the film playing.
 *
 * A point's notes (`film-room-notes.tsx`) are on a 10-second point with three
 * notes, in the room's stack, with the transport's court and "Show notes"
 * switches wired as `film-fullscreen.tsx` wires them. The spec moves the film
 * with `window.__film({ elapsed, playing, count })`.
 */

declare global {
  interface Window {
    __playedFirst: number;
    __filmPressed: number;
    __notesSent: string[];
    __notesResent: string[];
    __film: (at: Partial<FilmAt>) => void;
  }
}
window.__playedFirst = 0;
window.__filmPressed = 0;
window.__notesSent = [];
window.__notesResent = [];

interface FilmAt {
  elapsed: number;
  playing: boolean;
  /** How many of the point's notes there are, from the first. */
  count: number;
}

const COACH = "coach-1";
const PLAYER = "player-1";
/** A 1×1 grey pixel, standing in for a profile photo. */
const PHOTO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==";

const authors = new Map<string, NoteAuthor>([
  [COACH, { name: "Giacomo Revelli", initials: "GR", avatarUrl: PHOTO }],
  [PLAYER, { name: "Jordan Avery", initials: "JA", avatarUrl: null }],
]);

const NOTES: PointNote[] = [
  [COACH, "Early, flat, through the middle."],
  [PLAYER, "Felt it, thanks."],
  [COACH, "Now the same on the next one."],
  [PLAYER, "fail"],
].map(([authorId, body], i) => ({
  id: `n${i + 1}`,
  pointId: "p1",
  authorId,
  body,
  createdAt: `2026-12-15T10:0${i}:00.000Z`,
  editedAt: null,
  delivery: body === "fail" ? "failed" : undefined,
}));

function Room({
  id,
  height = 700,
  children,
}: {
  id: string;
  height?: number;
  children: ReactNode;
}) {
  return (
    <div
      data-testid={id}
      className="relative mb-4 w-[1280px] overflow-hidden bg-black"
      style={{ height }}
    >
      {children}
    </div>
  );
}

const BOARD = {
  anchor: "top-left" as const,
  position: { left: 24, top: 24 },
  size: { width: 236, height: 146 },
};
/** The court card in the board's column: 28px under it, its 168×296 box. */
const COURT = {
  anchor: "top-left" as const,
  position: { left: 24, top: 198 },
  size: { width: 168, height: 296 },
};
const WITH_COURT: RoomStack = { board: BOARD, court: COURT };
const NO_COURT: RoomStack = { board: BOARD, court: null };

/** Stand-ins for the board and the court, so a screenshot reads the stack. */
function StackBoxes({ stack }: { stack: RoomStack }) {
  return (
    <>
      {[stack.board, stack.court].map(
        (o, i) =>
          o && (
            <div
              key={i}
              aria-hidden="true"
              data-stack-box={i === 0 ? "board" : "court"}
              className="absolute rounded-[var(--radius-element)] bg-white/[0.08]"
              style={{ ...o.position, ...o.size }}
            />
          ),
      )}
    </>
  );
}

/** The point's notes are unread until the room has had them on screen. */
const NEWS = parseMatchNews(
  {
    playlists: [],
    notes: [
      {
        id: "n1",
        match_id: "match-1",
        point_id: "p1",
        body: "Early, flat, through the middle.",
        at: "2026-12-15T10:00:00.000Z",
        read: false,
        replied: false,
        for_me: true,
        seat_two: false,
        player1_name: "Lee",
        player2_name: "Vargas",
        actor_id: COACH,
        actor_name: "Giacomo Revelli",
        actor_avatar_path: null,
        playlist_ids: [],
      },
    ],
  },
  (path) => path,
);

function Unread() {
  return (
    <output data-testid="unread" className="sr-only">
      {useMatchNews().pointIds.size}
    </output>
  );
}

function NotesRoom({ id }: { id: string }) {
  const [courtOn, setCourtOn] = useState(true);
  const [notesOn, setNotesOn] = useState(readNotesOn);
  const [film, setFilm] = useState<FilmAt>({
    elapsed: 0,
    playing: true,
    count: 3,
  });
  useEffect(() => {
    window.__film = (at) => setFilm((prev) => ({ ...prev, ...at }));
  }, []);
  const stack = useMemo(() => (courtOn ? WITH_COURT : NO_COURT), [courtOn]);
  const notes: RoomNotes = {
    status: "ready",
    notes: NOTES.slice(0, film.count),
    authors,
    viewerId: PLAYER,
    onSend: (pointId, body) => window.__notesSent.push(`${pointId}: ${body}`),
    onResend: (noteId) => window.__notesResent.push(noteId),
  };
  return (
    <Room id={id} height={800}>
      <button
        type="button"
        aria-label="The film"
        className="absolute inset-0"
        onClick={() => {
          window.__filmPressed += 1;
        }}
      />
      <StackBoxes stack={stack} />
      {notesOn && (
        <FilmRoomNotes
          notes={notes}
          pointId="p1"
          duration={10}
          elapsed={film.elapsed}
          playing={film.playing}
          canWrite
          stack={stack}
          room={{ width: 1280, height: 800 }}
        />
      )}
      <FilmTransport
        title="Lee v Vargas"
        subtitle={null}
        position={{ index: 1, total: 4 }}
        segments={[]}
        duration={100}
        currentTime={10}
        playing={false}
        muted={false}
        rate={1}
        looping={false}
        skippingDeadTime={false}
        saved={false}
        canStep
        courtOn={courtOn}
        previewSource={{ url: null, generation: 0 }}
        onSeek={() => {}}
        onTogglePlay={() => {}}
        onStep={() => {}}
        onToggleSkipDeadTime={() => {}}
        onCycleRate={() => {}}
        onToggleLoop={() => {}}
        onToggleMute={() => {}}
        onToggleCourt={() => setCourtOn((v) => !v)}
        notesOn={notesOn}
        onToggleNotes={() => {
          const next = !notesOn;
          setNotesOn(next);
          writeNotesOn(next);
        }}
        onExit={() => {}}
      />
    </Room>
  );
}

function Opening({
  id,
  note,
  role = "Coach",
}: {
  id: string;
  note: string | null;
  role?: string | null;
}) {
  const [started, setStarted] = useState(false);
  const opening = playlistOpeningOf(
    {
      id: `pl-${id}`,
      name: "Dictating with the backhand",
      note,
      pointIds: ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9"],
      createdBy: COACH,
    },
    { name: "Giacomo Revelli", initials: "GR", photoUrl: null, role },
  );
  const { shown, dismiss } = useRoomOpening(opening, started);
  return (
    <Room id={id}>
      {shown && opening && (
        <FilmRoomOpening
          opening={opening}
          onPlayFirst={() => {
            window.__playedFirst += 1;
            dismiss();
          }}
        />
      )}
      <div className="absolute right-4 bottom-4 flex gap-2">
        <button type="button" onClick={() => setStarted(true)}>
          Start a point
        </button>
        <button type="button" onClick={() => setStarted(false)}>
          Pause
        </button>
      </div>
    </Room>
  );
}

createRoot(document.getElementById("root")!).render(
  <TooltipProvider>
    <MatchNewsProvider news={NEWS}>
      <NotesRoom id="notes" />
      <Unread />
    </MatchNewsProvider>
    <Room id="opening-leaving">
      <FilmRoomOpening
        opening={playlistOpeningOf(
          {
            id: "pl-leaving",
            name: "Dictating with the backhand",
            note: "Watch how early you take the backhand.",
            pointIds: ["p1"],
            createdBy: COACH,
          },
          null,
        )!}
        onPlayFirst={() => {}}
        leaving
      />
    </Room>
    <Opening id="opening" note={"Watch how early you take the backhand.\n"} />
    <Opening id="opening-button" note="Play it from the top." />
    <Opening id="opening-no-role" note="Watch it." role={null} />
    <Opening id="opening-no-note" note={null} />
    <Opening id="opening-blank-note" note="   " />
  </TooltipProvider>,
);
