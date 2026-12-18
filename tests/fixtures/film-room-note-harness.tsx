import { useMemo, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";

import {
  FilmRoomNote,
  FilmRoomOpening,
  playlistOpeningOf,
  roomPointNote,
  staffAuthorsOf,
  useRoomOpening,
  type RoomNotes,
  type RoomStack,
} from "@/components/dashboard/matches/match-detail/film/film-room-note";
import {
  readNotesOn,
  writeNotesOn,
} from "@/components/dashboard/matches/match-detail/film/film-room-prefs";
import { FilmTransport } from "@/components/dashboard/matches/match-detail/film/film-transport";
import { TooltipProvider } from "@/components/ui/tooltip";
import type {
  NoteAuthor,
  NoteAuthorRole,
  PointNote,
} from "@/lib/data/point-notes";

/**
 * T12: the film room's two overlays through the real `film-room-note.tsx`
 * — the rules the room decides by and the two components it draws — each in
 * a black room-sized box. The opening runs on the room's own
 * `useRoomOpening`, with "Start a point" / "Pause" standing in for the film
 * playing (the room's `pointStarted`).
 *
 * T13: where the note sits in the room's stack, moving it, and the
 * transport's "Show notes" switch remembered as `film-fullscreen.tsx`
 * remembers it (`readNotesOn` / `writeNotesOn`).
 */

declare global {
  interface Window {
    __playedFirst: number;
    __toggledPlay: number;
  }
}
window.__playedFirst = 0;
window.__toggledPlay = 0;

const COACH = "coach-1";
const PLAYER = "player-1";
/** A coach with no playlist: staff by their role alone. */
const COACH_TWO = "coach-2";
const OWNER = "owner-1";
/** A 1×1 grey pixel, standing in for a profile photo. */
const PHOTO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABSK+kcQAAAABJRU5ErkJggg==";

const authors = new Map<string, NoteAuthor>([
  [COACH, { name: "Giacomo Revelli", initials: "GR", avatarUrl: PHOTO }],
  [PLAYER, { name: "Jordan Avery", initials: "JA", avatarUrl: null }],
  [COACH_TWO, { name: "Dana Moss", initials: "DM", avatarUrl: null }],
  [OWNER, { name: "Sam Ellis", initials: "SE", avatarUrl: null }],
]);

/** `point_note_author_roles` for a team match. */
const TEAM_ROLES = new Map<string, NoteAuthorRole | null>([
  [COACH, "coach"],
  [COACH_TWO, "coach"],
  [PLAYER, "player"],
]);

function note(
  id: string,
  pointId: string,
  authorId: string,
  minute: number,
  body: string,
): PointNote {
  return {
    id,
    pointId,
    authorId,
    body,
    createdAt: `2026-12-15T10:${String(minute).padStart(2, "0")}:00.000Z`,
    editedAt: null,
  };
}

const NOTES: PointNote[] = [
  // p1: a coach's note and one reply from the player.
  note("n1", "p1", COACH, 1, "Early, flat, through the middle."),
  note("n2", "p1", PLAYER, 2, "Felt it, thanks."),
  // p2: a coach's note, nobody answered.
  note("n3", "p2", COACH_TWO, 3, "Split step late on the return."),
  // p3: an older staff note, a reply, then a newer note from a coach who
  // made no playlist: the newest wins.
  note("n4", "p3", COACH, 4, "Old thought."),
  note("n5", "p3", PLAYER, 5, "Which one?"),
  note("n6", "p3", COACH_TWO, 6, "Newest thought, nobody answered yet."),
  // p4: the player alone.
  note("n7", "p4", PLAYER, 7, "Only the player wrote here."),
  // p5: a personal match's owner.
  note("n8", "p5", OWNER, 8, "My own note on my own match."),
];

// Team match: staff are the authors whose role is owner, coach or staff.
const teamStaff = staffAuthorsOf(TEAM_ROLES);

function notesWith(over: Partial<RoomNotes> = {}): RoomNotes {
  return {
    status: "ready",
    notes: NOTES,
    authors,
    viewerId: PLAYER,
    staff: teamStaff,
    ...over,
  };
}

function Room({ id, children }: { id: string; children: ReactNode }) {
  return (
    <div
      data-testid={id}
      className="relative mb-4 h-[700px] w-[1280px] overflow-hidden bg-black"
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

function Note({
  id,
  notes,
  pointId,
}: {
  id: string;
  notes: RoomNotes;
  pointId: string;
}) {
  const drawn = roomPointNote(notes, pointId);
  return (
    <Room id={id}>
      {drawn && <FilmRoomNote note={drawn} stack={WITH_COURT} />}
    </Room>
  );
}

/**
 * The room's wiring for one note: the court switch moves it up under the
 * board, the transport's "Show notes" switch hides it and is remembered, and
 * a plain click on it is a click on the film.
 */
function StackRoom({ id }: { id: string }) {
  const [courtOn, setCourtOn] = useState(true);
  const [notesOn, setNotesOn] = useState(readNotesOn);
  const stack = useMemo(() => (courtOn ? WITH_COURT : NO_COURT), [courtOn]);
  const drawn = roomPointNote(notesWith(), "p1");
  return (
    <Room id={id}>
      <StackBoxes stack={stack} />
      {drawn && notesOn && (
        <FilmRoomNote
          note={drawn}
          stack={stack}
          onTogglePlay={() => {
            window.__toggledPlay += 1;
          }}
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

declare global {
  interface Window {
    __readPlaylist: number;
  }
}
window.__readPlaylist = 0;

/**
 * The playlist's one line in the room (A): under a point's note, or alone
 * when the point has none, and the opening brought back by "Read" with its
 * "Back to this point".
 */
function PlaylistLineRoom({ id, withNote }: { id: string; withNote: boolean }) {
  const [reading, setReading] = useState(false);
  const opening = playlistOpeningOf(
    {
      id: `pl-${id}`,
      name: "Dictating with the backhand",
      note: "Watch how early you take the backhand when you hit through the middle.",
      pointIds: ["p1", "p2", "p3"],
      createdBy: COACH,
    },
    { name: "Giacomo Revelli", initials: "GR", photoUrl: null, role: "Coach" },
  );
  const drawn = withNote ? roomPointNote(notesWith(), "p1") : null;
  return (
    <Room id={id}>
      {reading && opening ? (
        <FilmRoomOpening
          opening={opening}
          onPlayFirst={() => {}}
          onBack={() => setReading(false)}
        />
      ) : (
        <FilmRoomNote
          note={drawn}
          stack={WITH_COURT}
          onTogglePlay={() => {
            window.__toggledPlay += 1;
          }}
          playlistLine={
            opening
              ? {
                  opening,
                  onRead: () => {
                    window.__readPlaylist += 1;
                    setReading(true);
                  },
                }
              : null
          }
        />
      )}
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
    <StackRoom id="note-stack" />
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
    <PlaylistLineRoom id="playlist-line" withNote />
    <PlaylistLineRoom id="playlist-line-alone" withNote={false} />
    <Opening id="opening" note={"Watch how early you take the backhand.\n"} />
    <Opening id="opening-button" note="Play it from the top." />
    <Opening id="opening-no-role" note="Watch it." role={null} />
    <Opening id="opening-no-note" note={null} />
    <Opening id="opening-blank-note" note="   " />
    <Note id="note-reply" notes={notesWith()} pointId="p1" />
    <Note id="note-no-reply" notes={notesWith()} pointId="p2" />
    <Note id="note-newest" notes={notesWith()} pointId="p3" />
    <Note id="note-player-only" notes={notesWith()} pointId="p4" />
    <Note id="note-none" notes={notesWith()} pointId="p9" />
    <Note
      id="note-loading"
      notes={notesWith({ status: "loading" })}
      pointId="p1"
    />
    <Note id="note-error" notes={notesWith({ status: "error" })} pointId="p1" />
    <Note
      id="note-roles-failed"
      notes={notesWith({ staff: staffAuthorsOf(null) })}
      pointId="p1"
    />
    <Note
      id="note-personal"
      notes={notesWith({
        staff: staffAuthorsOf(new Map([[OWNER, "owner"]])),
      })}
      pointId="p5"
    />
    <Note id="note-mine" notes={notesWith({ viewerId: COACH })} pointId="p1" />
  </TooltipProvider>,
);
