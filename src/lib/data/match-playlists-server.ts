import { cache } from "react";

import { createClient } from "@/lib/supabase/server";

import {
  PLAYLIST_COLUMNS,
  toPlaylist,
  type MatchMainIdea,
  type MatchPlaylist,
  type MatchPlaylistItemRow,
  type MatchPlaylistRow,
} from "./match-playlists-logic";

/**
 * A match's playlists, each with the ids of the points it holds, in ONE
 * query: the `match_playlist_items` embed rides on the playlists read.
 * Oldest first, the order the rail lists them.
 *
 * Read through the cookie client, so row security decides what comes back
 * (`20261215120000_match_playlists.sql`): the match's staff (or a personal
 * match's creator) get every playlist; a player gets only those whose eye is
 * on; anyone else gets none. Items follow their playlist.
 *
 * A failed read answers an empty list rather than throwing: playlists sit
 * beside the match report, and a refusal here must not take the report down.
 *
 * Request-cached, so a layout and a page that both ask read once.
 */
export const getMatchPlaylists = cache(
  async (matchId: string): Promise<MatchPlaylist[]> => {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("match_playlists")
      .select(`${PLAYLIST_COLUMNS}, match_playlist_items(point_id)`)
      .eq("match_id", matchId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true });

    if (error) {
      console.error("Could not load match playlists", { matchId, error });
      return [];
    }
    return (
      (data ?? []) as (MatchPlaylistRow & {
        match_playlist_items: MatchPlaylistItemRow[] | null;
      })[]
    ).map(toPlaylist);
  },
);

/**
 * The All points cover's text: null when nothing is written, `undefined` when
 * it could not be read. The two differ on screen: "nothing written" offers
 * staff an empty box, and offering it over words that failed to load would
 * write over them. Row security decides who reads it, as for playlists.
 */
export const getMatchMainIdea = cache(
  async (matchId: string): Promise<MatchMainIdea | null | undefined> => {
    const supabase = await createClient();
    const { data, error } = await supabase
      .from("match_main_ideas")
      .select("body, written_by")
      .eq("match_id", matchId)
      .maybeSingle();
    if (error) {
      console.error("Could not load the match's main idea", { matchId, error });
      return undefined;
    }
    return data && { body: data.body, writtenBy: data.written_by };
  },
);
