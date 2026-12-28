import type { SupabaseClient } from "@supabase/supabase-js";

import {
  toAuthor,
  type NoteAuthor,
  type NoteAuthorRole,
  type PersonRow,
} from "./point-notes";

/**
 * Who wrote the playlists' main ideas, and who has seen the viewer's notes on
 * points, read with the BROWSER client as `point-notes.ts` is. RLS is the
 * boundary (`20261225161204_match_news.sql`).
 */

/** Someone who has seen the viewer's newest note on a point. */
export interface NoteReader extends NoteAuthor {
  id: string;
}

/** The people on a match's playlists, with their part in the team. */
export async function loadPlaylistPeople(
  supabase: SupabaseClient,
  matchId: string,
): Promise<{
  people: Map<string, NoteAuthor>;
  roles: Map<string, NoteAuthorRole | null>;
} | null> {
  const { data, error } = await supabase.rpc("match_playlist_people", {
    p_match_id: matchId,
  });
  if (error) return null;
  const rows = (data ?? []) as (PersonRow & { role: NoteAuthorRole | null })[];
  return {
    people: new Map(rows.map((r) => [r.user_id, toAuthor(supabase, r)])),
    roles: new Map(rows.map((r) => [r.user_id, r.role])),
  };
}

/** "Seen", by point: nobody on a failed read, which only leaves the pictures out. */
export async function loadNoteReaders(
  supabase: SupabaseClient,
  matchId: string,
): Promise<Map<string, NoteReader[]>> {
  const found = new Map<string, NoteReader[]>();
  const { data } = await supabase.rpc("match_note_readers", {
    p_match_id: matchId,
  });
  for (const row of (data ?? []) as (PersonRow & {
    point_id: string | null;
  })[]) {
    if (!row.point_id) continue;
    const reader = { id: row.user_id, ...toAuthor(supabase, row) };
    found.set(row.point_id, [...(found.get(row.point_id) ?? []), reader]);
  }
  return found;
}
