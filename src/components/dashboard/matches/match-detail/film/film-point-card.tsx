"use client";

import { memo, useId, useMemo, useState } from "react";
import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Link2,
  ListPlus,
  ListVideo,
  MoreHorizontal,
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
import { useMatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";

import { useOptionalMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";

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
  onGoToFirst,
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
  /** Seek to the applied cut's first point; absent when the cut holds none. */
  onGoToFirst?: () => void;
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
  // A player has nothing to read in a playlist with no note: the slot stays
  // the card's ordinary before-a-point state rather than an empty one.
  const noteBody =
    playlist !== null &&
    (playlist.note !== null || writes !== null) &&
    (point === null || playlistNoteRequested || editing);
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
        <span className="eyebrow">This point</span>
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
          <CopyPointLink matchId={matchId} pointId={point.id} />
        )}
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
          onGoToFirst={onGoToFirst}
        />
      ) : !point ? (
        <NoPointYet onStart={onGoToFirst} showNotes={Boolean(notes)} />
      ) : (
        <>
          <PointSummary point={point} />
          {notes && <Thread notes={notes} />}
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
    </section>
  );
});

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

/** The playlist note's words (boards 3d, 3e and the empty playlist). */
export const PLAYLIST_NOTE_COPY = {
  byline: "Playlist note",
  edit: "Edit",
  label: "Playlist note",
  hint: "Players read this first, before any point plays.",
  cancel: "Cancel",
  save: "Save note",
  saveFailed: "The note didn’t save. Try again.",
  emptyTitle: "No playlist note yet",
  emptyBody:
    "Players read it when they open the playlist, before any point plays. Say what to watch for.",
  add: "Add a note",
  goToFirst: "Go to the first point",
} as const;

/**
 * The card's body while a playlist is open and no point plays (board 3d), or
 * when the strip's "Playlist note" brought it back: the note as a thread
 * entry — its writer, "Playlist note", the note — and "Go to the first
 * point". No composer: replies belong to points.
 *
 * Staff (`onSave`) get Edit, which turns the body into the editor (board 3e);
 * with no note yet they get "No playlist note yet" and "Add a note". Players
 * get neither, and the card only lands here for them when there is a note.
 *
 * The writer is the playlist's creator — the one person the row records.
 */
function PlaylistNoteBody({
  playlist,
  authors,
  viewerId,
  onSave,
  editing,
  onEditingChange,
  onGoToFirst,
}: {
  playlist: MatchPlaylist;
  /** The notes thread's author map, when this viewer has one. */
  authors?: Map<string, NoteAuthor>;
  viewerId: string | null;
  /** Staff only: saves through the playlists context. */
  onSave?: (draft: string) => Promise<{ ok: boolean }>;
  editing: boolean;
  onEditingChange: (editing: boolean) => void;
  onGoToFirst?: () => void;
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

  const goToFirst = onGoToFirst && (
    <button
      type="button"
      onClick={onGoToFirst}
      className={`${TEXT_ACTION_CLASS} mt-3.5 ml-[42px] w-fit shrink-0`}
    >
      {PLAYLIST_NOTE_COPY.goToFirst}
    </button>
  );

  if (playlist.note === null) {
    // Only staff reach here (`noteBody` in the card).
    return (
      <div className="flex flex-1 flex-col">
        <div className="mt-3.5 flex flex-col items-start gap-1.5">
          <span className="text-[13px] font-medium text-[var(--ink-900)]">
            {PLAYLIST_NOTE_COPY.emptyTitle}
          </span>
          <span className="text-body-sm max-w-[56ch]">
            {PLAYLIST_NOTE_COPY.emptyBody}
          </span>
          {onSave && (
            <button
              type="button"
              onClick={() => onEditingChange(true)}
              className={`${TEXT_ACTION_CLASS} mt-1`}
            >
              {PLAYLIST_NOTE_COPY.add}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col">
      <div className="mt-3.5 flex items-start gap-3" data-playlist-note="">
        <PlaylistNoteByline
          createdBy={playlist.createdBy}
          authors={authors}
          viewerId={viewerId}
        >
          <p className={NOTE_BODY_CLASS}>{playlist.note}</p>
        </PlaylistNoteByline>
        {onSave && (
          <button
            type="button"
            onClick={() => onEditingChange(true)}
            aria-label="Edit playlist note"
            className={`${TEXT_ACTION_CLASS} ml-auto shrink-0`}
          >
            {PLAYLIST_NOTE_COPY.edit}
          </button>
        )}
      </div>
      {goToFirst}
    </div>
  );
}

/**
 * The note's avatar and "<name> · Playlist note" over its text. The viewer's
 * own playlist reads "You"; anyone else's reads their name where the notes
 * thread already knows it. Otherwise the line names only what it is, beside
 * the playlist glyph — never a guessed name.
 */
function PlaylistNoteByline({
  createdBy,
  authors,
  viewerId: notesViewerId,
  children,
}: {
  createdBy: string | null;
  authors?: Map<string, NoteAuthor>;
  viewerId: string | null;
  children: React.ReactNode;
}) {
  const viewer = useOptionalWorkspace()?.viewer ?? null;
  const viewerId = viewer?.id ?? notesViewerId;
  const mine = createdBy !== null && createdBy === viewerId;
  const known = createdBy ? (authors?.get(createdBy) ?? null) : null;
  const name = mine ? "You" : (known?.name ?? null);
  const initials = mine && viewer ? viewer.initials : known?.initials;
  const photoUrl = mine && viewer ? viewer.avatarUrl : known?.avatarUrl;

  return (
    <>
      {initials ? (
        <PersonAvatar
          initials={initials}
          photoUrl={photoUrl ?? null}
          className="size-[30px] text-[10px]"
        />
      ) : (
        <span
          aria-hidden="true"
          className="flex size-[30px] shrink-0 items-center justify-center rounded-full bg-[var(--surface-subtle)] text-[var(--ink-600)]"
        >
          <ListVideo className="size-3.5" strokeWidth={1.5} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        {name ? (
          <p className="text-[12px] font-medium text-[var(--ink-900)]">
            {name}{" "}
            <span className="text-micro">· {PLAYLIST_NOTE_COPY.byline}</span>
          </p>
        ) : (
          <p className="text-[12px] font-medium text-[var(--ink-900)]">
            {PLAYLIST_NOTE_COPY.byline}
          </p>
        )}
        {children}
      </div>
    </>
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
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard refused (permissions, insecure context): nothing to show.
    }
  };
  return (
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
        className={ICON_BUTTON}
      >
        <Link2 className="size-3.5" strokeWidth={1.6} />
      </button>
    </ChromeTooltip>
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

function Thread({ notes }: { notes: NotesThread }) {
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
        <div className="relative flex-1 @min-[720px]:min-h-20">
          <div
            data-notes-list
            className="flex flex-col gap-4 @min-[720px]:absolute @min-[720px]:inset-0 @min-[720px]:overflow-y-auto"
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
  return (
    <div className="group/note flex items-start gap-3">
      <PersonAvatar
        initials={author?.initials ?? "?"}
        photoUrl={author?.avatarUrl ?? null}
        className="size-[30px] text-[10px]"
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
