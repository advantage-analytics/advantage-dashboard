import type { SupabaseClient } from "@supabase/supabase-js";

import {
  playlistSharedEmail,
  sendEmail,
  type EmailMessage,
} from "@/lib/services/email";

import { claimSend } from "./should-notify";

const LOG = "[notifications:shared-playlist]";

/** Emails per run; the rest go out five minutes later. */
const MAX_PER_RUN = 25;

/** One row of `shared_playlist_mail_due()`: one player, one match. */
interface DueRow {
  match_id: string;
  user_id: string;
  email: string;
  playlist_id: string;
  playlist_names: string[];
  point_count: number;
  sharer_name: string | null;
  opponent_name: string | null;
  match_date: string | null;
}

export interface SharedPlaylistMailDeps {
  claim: (dedupeKey: string) => Promise<boolean>;
  send: (message: EmailMessage) => Promise<{ ok: boolean; error?: string }>;
}

const productionDeps: SharedPlaylistMailDeps = {
  claim: claimSend,
  send: sendEmail,
};

/** The same key `shared_playlist_mail_due()` leaves out once it is claimed. */
export function sharedPlaylistKey(matchId: string, userId: string): string {
  return `playlist_shared:${matchId}:${userId}`;
}

/**
 * Email players about playlists a coach has shared with them. Who is owed one
 * is decided in Postgres (`shared_playlist_mail_due()`), the preference
 * included; this only claims, renders and sends.
 *
 * `db` must be the service-role client: the function is granted to it alone.
 * Never throws — the route reports what it did.
 */
export async function sendSharedPlaylistMail(
  db: SupabaseClient,
  deps: SharedPlaylistMailDeps = productionDeps,
): Promise<{ due: number; sent: number }> {
  const result = { due: 0, sent: 0 };
  try {
    const { data, error } = await db.rpc("shared_playlist_mail_due");
    if (error) {
      console.error(`${LOG} could not read who is due`, {
        error: error.message,
      });
      return result;
    }
    const rows = (data ?? []) as DueRow[];
    result.due = rows.length;
    for (const row of rows.slice(0, MAX_PER_RUN)) {
      if (!(await deps.claim(sharedPlaylistKey(row.match_id, row.user_id))))
        continue;
      const sent = await deps.send(
        playlistSharedEmail({
          to: row.email,
          matchId: row.match_id,
          playlistId: row.playlist_id,
          playlistNames: row.playlist_names,
          pointCount: row.point_count,
          sharerName: row.sharer_name,
          opponentName: row.opponent_name ?? "your opponent",
          matchDate: row.match_date,
        }),
      );
      if (sent.ok) result.sent += 1;
      else
        console.warn(`${LOG} email not delivered`, {
          matchId: row.match_id,
          error: sent.error,
        });
    }
  } catch (error) {
    console.error(`${LOG} threw`, {
      reason: error instanceof Error ? error.message : String(error),
    });
  }
  return result;
}
