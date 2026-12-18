"use client";

import { useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { ListPlus, Plus } from "lucide-react";

import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { useOptionalMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import { canManagePlaylists } from "@/components/dashboard/matches/match-detail/report-playlist-rows";
import {
  useOptionalMatchPlaylists,
  type MatchPlaylistsContextValue,
} from "@/components/dashboard/matches/match-playlists-context";
import {
  FloatMenu,
  FloatMenuCaption,
  FloatMenuDivider,
  FloatMenuItem,
} from "@/components/ui/float-menu";
import {
  PLAYLIST_NAME_MAX_LENGTH,
  newPointCount,
  normalizePlaylistName,
  type MatchPlaylist,
} from "@/lib/data/match-playlists-logic";
import { advButton } from "@/lib/ui/adv-button";
import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";
import { cn } from "@/lib/utils";

import { useFilmReadOnly } from "./film-read-only";

/**
 * "Add to a playlist" — the menu that puts points into this match's
 * playlists (playlists design, boards 1 and 2b). One row per playlist with
 * how many points it holds, a check on each playlist the points are already
 * in, and a New playlist row at the foot that opens a name field in place.
 *
 * Built for a LIST of points: the card passes its one point
 * (`AddToPlaylistButton`), the filter strip passes the cut
 * (`AddCutToPlaylist`, `batch`). Ticking a row adds the points the playlist
 * does not hold yet, in ONE write (`add_match_playlist_points`); on the card
 * unticking a checked row takes the point out. The strip's menu only adds: a
 * row already holding every point of the cut is checked and inert, since
 * taking a whole cut back out of a playlist from a filter is not what the
 * action says. Every write goes through the playlists context, which
 * moves the list at once and drops the change again if the database refuses
 * — so a refused tick un-ticks itself, and the menu says so in one line.
 *
 * A playlist still being created (`pending-playlist-…`) has no row in the
 * database yet: it is listed, dimmed, and cannot be ticked.
 *
 * Kept free of Supabase and Next imports in `AddToPlaylistMenu` itself: the
 * writes arrive as props, so a caller can drive it from any provider.
 */

/** A playlist still being created has no row yet: nothing may write to it. */
const PENDING_PREFIX = "pending-playlist-";

export const ADD_TO_PLAYLIST_COPY = {
  button: "Add to playlist",
  /** The filter strip's action (board 2): the cut's points, all at once. */
  stripAction: (n: number) => `Add ${n} to playlist…`,
  menu: "Add to a playlist",
  headerOne: "Add to a playlist in this match",
  headerMany: (n: number) => `Add these ${n} points to`,
  newPlaylist: "New playlist",
  newField: "New playlist name",
  create: "Create",
  helperOne: "Starts with this point, hidden from players.",
  helperMany: (n: number) =>
    `Starts with these ${n} points, hidden from players.`,
  addFailed: (n: number) =>
    n === 1
      ? "This point could not be added. Try again."
      : "These points could not be added. Try again.",
  removeFailed: (n: number) =>
    n === 1
      ? "This point could not be taken out. Try again."
      : "These points could not be taken out. Try again.",
  createFailed: "That playlist could not be made. Try again.",
  createdNotAdded: (n: number) =>
    n === 1
      ? "The playlist was made, but this point could not be added. Try again."
      : "The playlist was made, but these points could not be added. Try again.",
} as const;

function pointsWord(n: number): string {
  return `${n} ${n === 1 ? "point" : "points"}`;
}

/** The row's second line: its size, and for many points how many are new. */
function rowDescription(
  playlist: MatchPlaylist,
  pointIds: readonly string[],
): string {
  const size = playlist.pointIds.length;
  if (pointIds.length <= 1) return `${pointsWord(size)} in this match`;
  const fresh = newPointCount(pointIds, playlist.pointIds);
  const total = new Set(pointIds).size;
  if (fresh === total) return `${pointsWord(size)} · All ${total} new`;
  if (fresh === 0) return `${pointsWord(size)} · All already in it`;
  return `${pointsWord(size)} · ${fresh} new, ${total - fresh} already in it`;
}

/** Does the playlist hold every one of the points? Then its row is checked. */
function holdsAll(
  playlist: MatchPlaylist,
  pointIds: readonly string[],
): boolean {
  if (pointIds.length === 0) return false;
  const held = new Set(playlist.pointIds);
  return pointIds.every((id) => held.has(id));
}

export type PlaylistWrites = Pick<
  MatchPlaylistsContextValue,
  "addPlaylistPoints" | "removePlaylistPoint" | "createPlaylist"
>;

export function AddToPlaylistMenu({
  open,
  onOpenChange,
  trigger,
  pointIds,
  playlists,
  writes,
  suggestedName = "",
  align = "end",
  batch = false,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The element that opens it; give it `aria-expanded`. */
  trigger: ReactElement;
  /** The points to add — one from the card, the cut from the filter strip. */
  pointIds: readonly string[];
  /** This match's playlists, oldest first (the playlists context's list). */
  playlists: MatchPlaylist[];
  writes: PlaylistWrites;
  /** What the New playlist field starts with (the filter's sentence, T10). */
  suggestedName?: string;
  align?: "start" | "end";
  /**
   * The filter strip's menu (board 2): rows only add, and the New playlist
   * field is drawn open from the start, prefilled with `suggestedName`.
   */
  batch?: boolean;
}) {
  // "shown": drawn open with the menu (batch); "asked": opened from the row,
  // so it takes focus.
  const [naming, setNaming] = useState<false | "shown" | "asked">(
    batch ? "shown" : false,
  );
  const [notice, setNotice] = useState<string | null>(null);
  // One write per playlist at a time: a second click while the first is in
  // flight would race it to the database and leave the check on the loser.
  const inFlight = useRef(new Set<string>());
  const menu = useRef<HTMLDivElement>(null);
  const newRow = useRef<HTMLButtonElement>(null);
  const count = pointIds.length;

  function setOpen(next: boolean) {
    if (!next) {
      setNaming(batch ? "shown" : false);
      setNotice(null);
    }
    onOpenChange(next);
  }

  async function toggle(playlist: MatchPlaylist) {
    if (playlist.id.startsWith(PENDING_PREFIX)) return;
    if (inFlight.current.has(playlist.id)) return;
    inFlight.current.add(playlist.id);
    setNotice(null);
    try {
      if (batch) {
        // Adding only: a row with nothing new adds nothing.
        if (newPointCount(pointIds, playlist.pointIds) === 0) return;
        const result = await writes.addPlaylistPoints(playlist.id, pointIds);
        if (!result.ok) setNotice(ADD_TO_PLAYLIST_COPY.addFailed(count));
      } else if (holdsAll(playlist, pointIds)) {
        const results = await Promise.all(
          [...new Set(pointIds)].map((id) =>
            writes.removePlaylistPoint(playlist.id, id),
          ),
        );
        if (results.some((r) => !r.ok))
          setNotice(ADD_TO_PLAYLIST_COPY.removeFailed(count));
      } else {
        const result = await writes.addPlaylistPoints(playlist.id, pointIds);
        if (!result.ok) setNotice(ADD_TO_PLAYLIST_COPY.addFailed(count));
      }
    } finally {
      inFlight.current.delete(playlist.id);
    }
  }

  async function create(name: string) {
    setNotice(null);
    setNaming(false);
    requestAnimationFrame(() => newRow.current?.focus());
    const created = await writes.createPlaylist(name);
    if (!created.ok) {
      setNotice(ADD_TO_PLAYLIST_COPY.createFailed);
      return;
    }
    const added = await writes.addPlaylistPoints(created.data.id, pointIds);
    if (!added.ok) setNotice(ADD_TO_PLAYLIST_COPY.createdNotAdded(count));
  }

  /** Up and Down walk the rows; Home and End jump. The field keeps its keys. */
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if ((event.target as HTMLElement).closest("input, form")) return;
    const keys = ["ArrowDown", "ArrowUp", "Home", "End"];
    if (!keys.includes(event.key)) return;
    const items = Array.from(
      menu.current?.querySelectorAll<HTMLElement>('button[role^="menuitem"]') ??
        [],
    );
    if (items.length === 0) return;
    event.preventDefault();
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? items.length - 1
          : event.key === "ArrowDown"
            ? (at + 1) % items.length
            : (at - 1 + items.length) % items.length;
    items[next]?.focus();
  }

  return (
    <FloatMenu
      open={open}
      onOpenChange={setOpen}
      trigger={trigger}
      width={288}
      align={align}
      label={ADD_TO_PLAYLIST_COPY.menu}
    >
      <div
        ref={menu}
        onKeyDown={onKeyDown}
        data-add-to-playlist-menu=""
        className="flex flex-col"
      >
        <FloatMenuCaption>
          {count === 1
            ? ADD_TO_PLAYLIST_COPY.headerOne
            : ADD_TO_PLAYLIST_COPY.headerMany(count)}
        </FloatMenuCaption>

        {playlists.map((playlist) => (
          <FloatMenuItem
            key={playlist.id}
            label={playlist.name}
            description={rowDescription(playlist, pointIds)}
            chosen={holdsAll(playlist, pointIds)}
            disabled={
              playlist.id.startsWith(PENDING_PREFIX) ||
              (batch && holdsAll(playlist, pointIds))
            }
            onSelect={() => void toggle(playlist)}
          />
        ))}

        {playlists.length > 0 && <FloatMenuDivider />}

        {naming ? (
          <NewPlaylistField
            initial={suggestedName}
            autoFocus={naming === "asked"}
            helper={
              count === 1
                ? ADD_TO_PLAYLIST_COPY.helperOne
                : ADD_TO_PLAYLIST_COPY.helperMany(count)
            }
            onCreate={(name) => void create(name)}
          />
        ) : (
          <button
            ref={newRow}
            type="button"
            role="menuitem"
            data-add-to-playlist-new=""
            onClick={() => {
              setNotice(null);
              setNaming("asked");
            }}
            className="flex h-[34px] w-full cursor-pointer items-center gap-[9px] rounded-[var(--radius-element)] px-[9px] text-left text-[12px] font-medium text-[var(--blue)] transition-colors duration-100 hover:text-[var(--blue-hover)] focus-visible:bg-[var(--surface-subtle)] focus-visible:outline-none"
          >
            <Plus
              className="size-[13px] shrink-0"
              strokeWidth={1.8}
              aria-hidden="true"
            />
            <span className="min-w-0 flex-1">
              {ADD_TO_PLAYLIST_COPY.newPlaylist}
            </span>
          </button>
        )}

        {notice && (
          <p
            role="alert"
            className="px-[9px] pt-1.5 pb-1.5 text-[11px] leading-[1.5] text-[var(--danger-text)]"
          >
            {notice}
          </p>
        )}
      </div>
    </FloatMenu>
  );
}

/**
 * The New playlist row opened in place (board 2b's foot): a caption, the
 * name field beside a blue Create, and what the new playlist starts as.
 * Enter or Create makes it; Escape closes the whole menu (the menu's own
 * Escape, back to the button that opened it).
 */
function NewPlaylistField({
  initial,
  autoFocus,
  helper,
  onCreate,
}: {
  initial: string;
  /** Opened from its row: take focus. Drawn open with the menu: the menu's
   *  first row keeps it (or the field, with no playlists to list). */
  autoFocus: boolean;
  helper: string;
  onCreate: (name: string) => void;
}) {
  const [value, setValue] = useState(initial);
  const name = normalizePlaylistName(value);
  return (
    <div data-add-to-playlist-naming="" className="flex flex-col">
      <FloatMenuCaption>{ADD_TO_PLAYLIST_COPY.newPlaylist}</FloatMenuCaption>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (name) onCreate(name);
        }}
        className="flex items-center gap-2 px-2"
      >
        <input
          autoFocus={autoFocus}
          type="text"
          value={value}
          aria-label={ADD_TO_PLAYLIST_COPY.newField}
          maxLength={PLAYLIST_NAME_MAX_LENGTH}
          data-focus-ring="none"
          onChange={(event) => setValue(event.target.value)}
          className="h-8 min-w-0 flex-1 rounded-[var(--radius-element)] border border-[var(--border-field)] bg-[var(--surface-card)] px-2.5 text-[12px] text-[var(--ink-900)] outline-none focus:border-[var(--blue)] focus:shadow-[var(--focus-ring-field)]"
        />
        <button
          type="submit"
          disabled={!name}
          className={cn(advButton("primary", "sm"), "h-8 shrink-0")}
        >
          {ADD_TO_PLAYLIST_COPY.create}
        </button>
      </form>
      <p className="text-micro px-[9px] pt-[7px] pb-2">{helper}</p>
    </div>
  );
}

