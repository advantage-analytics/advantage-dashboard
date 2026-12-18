"use server";

/**
 * Turning a match's public link on and off, from the Share popover.
 *
 * Same shape as `saved-views-actions.ts`: the caller's session comes from
 * `requireWorkspaceContext()`, never from the client, and every write goes
 * through the cookie-authenticated client so `public.match_share_links` RLS
 * (`can_share_match`: uploader, either seated player, program staff) is the
 * authorization boundary. A refused insert or delete is reported as
 * `forbidden` rather than re-deriving the policy here.
 *
 * Off then on mints a NEW token: `disableMatchShare` deletes the row and
 * `enableMatchShare` inserts a fresh one, so a link that was once handed out
 * stays dead once it has been turned off. What the link carries is the one
 * thing edited in place (`setMatchShareVisualizations`, `setMatchShareVideo`,
 * `setMatchShareStatistics`), for the same reason: the link is already in
 * someone's inbox.
 *
 * `setMatchHeldFromPlayers` is the one write here that is not about the link
 * row: "Coaches and staff only" holds the match from players. It asks the
 * caller's role itself (staff of the match's team) before anything changes,
 * and turns the link off through the same delete as `disableMatchShare`.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { requireWorkspaceContext } from "@/lib/data/action-context";
import {
  staffClientForMatch,
  writeMatchPlayerSettings,
} from "@/lib/data/match-player-settings-write";
import { linkKeptFor, matchShareUrl } from "@/lib/data/match-share-server";
import type { SharedInsightViews } from "@/lib/data/match-share-format";
import { generateToken } from "@/lib/services/programs/tokens";
import { requestOrigin } from "@/lib/request-origin";

export type ShareActionResult =
  | {
      ok: true;
      url: string | null;
      includesVisualizations: boolean;
      includesVideo: boolean;
      /**
       * The link shows the match's statistics (`include_statistics`). Absent
       * means the column's default, true: a link `enableMatchShare` has just
       * made starts with it, so only an existing link that has it off says so.
       */
      includesStatistics?: boolean;
      /**
       * `enableMatchShare` only: the video was asked for and did not go on —
       * `forbidden` when the database refused this person, `failed` when the
       * write did. The link itself is on; the popover says what is missing.
       */
      videoLeftOff?: "forbidden" | "failed";
      /**
       * `enableMatchShare` only: the views this new link cannot carry
       * (`MatchShareLink.kept`), so the popover locks them at once rather
       * than on the page's next render.
       */
      kept?: SharedInsightViews;
    }
  | {
      ok: false;
      /**
       * `held`: `enableMatchShare` only — the match is held from players
       * ("Coaches and staff only"), and a held match has no public link.
       */
      error: "forbidden" | "failed" | "held";
    };

// The route group stays in the pattern — see `saved-views-actions.ts`.
const MATCH_REPORT_PATH_PATTERN = "/dashboard/matches/(detail)/[matchId]";

