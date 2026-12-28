import type { SupabaseClient } from "@supabase/supabase-js";

import {
  PLAYLIST_COLUMNS,
  normalizePlaylistName,
  normalizePlaylistNote,
  toPlaylistDetails,
  type MatchPlaylist,
  type MatchMainIdea,
  type MatchPlaylistDetails,
  type MatchPlaylistRow,
} from "./match-playlists-logic";

/**
 * Match playlists' writes, made with the BROWSER client — the path point
 * notes take (`point-notes.ts`). Writes only: a match's playlists are read
 * once on the server with the match (`match-playlists-server.ts`) and held
 * in client state from there.
 *
 * RLS is the boundary (`20261215120000_match_playlists.sql`): the match's
 * program staff on a team match, its creator on a personal one. These
 * functions never send a creator or `added_by` id, so the `auth.uid()`
 * defaults apply, and a refusal comes back as `{ ok: false }` for the caller
 * to roll its optimistic state back.
 */

export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** A new, empty playlist on the match. It starts hidden from players. */
export async function createPlaylist(
  supabase: SupabaseClient,
  matchId: string,
  rawName: string,
): Promise<Result<MatchPlaylist>> {
  const name = normalizePlaylistName(rawName);
  if (!name) return { ok: false, error: "invalid" };
  const { data, error } = await supabase
    .from("match_playlists")
    .insert({ match_id: matchId, name })
    .select(PLAYLIST_COLUMNS)
    .single();
  if (error || !data) return { ok: false, error: error?.message ?? "failed" };
  return {
    ok: true,
    data: { ...toPlaylistDetails(data as MatchPlaylistRow), pointIds: [] },
  };
}

/** One column update; zero rows back means RLS refused it. */
async function updatePlaylist(
  supabase: SupabaseClient,
  playlistId: string,
  patch: Partial<
    Pick<MatchPlaylistRow, "name" | "note" | "visible_to_players">
  >,
): Promise<Result<MatchPlaylistDetails>> {
  const { data, error } = await supabase
    .from("match_playlists")
    .update(patch)
    .eq("id", playlistId)
    .select(PLAYLIST_COLUMNS)
    .maybeSingle();
  if (error || !data)
    return { ok: false, error: error?.message ?? "forbidden" };
  return { ok: true, data: toPlaylistDetails(data as MatchPlaylistRow) };
}

export async function renamePlaylist(
  supabase: SupabaseClient,
  playlistId: string,
  rawName: string,
): Promise<Result<MatchPlaylistDetails>> {
  const name = normalizePlaylistName(rawName);
  if (!name) return { ok: false, error: "invalid" };
  return updatePlaylist(supabase, playlistId, { name });
}

/** The eye in the match rail: on shows the playlist to the match's players. */
export async function setPlaylistVisibility(
  supabase: SupabaseClient,
  playlistId: string,
  visibleToPlayers: boolean,
): Promise<Result<MatchPlaylistDetails>> {
  return updatePlaylist(supabase, playlistId, {
    visible_to_players: visibleToPlayers,
  });
}

/** The playlist's one note. An empty note clears it. */
export async function setPlaylistNote(
  supabase: SupabaseClient,
  playlistId: string,
  raw: string,
): Promise<Result<MatchPlaylistDetails>> {
  const normalized = normalizePlaylistNote(raw);
  if (!normalized.ok) return { ok: false, error: "invalid" };
  return updatePlaylist(supabase, playlistId, { note: normalized.note });
}

/** The All points cover's text (`match_main_ideas`). Empty text deletes it. */
export async function setMatchMainIdea(
  supabase: SupabaseClient,
  matchId: string,
  raw: string,
): Promise<Result<MatchMainIdea | null>> {
  const normalized = normalizePlaylistNote(raw);
  if (!normalized.ok) return { ok: false, error: "invalid" };
  if (normalized.note === null) {
    // Already gone (a colleague) is the state we wanted.
    const { error } = await supabase
      .from("match_main_ideas")
      .delete()
      .eq("match_id", matchId);
    return error
      ? { ok: false, error: error.message }
      : { ok: true, data: null };
  }
  const { data, error } = await supabase
    .from("match_main_ideas")
    .upsert(
      { match_id: matchId, body: normalized.note },
      { onConflict: "match_id" },
    )
    .select("body, written_by")
    .single();
  if (error || !data) return { ok: false, error: error?.message ?? "failed" };
  return { ok: true, data: { body: data.body, writtenBy: data.written_by } };
}

/** Deletes the playlist; its items go with it (`on delete cascade`). */
export async function deletePlaylist(
  supabase: SupabaseClient,
  playlistId: string,
): Promise<Result<null>> {
  const { data, error } = await supabase
    .from("match_playlists")
    .delete()
    .eq("id", playlistId)
    .select("id");
  if (error) return { ok: false, error: error.message };
  if (!data?.length) return { ok: false, error: "forbidden" };
  return { ok: true, data: null };
}

/**
 * Adds points to the playlist in ONE call, however many:
 * `add_match_playlist_points()` skips points already in and points of another
 * match, and answers how many it actually added.
 */
export async function addPlaylistPoints(
  supabase: SupabaseClient,
  playlistId: string,
  pointIds: readonly string[],
): Promise<Result<number>> {
  if (pointIds.length === 0) return { ok: true, data: 0 };
  const { data, error } = await supabase.rpc("add_match_playlist_points", {
    p_playlist_id: playlistId,
    p_point_ids: [...new Set(pointIds)],
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true, data: typeof data === "number" ? data : 0 };
}

/**
 * Takes one point out of the playlist. A point already gone (another tab, a
 * colleague) is the state we wanted, so zero rows is not a refusal here.
 */
export async function removePlaylistPoint(
  supabase: SupabaseClient,
  playlistId: string,
  pointId: string,
): Promise<Result<null>> {
  const { error } = await supabase
    .from("match_playlist_items")
    .delete()
    .eq("playlist_id", playlistId)
    .eq("point_id", pointId);
  if (error) return { ok: false, error: error.message };
  return { ok: true, data: null };
}