/**
 * The card's icon-row glyph and its menu, for one point (board 1). Drawn
 * only where the viewer may write this match's playlists — staff in a team,
 * the owner of a personal workspace (`canManagePlaylists`, the rail's rule)
 * — and never on a read-only report or where no playlists are loaded (the
 * share page, the sample, the admin report).
 */
/**
 * The playlists context, when the viewer may write this match's playlists
 * here — staff in a team, the owner of a personal workspace
 * (`canManagePlaylists`, the rail's rule) — on a report that is not
 * read-only and has playlists loaded. Null otherwise: players, the share
 * page, the sample, the admin report. A host that draws a separator beside
 * `AddCutToPlaylist` asks this first, so it never separates nothing.
 */
export function usePlaylistWrites(): MatchPlaylistsContextValue | null {
  const playlists = useOptionalMatchPlaylists();
  const report = useOptionalMatchReport();
  const readOnly = useFilmReadOnly();
  if (!playlists || !report || readOnly || report.meta.readOnly) return null;
  if (!canManagePlaylists(report.meta.workspaceKind, report.meta.workspaceRole))
    return null;
  return playlists;
}

/**
 * The filter strip's "Add N to playlist…" and its menu (board 2): every
 * point the cut lists, into a playlist in one write, or into a new one named
 * after the filter. Right-aligned under the blue word. Drawn under the same
 * rule as the card's glyph (`usePlaylistWrites`), and not at all for an
 * empty cut — there is nothing to add.
 */