const UNIQUE_VIOLATION = "23505";
const INSUFFICIENT_PRIVILEGE = "42501";
const LINK_COLUMNS =
  "token, include_visualizations, include_video, include_statistics";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function enableMatchShare(
  matchId: string,
  options: { includeVideo?: boolean } = {},
): Promise<ShareActionResult> {
  if (!UUID.test(matchId)) return { ok: false, error: "forbidden" };
  const ctx = await requireWorkspaceContext();
  if (!ctx) return { ok: false, error: "forbidden" };
  const { supabase, viewerId } = ctx;

  // A held match has no public link: holding turns the link off, and nobody
  // may turn a new one on until staff release the hold. The match's players
  // and its creator may share it (`can_share_match`), so this is the check
  // that keeps them from minting a fresh token for a match their staff held.
  // Read as the caller: the match's workspace reads its settings row; no row,
  // or a failed read, is not held (the hold's own write turned the link off).
  const { data: settings } = await supabase
    .from("match_player_settings")
    .select("held_from_players")
    .eq("match_id", matchId)
    .maybeSingle();
  if (settings?.held_from_players === true) {
    return { ok: false, error: "held" };
  }

  const token = generateToken();
  const { error } = await supabase
    .from("match_share_links")
    // A new link carries the Visualizations view unless its maker turns that
    // off; the column's own default (false) is for the links that predate it.
    .insert({
      match_id: matchId,
      token,
      created_by: viewerId,
      include_visualizations: true,
    });

  if (error) {
    if (error.code === UNIQUE_VIOLATION) {
      // Already on — two tabs, or a double click. Hand back the link that
      // exists rather than failing the toggle.
      const { data } = await supabase
        .from("match_share_links")
        .select(LINK_COLUMNS)
        .eq("match_id", matchId)
        .maybeSingle();
      if (data?.token) {
        return {
          ok: true,
          url: matchShareUrl(data.token as string, await requestOrigin()),
          includesVisualizations: data.include_visualizations === true,
          includesVideo: data.include_video === true,
          ...(data.include_statistics === false
            ? { includesStatistics: false }
            : {}),
        };
      }
    }
    return { ok: false, error: "forbidden" };
  }

  // A new link carries the video too when the caller asks (the match has
  // one and this viewer may share it). The insert policy refuses a row that
  // starts with it, so it goes on through `set_match_share_video` — the one
  // place "who may share video" is decided, and the one writer of
  // `video_shared_by`. A refusal there leaves the link on without the video
  // rather than failing the toggle, and says so in `videoLeftOff`.
  let includesVideo = false;
  let videoLeftOff: "forbidden" | "failed" | undefined;
  if (options.includeVideo === true) {
    const { error: videoError } = await supabase.rpc("set_match_share_video", {
      p_match_id: matchId,
      p_include: true,
    });
    includesVideo = !videoError;
    if (videoError) {
      videoLeftOff =
        videoError.code === INSUFFICIENT_PRIVILEGE ? "forbidden" : "failed";
    }
  }

  const kept = await linkKeptFor(supabase, matchId, viewerId);
  revalidatePath(MATCH_REPORT_PATH_PATTERN, "page");
  return {
    ok: true,
    url: matchShareUrl(token, await requestOrigin()),
    includesVisualizations: !kept.visualizations,
    includesVideo,
    ...(kept.statistics ? { includesStatistics: false } : {}),
    kept,
    ...(videoLeftOff ? { videoLeftOff } : {}),
  };
}

/**
 * Put the Visualizations view on the match's public link, or take it off.
 * The token does not change. `authenticated` may update this one column and
 * nothing else on the row; a viewer who may not share updates no row, which
 * reads back as `forbidden` — as does a match with no link to change.
 */
export async function setMatchShareVisualizations(
  matchId: string,
  include: boolean,
): Promise<ShareActionResult> {
  if (!UUID.test(matchId)) return { ok: false, error: "forbidden" };
  const ctx = await requireWorkspaceContext();
  if (!ctx) return { ok: false, error: "forbidden" };
  const { supabase } = ctx;

  const { data, error } = await supabase
    .from("match_share_links")
    .update({ include_visualizations: include === true })
    .eq("match_id", matchId)
    .select(LINK_COLUMNS)
    .maybeSingle();
  if (error) return { ok: false, error: "failed" };
  if (!data?.token) return { ok: false, error: "forbidden" };

  revalidatePath(MATCH_REPORT_PATH_PATTERN, "page");
  return {
    ok: true,
    url: matchShareUrl(data.token as string, await requestOrigin()),
    includesVisualizations: data.include_visualizations === true,
    includesVideo: data.include_video === true,
    includesStatistics: data.include_statistics !== false,
  };
}

/**
 * Put the match's video on its public link, or take it off. The token does
 * not change. `include_video` has no column grant: the
 * `set_match_share_video` function is the one way to write it, and it is
 * where "who may share video" is decided (`can_share_match_video` — program
 * staff, or players where the program allows it). Taking it off is open to
 * anyone who may share the match.
 */
export async function setMatchShareVideo(
  matchId: string,
  include: boolean,
): Promise<ShareActionResult> {
  if (!UUID.test(matchId)) return { ok: false, error: "forbidden" };
  const ctx = await requireWorkspaceContext();
  if (!ctx) return { ok: false, error: "forbidden" };
  const { supabase } = ctx;

  const { error } = await supabase.rpc("set_match_share_video", {
    p_match_id: matchId,
    p_include: include === true,
  });
  if (error) {
    return {
      ok: false,
      error: error.code === INSUFFICIENT_PRIVILEGE ? "forbidden" : "failed",
    };
  }

  const { data } = await supabase
    .from("match_share_links")
    .select(LINK_COLUMNS)
    .eq("match_id", matchId)
    .maybeSingle();
  if (!data?.token) return { ok: false, error: "failed" };

  revalidatePath(MATCH_REPORT_PATH_PATTERN, "page");
  return {
    ok: true,
    url: matchShareUrl(data.token as string, await requestOrigin()),
    includesVisualizations: data.include_visualizations === true,
    includesVideo: data.include_video === true,
    includesStatistics: data.include_statistics !== false,
  };
}

