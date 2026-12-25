"use client";

import { memo, useEffect, useId, useMemo, useRef, useState } from "react";
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Flag,
  Link2,
  ListPlus,
  ListVideo,
  MoreHorizontal,
  Pencil,
  Play,
} from "lucide-react";

import type { MatchPoint } from "@/lib/data/match-points-server";
import type { NoteAuthor, PointNote } from "@/lib/data/point-notes";
import {
  PLAYLIST_NOTE_MAX_LENGTH,
  type MatchPlaylist,
} from "@/lib/data/match-playlists-logic";
import {
  NOTE_MAX_LENGTH,
  noteAge,
  normalizeNoteBody,
} from "@/lib/data/point-notes-logic";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";
import { WorkspaceMark } from "@/components/dashboard/workspace-mark";
import { useOptionalWorkspace } from "@/components/dashboard/workspace-provider";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { FloatMenu, FloatMenuItem } from "@/components/ui/float-menu";
import { PersonAvatar } from "@/components/ui/person-avatar";
import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import { pointResultLabel } from "@/components/dashboard/matches/match-detail/match-filters/model";
import { useMatchFilters } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import { useMatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";

import { useOptionalMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import { useOptionalPointReport } from "@/components/dashboard/matches/match-detail/point-report-context";
import { reportPointOf } from "@/lib/data/match-verification";

import { AddToPlaylistButton, usePlaylistWrites } from "./add-to-playlist-menu";
import { lastNameOf } from "./film-list-filters";
import { readPointScore, UNREAD_SCORE, youFirstScore } from "./film-score";
import { rallyNumbering } from "./film-shots";
import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";
import { useViewerMark } from "./use-viewer-mark";

/**
 * "This point" — the card under the report player (canvas "W-E chat · tags +
 * icon row", Page 1b frame). It replaced `FilmThisPoint`'s shot table when the
 * shots moved into the point list's well.
 *
 * Top to bottom (playlists design, the card row and boards 3d/3e): a fixed
 * header — the eyebrow, the icon row (bookmark, add to playlist for staff,
 * copy link) and the point stepper; the point (winner mark, how it ended,
 * score before · set · game · shots · seconds); the notes thread under a
 * hairline, scrolling inside the card; and the reply field pinned to the
 * card's foot. The canvas's tag pills are gone (Decision 13); the tag tables
 * stay.
 *
 * In an open playlist, before a point plays — or when the strip's "Playlist
 * note" asks for it — the card's body is the playlist's note instead
 * (`PlaylistNoteBody`): staff edit it here, through the playlists context;
 * players read it and get no Edit. Replies are written on the point, here,
 * never on the note.
 *
 * It always shows the PLAYING point, like the scoreboard and the transport
 * counter beside it (T22) — only the list keeps follow-or-hold.
 *
 * Attribution (guardrails §4): who won comes from `useMatchSides()` against
 * `wonByPlayer1`, never from player1/player2 read off the point.
 *
 * Read-only reports (share page, sample match): the film tab passes no
 * `onToggleSaved`, and the card draws no bookmark — no disabled controls
 * telling a reader that this page writes. The sample passes no `notes`
 * either. A share link passes the staff notes it carries, for a point that
 * has any, with no `onSend`: the thread reads, and there is no reply field
 * (board 9).
 */

export interface NotesThread {
  status: "loading" | "ready" | "error";
  /** This point's notes, oldest first. */
  notes: PointNote[];
  authors: Map<string, NoteAuthor>;
  /** The signed-in viewer, to mark "You" and offer Delete on their own notes. */
  viewerId: string | null;
  /**
   * Absent on a share link, whose reader writes nothing: no reply field is
   * drawn.
   */
  onSend?: (body: string) => Promise<boolean>;
  onDelete: (noteId: string) => void;
  onRetry: () => void;
}

/** Notes shown before "Show N earlier" folds the rest away. */
const THREAD_TAIL = 3;

/** A note's text: the thread's and the playlist note's. */
const NOTE_BODY_CLASS =
  "mt-[3px] max-w-[66ch] text-[13px] leading-[1.55] break-words whitespace-pre-wrap text-[var(--ink-900)]";

const ICON_BUTTON =
  "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-element)] text-[var(--nav-fg)] transition-colors duration-[var(--duration-hover)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40 touch:hit-area";

export const FilmPointCard = memo(function FilmPointCard({
  point,
  position,
  matchId,
  onStep,
  onToggleSaved,
  canCopyLink = false,
  onEdit,
  onGoToFirst,
  onPlayFirst,
  notes,
  cutTotal,
  playlistNoteRequested = false,
  noteAuthors,
}: {
  /** The point the playhead is inside, or null before the first serve. */
  point: MatchPoint | null;
  /** 1-based place of the point in the applied cut, and the cut's size. */
  position: { index: number; total: number } | null;
  matchId: string;
  /** Walk the applied cut — the same step the transport takes. */
  onStep: (direction: -1 | 1) => void;
  /** Absent on a read-only report: no bookmark control is drawn. */
  onToggleSaved?: () => void;
  /** A link into the dashboard report; off on read-only reports. */
  canCopyLink?: boolean;
  /** Open Check match on this point; absent for who may not check the match. */
  onEdit?: (point: MatchPoint) => void;
  /** Seek to the applied cut's first point; absent when the cut holds none. */
  onGoToFirst?: () => void;
  /** Seek to the applied cut's first point and play it (the cover's Play). */
  onPlayFirst?: () => void;
  notes?: NotesThread;
  /**
   * How many points the applied cut holds, for the counter before a point
   * plays ("– / 9"). Passed only while a playlist is open; without it the
   * counter reads "– / –" as it always has.
   */
  cutTotal?: number;
  /**
   * The strip's "Playlist note" asked for the note while a point plays. The
   * film tab drops it when the playing point changes or the viewer steps.
   */
  playlistNoteRequested?: boolean;
  /**
   * Who wrote what on this match, for the playlist note's byline. Separate
   * from `notes`, which exists only while a point plays — the note shows
   * before one does. Absent where notes are not loaded.
   */
  noteAuthors?: Pick<NotesThread, "authors" | "viewerId">;
}) {
  // The open playlist (`?pl=`) and whether this viewer may write it. Both are
  // null with no report or no playlists provider (the share page, the
  // sample, a bare mount), so there the card is only ever a point card.
  const playlist = useOptionalMatchReport()?.state.openPlaylist ?? null;
  const writes = usePlaylistWrites();
  // Which playlist's note is open in the editor. Keyed by id, so opening
  // another playlist closes it with no reset code.
  const [editingFor, setEditingFor] = useState<string | null>(null);
  const editing = playlist !== null && editingFor === playlist.id;
  // "Read" on the strip shows the cover over this point; the point's own
  // view comes back when another point plays or on "Back to this point".
  const [readingFor, setReadingFor] = useState<string | null>(null);
  // Cleared as soon as another point plays, so coming back to the point read
  // on shows the point, not the cover again (adjusting state during render).
  const pointId = point?.id ?? null;
  const [readPointSeen, setReadPointSeen] = useState(pointId);
  if (readPointSeen !== pointId) {
    setReadPointSeen(pointId);
    if (readingFor !== null) setReadingFor(null);
  }
  const reading = point !== null && readingFor === point.id;
  // The strip (A) for anyone the note is for: a note to read, or staff who
  // can write one.
  const hasStrip =
    playlist !== null && (playlist.note !== null || writes !== null);
  const writer = useNoteWriter(
    playlist?.createdBy ?? null,
    noteAuthors?.authors,
    noteAuthors?.viewerId ?? null,
  );
  // A player has nothing to read in a playlist with no note: the slot stays
  // the card's ordinary before-a-point state rather than an empty one.
  const noteBody =
    playlist !== null &&
    (playlist.note !== null || writes !== null) &&
    (point === null || playlistNoteRequested || editing || reading);
  // Before a point plays, the playlist note keeps the header's glyphs where
  // the boards draw them, inert: there is no point for them to act on yet.
  const idleIcons = point === null && noteBody;

  return (
    <section
      aria-label="This point"
      // Which point the card is on, in the DOM: the specs assert the card
      // follows the PLAYING point while the list is held (T22).
      data-point-id={point?.id}
      // No `min-h-0`: the card stops shrinking at its own content — the
      // pinned rows plus the notes list's floor (see `Thread`) — and the
      // pane scrolls from there, rather than the thread being squeezed away
      // when the filter strip takes the height.
      className="surface-card flex flex-1 flex-col"
      style={{ padding: "12px 20px 16px" }}
    >
      <div className="flex h-7 shrink-0 items-center gap-1">
        <span className="eyebrow">
          {noteBody && playlist && !editing ? "Playlist" : "This point"}
        </span>
        <div className="flex-1" />
        {point && onToggleSaved && (
          <ChromeTooltip
            label={point.saved ? "Remove bookmark" : "Bookmark"}
            shortcut="S"
          >
            <button
              type="button"
              aria-label={
                point.saved ? "Remove bookmark" : "Bookmark this point"
              }
              aria-pressed={point.saved}
              onClick={onToggleSaved}
              className={ICON_BUTTON}
              style={point.saved ? { color: "var(--blue)" } : undefined}
            >
              <Bookmark
                className="size-3.5"
                strokeWidth={1.5}
                fill={point.saved ? "currentColor" : "none"}
              />
            </button>
          </ChromeTooltip>
        )}
        {/* Staff only, never read-only: the button decides that itself. */}
        {point && (
          <AddToPlaylistButton pointId={point.id} className={ICON_BUTTON} />
        )}
        {point && canCopyLink && (
          <CopyPointLink key={point.id} matchId={matchId} pointId={point.id} />
        )}
        {point && onEdit && (
          <ChromeTooltip label="Edit this point">
            <button
              type="button"
              aria-label="Edit this point"
              data-edit-point=""
              onClick={() => onEdit(point)}
              className={ICON_BUTTON}
            >
              <Pencil className="size-3.5" strokeWidth={1.5} />
            </button>
          </ChromeTooltip>
        )}
        {/* A verified match only: it decides itself (`FlagPointButton`). */}
        {point && <FlagPointButton point={point} />}
        {idleIcons && (
          <>
            {onToggleSaved && (
              <IdleIcon label="Bookmark this point" Icon={Bookmark} />
            )}
            {writes && <IdleIcon label="Add to playlist" Icon={ListPlus} />}
            {canCopyLink && (
              <IdleIcon label="Copy link to this point" Icon={Link2} />
            )}
          </>
        )}
        {(point || idleIcons) && (onToggleSaved || canCopyLink) && (
          <span
            aria-hidden="true"
            className="mx-1 h-3.5 w-px bg-[var(--ink-200)]"
          />
        )}
        <StepButton direction={-1} disabled={!position} onStep={onStep} />
        <span
          className="mono tabular min-w-10 text-center text-[10px] whitespace-nowrap"
          style={{ color: "var(--ink-600)" }}
        >
          {position
            ? `${position.index} / ${position.total}`
            : cutTotal
              ? `– / ${cutTotal}`
              : "– / –"}
        </span>
        <StepButton direction={1} disabled={!position} onStep={onStep} />
      </div>

      {/* One body at a time, swapped with the card's entrance (globals.css
          `.card-swap`): keyed by what it is, not by the point, so a step from
          one point to the next does not replay it. */}
      <div
        key={noteBody ? "cover" : point ? "point" : "none"}
        className="card-swap flex flex-1 flex-col"
      >
        {noteBody && playlist ? (
          <PlaylistNoteBody
            playlist={playlist}
            authors={noteAuthors?.authors}
            viewerId={noteAuthors?.viewerId ?? null}
            onSave={
              writes
                ? (draft) => writes.setPlaylistNote(playlist.id, draft)
                : undefined
            }
            editing={editing && writes !== null}
            onEditingChange={(next) => setEditingFor(next ? playlist.id : null)}
            onPlayFirst={onPlayFirst ?? onGoToFirst}
            onBack={reading ? () => setReadingFor(null) : undefined}
          />
        ) : !point ? (
          <NoPointYet onStart={onGoToFirst} showNotes={Boolean(notes)} />
        ) : (
          <>
            {/* One scroll area between the pinned header and the pinned
                reply field (Cj 2026-12-16): the playlist's strip, the point
                and its notes move together, so a long thread gets the card's
                whole height and the strip scrolls out of its way. Side by
                side the area is out of flow over a floor of about a note and
                a half; stacked, the card is content height and nothing
                scrolls here. */}
            <div className="relative flex flex-1 flex-col @min-[720px]:min-h-24">
              <div
                data-card-scroll=""
                className="flex flex-1 flex-col @min-[720px]:absolute @min-[720px]:inset-0 @min-[720px]:overflow-y-auto @min-[720px]:overscroll-contain"
              >
                {hasStrip && playlist && (
                  // The cover folds into this one line as the point takes
                  // the card (the inline row reveal), and opens back out on
                  // Read.
                  <MountReveal key={playlist.id}>
                    <div className="pt-2 pb-1">
                      <PlaylistNoteStrip
                        note={playlist.note}
                        writer={writer}
                        onEdit={
                          writes ? () => setEditingFor(playlist.id) : undefined
                        }
                        onRead={() => setReadingFor(point.id)}
                      />
                    </div>
                  </MountReveal>
                )}
                <PointSummary point={point} />
                {notes && <Thread notes={notes} inFlow />}
              </div>
            </div>
            {notes?.onSend && (
              <Composer
                key={point.id}
                onSend={notes.onSend}
                // "Reply" only once there is something to reply to.
                hasNotes={notes.notes.length > 0}
              />
            )}
          </>
        )}
      </div>
    </section>
  );
});

/**
 * The design system's inline row reveal on mount (foundations.md: height and
 * opacity together, 220ms in on --ease-out-expo; globals.css
 * `.inline-reveal`). Opens a frame after it mounts so the browser has the
 * shut state to ease from; under reduced motion it only fades.
 */
function MountReveal({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setOpen(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  return (
    <div className="inline-reveal" data-open={open ? "" : undefined}>
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}

/**
 * Before the film reaches a point (the opening seconds, or a seek into dead
 * time): the card's own anatomy, empty (empty-and-loading.md, honest zero).
 * The winner's 30px mark slot as a dashed outline, a title naming the state
 * and one line saying what lands here, plus the one way to make it appear —
 * no action when the cut holds no point to start from. Under them, where the
 * card has notes at all, their furniture drawn dimmed and inert: the
 * thread's rule and the reply field. The card keeps the shape it has while a
 * point plays instead of one row over a blank card.
 */
function NoPointYet({
  onStart,
  showNotes,
}: {
  onStart?: () => void;
  showNotes: boolean;
}) {
  return (
    <div className="flex flex-1 flex-col">
      <div className="mt-2.5 flex shrink-0 items-center gap-3">
        <span
          aria-hidden="true"
          className="size-[30px] shrink-0 rounded-[var(--radius-button)] border border-dashed border-[var(--border-field)]"
        />
        <span className="flex min-w-0 flex-1 flex-col gap-px">
          <span className="text-[13px] font-medium text-[var(--ink-900)]">
            No point playing
          </span>
          <span className="text-micro">
            Its result and notes show here once a point plays.
          </span>
        </span>
      </div>
      {onStart && (
        <button
          data-go-to-first-point=""
          type="button"
          onClick={onStart}
          className={`${TEXT_ACTION_CLASS} mt-3 w-fit shrink-0`}
        >
          Go to the first point
        </button>
      )}
      {showNotes && (
        <div
          aria-hidden="true"
          inert
          data-point-card-outline
          className="flex flex-1 flex-col opacity-50"
        >
          <div className="mt-4 flex-1 border-t border-[var(--border-hairline)] @min-[720px]:min-h-20" />
          <div className="mt-3 flex h-10 shrink-0 items-center rounded-[var(--radius-element)] border border-[var(--border-field)] pl-3 text-[12px] text-[var(--ink-600)]">
            Notes open when a point plays
          </div>
        </div>
      )}
    </div>
  );
}

/** The playlist note's words (the cover, the strip and the editor). */
export const PLAYLIST_NOTE_COPY = {
  byline: "Playlist note",
  edit: "Edit",
  label: "Playlist note",
  hint: "Players read this first, before any point plays.",
  cancel: "Cancel",
  save: "Save note",
  saveFailed: "The note didn’t save. Try again.",
  add: "Add a note",
  empty: "No note yet. Say what players should watch for.",
  stripEmpty: "None yet.",
  read: "Read",
  back: "Back to this point",
  play: "Play",
  playLabel: "Play the first point",
  shown: "Shown to players",
  hidden: "Hidden from players",
} as const;

/**
 * The card's body while a playlist's note is up: the cover (C1, Cj
 * 2026-12-16) — before any point plays, on the cued first point when the
 * playlist opens, and when the strip's "Read" asks for it — or, for staff
 * who chose Edit or "Add a note", the editor (board 3e).
 */
function PlaylistNoteBody({
  playlist,
  authors,
  viewerId,
  onSave,
  editing,
  onEditingChange,
  onPlayFirst,
  onBack,
}: {
  playlist: MatchPlaylist;
  /** The notes thread's author map, when this viewer has one. */
  authors?: Map<string, NoteAuthor>;
  viewerId: string | null;
  /** Staff only: saves through the playlists context. */
  onSave?: (draft: string) => Promise<{ ok: boolean }>;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  /** The cover's Play: the first point, playing. */
  onPlayFirst?: () => void;
  /** Reading the note over a playing point: the way back to it. */
  onBack?: () => void;
}) {
  if (editing && onSave) {
    return (
      <PlaylistNoteEditor
        initial={playlist.note ?? ""}
        onSave={onSave}
        onClose={() => onEditingChange(false)}
      />
    );
  }
  return (
    <PlaylistCover
      playlist={playlist}
      authors={authors}
      viewerId={viewerId}
      onEdit={onSave ? () => onEditingChange(true) : undefined}
      onPlayFirst={onPlayFirst}
      onBack={onBack}
    />
  );
}

/**
 * The playlist note's writer, as the card names them: the viewer's own
 * playlist reads "You" with their own photo; anyone else's reads their name
 * where the notes thread knows it, else nothing — never a guessed name. The
 * writer is the playlist's creator, the one person the row records.
 */
function useNoteWriter(
  createdBy: string | null,
  authors: Map<string, NoteAuthor> | undefined,
  notesViewerId: string | null,
): { name: string | null; initials: string | null; photoUrl: string | null } {
  const viewer = useOptionalWorkspace()?.viewer ?? null;
  const viewerId = viewer?.id ?? notesViewerId;
  const mine = createdBy !== null && createdBy === viewerId;
  const known = createdBy ? (authors?.get(createdBy) ?? null) : null;
  return {
    name: mine ? "You" : (known?.name ?? null),
    initials: (mine && viewer ? viewer.initials : known?.initials) ?? null,
    photoUrl: (mine && viewer ? viewer.avatarUrl : known?.avatarUrl) ?? null,
  };
}

/**
 * The writer as an 18px avatar: their photo, else their initials, else the
 * playlist glyph when the page does not know who wrote it. `onTint` paints
 * the disc white, for the grey strip.
 */
function NoteWriterMark({
  writer,
  onTint = false,
}: {
  writer: ReturnType<typeof useNoteWriter>;
  onTint?: boolean;
}) {
  if (!writer.initials) {
    return (
      <ListVideo
        aria-hidden="true"
        className="size-[13px] shrink-0 text-[var(--ink-400)]"
        strokeWidth={1.5}
      />
    );
  }
  return (
    <PersonAvatar
      initials={writer.initials}
      photoUrl={writer.photoUrl}
      eager
      className={cn(
        "size-[18px] shrink-0 text-[9px]",
        onTint && "bg-[var(--surface-card)]",
      )}
    />
  );
}

/** "45s", "4 min": how long a playlist's points run, end to end. */
function playTimeLabel(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}s`;
  return `${Math.round(seconds / 60)} min`;
}

/**
 * The playlist's cover (C1): what the card shows when a playlist opens. The
 * playlist's name as the heading, one line of facts (points, play time, and
 * for staff whether players see it), the note as the thing to read with its
 * writer under it, then a hairline, the first point it will play and the one
 * primary action, Play. Read over a later point (the strip's "Read"), the
 * first point gives way to "Back to this point".
 *
 * Staff get Edit, or "Add a note" on a playlist with none; a player never
 * lands here without a note (`noteBody` in the card).
 */
function PlaylistCover({
  playlist,
  authors,
  viewerId,
  onEdit,
  onPlayFirst,
  onBack,
}: {
  playlist: MatchPlaylist;
  authors?: Map<string, NoteAuthor>;
  viewerId: string | null;
  onEdit?: () => void;
  onPlayFirst?: () => void;
  onBack?: () => void;
}) {
  const { points } = useMatchData();
  const writer = useNoteWriter(playlist.createdBy, authors, viewerId);
  const listed = useMemo(() => {
    const ids = new Set(playlist.pointIds);
    return points.filter((p) => ids.has(p.id));
  }, [points, playlist.pointIds]);
  const first = listed[0] ?? null;
  const seconds = listed.reduce((t, p) => t + (p.duration ?? 0), 0);
  const count = playlist.pointIds.length;
  const facts = [
    `${count} ${count === 1 ? "point" : "points"}`,
    seconds > 0 ? playTimeLabel(seconds) : null,
    onEdit
      ? playlist.visibleToPlayers
        ? PLAYLIST_NOTE_COPY.shown
        : PLAYLIST_NOTE_COPY.hidden
      : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="flex flex-1 flex-col" data-playlist-cover="">
      <h3 className="text-title mt-2 [text-wrap:balance]">{playlist.name}</h3>
      <p className="text-micro mt-0.5">{facts}</p>

      {playlist.note !== null ? (
        <div data-playlist-note="">
          <p className="mt-4 max-w-[62ch] text-[14px] leading-[1.6] [text-wrap:pretty] break-words whitespace-pre-wrap text-[var(--ink-900)]">
            {playlist.note}
          </p>
          <div className="mt-3 flex items-center gap-2">
            <NoteWriterMark writer={writer} />
            <span className="text-micro">
              {writer.name ? `${writer.name} · ` : ""}
              {PLAYLIST_NOTE_COPY.byline}
            </span>
            {onEdit && (
              <button
                type="button"
                onClick={onEdit}
                aria-label="Edit playlist note"
                className={`${TEXT_ACTION_CLASS} ml-auto text-[12px]`}
              >
                {PLAYLIST_NOTE_COPY.edit}
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="mt-4 flex flex-col items-start gap-1">
          <p className="text-body-sm">{PLAYLIST_NOTE_COPY.empty}</p>
          {onEdit && (
            <button
              type="button"
              onClick={onEdit}
              className={TEXT_ACTION_CLASS}
            >
              {PLAYLIST_NOTE_COPY.add}
            </button>
          )}
        </div>
      )}

      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          className={`${TEXT_ACTION_CLASS} mt-5 w-fit`}
        >
          {PLAYLIST_NOTE_COPY.back}
        </button>
      ) : (
        first && (
          <div
            data-playlist-first-point=""
            className="mt-5 flex items-center gap-4 border-t border-[var(--border-hairline)] pb-0.5"
          >
            <div className="min-w-0 flex-1">
              <PointSummary point={first} />
            </div>
            {onPlayFirst && (
              <button
                type="button"
                onClick={onPlayFirst}
                aria-label={PLAYLIST_NOTE_COPY.playLabel}
                className={cn(
                  advButton("primary", "sm"),
                  "mt-3 shrink-0 gap-1.5",
                )}
              >
                <Play
                  className="size-3.5"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                {PLAYLIST_NOTE_COPY.play}
              </button>
            )}
          </div>
        )
      )}
    </div>
  );
}

/**
 * The open playlist's note while a point plays (A, Cj 2026-12-16): the
 * design system's grey notice strip at the top of the card (`primitives.md`,
 * Notice strips) — 11px at 1.6, one line never wrapped, the lead "Playlist
 * note." in medium ink-900 — with the writer's avatar where the strip's glyph
 * goes. "Read" brings the cover back over this point; with no note, staff
 * get "None yet." and "Add a note", and a player gets no strip at all.
 */
function PlaylistNoteStrip({
  note,
  writer,
  onEdit,
  onRead,
}: {
  note: string | null;
  writer: ReturnType<typeof useNoteWriter>;
  onEdit?: () => void;
  onRead: () => void;
}) {
  return (
    <div
      data-playlist-note-strip=""
      className="flex items-start gap-2 rounded-[var(--radius-element)] bg-[var(--surface-subtle)] px-3 py-2.5 text-[11px] leading-[1.6] text-[var(--ink-700)]"
    >
      <NoteWriterMark writer={writer} onTint />
      <p className="min-w-0 flex-1 truncate">
        <span className="font-medium text-[var(--ink-900)]">
          {PLAYLIST_NOTE_COPY.byline}.
        </span>{" "}
        {note ?? PLAYLIST_NOTE_COPY.stripEmpty}
      </p>
      {note !== null ? (
        <button
          type="button"
          onClick={onRead}
          aria-label="Read the playlist note"
          className={`${TEXT_ACTION_CLASS} shrink-0`}
        >
          {PLAYLIST_NOTE_COPY.read}
        </button>
      ) : (
        onEdit && (
          <button
            type="button"
            onClick={onEdit}
            className={`${TEXT_ACTION_CLASS} shrink-0`}
          >
            {PLAYLIST_NOTE_COPY.add}
          </button>
        )
      )}
    </div>
  );
}

/**
 * Staff writing the playlist note (board 3e): the label, a several-line
 * field, what the note is for, then Cancel and "Save note". Saving an empty
 * field clears the note (`normalizePlaylistNote`). A refused save keeps the
 * field and its words and says so in the hint's place.
 */
function PlaylistNoteEditor({
  initial,
  onSave,
  onClose,
}: {
  initial: string;
  onSave: (draft: string) => Promise<{ ok: boolean }>;
  onClose: () => void;
}) {
  const id = useId();
  const [draft, setDraft] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setFailed(false);
    const result = await onSave(draft);
    setSaving(false);
    if (result.ok) onClose();
    else setFailed(true);
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      className="mt-3.5 flex flex-1 flex-col gap-2.5"
    >
      <label
        htmlFor={id}
        className="text-[12px] font-medium text-[var(--ink-900)]"
      >
        {PLAYLIST_NOTE_COPY.label}
      </label>
      <textarea
        id={id}
        value={draft}
        maxLength={PLAYLIST_NOTE_MAX_LENGTH}
        // Opened by the viewer's own Edit or Add a note.
        autoFocus
        onFocus={(e) => {
          // The caret after the words, so Edit continues the note.
          const end = e.currentTarget.value.length;
          e.currentTarget.setSelectionRange(end, end);
        }}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          // Space and the arrows drive the player everywhere else on the tab;
          // inside the field they are text. Escape closes the editor.
          e.stopPropagation();
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
        className="h-24 w-full shrink-0 resize-none rounded-[var(--radius-element)] border border-[var(--border-field)] bg-[var(--surface-card)] px-3 py-[9px] text-[13px] leading-[1.55] text-[var(--ink-900)] outline-none placeholder:text-[var(--ink-500)]"
      />
      <div className="flex items-center gap-3">
        <span
          role={failed ? "alert" : undefined}
          className={cn(
            "text-micro min-w-0 flex-1",
            failed && "text-[var(--ink-900)]",
          )}
        >
          {failed ? PLAYLIST_NOTE_COPY.saveFailed : PLAYLIST_NOTE_COPY.hint}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="focus-room cursor-pointer text-[12px] font-medium text-[var(--ink-600)] transition-colors duration-[var(--duration-fast)] hover:text-[var(--ink-900)]"
        >
          {PLAYLIST_NOTE_COPY.cancel}
        </button>
        <button
          type="submit"
          disabled={saving}
          className={advButton("primary", "sm")}
        >
          {PLAYLIST_NOTE_COPY.save}
        </button>
      </div>
    </form>
  );
}

/**
 * A point with no notes: one quiet line where the first note will sit. The
 * reply field right under it does the asking ("Add a note on this point…"),
 * so there is no second title, explanation or action here — the old "Add the
 * first note" link only moved the caret to that field.
 */
function EmptyThread() {
  return (
    <p className="text-[12px] text-[var(--ink-600)]">
      No notes on this point yet.
    </p>
  );
}

/**
 * A point as a report names it: its result and who won it. The card's flag and
 * the row menu's "Flag for Advantage to review" both file this.
 */
export function flaggedPointOf(
  point: MatchPoint,
  winnerName: string,
  filterContext: Parameters<typeof pointResultLabel>[1],
) {
  return reportPointOf(
    point,
    `${pointResultLabel(point, filterContext)} · ${lastNameOf(winnerName)} won`,
  );
}

/**
 * Flag a point: the one correction on a match Verified by Advantage. It
 * opens "Something still wrong? Tell us" on this point, the report the
 * Verified fact already files for the admin queue. Drawn only where that
 * fact may report (`useOptionalPointReport`), so never on an unverified
 * match, the share page or the sample.
 */
function FlagPointButton({ point }: { point: MatchPoint }) {
  const report = useOptionalPointReport();
  const sides = useMatchSides();
  const { context: filterContext } = useMatchFilters();
  if (!report?.available) return null;
  const winner =
    point.wonByPlayer1 === sides.you.isPlayer1 ? sides.you : sides.opp;
  const label = "Flag this point for Advantage to look at";
  return (
    <ChromeTooltip label={label}>
      <button
        type="button"
        aria-label={label}
        data-flag-point=""
        onClick={() =>
          report.ask(flaggedPointOf(point, winner.name, filterContext))
        }
        className={ICON_BUTTON}
      >
        <Flag className="size-3.5" strokeWidth={1.5} />
      </button>
    </ChromeTooltip>
  );
}

/** A header glyph with no point to act on: drawn, disabled, untabbable. */
function IdleIcon({ label, Icon }: { label: string; Icon: typeof Bookmark }) {
  return (
    <button type="button" aria-label={label} disabled className={ICON_BUTTON}>
      <Icon className="size-3.5" strokeWidth={1.5} />
    </button>
  );
}

function StepButton({
  direction,
  disabled,
  onStep,
}: {
  direction: -1 | 1;
  disabled: boolean;
  onStep: (direction: -1 | 1) => void;
}) {
  const label = direction === -1 ? "Previous point" : "Next point";
  const Icon = direction === -1 ? ChevronLeft : ChevronRight;
  return (
    <ChromeTooltip label={label} shortcut={direction === -1 ? "←" : "→"}>
      <button
        type="button"
        aria-label={label}
        disabled={disabled}
        onClick={() => onStep(direction)}
        className={ICON_BUTTON}
      >
        <Icon className="size-3.5" strokeWidth={1.5} />
      </button>
    </ChromeTooltip>
  );
}

/** Copies a link that opens this report on this point (`?tab=film&point=`). */
function CopyPointLink({
  matchId,
  pointId,
}: {
  matchId: string;
  pointId: string;
}) {
  const [copied, setCopied] = useState(false);
  const backRef = useRef(0);
  useEffect(() => () => window.clearTimeout(backRef.current), []);
  // The link opens the dashboard report, so only people who can already see
  // this match follow it. In a team that is the program; in a personal
  // workspace there is no team to name.
  const isTeam = useOptionalWorkspace()?.active?.kind === "team";
  const copy = async () => {
    const url = new URL(
      `/dashboard/matches/${matchId}`,
      window.location.origin,
    );
    url.searchParams.set("tab", "film");
    url.searchParams.set("point", pointId);
    try {
      await navigator.clipboard.writeText(url.toString());
      setCopied(true);
      window.clearTimeout(backRef.current);
      backRef.current = window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard refused (permissions, insecure context): nothing to show.
    }
  };
  return (
    <>
      <ChromeTooltip
        label={
          copied
            ? "Link copied"
            : isTeam
              ? "Copy link for your team"
              : "Copy link to this point"
        }
      >
        <button
          type="button"
          aria-label="Copy link to this point"
          onClick={copy}
          data-copied={copied ? "" : undefined}
          className={cn(
            ICON_BUTTON,
            "copy-link bg-[var(--surface-subtle)] text-[var(--ink-900)] hover:bg-[var(--ink-200)]",
          )}
        >
          {/* The link's two halves click shut and the tick draws in their place
            (globals.css, `.copy-link`). Lucide's own Link2 and Check paths, in
            one drawing so each half can move. */}
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.6}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="size-3.5 overflow-visible"
            aria-hidden="true"
          >
            <g data-link="">
              <path data-half="left" d="M9 17H7A5 5 0 0 1 7 7h2" />
              <path data-half="right" d="M15 7h2a5 5 0 1 1 0 10h-2" />
              <path d="M8 12h8" />
            </g>
            <path
              data-tick=""
              d="M4 12l5 5L20 6"
              pathLength={1}
              stroke="var(--success)"
              strokeWidth={2.2}
            />
          </svg>
        </button>
      </ChromeTooltip>
      <span role="status" className="sr-only">
        {copied ? "Link copied" : ""}
      </span>
    </>
  );
}

function PointSummary({ point }: { point: MatchPoint }) {
  const sides = useMatchSides();
  const { context: filterContext } = useMatchFilters();
  const workspace = useViewerMark();
  const youIsPlayer1 = sides.you.isPlayer1;
  const isYou = point.wonByPlayer1 === youIsPlayer1;
  const winner = isYou ? sides.you : sides.opp;
  const crestUrl = winner.player.crestUrl ?? null;

  const raw = readPointScore(point);
  const score =
    raw === null
      ? UNREAD_SCORE
      : (youFirstScore(raw, point.serverIsPlayer1, youIsPlayer1) ?? raw);
  const shots = useMemo(() => rallyNumbering(point.shots).count, [point]);
  const seconds = point.duration != null ? Math.round(point.duration) : null;
  const line = [
    `${lastNameOf(winner.name)} won`,
    score,
    `Set ${point.setNumber} · Game ${point.gameNumber}`,
    `${shots} ${shots === 1 ? "shot" : "shots"}`,
    seconds != null ? `${seconds}s` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="mt-3 flex shrink-0 items-center gap-3">
      {(isYou && workspace) || crestUrl ? (
        <WorkspaceMark
          workspace={
            isYou && workspace
              ? workspace
              : { kind: "team", mark: winner.initials, iconUrl: crestUrl }
          }
          className="size-[30px] rounded-[var(--radius-button)] text-[11px] tracking-[0.3px]"
        />
      ) : (
        <span
          aria-hidden="true"
          className="flex size-[30px] shrink-0 items-center justify-center rounded-[var(--radius-button)] bg-[var(--surface-subtle)] text-[11px] font-medium tracking-[0.3px] text-[var(--ink-700)]"
        >
          {winner.initials}
        </span>
      )}
      {/* `flex-1`: the column takes the row's width rather than shrinking to
          its longest line. Shrunk to fit, the `truncate` box was exactly the
          text's width and clipped the last glyph ("2s") at a fractional
          edge, with no ellipsis because nothing had overflowed. */}
      <span className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="truncate text-[13px] font-medium text-[var(--ink-900)]">
          {pointResultLabel(point, filterContext)}
        </span>
        <span className="text-micro tabular truncate">{line}</span>
      </span>
    </div>
  );
}

function Thread({
  notes,
  inFlow = false,
}: {
  notes: NotesThread;
  /**
   * The card's body scrolls as one (side by side, a playlist or not): the
   * notes sit in flow inside it instead of scrolling in a box of their own.
   */
  inFlow?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const hidden = expanded ? 0 : Math.max(0, notes.notes.length - THREAD_TAIL);
  const shown = notes.notes.slice(hidden);

  return (
    <div className="mt-3.5 flex flex-1 flex-col border-t border-[var(--border-hairline)] pt-3.5">
      {notes.status === "loading" ? (
        <PendingRegion label="notes" innerClassName="flex flex-col gap-3 py-1">
          {[0, 1].map((i) => (
            <div key={i} className="flex gap-3">
              <PendingBar className="size-[30px] shrink-0 rounded-full" />
              <span className="flex flex-1 flex-col gap-1.5 pt-0.5">
                <PendingBar className="h-2.5 w-24" />
                <PendingBar className="h-2.5 w-3/4" />
              </span>
            </div>
          ))}
        </PendingRegion>
      ) : notes.status === "error" ? (
        <p className="text-micro flex items-center gap-2 py-1">
          Notes didn’t load.
          <button
            type="button"
            onClick={notes.onRetry}
            className={TEXT_ACTION_CLASS}
          >
            Try again
          </button>
        </p>
      ) : notes.notes.length === 0 ? (
        <EmptyThread />
      ) : (
        // Side by side the list is out of flow inside a box with a floor of
        // about a note and a half: the box takes whatever height the card
        // has left and the notes scroll within it, but it never drops under
        // the floor. Stacked, the card is content-height and the notes sit
        // in flow, all of them showing.
        <div
          className={cn("relative flex-1", !inFlow && "@min-[720px]:min-h-20")}
        >
          <div
            data-notes-list
            className={cn(
              "flex flex-col gap-4",
              !inFlow &&
                "@min-[720px]:absolute @min-[720px]:inset-0 @min-[720px]:overflow-y-auto",
            )}
          >
            {hidden > 0 && (
              <button
                type="button"
                onClick={() => setExpanded(true)}
                // In line with the notes' text, past the avatar column.
                className={`${TEXT_ACTION_CLASS} ml-[42px] w-fit`}
              >
                Show {hidden} earlier {hidden === 1 ? "note" : "notes"}
              </button>
            )}
            {shown.map((note) => (
              <NoteRow
                key={note.id}
                note={note}
                author={notes.authors.get(note.authorId) ?? null}
                mine={note.authorId === notes.viewerId}
                onDelete={() => notes.onDelete(note.id)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function NoteRow({
  note,
  author,
  mine,
  onDelete,
}: {
  note: PointNote;
  author: NoteAuthor | null;
  mine: boolean;
  onDelete: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const name = mine ? "You" : (author?.name ?? "Teammate");
  // The viewer's own mark comes with the page (the header draws it too), so
  // their first note never shows "?" while the names are read again.
  const viewer = useOptionalWorkspace()?.viewer ?? null;
  const mark = mine && viewer ? viewer : author;
  return (
    <div className="group/note flex items-start gap-3">
      <PersonAvatar
        initials={mark?.initials ?? "?"}
        photoUrl={mark?.avatarUrl ?? null}
        className="size-[30px] text-[10px]"
        eager
      />
      <div className="min-w-0 flex-1">
        <p className="text-[12px] font-medium text-[var(--ink-900)]">
          {name}{" "}
          <span className="text-micro">
            · {noteAge(note.createdAt)}
            {note.editedAt ? " · Edited" : ""}
          </span>
        </p>
        <p className={NOTE_BODY_CLASS}>{note.body}</p>
      </div>
      {mine && (
        <ChromeTooltip label="Note actions" hidden={menuOpen}>
          {/* Tooltip and popover each want the trigger's props, so the tooltip anchors to this span. */}
          <span className="inline-flex">
            <FloatMenu
              open={menuOpen}
              onOpenChange={setMenuOpen}
              width={160}
              label="Note actions"
              trigger={
                <button
                  type="button"
                  aria-label="Note actions"
                  aria-expanded={menuOpen}
                  className={cn(
                    ICON_BUTTON,
                    "opacity-0 group-hover/note:opacity-100 focus-visible:opacity-100 touch:opacity-100",
                    menuOpen && "opacity-100",
                  )}
                >
                  <MoreHorizontal className="size-3.5" strokeWidth={1.5} />
                </button>
              }
            >
              <FloatMenuItem label="Delete note" onSelect={onDelete} />
            </FloatMenu>
          </span>
        </ChromeTooltip>
      )}
    </div>
  );
}

function Composer({
  onSend,
  hasNotes,
}: {
  onSend: (body: string) => Promise<boolean>;
  hasNotes: boolean;
}) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const ready = normalizeNoteBody(draft) !== null && !sending;

  const send = async () => {
    if (!ready) return;
    setSending(true);
    const ok = await onSend(draft);
    setSending(false);
    if (ok) setDraft("");
  };

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
      className="mt-3.5 flex h-10 shrink-0 items-center gap-2 rounded-[var(--radius-element)] border border-[var(--border-field)] bg-[var(--surface-card)] pr-1.5 pl-3 transition-[border-color,box-shadow] duration-[var(--duration-hover)] focus-within:border-[var(--field-ring)] focus-within:shadow-[var(--focus-ring-field)]"
    >
      <input
        // The bordered form is the field and draws the ring; without this the
        // global field ring draws a second one inside it.
        data-focus-ring="none"
        value={draft}
        maxLength={NOTE_MAX_LENGTH}
        onChange={(e) => setDraft(e.target.value)}
        // Space and the arrows drive the player everywhere else on the tab;
        // inside the field they are text.
        onKeyDown={(e) => e.stopPropagation()}
        placeholder={hasNotes ? "Reply…" : "Add a note on this point…"}
        aria-label="Add a note on this point"
        className="min-w-0 flex-1 bg-transparent text-[12px] text-[var(--ink-900)] outline-none placeholder:text-[var(--ink-500)]"
      />
      <button
        type="submit"
        disabled={!ready}
        className={cn(advButton("primary", "sm"), "h-7")}
      >
        Send
      </button>
    </form>
  );
}
