import type { SupabaseClient } from "@supabase/supabase-js";

import type { NoteDelivery } from "./note-outbox";
import {
  toAuthor,
  type NoteAuthor,
  type NoteAuthorRole,
  type PersonRow,
  type Result,
} from "./point-notes";
import { normalizeNoteBody } from "./point-notes-logic";

/**
 * The replies on playlists' covers, and who has seen what the viewer wrote,
 * read and written with the BROWSER client as `point-notes.ts` is. RLS is the
 * boundary (`20261224230000_match_news.sql`): everyone in the match's
 * workspace who can open a playlist reads and replies; authors delete their
 * own, program staff any. The author is never sent.
 */

export interface PlaylistReply {
  id: string;
  playlistId: string;
  authorId: string;
  body: string;
  createdAt: string;
  delivery?: NoteDelivery;
  clientKey?: string;
}

/** Someone who has seen the viewer's newest note in a place. */
export interface NoteReader extends NoteAuthor {
  id: string;
}

export interface NoteReaders {
  points: Map<string, NoteReader[]>;
  playlists: Map<string, NoteReader[]>;
}

const REPLY_COLUMNS = "id, playlist_id, author_id, body, created_at";

interface ReplyRow {
  id: string;
  playlist_id: string;
  author_id: string;
  body: string;
  created_at: string;
}

function toReply(row: ReplyRow): PlaylistReply {
  return {
    id: row.id,
    playlistId: row.playlist_id,
    authorId: row.author_id,
    body: row.body,
    createdAt: row.created_at,
  };
}

/** Every reply on the playlists, oldest first, with the people on their covers. */
export async function loadPlaylistReplies(
  supabase: SupabaseClient,
  matchId: string,
  playlistIds: readonly string[],
): Promise<
  Result<{
    replies: PlaylistReply[];
    people: Map<string, NoteAuthor>;
    roles: Map<string, NoteAuthorRole | null>;
  }>
> {
  const [replies, people] = await Promise.all([
    supabase
      .from("match_playlist_notes")
      .select(REPLY_COLUMNS)
      .in("playlist_id", [...playlistIds])
      .order("created_at", { ascending: true }),
    supabase.rpc("match_playlist_people", { p_match_id: matchId }),
  ]);
  if (replies.error) return { ok: false, error: replies.error.message };
  const rows = (people.data ?? []) as (PersonRow & {
    role: NoteAuthorRole | null;
  })[];
  return {
    ok: true,
    data: {
      replies: ((replies.data ?? []) as ReplyRow[]).map(toReply),
      people: new Map(rows.map((r) => [r.user_id, toAuthor(supabase, r)])),
      roles: new Map(rows.map((r) => [r.user_id, r.role])),
    },
  };
}

/** "Seen": nobody on a failed read, which only leaves the pictures out. */
export async function loadNoteReaders(
  supabase: SupabaseClient,
  matchId: string,
): Promise<NoteReaders> {
  const found: NoteReaders = { points: new Map(), playlists: new Map() };
  const { data } = await supabase.rpc("match_note_readers", {
    p_match_id: matchId,
  });
  for (const row of (data ?? []) as (PersonRow & {
    point_id: string | null;
    playlist_id: string | null;
  })[]) {
    const reader = { id: row.user_id, ...toAuthor(supabase, row) };
    const [map, key] = row.point_id
      ? [found.points, row.point_id]
      : [found.playlists, row.playlist_id];
    if (key) map.set(key, [...(map.get(key) ?? []), reader]);
  }
  return found;
}

export async function addPlaylistReply(
  supabase: SupabaseClient,
  playlistId: string,
  raw: string,
): Promise<Result<PlaylistReply>> {
  const body = normalizeNoteBody(raw);
  if (!body) return { ok: false, error: "invalid" };
  const { data, error } = await supabase
    .from("match_playlist_notes")
    .insert({ playlist_id: playlistId, body })
    .select(REPLY_COLUMNS)
    .single();
  if (error || !data) return { ok: false, error: error?.message ?? "failed" };
  return { ok: true, data: toReply(data as ReplyRow) };
}

export async function deletePlaylistReply(
  supabase: SupabaseClient,
  replyId: string,
): Promise<Result<null>> {
  const { data, error } = await supabase
    .from("match_playlist_notes")
    .delete()
    .eq("id", replyId)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "forbidden" };
  return { ok: true, data: null };
}