/**
 * Show the match's statistics on its public link, or take them off. The
 * token does not change. `include_statistics` has no column grant: the
 * `set_match_share_statistics` function is the one way to write it, called
 * as the signed-in viewer, and it decides who may — whoever may share the
 * match, and on a team match only the program's staff or an admin. The rule
 * is the same in both directions. 42501 is that refusal; P0002 is a match
 * with no link to change (turned off in another tab), read as a failed write
 * so the popover offers a retry rather than blaming the viewer.
 */
export async function setMatchShareStatistics(
  matchId: string,
  include: boolean,
): Promise<ShareActionResult> {
  if (!UUID.test(matchId)) return { ok: false, error: "forbidden" };
  const ctx = await requireWorkspaceContext();
  if (!ctx) return { ok: false, error: "forbidden" };
  const { supabase } = ctx;

  const { error } = await supabase.rpc("set_match_share_statistics", {
    p_match_id: matchId,
    p_include: include === true,
  });
  if (error) {
    // P0002 (no link) and anything else read as a failed write.
    return {
      ok: false,
      error: error.code === INSUFFICIENT_PRIVILEGE ? "forbidden" : "failed",
    };
  }

  const { data } = await supabase
    .from("match_share_links")
    .select(LINK_COLUMNS)
    .eq("match_id", matchId)
    .maybeSingle();
  if (!data?.token) return { ok: false, error: "failed" };

  revalidatePath(MATCH_REPORT_PATH_PATTERN, "page");
  return {
    ok: true,
    url: matchShareUrl(data.token as string, await requestOrigin()),
    includesVisualizations: data.include_visualizations === true,
    includesVideo: data.include_video === true,
    includesStatistics: data.include_statistics !== false,
  };
}

/**
 * The revoke itself: delete the match's link row. Shared by `disableMatchShare`
 * and the hold, so a held match's link dies the same way. Deleting a link
 * that is not there is no error.
 */
async function deleteShareLink(
  supabase: SupabaseClient,
  matchId: string,
): Promise<boolean> {
  const { error } = await supabase
    .from("match_share_links")
    .delete()
    .eq("match_id", matchId);
  return !error;
}

export async function disableMatchShare(
  matchId: string,
): Promise<ShareActionResult> {
  if (!UUID.test(matchId)) return { ok: false, error: "forbidden" };
  const ctx = await requireWorkspaceContext();
  if (!ctx) return { ok: false, error: "forbidden" };
  const { supabase } = ctx;

  if (!(await deleteShareLink(supabase, matchId))) {
    return { ok: false, error: "forbidden" };
  }

  revalidatePath(MATCH_REPORT_PATH_PATTERN, "page");
  return {
    ok: true,
    url: null,
    includesVisualizations: false,
    includesVideo: false,
  };
}

export type HoldActionResult =
  | { ok: true; held: boolean }
  | {
      ok: false;
      error: "forbidden" | "failed";
      /**
       * The link was turned off before the hold failed to save. The popover
       * shows it off and says the match is not held yet, rather than leaving
       * a link it believes is still on.
       */
      linkOff: boolean;
    };

/**
 * "Coaches and staff only" in Share's "Who can open it" (board 5): keep the
 * whole match from the team's players (`match_player_settings
 * .held_from_players`), or give it back.
 *
 * The caller's role on the match's own program is checked HERE, before
 * anything is written (`staffClientForMatch`): owner, coach or staff, never
 * a player. `set_match_player_settings` checks `is_program_staff` again and
 * stays the boundary.
 *
 * Holding turns the public link off first, through the same delete as
 * `disableMatchShare` (a link cannot be on while the match is held), then
 * stores the hold with the match's two `players_see_*` values sent back
 * unchanged. If the link cannot be turned off nothing is held; if the hold
 * cannot be saved after the link went off, the result says so (`linkOff`).
 * The popover asks before it calls this with a link on.
 *
 * Releasing (`held: false`) only clears the hold. It never turns a link back
 * on: a link that was turned off is dead, and a new one is a separate choice.
 */
export async function setMatchHeldFromPlayers(
  matchId: string,
  held: boolean,
): Promise<HoldActionResult> {
  if (typeof held !== "boolean") {
    return { ok: false, error: "forbidden", linkOff: false };
  }
  const staff = await staffClientForMatch(matchId);
  if (!staff.ok) return { ok: false, error: staff.error, linkOff: false };
  const { supabase } = staff;

  if (held && !(await deleteShareLink(supabase, matchId))) {
    return { ok: false, error: "failed", linkOff: false };
  }

  const write = await writeMatchPlayerSettings(supabase, matchId, { held });
  revalidatePath(MATCH_REPORT_PATH_PATTERN, "page");
  if (!write.ok) return { ok: false, error: write.error, linkOff: held };
  return { ok: true, held };
}