export function AddCutToPlaylist({
  pointIds,
  suggestedName,
}: {
  /** The points the cut lists, in list order — the strip's N. */
  pointIds: readonly string[];
  /** The New playlist field's start: the filter's description. */
  suggestedName: string;
}) {
  const playlists = usePlaylistWrites();
  const [open, setOpen] = useState(false);
  if (!playlists || pointIds.length === 0) return null;
  return (
    <AddToPlaylistMenu
      batch
      open={open}
      onOpenChange={setOpen}
      pointIds={pointIds}
      playlists={playlists.playlists}
      writes={playlists}
      suggestedName={suggestedName}
      trigger={
        <button
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          data-add-cut-to-playlist=""
          className={`${TEXT_ACTION_CLASS} whitespace-nowrap`}
        >
          {ADD_TO_PLAYLIST_COPY.stripAction(pointIds.length)}
        </button>
      }
    />
  );
}

export function AddToPlaylistButton({
  pointId,
  className,
}: {
  pointId: string;
  /** The row's own icon-button classes. */
  className: string;
}) {
  const playlists = usePlaylistWrites();
  const [open, setOpen] = useState(false);

  if (!playlists) return null;

  return (
    <ChromeTooltip label={ADD_TO_PLAYLIST_COPY.button} hidden={open}>
      {/* Tooltip and popover each want the trigger's props, so the tooltip anchors to this span. */}
      <span className="inline-flex">
        <AddToPlaylistMenu
          open={open}
          onOpenChange={setOpen}
          pointIds={[pointId]}
          playlists={playlists.playlists}
          writes={playlists}
          trigger={
            <button
              type="button"
              aria-label={ADD_TO_PLAYLIST_COPY.button}
              aria-haspopup="menu"
              aria-expanded={open}
              data-add-to-playlist-button=""
              className={cn(
                className,
                open && "bg-[var(--surface-subtle)] text-[var(--ink-900)]",
              )}
            >
              <ListPlus className="size-3.5" strokeWidth={1.5} />
            </button>
          }
        />
      </span>
    </ChromeTooltip>
  );
}
