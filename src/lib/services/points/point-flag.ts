/**
 * Flag a point: the one correction on a match Advantage has verified. A
 * reader (the owner, a coach, a player) says a point looks wrong; it lands
 * in a list an admin works through. No reply is promised.
 *
 * Who may flag is decided with the CALLER's own client: reading the match
 * and the point under RLS is the proof they may see them. The write itself
 * is the service role's, since clients have no write on `point_flags`.
 *
 * Server only. The clients are handed in, so the rule is testable offline.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

export const POINT_FLAG_NOTE_MAX = 500;

export type PointFlagResult =
  { ok: true; flagged: boolean } | { ok: false; error: string };

const NOT_FOUND = "That point wasn't found.";
const FAILED = "That couldn't be saved. Try again.";

/** A note as stored: trimmed, null when empty. Null when it is too long. */
export function readFlagNote(note: unknown): { note: string | null } | null {
  if (note === undefined || note === null) return { note: null };
  if (typeof note !== "string") return null;
  const trimmed = note.trim();
  if (trimmed.length > POINT_FLAG_NOTE_MAX) return null;
  return { note: trimmed.length > 0 ? trimmed : null };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface FlagClients {
  /** The caller's own client: what it can read is what they may flag. */
  viewer: SupabaseClient;
  /** Service role: the only writer of `point_flags`. */
  admin: SupabaseClient;
  userId: string | null;
}

/** The point, when the caller can read it on a match Advantage verified. */
async function readFlaggable(
  viewer: SupabaseClient,
  matchId: string,
  pointId: string,
): Promise<
  | {
      ok: true;
      point: {
        set_number: number | null;
        game_number: number | null;
        point_number: number | null;
        video_time: number | null;
      };
    }
  | { ok: false; error: string }
> {
  const { data: match, error } = await viewer
    .from("matches")
    .select("id, verified")
    .eq("id", matchId)
    .maybeSingle<{ id: string; verified: boolean | null }>();
  if (error) return { ok: false, error: FAILED };
  // A match they cannot read is one that does not exist.
  if (!match) return { ok: false, error: NOT_FOUND };
  if (match.verified !== true) {
    return {
      ok: false,
      error: "Only a match verified by Advantage can be flagged.",
    };
  }
  const { data: point, error: pointError } = await viewer
    .from("points")
    .select("set_number, game_number, point_number, video_time")
    .eq("id", pointId)
    .eq("match_id", matchId)
    .maybeSingle<{
      set_number: number | null;
      game_number: number | null;
      point_number: number | null;
      video_time: number | null;
    }>();
  if (pointError) return { ok: false, error: FAILED };
  if (!point) return { ok: false, error: NOT_FOUND };
  return { ok: true, point };
}

/**
 * Flag a point, or change the note on a flag already open. One open flag per
 * person per point: flagging twice is the same flag.
 */
export async function flagPoint(
  clients: FlagClients,
  input: { matchId: unknown; pointId: unknown; note?: unknown },
): Promise<PointFlagResult> {
  const { viewer, admin, userId } = clients;
  if (!userId) return { ok: false, error: "Sign in to flag a point." };
  const { matchId, pointId } = input;
  if (
    typeof matchId !== "string" ||
    typeof pointId !== "string" ||
    !UUID.test(matchId) ||
    !UUID.test(pointId)
  ) {
    return { ok: false, error: NOT_FOUND };
  }
  const note = readFlagNote(input.note);
  if (!note) {
    return {
      ok: false,
      error: `Keep the note under ${POINT_FLAG_NOTE_MAX} characters.`,
    };
  }
  const found = await readFlaggable(viewer, matchId, pointId);
  if (!found.ok) return found;

  const open = await admin
    .from("point_flags")
    .select("id")
    .eq("point_id", pointId)
    .eq("flagged_by", userId)
    .is("resolved_at", null)
    .maybeSingle<{ id: string }>();
  if (open.error) return { ok: false, error: FAILED };
  if (open.data) {
    const { error } = await admin
      .from("point_flags")
      .update({ note: note.note })
      .eq("id", open.data.id);
    return error ? { ok: false, error: FAILED } : { ok: true, flagged: true };
  }
  const { error } = await admin.from("point_flags").insert({
    match_id: matchId,
    point_id: pointId,
    flagged_by: userId,
    note: note.note,
    // Its place, by name: never whatever else the read happened to return.
    set_number: found.point.set_number,
    game_number: found.point.game_number,
    point_number: found.point.point_number,
    video_time: found.point.video_time,
  });
  // The other tab got there first: the same flag.
  if (error && error.code !== "23505") return { ok: false, error: FAILED };
  return { ok: true, flagged: true };
}

/** Take the caller's own open flag off a point. */
export async function unflagPoint(
  clients: FlagClients,
  input: { matchId: unknown; pointId: unknown },
): Promise<PointFlagResult> {
  const { admin, userId } = clients;
  if (!userId) return { ok: false, error: "Sign in to flag a point." };
  const { matchId, pointId } = input;
  if (
    typeof matchId !== "string" ||
    typeof pointId !== "string" ||
    !UUID.test(matchId) ||
    !UUID.test(pointId)
  ) {
    return { ok: false, error: NOT_FOUND };
  }
  // Only their own, and only while it is open: an admin's answer stays.
  const { error } = await admin
    .from("point_flags")
    .delete()
    .eq("match_id", matchId)
    .eq("point_id", pointId)
    .eq("flagged_by", userId)
    .is("resolved_at", null);
  return error ? { ok: false, error: FAILED } : { ok: true, flagged: false };
}
