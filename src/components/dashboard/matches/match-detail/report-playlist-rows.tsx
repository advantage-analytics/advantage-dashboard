"use client";

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";

import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import {
  DESTRUCTIVE_ICON,
  DESTRUCTIVE_ROW,
  MENU_ROW_ICON,
} from "@/components/dashboard/matches/match-actions/menu-row-classes";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import {
  messageIdOf,
  usePlaylistNotes,
  type CoverNote,
} from "@/components/dashboard/matches/playlist-notes-context";
import { PlayersEyeMark } from "@/components/dashboard/matches/match-detail/players-eye-mark";
import { useMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import {
  NewsDot,
  useMatchNews,
} from "@/components/dashboard/matches/match-news-context";
import { useOptionalMatchPlaylists } from "@/components/dashboard/matches/match-playlists-context";
import {
  ConfirmDialog,
  ConfirmProse,
  Em,
} from "@/components/ui/confirm-dialog";
import {
  FloatMenu,
  FloatMenuDivider,
  FloatMenuItem,
} from "@/components/ui/float-menu";
import {
  PLAYLIST_NAME_MAX_LENGTH,
  normalizePlaylistName,
  type MatchPlaylist,
  isPendingPlaylist,
} from "@/lib/data/match-playlists-logic";
import {
  isProgramStaff,
  type ProgramRole,
  type WorkspaceKind,
} from "@/lib/workspace/types";
import { cn } from "@/lib/utils";

/**
 * The match's playlists, nested under the rail's Video row (boards 3, 3b,
 * "Match rail and permissions"): All points, one row per playlist, and — for
 * whoever may write them — New playlist. Each row opens what it names in the
 * Video view through the report's own actions (`clearPlaylist`,
 * `choosePlaylist`); nothing here touches the URL.
 *
 * Staff see an eye on every playlist (shown to players or not) and a row menu
 * (Rename in place, Delete after a confirm), revealed on hover and focus and
 * always drawn on the open row. A player sees only the playlists turned on,
 * with no eye, no menu and no New playlist. Every write goes through
 * `useMatchPlaylists()`, so the list moves at once and falls back if the
 * database refuses; a refusal is one line under the block.
 *
 * Drawn only where it can work: a report with a playlists provider (the
 * match page, or a share link's read-only one — never the admin report or the
 * sample), a playable video, and the Video view showing — so every other rail
 * is unchanged. A share link's reader is a player who cannot write: the rows
 * there are All points and the link's playlists, with their counts, and no
 * eye, menu, New playlist or caption (board 9).
 */

/**
 * May this viewer write the match's playlists? Personal workspace: its sole
 * owner. Team: owner, coach and staff (`isProgramStaff`), never a player —
 * the same reading `match_playlists`' write policy makes. Presentation only:
 * the database decides.
 */
export function canManagePlaylists(
  kind: WorkspaceKind,
  role: ProgramRole,
): boolean {
  if (kind === "personal") return true;
  return isProgramStaff({ kind, role });
}

export const PLAYLIST_ROWS_COPY = {
  group: "Video playlists",
  allPoints: "All points",
  newPlaylist: "New playlist",
  newField: "New playlist name",
  renameField: "Rename playlist",
  enter: "Enter",
  caption:
    "Players always get the video and every point. A playlist stays hidden until you turn its eye on.",
  namingCaption:
    "Name it and press Enter. It starts empty and hidden from players; add points from the list or a filter.",
  shownTip: "Players can open this playlist",
  hiddenTip: "Hidden from players until you turn it on",
  eye: (name: string) => `Show ${name} to players`,
  options: (name: string) => `Options for ${name}`,
  optionsTip: "Options",
  rename: "Rename",
  delete: "Delete",
  createFailed: "That playlist could not be made. Try again.",
  renameFailed: "That playlist could not be renamed. Try again.",
  visibilityFailed:
    "Players' view of that playlist could not be changed. Try again.",
  deleteFailed: "That playlist could not be deleted. Try again.",
  showTitle: "Show this playlist to your players?",
  showReplies: (n: number) =>
    `They will also see its ${n} ${n === 1 ? "reply" : "replies"}.`,
  showConfirm: "Show playlist",
} as const;

/**
 * Whether the rail draws the rows at all — read by the switcher too, which
 * quiets its Video row's wash while a row under it carries the open one.
 */
export function usePlaylistRowsShown(): boolean {
  const playlists = useOptionalMatchPlaylists();
  const { state, meta } = useMatchReport();
  return (
    playlists !== null &&
    meta.hasPlayableVideo &&
    meta.views.includes("film") &&
    state.view === "film"
  );
}

/** One nested row's frame: the board's 32px, 13px (the rail rows' body size), element radius. */
const ROW =
  "group/row relative flex h-8 shrink-0 items-center rounded-[var(--radius-element)] transition-colors duration-[var(--duration-hover)] ease-[var(--ease-primary)]";
const ROW_BUTTON =
  "flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[var(--radius-element)] pl-2.5 text-left text-[13px]";
const COUNT =
  "shrink-0 font-mono text-[10px] text-[var(--ink-600)] tabular-nums";
const ICON_BUTTON =
  "flex size-[26px] shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-element)] transition-[opacity,color,background-color] duration-[var(--duration-hover)] hover:bg-[var(--surface-card)] hover:text-[var(--ink-900)] disabled:cursor-default disabled:hover:bg-transparent touch:hit-area";

function rowWash(open: boolean): string {
  return open
    ? "bg-[var(--surface-subtle)]"
    : "hover:bg-[var(--surface-subtle)]";
}

function rowText(open: boolean, isNew = false): string {
  return open || isNew
    ? "font-medium text-[var(--ink-900)]"
    : "text-[var(--ink-700)] group-hover/row:text-[var(--ink-900)]";
}

/**
 * `quietCaption`: the rail has a line of its own under the block (the
 * per-match player views note, board 4), which takes the caption's place;
 * the naming caption still shows while a name is being typed.
 */
export function ReportPlaylistRows({
  quietCaption = false,
}: { quietCaption?: boolean } = {}) {
  const shown = usePlaylistRowsShown();
  const playlistsCtx = useOptionalMatchPlaylists();
  const { meta } = useMatchReport();
  // Mounted wherever Video could be chosen, open only while it is: the rows
  // grow out from under the Video row and fold back into it (the design
  // system's inline row reveal, globals.css `.inline-reveal`), pushing the
  // rail below them rather than jumping it. Shut, they are inert and hidden
  // from assistive tech, so Tab and the accessibility tree skip them.
  const possible =
    playlistsCtx !== null &&
    meta.hasPlayableVideo &&
    meta.views.includes("film");
  if (!possible) return null;
  return (
    <div
      className="inline-reveal"
      data-open={shown ? "" : undefined}
      data-playlist-rows-reveal=""
      inert={!shown}
      aria-hidden={shown ? undefined : true}
    >
      <div className="min-h-0 overflow-hidden">
        <PlaylistRows quietCaption={quietCaption} />
      </div>
    </div>
  );
}

function PlaylistRows({ quietCaption }: { quietCaption: boolean }) {
  const ctx = useOptionalMatchPlaylists()!;
  const { state, actions, meta } = useMatchReport();
  const { points } = useMatchData();
  // A read-only report (a share link) writes nothing, whatever its meta
  // says about the workspace — the share page passes a placeholder one.
  const canManage =
    !meta.readOnly &&
    canManagePlaylists(meta.workspaceKind, meta.workspaceRole);
  // Row security already leaves a player only the playlists turned on; the
  // filter says the same thing on screen, should a read ever carry more.
  const playlists = canManage
    ? ctx.playlists
    : ctx.playlists.filter((p) => p.visibleToPlayers);

  const [naming, setNaming] = useState(false);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [target, setTarget] = useState<MatchPlaylist | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  // Turning a playlist on also shows players what was written under its
  // message while it was hidden, so with replies there it asks first.
  const chat = usePlaylistNotes();
  const [showing, setShowing] = useState<MatchPlaylist | null>(null);
  const [showOpen, setShowOpen] = useState(false);
  // Playlists whose replies are being looked up before they are shown. The eye
  // opens at the click, not when the answer comes; pressed again, it closes.
  const checking = useRef(new Set<string>());
  const [opening, setOpening] = useState<ReadonlySet<string>>(new Set());
  const check = (id: string, on: boolean) => {
    if (on) checking.current.add(id);
    else checking.current.delete(id);
    setOpening(new Set(checking.current));
  };
  const repliesOn = (playlist: MatchPlaylist): CoverNote[] =>
    chat
      ?.notesOn(playlist)
      .filter(
        (note) =>
          note.id !== messageIdOf(playlist.id) && note.delivery !== "failed",
      ) ?? [];
  // Playlists made here slide in once. Those already listed when the rail
  // mounts have arrived, as has any row whose slide has finished, so a rename
  // (which swaps the row for a field and back) does not play it again.
  const [arrived, setArrived] = useState<ReadonlySet<string>>(
    () => new Set(ctx.playlists.flatMap((p) => p.clientKey ?? [])),
  );
  // A playlist being deleted keeps its row until the database has agreed and
  // the dialog is closing; only then does the row fold away, where it is seen.
  const [leaving, setLeaving] = useState<{
    playlist: MatchPlaylist;
    index: number;
    folding: boolean;
  } | null>(null);
  const listed =
    leaving && !playlists.some((p) => p.id === leaving.playlist.id)
      ? playlists.toSpliced(leaving.index, 0, leaving.playlist)
      : playlists;
  const list = useRef<HTMLUListElement>(null);
  const newButton = useRef<HTMLButtonElement>(null);
  // Focus handed back to New playlist by its field draws no ring: nobody
  // moved there, and it would outshine the row just made. The next key press
  // brings the ring back.
  const [quietFocus, setQuietFocus] = useState(false);

  const allOpen = state.openPlaylistId === null;

  // Opening a playlist answers its dot, wherever it was opened from (a row, a
  // link, the Activity tray).
  const news = useMatchNews();
  const opened =
    state.view === "film" &&
    state.openPlaylistId !== null &&
    news.playlistIds.has(state.openPlaylistId)
      ? state.openPlaylistId
      : null;
  const { markRead } = news;
  useEffect(() => {
    if (opened) markRead({ playlistId: opened });
  }, [opened, markRead]);

  /** Puts the caret back on a row's own button once its field is gone. */
  function refocusRow(playlistId: string) {
    requestAnimationFrame(() => {
      list.current
        ?.querySelector<HTMLElement>(
          `[data-playlist-row="${CSS.escape(playlistId)}"] [data-playlist-choose]`,
        )
        ?.focus();
    });
  }

  async function create(name: string) {
    setNotice(null);
    const result = await ctx.createPlaylist(name);
    if (!result.ok) setNotice(PLAYLIST_ROWS_COPY.createFailed);
  }

  async function rename(playlistId: string, name: string) {
    setNotice(null);
    const result = await ctx.renamePlaylist(playlistId, name);
    if (!result.ok) setNotice(PLAYLIST_ROWS_COPY.renameFailed);
  }

  async function toggleEye(playlist: MatchPlaylist) {
    setNotice(null);
    if (playlist.visibleToPlayers || !chat) return setEye(playlist);
    let count = repliesOn(playlist).length;
    if (chat.status !== "ready") {
      if (checking.current.has(playlist.id)) return check(playlist.id, false);
      check(playlist.id, true);
      const loaded = await chat.load();
      if (!checking.current.has(playlist.id)) return;
      check(playlist.id, false);
      if (!loaded) {
        setNotice(PLAYLIST_ROWS_COPY.visibilityFailed);
        return;
      }
      count = loaded.filter((r) => r.playlistId === playlist.id).length;
    }
    if (count === 0) return setEye(playlist);
    setShowing(playlist);
    setShowOpen(true);
  }

  async function setEye(playlist: MatchPlaylist) {
    const result = await ctx.setPlaylistVisibility(
      playlist.id,
      !playlist.visibleToPlayers,
    );
    if (!result.ok) setNotice(PLAYLIST_ROWS_COPY.visibilityFailed);
  }

  async function confirmDelete() {
    if (!target || deleting) return;
    setDeleting(true);
    setDeleteError(null);
    const held = {
      playlist: target,
      index: playlists.findIndex((p) => p.id === target.id),
    };
    setLeaving({ ...held, folding: false });
    const result = await ctx.deletePlaylist(target.id);
    setDeleting(false);
    if (result.ok) {
      setLeaving({ ...held, folding: true });
      setConfirmOpen(false);
    } else {
      setLeaving(null);
      setDeleteError(PLAYLIST_ROWS_COPY.deleteFailed);
    }
  }

  return (
    <>
      <ul
        ref={list}
        aria-label={PLAYLIST_ROWS_COPY.group}
        data-playlist-rows=""
        className="mt-0.5 mb-1 ml-5 flex flex-col gap-0.5 border-l border-[var(--border-hairline)] pl-[19px]"
      >
        <li className={cn(ROW, rowWash(allOpen))}>
          <button
            type="button"
            aria-current={allOpen || undefined}
            data-playlist-choose=""
            onClick={() => actions.clearPlaylist()}
            className={cn(ROW_BUTTON, "pr-2.5", rowText(allOpen))}
          >
            <span className="min-w-0 flex-1 truncate">
              {PLAYLIST_ROWS_COPY.allPoints}
            </span>
            <span className={COUNT}>{points.length}</span>
          </button>
        </li>

        {listed.map((playlist) =>
          playlist.id === renamingId ? (
            <li key={playlist.id} data-playlist-row={playlist.id}>
              <PlaylistNameField
                initial={playlist.name}
                label={PLAYLIST_ROWS_COPY.renameField}
                onSubmit={(name) => void rename(playlist.id, name)}
                onEnd={(how) => {
                  setRenamingId(null);
                  if (how !== "blur") refocusRow(playlist.id);
                }}
              />
            </li>
          ) : (
            <PlaylistRow
              // One key from placeholder to saved row, so the database's
              // answer does not cut the slide short.
              key={playlist.clientKey ?? playlist.id}
              playlist={playlist}
              arriving={
                playlist.clientKey !== undefined &&
                !arrived.has(playlist.clientKey)
              }
              onArrived={() => {
                const key = playlist.clientKey;
                if (key) setArrived((prev) => new Set(prev).add(key));
              }}
              folding={
                leaving?.folding === true && leaving.playlist.id === playlist.id
              }
              onFolded={() => setLeaving(null)}
              open={playlist.id === state.openPlaylistId}
              opening={opening.has(playlist.id)}
              isNew={news.playlistIds.has(playlist.id)}
              canManage={canManage}
              onChoose={() => actions.choosePlaylist(playlist.id)}
              onReachEye={() => void chat?.load()}
              onToggleEye={() => void toggleEye(playlist)}
              onRename={() => {
                setNotice(null);
                setNaming(false);
                setRenamingId(playlist.id);
              }}
              onDelete={() => {
                setTarget(playlist);
                setDeleteError(null);
                setConfirmOpen(true);
              }}
            />
          ),
        )}

        {canManage &&
          (naming ? (
            <li>
              <PlaylistNameField
                initial=""
                label={PLAYLIST_ROWS_COPY.newField}
                onSubmit={(name) => void create(name)}
                onEnd={(how) => {
                  const handBack = how !== "blur";
                  setNaming(false);
                  setQuietFocus(handBack);
                  if (handBack)
                    requestAnimationFrame(() => newButton.current?.focus());
                }}
              />
            </li>
          ) : (
            <li className={cn(ROW, "hover:bg-[var(--surface-subtle)]")}>
              <button
                ref={newButton}
                type="button"
                data-focus-ring={quietFocus ? "none" : undefined}
                onBlur={() => setQuietFocus(false)}
                onKeyDown={() => setQuietFocus(false)}
                onClick={() => {
                  setNotice(null);
                  setRenamingId(null);
                  setNaming(true);
                }}
                className={cn(
                  ROW_BUTTON,
                  "pr-2.5 text-[var(--blue)] hover:text-[var(--blue-hover)]",
                )}
              >
                <Plus
                  className="size-3 shrink-0"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span className="min-w-0 flex-1 truncate">
                  {PLAYLIST_ROWS_COPY.newPlaylist}
                </span>
              </button>
            </li>
          ))}
      </ul>

      {canManage && (naming || !quietCaption) && (
        <p className="text-micro mx-3 mt-2.5 leading-[1.5]">
          {naming
            ? PLAYLIST_ROWS_COPY.namingCaption
            : PLAYLIST_ROWS_COPY.caption}
        </p>
      )}
      {notice && (
        <p
          role="alert"
          className="mx-3 mt-1.5 text-[11px] text-[var(--danger-text)]"
        >
          {notice}
        </p>
      )}

      {canManage && (
        <ConfirmDialog
          open={confirmOpen}
          onOpenChange={(next) => {
            setConfirmOpen(next);
            if (!next) setDeleteError(null);
          }}
          title="Delete this playlist?"
          description="Removes the playlist from this match, for you and for players."
          tone="danger"
          confirmLabel="Delete playlist"
          pendingLabel="Deleting…"
          pending={deleting}
          error={deleteError}
          onConfirm={() => void confirmDelete()}
        >
          {target && (
            <ConfirmProse>
              <p>
                <Em>{target.name}</Em> leaves the rail with its message and
                replies. Its points stay in <Em>All points</Em>, with their
                notes.
              </p>
            </ConfirmProse>
          )}
        </ConfirmDialog>
      )}

      {canManage && chat && showing && (
        <ConfirmDialog
          open={showOpen}
          onOpenChange={setShowOpen}
          title={PLAYLIST_ROWS_COPY.showTitle}
          description={PLAYLIST_ROWS_COPY.showReplies(
            repliesOn(showing).length,
          )}
          confirmLabel={PLAYLIST_ROWS_COPY.showConfirm}
          onConfirm={() => {
            setShowOpen(false);
            void setEye(showing);
          }}
        />
      )}
    </>
  );
}

function PlaylistRow({
  playlist,
  arriving,
  onArrived,
  folding,
  onFolded,
  open,
  opening,
  isNew,
  canManage,
  onChoose,
  onReachEye,
  onToggleEye,
  onRename,
  onDelete,
}: {
  playlist: MatchPlaylist;
  /** Just made: the row slides into the rail (globals.css `.playlist-row-in`). */
  arriving: boolean;
  onArrived: () => void;
  /** Deleted: the row folds shut (globals.css `.playlist-row-out`). */
  folding: boolean;
  onFolded: () => void;
  open: boolean;
  /** Its eye was just pressed, and its replies are being looked up. */
  opening: boolean;
  /** Shared and not opened yet, or holding a note not seen here (blue dot). */
  isNew: boolean;
  canManage: boolean;
  onChoose: () => void;
  /** The pointer is on the eye: what pressing it needs can load now. */
  onReachEye: () => void;
  onToggleEye: () => void;
  onRename: () => void;
  onDelete: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  /** The name does not fit, so its tip says it in full. */
  const [cut, setCut] = useState(false);
  const pending = isPendingPlaylist(playlist.id);
  const count = playlist.pointIds.length;
  // The count rises into place when points are added; not on mount, and not
  // when one is taken out.
  const [lastCount, setLastCount] = useState(count);
  const [grew, setGrew] = useState(false);
  if (lastCount !== count) {
    setLastCount(count);
    setGrew(count > lastCount);
  }

  const choose = (
    <ChromeTooltip label={playlist.name} side="top" hidden={!cut}>
      <button
        type="button"
        aria-current={open || undefined}
        aria-disabled={pending || undefined}
        data-playlist-choose=""
        onClick={pending ? undefined : onChoose}
        className={cn(
          ROW_BUTTON,
          canManage ? "pr-1" : "pr-2.5",
          pending && "cursor-default",
          rowText(open, isNew),
        )}
      >
        {/* The dot belongs to the name, so it sits right after it, not at the
          row's far edge where the count and the eye are. */}
        <span className="flex min-w-0 flex-1 items-center gap-2">
          <span
            className="truncate"
            onPointerEnter={(event) => {
              const name = event.currentTarget;
              setCut(name.scrollWidth > name.clientWidth);
            }}
          >
            {playlist.name}
          </span>
          {isNew && !open && <NewsDot />}
        </span>
        {!canManage && <span className={COUNT}>{count}</span>}
      </button>
    </ChromeTooltip>
  );

  if (!canManage) {
    return (
      <li data-playlist-row={playlist.id} className={cn(ROW, rowWash(open))}>
        {choose}
      </li>
    );
  }

  // The ⋯ and the count share one slot: at rest the count, under the
  // pointer or focus the ⋯ (the open row always shows the ⋯, board 3). A
  // finger has no hover, so on touch the ⋯ is simply there.
  const menuShown = open || menuOpen;
  return (
    <li
      data-playlist-row={playlist.id}
      // Its own animation only: the eye's fade ends sooner and bubbles here.
      onAnimationEnd={(event) => {
        if (event.target !== event.currentTarget) return;
        if (folding) onFolded();
        else if (arriving) onArrived();
      }}
      inert={folding}
      className={cn(
        ROW,
        "pr-1",
        rowWash(open),
        arriving && !folding && "playlist-row-in",
        folding && "playlist-row-out",
      )}
    >
      {choose}
      <span className="relative flex h-[26px] w-6 shrink-0 items-center justify-end">
        <span
          aria-hidden={menuShown || undefined}
          className={cn(
            COUNT,
            "pr-1 transition-opacity duration-[var(--duration-hover)] group-focus-within/row:opacity-0 group-hover/row:opacity-0 touch:opacity-0",
            menuShown && "opacity-0",
          )}
        >
          <span
            key={count}
            data-playlist-count=""
            className={cn("inline-block", grew && "playlist-count-in")}
          >
            {count}
          </span>
        </span>
        <ChromeTooltip
          label={PLAYLIST_ROWS_COPY.optionsTip}
          side="top"
          hidden={menuOpen}
        >
          <span className="absolute inset-0 inline-flex">
            <FloatMenu
              open={menuOpen}
              onOpenChange={setMenuOpen}
              width={196}
              align="end"
              label={PLAYLIST_ROWS_COPY.options(playlist.name)}
              trigger={
                <button
                  type="button"
                  aria-label={PLAYLIST_ROWS_COPY.options(playlist.name)}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  disabled={pending}
                  data-playlist-menu=""
                  className={cn(
                    ICON_BUTTON,
                    "h-[26px] w-6 text-[var(--ink-600)] opacity-0 group-focus-within/row:opacity-100 group-hover/row:opacity-100 touch:opacity-100",
                    menuShown && "opacity-100",
                  )}
                >
                  <MoreHorizontal
                    className="size-[15px]"
                    strokeWidth={1.75}
                    aria-hidden="true"
                  />
                </button>
              }
            >
              <FloatMenuItem
                label={PLAYLIST_ROWS_COPY.rename}
                icon={
                  <Pencil
                    className={MENU_ROW_ICON}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                }
                onSelect={() => {
                  setMenuOpen(false);
                  onRename();
                }}
              />
              <FloatMenuDivider />
              <FloatMenuItem
                label={PLAYLIST_ROWS_COPY.delete}
                icon={
                  <Trash2
                    className={cn(MENU_ROW_ICON, DESTRUCTIVE_ICON)}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                }
                className={DESTRUCTIVE_ROW}
                onSelect={() => {
                  setMenuOpen(false);
                  onDelete();
                }}
              />
            </FloatMenu>
          </span>
        </ChromeTooltip>
      </span>
      <EyeSwitch
        name={playlist.name}
        on={playlist.visibleToPlayers || opening}
        disabled={pending}
        onReach={onReachEye}
        onToggle={onToggleEye}
      />
    </li>
  );
}

function EyeSwitch({
  name,
  on,
  disabled,
  onReach,
  onToggle,
}: {
  name: string;
  on: boolean;
  disabled: boolean;
  onReach: () => void;
  onToggle: () => void;
}) {
  return (
    <ChromeTooltip
      label={on ? PLAYLIST_ROWS_COPY.shownTip : PLAYLIST_ROWS_COPY.hiddenTip}
      side="top"
    >
      <button
        type="button"
        role="switch"
        aria-checked={on}
        aria-label={PLAYLIST_ROWS_COPY.eye(name)}
        disabled={disabled}
        data-playlist-eye=""
        onPointerEnter={onReach}
        onFocus={onReach}
        onClick={onToggle}
        className={cn(
          ICON_BUTTON,
          on ? "text-[var(--ink-700)]" : "text-[var(--ink-400)]",
        )}
      >
        <PlayersEyeMark open={on} />
      </button>
    </ChromeTooltip>
  );
}

/**
 * A playlist's name as a field in its row's place (board 3b) — New playlist
 * and Rename both. Enter saves, Escape leaves things as they were, and
 * leaving the field saves a valid change. The list shows the result at once
 * (the playlists context is optimistic), so the field closes as it submits.
 */
function PlaylistNameField({
  initial,
  label,
  onSubmit,
  onEnd,
}: {
  initial: string;
  label: string;
  onSubmit: (name: string) => void;
  /** How the field closed: a blur leaves the focus where it went. */
  onEnd: (how: "enter" | "escape" | "blur") => void;
}) {
  const [value, setValue] = useState(initial);
  // Set once the field has ended, so a blur arriving after Enter or Escape
  // (the field unmounting) does nothing a second time.
  const ended = useRef(false);

  function submit(how: "enter" | "blur") {
    if (ended.current) return;
    ended.current = true;
    const name = normalizePlaylistName(value);
    onEnd(how);
    if (name && name !== initial) onSubmit(name);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter") {
      event.preventDefault();
      submit("enter");
    } else if (event.key === "Escape") {
      event.preventDefault();
      // Not the dialog or rail behind it: Escape here only drops the edit.
      event.stopPropagation();
      if (ended.current) return;
      ended.current = true;
      onEnd("escape");
    }
  }

  return (
    <NameFieldFrame>
      <input
        autoFocus
        type="text"
        value={value}
        aria-label={label}
        maxLength={PLAYLIST_NAME_MAX_LENGTH}
        data-focus-ring="none"
        data-playlist-name-field=""
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={onKeyDown}
        onBlur={() => submit("blur")}
        className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-[var(--ink-900)] outline-none"
      />
      <span
        aria-hidden="true"
        className="shrink-0 px-1.5 font-mono text-[10px] text-[var(--ink-600)]"
      >
        {PLAYLIST_ROWS_COPY.enter}
      </span>
    </NameFieldFrame>
  );
}

function NameFieldFrame({ children }: { children: ReactNode }) {
  return (
    <div className="mt-0.5 flex h-8 items-center gap-1.5 rounded-[var(--radius-element)] border border-[var(--border-field)] bg-[var(--surface-card)] pr-1 pl-2.5 focus-within:border-[var(--blue)] focus-within:shadow-[var(--focus-ring-field)]">
      {children}
    </div>
  );
}
