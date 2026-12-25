import type { SupabaseClient } from "@supabase/supabase-js";

import { getInitials } from "@/lib/data/match-utils";
import { USER_AVATARS_BUCKET } from "@/lib/user/avatar";

/**
 * What is new on a match for the signed-in person: playlists shared with them
 * and notes they have not read (`match_news()`,
 * `supabase/migrations/20261224230000_match_news.sql`, which states the rule).
 *
 * One read feeds two places: the match report's blue dots (`match-news-context
 * .tsx`) and the Activity tray's rows (`activity/tray-news.ts`).
 */

export interface NewsActor {
  id: string | null;
  /** Null when the account has no name, or is gone. */
  name: string | null;
  initials: string;
  avatarUrl: string | null;
}

interface NewsBase {
  id: string;
  matchId: string;
  at: string;
  read: boolean;
  /** Belongs in this person's Activity, not only on the match's dots. */
  forMe: boolean;
  player1Name: string | null;
  player2Name: string | null;
  /** The reader is the match's second player, so the first is their opponent. */
  seatTwo: boolean;
  actor: NewsActor;
}

export interface PlaylistNews extends NewsBase {
  name: string;
  pointCount: number;
}

export interface NoteNews extends NewsBase {
  /** The point it is on; null for a reply on a playlist's cover. */
  pointId: string | null;
  /** The playlist whose cover it is on; null for a note on a point. */
  playlistId: string | null;
  /** Up to 200 characters: the tray quotes one line of it. */
  body: string;
  /** Written after a note of the reader's own in the same place. */
  replied: boolean;
  /** Playlists holding it that were last opened before this note. */
  playlistIds: string[];
}

export interface MatchNews {
  playlists: PlaylistNews[];
  notes: NoteNews[];
}

export const NO_NEWS: MatchNews = { playlists: [], notes: [] };

interface RawNews {
  id: string;
  match_id: string;
  at: string;
  read: boolean;
  for_me: boolean;
  seat_two: boolean | null;
  player1_name: string | null;
  player2_name: string | null;
  actor_id: string | null;
  actor_name: string | null;
  actor_avatar_path: string | null;
}
interface RawPlaylist extends RawNews {
  name: string;
  point_count: number;
}
interface RawNote extends RawNews {
  point_id: string | null;
  playlist_id?: string | null;
  body: string;
  replied: boolean;
  playlist_ids: string[] | null;
}

/** `match_news()`'s JSON as the app reads it. `avatarUrl` turns a path into an address. */
export function parseMatchNews(
  raw: unknown,
  avatarUrl: (path: string) => string,
): MatchNews {
  const data = raw as { playlists?: RawPlaylist[]; notes?: RawNote[] } | null;
  const base = (row: RawNews): NewsBase => ({
    id: row.id,
    matchId: row.match_id,
    at: row.at,
    read: row.read,
    forMe: row.for_me === true,
    player1Name: row.player1_name,
    player2Name: row.player2_name,
    seatTwo: row.seat_two === true,
    actor: {
      id: row.actor_id,
      name: row.actor_name,
      initials: row.actor_name ? getInitials(row.actor_name) : "?",
      avatarUrl: row.actor_avatar_path
        ? avatarUrl(row.actor_avatar_path)
        : null,
    },
  });
  return {
    playlists: (data?.playlists ?? []).map((row) => ({
      ...base(row),
      name: row.name,
      pointCount: row.point_count,
    })),
    notes: (data?.notes ?? []).map((row) => ({
      ...base(row),
      pointId: row.point_id,
      playlistId: row.playlist_id ?? null,
      body: row.body,
      replied: row.replied,
      playlistIds: row.playlist_ids ?? [],
    })),
  };
}

/**
 * The news of one team, or of one match. Never throws: a dot that is missing
 * costs nothing, and the report or the header it sits on must still draw.
 */
export async function loadMatchNews(
  supabase: SupabaseClient,
  scope: { programId: string } | { matchId: string },
): Promise<MatchNews> {
  const { data, error } = await supabase.rpc(
    "match_news",
    "programId" in scope
      ? { p_program_id: scope.programId }
      : { p_match_id: scope.matchId },
  );
  if (error) {
    console.warn("[match-news] could not load", {
      code: error.code,
      error: error.message,
    });
    return NO_NEWS;
  }
  return parseMatchNews(
    data,
    (path) =>
      supabase.storage.from(USER_AVATARS_BUCKET).getPublicUrl(path).data
        .publicUrl,
  );
}

/**
 * Fired in this tab when a playlist is opened or a point's notes are read. The
 * tray is drawn by the dashboard's layout, which does not run again on a click
 * inside a report, so without this its rows stayed unread until a reload.
 */
export const NEWS_READ_EVENT = "advantage:match-news-read";
export type NewsRead = { playlistId: string } | { pointId: string };

function announce(detail: NewsRead) {
  window.dispatchEvent(new CustomEvent<NewsRead>(NEWS_READ_EVENT, { detail }));
}

/** `news` with what `read` names marked read. The same object when nothing was. */
export function withRead(news: MatchNews, read: NewsRead): MatchNews {
  if ("playlistId" in read) {
    const id = read.playlistId;
    if (
      !news.playlists.some((p) => p.id === id && !p.read) &&
      !news.notes.some((n) => n.playlistIds.includes(id))
    )
      return news;
    return {
      playlists: news.playlists.map((p) =>
        p.id === id ? { ...p, read: true } : p,
      ),
      // Opening the playlist answers its own dot; the points inside keep theirs.
      notes: news.notes.map((n) =>
        n.playlistIds.includes(id)
          ? {
              ...n,
              playlistIds: n.playlistIds.filter((p) => p !== id),
              // A reply on its cover is read there and nowhere else.
              read: n.read || n.playlistId === id,
            }
          : n,
      ),
    };
  }
  if (!news.notes.some((n) => n.pointId === read.pointId && !n.read))
    return news;
  return {
    ...news,
    notes: news.notes.map((n) =>
      n.pointId === read.pointId ? { ...n, read: true } : n,
    ),
  };
}

/** Save it, and tell the tray at once. A failed save only leaves the dot for next time. */
export async function saveNewsRead(
  supabase: SupabaseClient,
  read: NewsRead,
): Promise<void> {
  announce(read);
  const { error } =
    "playlistId" in read
      ? await supabase.rpc("mark_playlist_opened", {
          p_playlist_id: read.playlistId,
        })
      : await supabase.rpc("mark_point_notes_read", {
          p_point_id: read.pointId,
        });
  if (error)
    console.warn("[match-news] could not save", {
      code: error.code,
      error: error.message,
    });
}
