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
import {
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
import { pointResultLabel } from "@/components/dashboard/matches/match-detail/match-filters/model";
import { useMatchFilters } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import { useOptionalMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import { useOptionalPointReport } from "@/components/dashboard/matches/match-detail/point-report-context";
import { useMatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";

import { useOptionalMatchPlaylists } from "@/components/dashboard/matches/match-playlists-context";
import { AddToPlaylistButton, usePlaylistWrites } from "./add-to-playlist-menu";
import { lastNameOf } from "./film-list-filters";
import { readPointScore, UNREAD_SCORE, youFirstScore } from "./film-score";
import { decidingShot, pointFlags, rallyNumbering } from "./film-shots";
import { NoteChat, type NoteChatProps } from "./note-chat";
import { MainIdea, type UnsavedIdea } from "./main-idea";
import { useViewerMark } from "./use-viewer-mark";

/**
 * "This point" — the card under the report player. One card, two contents
 * (Cj 2026-12-25):
 *
 * - **A point**: who won it and how, its score and shots, with the icons
 *   beside (bookmark, add to playlist, copy link, and Edit or Flag for who has
 *   them), over the point's notes as a chat.
 * - **A cover**, a playlist's or All points', before one of its points plays:
 *   its name, how long it runs and what the player won of it, and Play, over
 *   its main idea (`main-idea.tsx`). Play turns the card into the first point.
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

export interface NotesThread extends Omit<NoteChatProps, "field"> {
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
  coverUp = false,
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
   * The open list's cover is up (`isCoverUp`): nothing has played yet, or the
   * film waits on its first point. The film tab drops it when the film plays,
   * another point comes, or the viewer steps.
   */
  coverUp?: boolean;
}) {
  // The open playlist (`?pl=`). Null with no report or no playlists provider
  // (the sample, a bare mount), so there the card is only ever a point card.
  const playlist = useOptionalMatchReport()?.state.openPlaylist ?? null;
  // Each cover's unsaved words, by list: the covers come and go, the card stays.
  const [unsaved, setUnsaved] = useState<Record<string, UnsavedIdea | null>>(
    {},
  );

  return (
    <section
      aria-label={
        !coverUp ? "This point" : playlist ? "This playlist" : "All points"
      }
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
          one point to the next does not replay it. One cover gives way to
          another inside it, and only its words fade. */}
      <div
        key={coverUp ? "cover" : point ? "point" : "none"}
        className="card-swap flex flex-1 flex-col"
      >
        {coverUp ? (
          <Cover
            playlist={playlist}
            onPlayFirst={onPlayFirst}
            unsaved={unsaved}
            onUnsaved={(listKey, words) =>
              setUnsaved((all) => ({ ...all, [listKey]: words }))
            }
          />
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

/** The card's header, for a point and for a cover: a tile, a name, a line. */
function CardHeader({
  mark,
  title,
  line,
  children,
  wordsKey,
}: {
  mark: ReactNode;
  title: string;
  line: ReactNode;
  children?: ReactNode;
  /** Fades the words in when it changes. */
  wordsKey?: string;
}) {
  return (
    <header className="flex shrink-0 items-center gap-3 border-b border-[var(--border-hairline)] pb-3.5">
      {mark}
      {/* `flex-1`: the column takes the row's width rather than shrinking to
          its longest line, which clipped the last glyph at a fractional edge. */}
      <span
        key={wordsKey}
        className={cn(
          "flex min-w-0 flex-1 flex-col",
          wordsKey !== undefined && "note-word-in",
        )}
      >
        <h3 className="truncate text-[13px] leading-5 font-medium text-[var(--ink-900)]">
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
  const [first, ...rest] = useMemo(() => {
    const shot = decidingShot(point, filterContext.hands);
    const flags = pointFlags(point);
    if (shot !== null) return [shot, score, ...flags];
    const { count } = rallyNumbering(point.shots);
    if (count === 0) return [score, ...flags];
    return [score, `${count} ${count === 1 ? "shot" : "shots"}`, ...flags];
  }, [point, filterContext.hands, score]);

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
      line={
        // One line tall, so a part with no room left wraps out of sight whole
        // rather than being cut mid-word. The points list says it too.
        <span className="flex h-[18px] flex-wrap overflow-hidden">
          <span className="max-w-full truncate">{first}</span>
          {rest.map((part) => (
            <span key={part} className="whitespace-pre">
              {` · ${part}`}
            </span>
          ))}
        </span>
      }
    >
      {children}
    </CardHeader>
  );
}

/** The cover's words. */
export const COVER_COPY = {
  allPoints: "All points",
  play: "Play",
  playLabel: "Play the first point",
} as const;

/** "45s", "4 min": how long a list's points run, end to end. */
function playTimeLabel(seconds: number): string {
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}s`;
  return `${Math.round(seconds / 60)} min`;
}

/**
 * What the card shows when a playlist, or All points (`playlist` null), opens,
 * until one of its points plays. Talk about the points happens on the points;
 * here is only the one main idea.
 */
function Cover({
  playlist,
  onPlayFirst,
  unsaved,
  onUnsaved,
}: {
  playlist: MatchPlaylist | null;
  onPlayFirst?: () => void;
  unsaved: Readonly<Record<string, UnsavedIdea | null>>;
  onUnsaved: (listKey: string, words: UnsavedIdea | null) => void;
}) {
  const { points } = useMatchData();
  const { you } = useMatchSides();
  const mainIdea = useOptionalMatchPlaylists()?.mainIdea ?? null;
  const writes = usePlaylistWrites();
  const playlistPointIds = playlist?.pointIds;
  const { seconds, played, won } = useMemo(() => {
    const ids = playlistPointIds && new Set(playlistPointIds);
    const held = ids ? points.filter((p) => ids.has(p.id)) : points;
    // A replayed let is in the list, and nobody won it.
    const played = held.filter((p) => !p.letReplayed);
    return {
      seconds: held.reduce((sum, p) => sum + (p.duration ?? 0), 0),
      played: played.length,
      won: played.filter((p) => p.wonByPlayer1 === you.isPlayer1).length,
    };
  }, [points, playlistPointIds, you.isPlayer1]);
  // How many there are is over the video and on the list already, so the count
  // is here only as what the player won them out of.
  const line = [
    seconds > 0 ? playTimeLabel(seconds) : null,
    played > 0
      ? `${lastNameOf(you.name)} won ${won} of ${played}`
      : pointsWord((playlistPointIds ?? points).length),
  ]
    .filter(Boolean)
    .join(" · ");

  const listKey = playlist?.id ?? "all";
  const idea = playlist
    ? {
        note: playlist.note,
        writerId: playlist.noteBy ?? playlist.createdBy ?? null,
        onSave:
          writes &&
          ((words: string, by: string | null) =>
            writes.setPlaylistNote(playlist.id, words, by)),
      }
    : {
        note: mainIdea?.body ?? null,
        writerId: mainIdea?.writtenBy ?? null,
        onSave: writes && writes.setMainIdea,
      };

  return (
    <div
      className="flex flex-1 flex-col"
      data-cover={playlist ? "playlist" : "all-points"}
    >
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
        title={playlist?.name ?? COVER_COPY.allPoints}
        line={line}
        wordsKey={listKey}
      >
        {onPlayFirst && (
          <button
            type="button"
            onClick={onPlayFirst}
            aria-label={COVER_COPY.playLabel}
            className={cn(advButton("primary", "sm"), "gap-1.5")}
          >
            <Play
              className="size-3"
              fill="currentColor"
              strokeWidth={1.5}
              aria-hidden="true"
            />
            {COVER_COPY.play}
          </button>
        )}
      </CardHeader>
      <MainIdea
        key={listKey}
        {...idea}
        unsaved={unsaved[listKey] ?? null}
        onUnsaved={(words) => onUnsaved(listKey, words)}
      />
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
 * match, the share page or the sample. Once sent it stays filled, as a kept
 * bookmark does, until Advantage closes the report.
 */
function FlagPointButton({ point }: { point: MatchPoint }) {
  const report = useOptionalPointReport();
  const sides = useMatchSides();
  const { context: filterContext } = useMatchFilters();
  if (!report?.available) return null;
  const winner =
    point.wonByPlayer1 === sides.you.isPlayer1 ? sides.you : sides.opp;
  // Sent and not answered yet: the flag stays filled and asks nothing more.
  const sent = report.sent.has(point.id);
  const label = sent ? "Sent to Advantage" : "Flag this point for Advantage";
  return (
    <ChromeTooltip label={label}>
      <button
        type="button"
        aria-label={label}
        data-flag-point=""
        // Not `disabled`, which would take its tooltip away.
        aria-disabled={sent || undefined}
        onClick={() => {
          if (sent) return;
          report.ask(flaggedPointOf(point, winner.name, filterContext));
        }}
        className={ICON_BUTTON}
        style={sent ? { color: "var(--blue)", cursor: "default" } : undefined}
      >
        <Flag
          className="size-3.5"
          strokeWidth={1.5}
          fill={sent ? "currentColor" : "none"}
        />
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
