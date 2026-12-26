/**
 * Pure rules for match playlists — no Supabase, no React, so the specs can
 * pin them directly.
 *
 * A playlist is a named set of points from ONE match, watched in that match's
 * Video tab (`work/saved-point-folders/02_design/output/design.md`). The limits
 * mirror the CHECKs in `supabase/migrations/20261215120000_match_playlists.sql`:
 * a client that normalizes with these never sends a row the table would
 * refuse.
 *
 * The rows are typed here by hand: the project's Supabase clients are untyped
 * (no generated `Database`), as `point-notes.ts` is.
 */

/** `match_playlists.name`: 1–60 characters once trimmed. */
export const PLAYLIST_NAME_MAX_LENGTH = 60;
/** `match_playlists.note`: up to 600 characters once trimmed, or none. */
export const PLAYLIST_NOTE_MAX_LENGTH = 600;

/**
 * The one text on a match's All points cover (`match_main_ideas`), the whole
 * match's counterpart of a playlist's `note` and held to the same limit.
 */
export interface MatchMainIdea {
  body: string;
  /** Who last changed it; null once that account is deleted. */
  writtenBy: string | null;
}

/** The id of a playlist still being created: it has no row yet. */
export const PENDING_PLAYLIST_PREFIX = "pending-playlist-";

/** A playlist still being created: nothing may write to it. */
export function isPendingPlaylist(playlistId: string): boolean {
  return playlistId.startsWith(PENDING_PLAYLIST_PREFIX);
}

/** "1 point", "9 points". */
export function pointsWord(n: number): string {
  return `${n} ${n === 1 ? "point" : "points"}`;
}

/** A `match_playlists` row as PostgREST returns it. */
export interface MatchPlaylistRow {
  id: string;
  match_id: string;
  name: string;
  note: string | null;
  note_by: string | null;
  note_at: string | null;
  visible_to_players: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** A `match_playlist_items` row, as far as the app reads it. */
export interface MatchPlaylistItemRow {
  point_id: string;
}

/** The columns every playlist read and write selects. */
export const PLAYLIST_COLUMNS =
  "id, match_id, name, note, note_by, note_at, visible_to_players, created_by, created_at, updated_at";

/** One playlist's own fields, without its points. */
export interface MatchPlaylistDetails {
  id: string;
  matchId: string;
  name: string;
  /** The playlist's one message, first on its cover; null when it has none. */
  note: string | null;
  /** Who last changed it, and when. Absent on a share link. */
  noteBy?: string | null;
  noteAt?: string | null;
  /** The eye in the match rail. A new playlist starts hidden. */
  visibleToPlayers: boolean;
  /** Null once the creating user is deleted (`on delete set null`). */
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

/**
 * A playlist with the points it holds. `pointIds` carries no order of its
 * own: the table has no position, and the Video tab lists a playlist in the
 * points' order in the match.
 */
export interface MatchPlaylist extends MatchPlaylistDetails {
  pointIds: string[];
  /**
   * Set only on a playlist made on this page, and the same from its
   * placeholder to its saved row: what a list keys it by, so it stays one row
   * when the database answers. Never stored.
   */
  clientKey?: string;
}

export function toPlaylistDetails(row: MatchPlaylistRow): MatchPlaylistDetails {
  return {
    id: row.id,
    matchId: row.match_id,
    name: row.name,
    note: row.note,
    noteBy: row.note_by,
    noteAt: row.note_at,
    visibleToPlayers: row.visible_to_players,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toPlaylist(
  row: MatchPlaylistRow & {
    match_playlist_items?: MatchPlaylistItemRow[] | null;
  },
): MatchPlaylist {
  return {
    ...toPlaylistDetails(row),
    pointIds: (row.match_playlist_items ?? []).map((item) => item.point_id),
  };
}

/**
 * A playlist name as stored: trimmed, inner runs of whitespace collapsed (it
 * is one line in the rail). Null when empty or longer than 60 characters.
 */
export function normalizePlaylistName(raw: string): string | null {
  const name = raw.trim().replace(/\s+/g, " ");
  if (name.length === 0 || name.length > PLAYLIST_NAME_MAX_LENGTH) return null;
  return name;
}

/**
 * A playlist note as stored. An empty note is valid and clears it
 * (`note: null`); a note over 600 characters once trimmed is refused.
 */
export function normalizePlaylistNote(
  raw: string,
): { ok: true; note: string | null } | { ok: false } {
  const note = raw.trim();
  if (note.length > PLAYLIST_NOTE_MAX_LENGTH) return { ok: false };
  return { ok: true, note: note.length === 0 ? null : note };
}

/**
 * How many of `pointIds` the playlist does not hold yet — what "Add N to
 * playlist…" prints beside each playlist, and what
 * `add_match_playlist_points()` would add. A point listed twice counts once.
 */
export function newPointCount(
  pointIds: readonly string[],
  playlistPointIds: Iterable<string>,
): number {
  const held = new Set(playlistPointIds);
  const fresh = new Set<string>();
  for (const id of pointIds) if (!held.has(id)) fresh.add(id);
  return fresh.size;
}

/** How the Video tab joins the parts of its filter sentence. */
const PART_SEPARATOR = " · ";

/**
 * A new playlist's name, prefilled from the applied filter's own description
 * — the Video tab's strip sentence (`filmListSentence()`, e.g. "Second serve ·
 * Won by Revelli · Saved"), never a second wording of the filter.
 *
 * A sentence over 60 characters keeps as many of its leading parts as fit; a
 * first part that alone is too long is cut at a word and ends in "…". Null
 * when there is nothing to name it by (empty, or "All points", which is the
 * rail's own row), so the field starts empty.
 */
export function playlistNameFromFilter(description: string): string | null {
  const sentence = description.trim().replace(/\s+/g, " ");
  if (sentence.length === 0 || sentence.toLowerCase() === "all points")
    return null;
  if (sentence.length <= PLAYLIST_NAME_MAX_LENGTH) return sentence;

  const parts = sentence.split(PART_SEPARATOR);
  while (parts.length > 1) {
    parts.pop();
    const joined = parts.join(PART_SEPARATOR);
    if (joined.length <= PLAYLIST_NAME_MAX_LENGTH) return joined;
  }

  const room = PLAYLIST_NAME_MAX_LENGTH - 1; // the ellipsis
  const cut = parts[0].slice(0, room);
  const atWord = cut.lastIndexOf(" ");
  return `${(atWord > 0 ? cut.slice(0, atWord) : cut).trimEnd()}…`;
}
