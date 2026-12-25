"use client";

import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Bookmark, Flag, ListVideo, Pencil, Play } from "lucide-react";

import type { MatchPoint } from "@/lib/data/match-points-server";
import type { NoteAuthor } from "@/lib/data/point-notes";
import {
  PLAYLIST_NOTE_MAX_LENGTH,
  pointsWord,
  type MatchPlaylist,
} from "@/lib/data/match-playlists-logic";
import { NOTE_MAX_LENGTH } from "@/lib/data/point-notes-logic";
import { reportPointOf } from "@/lib/data/match-verification";
import { advButton } from "@/lib/ui/adv-button";
import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";
import { cn } from "@/lib/utils";
import { WorkspaceMark } from "@/components/dashboard/workspace-mark";
import { useOptionalWorkspace } from "@/components/dashboard/workspace-provider";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import {
  messageIdOf,
  usePlaylistNotes,
  type CoverNote,
} from "@/components/dashboard/matches/playlist-notes-context";
import { pointResultLabel } from "@/components/dashboard/matches/match-detail/match-filters/model";
import { useMatchFilters } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import { useOptionalMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import { useOptionalPointReport } from "@/components/dashboard/matches/match-detail/point-report-context";
import { useMatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";

import { AddToPlaylistButton, usePlaylistWrites } from "./add-to-playlist-menu";
import { lastNameOf } from "./film-list-filters";
import { readPointScore, UNREAD_SCORE, youFirstScore } from "./film-score";
import { rallyNumbering } from "./film-shots";
import { AvatarStack, NoteChat, type NoteChatProps } from "./note-chat";
import { useViewerMark } from "./use-viewer-mark";

/**
 * "This point" — the card under the report player. One card, two contents
 * (Cj 2026-12-25):
 *
 * - **A point**: who won it and how, its score and shots, with the icons
 *   beside (bookmark, add to playlist, copy link, and Edit or Flag for who has
 *   them), over the point's notes as a chat.
 * - **A playlist's cover**, before one of its points plays: its name, how many
 *   points and how long, and Play, over its message and the replies to it.
 *   Play turns the card into the first point.
 *
 * Both are the same shape: a header, the chat (`note-chat.tsx`) scrolling
 * under its hairline, and one field pinned to the card's foot.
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
 * either. A share link passes the staff notes it carries with no `onSend`:
 * the chat reads, and there is no field.
 */

export interface NotesThread extends Omit<
  NoteChatProps,
  "noun" | "field" | "edit"
> {
  /** Absent on a share link, whose reader writes nothing: no field is drawn. */
  onSend?: (body: string) => void;
}

const ICON_BUTTON =
  "inline-flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-element)] text-[var(--nav-fg)] transition-colors duration-[var(--duration-hover)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40 touch:hit-area";

export const FilmPointCard = memo(function FilmPointCard({
  point,
  matchId,
  onToggleSaved,
  canCopyLink = false,
  onEdit,
  onGoToFirst,
  onPlayFirst,
  notes,
  coverRequested = false,
}: {
  /** The point the playhead is inside, or null before the first serve. */
  point: MatchPoint | null;
  matchId: string;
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
   * The open playlist's cover is up over its first point, which the film is
   * waiting on. The film tab drops it when the film plays, another point
   * comes, or the viewer steps.
   */
  coverRequested?: boolean;
}) {
  // The open playlist (`?pl=`). Null with no report or no playlists provider
  // (the sample, a bare mount), so there the card is only ever a point card.
  const playlist = useOptionalMatchReport()?.state.openPlaylist ?? null;
  const cover = playlist !== null && (point === null || coverRequested);

  return (
    <section
      aria-label={cover ? "This playlist" : "This point"}
      // Which point the card is on, in the DOM: the specs assert the card
      // follows the PLAYING point while the list is held (T22).
      data-point-id={point?.id}
      // No `min-h-0`: the card stops shrinking at its own content — the
      // header, the field and the chat's floor — and the pane scrolls from
      // there, rather than the chat being squeezed away when the filter strip
      // takes the height.
      className="surface-card flex flex-1 flex-col"
      style={{ padding: "16px 20px" }}
    >
      {/* One body at a time, swapped with the card's entrance (globals.css
          `.card-swap`): keyed by what it is, not by the point, so a step from
          one point to the next does not replay it. */}
      <div
        key={cover ? `cover-${playlist.id}` : point ? "point" : "none"}
        className="card-swap flex flex-1 flex-col"
      >
        {cover ? (
          <PlaylistCover playlist={playlist} onPlayFirst={onPlayFirst} />
        ) : !point ? (
          <NoPointYet onStart={onGoToFirst} showNotes={Boolean(notes)} />
        ) : (
          <>
            <PointHeader point={point}>
              {onToggleSaved && (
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
              <AddToPlaylistButton pointId={point.id} className={ICON_BUTTON} />
              {canCopyLink && (
                <CopyPointLink
                  key={point.id}
                  matchId={matchId}
                  pointId={point.id}
                />
              )}
              {onEdit && (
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
              {/* A verified match only: it decides itself. */}
              <FlagPointButton point={point} />
            </PointHeader>
            {notes && (
              <NoteChat
                // Another point's chat starts folded, with an empty field.
                key={point.id}
                {...notes}
                noun="note"
                field={
                  notes.onSend && {
                    placeholder: "Add a note…",
                    maxLength: NOTE_MAX_LENGTH,
                    onSend: notes.onSend,
                  }
                }
              />
            )}
          </>
        )}
      </div>
    </section>
  );
});

/** The card's header, for a point and for a playlist: a tile, a name, a line. */
function CardHeader({
  mark,
  title,
  line,
  children,
}: {
  mark: ReactNode;
  title: string;
  line: string;
  children?: ReactNode;
}) {
  return (
    <header className="flex shrink-0 items-center gap-3 border-b border-[var(--border-hairline)] pb-3.5">
      {mark}
      {/* `flex-1`: the column takes the row's width rather than shrinking to
          its longest line, which clipped the last glyph at a fractional edge. */}
      <span className="flex min-w-0 flex-1 flex-col">
        <h3 className="truncate text-[14px] leading-5 font-medium text-[var(--ink-900)]">
          {title}
        </h3>
        <span className="tabular truncate text-[12px] leading-[18px] text-[var(--ink-600)]">
          {line}
        </span>
      </span>
      {children && (
        <span className="flex shrink-0 items-center gap-1">{children}</span>
      )}
    </header>
  );
}

const TILE = "size-8 rounded-[var(--radius-element)]";

function PointHeader({
  point,
  children,
}: {
  point: MatchPoint;
  children: ReactNode;
}) {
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

  return (
    <CardHeader
      mark={
        <>
          <span className="sr-only">{lastNameOf(winner.name)} won. </span>
          {(isYou && workspace) || crestUrl ? (
            <WorkspaceMark
              workspace={
                isYou && workspace
                  ? workspace
                  : { kind: "team", mark: winner.initials, iconUrl: crestUrl }
              }
              className={cn(TILE, "text-[11px] tracking-[0.3px]")}
            />
          ) : (
            <span
              aria-hidden="true"
              className={cn(
                TILE,
                "flex shrink-0 items-center justify-center bg-[var(--surface-subtle)] text-[11px] font-medium tracking-[0.3px] text-[var(--ink-700)]",
              )}
            >
              {winner.initials}
            </span>
          )}
        </>
      }
      title={pointResultLabel(point, filterContext)}
      line={`${score} · ${shots} ${shots === 1 ? "shot" : "shots"}`}
    >
      {children}
    </CardHeader>
  );
}

/** The cover's words. */
export const PLAYLIST_COVER_COPY = {
  play: "Play",
  playLabel: "Play the first point",
  first: "Write a message for your players…",
  start: "Write a message…",
  reply: "Reply…",
} as const;

/** "45s", "4 min": how long a playlist's points run, end to end. */
function playTimeLabel(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}s`;
  return `${Math.round(seconds / 60)} min`;
}

/**
 * A playlist's cover: what the card shows when a playlist opens, until one of
 * its points plays. The first thing in its chat is the playlist's one message
 * (`match_playlists.note`), which staff write and reword here; everyone who
 * can open the playlist replies under it.
 *
 * On a share link there is no chat to load: the message is all there is, with
 * nobody named and nothing to write in.
 */
function PlaylistCover({
  playlist,
  onPlayFirst,
}: {
  playlist: MatchPlaylist;
  onPlayFirst?: () => void;
}) {
  const { points } = useMatchData();
  const writes = usePlaylistWrites();
  const isTeam = useOptionalMatchReport()?.meta.workspaceKind === "team";
  const viewer = useOptionalWorkspace()?.viewer ?? null;
  const chat = usePlaylistNotes();
  const load = chat?.load;
  useEffect(() => {
    void load?.();
  }, [load]);

  const { you } = useMatchSides();
  const { seconds, played, won } = useMemo(() => {
    const ids = new Set(playlist.pointIds);
    const held = points.filter((p) => ids.has(p.id));
    // A replayed let is in the list, and nobody won it.
    const played = held.filter((p) => !p.letReplayed);
    return {
      seconds: held.reduce((sum, p) => sum + (p.duration ?? 0), 0),
      played: played.length,
      won: played.filter((p) => p.wonByPlayer1 === you.isPlayer1).length,
    };
  }, [points, playlist.pointIds, you.isPlayer1]);
  // How many there are is over the video and on the list already, so the count
  // is here only as what the player won them out of.
  const line = [
    seconds > 0 ? playTimeLabel(seconds) : null,
    played > 0
      ? `${lastNameOf(you.name)} won ${won} of ${played}`
      : pointsWord(playlist.pointIds.length),
  ]
    .filter(Boolean)
    .join(" · ");

  const messageId = messageIdOf(playlist.id);
  const notes: readonly CoverNote[] = chat
    ? chat.notesOn(playlist)
    : playlist.note !== null
      ? [
          {
            id: messageId,
            authorId: "",
            body: playlist.note,
            createdAt: playlist.createdAt,
          },
        ]
      : [];
  const authors = chat?.people ?? NO_PEOPLE;
  const status = chat?.status ?? "ready";
  const writers = [...new Set(notes.map((n) => n.authorId))].flatMap(
    (id) => (viewer && id === viewer.id ? viewer : authors.get(id)) ?? [],
  );
  // The playlist's message is staff's to write, and there is one: once it is
  // there, or on its way, everything after it is a reply.
  const asMessage =
    writes !== null && !notes.some((note) => note.id === messageId);

  return (
    <div className="flex flex-1 flex-col" data-playlist-cover="">
      <CardHeader
        mark={
          <span
            aria-hidden="true"
            className={cn(
              TILE,
              "flex shrink-0 items-center justify-center bg-[var(--blue-tint-08)] text-[var(--blue)]",
            )}
          >
            <ListVideo className="size-4" strokeWidth={1.5} />
          </span>
        }
        title={playlist.name}
        line={line}
      >
        {status === "ready" && writers.length > 1 && (
          <span data-cover-people={writers.length} className="mr-3">
            <AvatarStack people={writers} size="md" />
          </span>
        )}
        {onPlayFirst && (
          <button
            type="button"
            onClick={onPlayFirst}
            aria-label={PLAYLIST_COVER_COPY.playLabel}
            className={cn(advButton("primary", "sm"), "gap-1.5")}
          >
            <Play
              className="size-3"
              fill="currentColor"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            {PLAYLIST_COVER_COPY.play}
          </button>
        )}
      </CardHeader>
      <NoteChat
        status={status}
        notes={notes}
        authors={authors}
        viewerId={chat?.viewerId ?? null}
        noun="reply"
        onRetry={() => void chat?.load()}
        onResend={chat ? (note) => chat.resend(playlist, note) : undefined}
        onDelete={chat ? (note) => chat.remove(playlist, note) : undefined}
        deletesAny={writes !== null}
        readers={chat?.readers.playlists.get(playlist.id)}
        edit={
          writes && playlist.note !== null
            ? {
                noteId: messageId,
                maxLength: PLAYLIST_NOTE_MAX_LENGTH,
                onSave: (body) => writes.setPlaylistNote(playlist.id, body),
              }
            : undefined
        }
        field={
          chat
            ? {
                placeholder:
                  notes.length > 0
                    ? PLAYLIST_COVER_COPY.reply
                    : asMessage && isTeam
                      ? PLAYLIST_COVER_COPY.first
                      : PLAYLIST_COVER_COPY.start,
                maxLength: asMessage
                  ? PLAYLIST_NOTE_MAX_LENGTH
                  : NOTE_MAX_LENGTH,
                onSend: (body) => chat.send(playlist, body, asMessage),
              }
            : undefined
        }
      />
    </div>
  );
}

const NO_PEOPLE: ReadonlyMap<string, NoteAuthor> = new Map();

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
          className={cn(ICON_BUTTON, "copy-link")}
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
