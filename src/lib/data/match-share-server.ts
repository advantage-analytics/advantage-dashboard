import { cache } from "react";
import { isScoutingMatch } from "@/lib/matches/match-type";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { lazyAdminClient } from "@/lib/supabase/admin";
import {
  MATCH_DETAIL_COLUMNS,
  opponentIsTeammate,
  resolveAnalysedWindowSeconds,
  resolveOpponentPlayerOnRoster,
  resolveRosterSeatIds,
  setSeatCrests,
  transformDbMatchToMatch,
  type DbMatch,
  type ViewerMatchDetailData,
  type PlayerProfile,
} from "@/lib/data/match-detail-server";
import {
  getMatchStatisticsFromSupabase,
  type MatchStatisticsResult,
} from "@/lib/data/match-stats-server";
import {
  getMatchPointsFromSupabase,
  type MatchPoint,
} from "@/lib/data/match-points-server";
import { getMatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";
import { insightSummaryFor } from "@/lib/data/insight-voice";
import { formatMatchDuration } from "@/lib/format/duration";
import { matchPageUrl, matchShareUrl } from "@/lib/data/match-share-url";
import { requestOrigin } from "@/lib/request-origin";
import { displayName } from "@/lib/services/programs/invite-acceptance";
import { getInitials } from "@/lib/data/match-utils";
import { USER_AVATARS_BUCKET } from "@/lib/user/avatar";
import { getMemberAvatarUrls } from "@/lib/data/member-avatars-server";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import {
  realTournamentName,
  SHARED_NOTE_STAFF_ROLES,
  sharedMatchWinner,
  sharedNoteStaffIds,
  sharedPlaylists,
  sharedStaffNotes,
  sharedInsightViews,
  sharedVideoAllowed,
  LINK_KEEPING_ROLES,
  type SharedInsightViews,
  type SharedNote,
  type SharedNoteAuthor,
  type SharedPlaylist,
} from "@/lib/data/match-share-format";
import type { Match } from "@/lib/data/types";
import type { ProgramRole } from "@/lib/workspace/types";
import {
  playerViewAccess,
  type InsightAccess,
} from "@/lib/workspace/players-see-insights";
import { matchPageKind, withStatsPublished } from "@/lib/data/match-analysis";
import {
  analysisFor,
  loadMatchAnalysis,
} from "@/lib/data/match-analysis-server";
import {
  DEFAULT_BANDS,
  rowToBandSettings,
  type BandSettings,
  type BandSettingsDbRow,
} from "@/lib/data/viz-bands";
import { BAND_COLUMNS } from "@/lib/data/viz-bands-write";
import {
  showsVerificationPending,
  verificationFor,
  verificationPendingFor,
} from "@/lib/data/match-verification";
import { jobVideoSeconds } from "@/lib/services/labels/video-seconds";
import { one } from "@/lib/data/embed";

/**
 * Whether the label queue holds this match — `match_label_states()`'s answer,
 * read for a reader with no account. That function answers only for
 * `visible_match_ids()`, which is empty on the service role, so the share
 * link reads the same two facts itself: the latest completed job (when its
 * results landed, and whether it covers any video) and whether a labeller
 * holds the match. Only the boolean leaves this loader; never a labeller,
 * a session id or a due time. A failed read is "not pending", as on the
 * dashboard (`loadVerificationPending`).
 */
async function resolveSharedLabelPending(
  admin: SupabaseClient,
  dbRow: DbMatch,
): Promise<boolean> {
  // Only a video match ever enters the label queue.
  if (verificationFor(dbRow) || dbRow.source_provider !== "splitstep") {
    return false;
  }
  try {
    return await readSharedLabelPending(admin, dbRow);
  } catch (error) {
    console.error("[match-share] could not read the label state", {
      matchId: dbRow.id,
      message: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

async function readSharedLabelPending(
  admin: SupabaseClient,
  dbRow: DbMatch,
): Promise<boolean> {
  const [job, session] = await Promise.all([
    admin
      .from("processing_jobs")
      .select(
        "completed_at, start_time_seconds, end_time_seconds, billable_seconds",
      )
      .eq("match_id", dbRow.id)
      .eq("status", "completed")
      .not("completed_at", "is", null)
      .order("completed_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle(),
    admin
      .from("label_sessions")
      .select("id")
      .eq("match_id", dbRow.id)
      .eq("kind", "analyst")
      .in("status", ["labelling", "submitted"])
      .not("assigned_to", "is", null)
      .limit(1),
  ]);
  // Thrown so `resolveSharedLabelPending` logs it once and reads "not pending".
  if (job.error || session.error) throw job.error ?? session.error;
  if (!job.data) return false;
  return verificationPendingFor({
    results_at: job.data.completed_at as string | null,
    has_video: jobVideoSeconds(job.data) > 0,
    labelling: (session.data ?? []).length > 0,
  });
}

/**
 * Public read-only match links (`/m/[token]`).
 *
 * Two readers, on two clients, on purpose:
 *
 * - `getMatchShareState` runs on the request's cookie client. RLS on
 *   `match_share_links` answers whether THIS viewer may see the match's link
 *   (`can_share_match`), so the Share popover shows a link only to someone
 *   who could have minted it.
 * - `getSharedMatchData` runs on the service role. An anonymous visitor has no
 *   grant on anything the report reads, and that is the point: the token is
 *   the only key, it is looked up here and nowhere else, and one `null`
 *   covers "never existed", "mistyped" and "turned off" alike — a bad token
 *   must not learn whether it was ever a good one (same rule as
 *   `/join/[token]`).
 *
 * The public page draws the sharer's view of the match: `transformDbMatchToMatch`
 * is oriented from the ids that name the person who made the link (their
 * login plus any roster profile they have claimed), through the same `youSeat`
 * the dashboard uses, so a match reads the same way up on both pages. A match
 * shared by a coach falls to the roster seat, exactly as the coach sees it.
 * A scouting match is pinned to seat one for every sharer and is nobody's
 * "you" (`resolveYouSide`); seat one's crest is its own school's, never the
 * sharing program's (`match-crests.ts`).
 * The columns are read as stored and never reordered (guardrails §4).
 *
 * A link carries the Statistics view unless its maker took it off
 * (`include_statistics`, on by default): off, the statistics and the summary
 * written from them are not in what this loader returns at all. It carries
 * the Visualizations view when its maker left that on
 * (`include_visualizations`); the shot rows the court charts read are sent
 * only then. The match video is on it only when someone
 * allowed to (`can_share_match_video`: staff, a platform admin on a match of
 * their own, or players where the program lets them) ticked `include_video` — and only while `sharedVideoAllowed`
 * still holds for that person (`video_shared_by`), asked again on every read.
 *
 * With the video come the two things staff write on it (playlists design,
 * Decisions 7 and 9): the match's playlists whose eye is on
 * (`visible_to_players`), and the point notes its staff wrote. Never a hidden
 * playlist, a playlist of scouting film, or a note by anyone else, a
 * player's reply included. Nothing in the database filters these for a
 * signed-out reader, so `resolveSharedFilmExtras` is the access rule.
 *
 * What the public page does NOT get: point bookmarks (they carry teammates'
 * user ids), the viewer's averages and KPI history (an anonymous reader has
 * no baseline), and nothing from `processing_jobs` beyond the analysed window
 * the dashboard already reads through the admin client.
 */

/** A person drawn in the Share popover: a face and a name. */
export interface SharePerson {
  name: string;
  initials: string;
  photoUrl: string | null;
}

export interface MatchShareLink {
  /** The absolute public URL, from `siteUrl()` — the one to copy and mail. */
  url: string;
  /** The link also shows the Visualizations view (`include_visualizations`). */
  includesVisualizations: boolean;
  /** The link also shows the match video (`include_video`). */
  includesVideo: boolean;
  /**
   * The link shows the match's statistics (`include_statistics`, default
   * true). Written only through `set_match_share_statistics`.
   */
  includesStatistics: boolean;
  /**
   * The views this link cannot carry, whatever its own row says: on a team
   * match, a link made by anyone but staff or an admin shows no view players
   * may not open (`sharedInsightViews`). The popover draws such a view
   * "Team staff only", off. Absent on the action's own answer; the page's
   * revalidation fills it in.
   */
  kept?: SharedInsightViews;
  /**
   * Who turned the link on and when ("Sep 26"), for the popover's closing
   * note. Null right after the viewer turns it on — the action hands back
   * the URL alone, and the page's revalidation fills these in a beat later —
   * and when the maker's account is gone or has no name.
   */
  madeBy?: (SharePerson & { isViewer: boolean }) | null;
  madeOn?: string | null;
}

// Re-exported for the actions; the spelling lives in `match-share-url.ts`.
export { matchShareUrl };

/**
 * Who can open the match inside Advantage today — the first rung of the
 * popover's access choice. Decided by the MATCH's program, not the active
 * workspace: `matches` RLS lets every member of `program_id` read it, and
 * nobody else but its uploader and seated players.
 */
export type ShareAudience =
  | { kind: "personal" }
  | {
      kind: "team";
      /**
       * Scouting film: owner, coaches and staff can open it and the players
       * cannot, so the rung counts and names staff alone.
       */
      staffOnly?: boolean;
      /**
       * `programs.school_name` — the workspace's own name. Null when the
       * viewer cannot read the program (a custom org they are not in).
       */
      programName: string | null;
      /**
       * The match's `/dashboard` URL. Only a signed-in member of the program
       * can open it, which is exactly what the team rung promises — so it is
       * null for a viewer who is not a member themselves (the uploader or a
       * seated player from outside the program), who has no team to hand it
       * to.
       */
      teamUrl: string | null;
      /** Seats on the program, or null when the roster could not be read. */
      memberCount: number | null;
      /** The first few members, owner and coaches first, for the face stack. */
      faces: SharePerson[];
    };

/** What the Share popover needs to know about this viewer and this match. */
export interface MatchShareState {
  /** The public link, if one is on and this viewer may see it. */
  link: MatchShareLink | null;
  /**
   * May this viewer turn the link on or off? The database's own rule
   * (`can_share_match`: the uploader, either seated player, or program
   * staff), asked rather than re-derived here, so the popover and the RLS
   * policies can never disagree. A plain teammate can open the match but
   * not publish it; the popover shows them the choice unavailable and says
   * who can, instead of letting them flip it into an error.
   */
  canShare: boolean;
  /**
   * Whether a public link exists at all — true whenever `link` is set, and
   * also for a teammate who may not read the link row itself. Without it,
   * the teammate's panel would mark "Meridian State" as the chosen rung on a
   * match that is in fact public. Carries no token.
   */
  publicLinkOn: boolean;
  /**
   * May this viewer put the match's video on its public link? The database's
   * rule (`can_share_match_video`), asked rather than re-derived: on a team
   * match that is the program's staff, a platform admin on a match of their
   * own, and its players only where the program allows it. Taking the video off again is anyone's who `canShare`.
   */
  canShareVideo: boolean;
  /**
   * May this viewer change whether the link shows the statistics? The rule
   * `set_match_share_statistics` enforces: whoever may share the match, and
   * on a team match only the program's staff or an admin — both directions.
   * A player who may share a team match sees the row and cannot change it.
   */
  canShareStatistics: boolean;
  audience: ShareAudience;
  /**
   * The hold ("Coaches and staff only", board 5), for staff (owner, coach or
   * staff) of the match's own team alone: whether the match is held from
   * players (`match_player_settings.held_from_players`). Absent or null for
   * everyone else, a personal match and scouting film (which players cannot
   * open anyway) — the popover then draws no hold rung.
   * `setMatchHeldFromPlayers` asks the role again before it writes.
   */
  hold?: { held: boolean } | null;
}

/** "Sep 26" — the note's date. */
function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

/** Logs a failed read in this module's own voice, `matchId`/`programId` and all. */
function logShareError(
  action: string,
  error: { message: string } | null,
  context: Record<string, unknown>,
): void {
  if (!error) return;
  console.error(`[match-share] could not ${action}`, {
    ...context,
    message: error.message,
  });
}

/**
 * The team rung's facts: the program's name, how many seats it has and the
 * first three faces. `program_roster` and `program_member_avatars` both
 * answer any member of the program, so a player sees the same stack a coach
 * does. A failed roster read keeps the rung and drops the count and faces.
 *
 * `matches` RLS also lets a NON-member open a team match — its uploader, or a
 * seated player from outside the program — and for them the roster reads
 * come back empty rather than failing. `user_program_role` says which case
 * this is, so a non-member gets the rung without a team link, faces or a
 * headcount that would all be guesses.
 */
async function loadTeamAudience(
  supabase: SupabaseClient,
  matchId: string,
  programId: string,
  staffOnly: boolean,
  origin: string,
): Promise<ShareAudience> {
  const [programResult, roleResult, rosterResult, avatars] = await Promise.all([
    supabase
      .from("programs")
      .select("school_name")
      .eq("id", programId)
      .maybeSingle(),
    supabase.rpc("user_program_role", { p_program_id: programId }),
    supabase.rpc("program_roster", { p_program_id: programId }),
    getMemberAvatarUrls(supabase, programId),
  ]);
  const programName =
    (programResult.data?.school_name as string | undefined) ?? null;
  // A failed role read is "not a member" — the quiet reading: no team link.
  if (typeof roleResult.data !== "string") {
    logShareError("read the viewer's team role", roleResult.error, {
      programId,
    });
    return {
      kind: "team",
      staffOnly,
      programName,
      teamUrl: null,
      memberCount: null,
      faces: [],
    };
  }
  logShareError("read the team roster", rosterResult.error, { programId });
  const roster = (
    (rosterResult.data ?? []) as {
      user_id: string;
      display_name: string | null;
      email: string | null;
      role: string | null;
    }[]
  ).filter((member) => !staffOnly || member.role !== "player");
  return {
    kind: "team",
    staffOnly,
    programName,
    teamUrl: matchPageUrl(matchId, origin),
    memberCount: rosterResult.error ? null : roster.length,
    faces: roster.slice(0, 3).map((member) => {
      const name = member.display_name ?? member.email?.split("@")[0] ?? "";
      return {
        name,
        initials: getInitials(name),
        photoUrl: avatars.get(member.user_id) ?? null,
      };
    }),
  };
}

/**
 * The match's share state for the signed-in viewer. The link row and the
 * permission are RLS-scoped: a viewer who cannot share reads no link row and
 * `can_share_match` answers false. Two reads go through the service role,
 * each only after the viewer's own `matches` read proved they can open the
 * match: the name of whoever made the link (the public page prints it to
 * anyone anyway), and — for a viewer who cannot read the link row — whether
 * one exists. A failed read degrades to "no link, cannot share, personal" —
 * the quiet, safe reading — rather than failing the page.
 */
export async function getMatchShareState(
  matchId: string,
  /**
   * The page's own report read (`getMatchDetailData`, started once by the
   * page and handed over rather than called here), which already holds what
   * players may open. Absent, a link's locked views cost a service-role read.
   */
  detailRead?: Promise<ViewerMatchDetailData | null>,
): Promise<MatchShareState> {
  const supabase = await createClient();
  // Both links are read on screen, so they carry the address the reader is
  // on (`requestOrigin()`), not the configured one: a dev server opened from
  // a phone on the network hands out a link that phone can open.
  const origin = await requestOrigin();
  const [
    linkResult,
    canShareResult,
    canShareVideoResult,
    matchResult,
    workspace,
  ] = await Promise.all([
    supabase
      .from("match_share_links")
      .select(
        "token, created_by, created_at, include_visualizations, include_video, include_statistics",
      )
      .eq("match_id", matchId)
      .maybeSingle(),
    supabase.rpc("can_share_match", { p_match_id: matchId }),
    supabase.rpc("can_share_match_video", { p_match_id: matchId }),
    supabase
      .from("matches")
      .select("program_id, scouting")
      .eq("id", matchId)
      .maybeSingle(),
    getWorkspaceContext(),
  ]);
  logShareError("read the share link", linkResult.error, { matchId });
  logShareError("read share permission", canShareResult.error, { matchId });
  logShareError("read video share permission", canShareVideoResult.error, {
    matchId,
  });
  logShareError("read the match's program", matchResult.error, { matchId });
  const canShare = canShareResult.data === true;
  const visible = Boolean(matchResult.data);
  const programId =
    (matchResult.data?.program_id as string | null | undefined) ?? null;
  const token = linkResult.data?.token as string | undefined;
  const createdBy = (linkResult.data?.created_by as string | null) ?? null;
  const createdAt = linkResult.data?.created_at as string | undefined;
  const viewer = workspace?.viewer ?? null;

  const scouting = isScoutingMatch(matchResult.data ?? {});

  const [audience, madeBy, linkExists, staffFacts, kept] = await Promise.all([
    programId
      ? loadTeamAudience(supabase, matchId, programId, scouting, origin)
      : Promise.resolve<ShareAudience>({ kind: "personal" }),
    resolveLinkMaker(createdBy, viewer),
    // Only a viewer who could not read the row needs asking, and only once
    // they have shown they can open the match.
    !token && !canShare && visible
      ? lazyAdminClient()
          .from("match_share_links")
          .select("match_id")
          .eq("match_id", matchId)
          .maybeSingle()
          .then(({ data }) => Boolean(data))
      : Promise.resolve(false),
    // Who may change the statistics on a team match: the program's staff or
    // an admin (`set_match_share_statistics`). Asked only of a sharer on a
    // team match; a failed read is "may not" — the row then shows read-only
    // and the function stays the boundary either way. Staff alone (not an
    // admin) also get the hold; the match's held flag is read beside the
    // role, and a failed read of it offers no hold rung.
    canShare && programId
      ? Promise.all([
          supabase.rpc("is_program_staff", { p_program_id: programId }),
          supabase.rpc("is_admin"),
          scouting
            ? Promise.resolve(null)
            : supabase
                .from("match_player_settings")
                .select("held_from_players")
                .eq("match_id", matchId)
                .maybeSingle(),
        ]).then(([staff, admin, settings]) => {
          logShareError("read the viewer's staff role", staff.error, {
            matchId,
          });
          logShareError("read the viewer's admin flag", admin.error, {
            matchId,
          });
          logShareError("read the match's settings", settings?.error ?? null, {
            matchId,
          });
          return {
            staffOrAdmin: staff.data === true || admin.data === true,
            hold:
              staff.data === true && settings && !settings.error
                ? { held: settings.data?.held_from_players === true }
                : null,
          };
        })
      : Promise.resolve({ staffOrAdmin: false, hold: null }),
    // What the link can show at all, as the public page decides it from who
    // made it: a view it cannot carry is drawn "Team staff only", never a box
    // that says the link shows it.
    token && programId && visible
      ? resolveLinkKept(matchId, programId, createdBy, detailRead)
      : Promise.resolve(NOTHING_KEPT),
  ]);

  return {
    link: token
      ? {
          url: matchShareUrl(token, origin),
          includesVisualizations:
            linkResult.data?.include_visualizations === true &&
            !kept.visualizations,
          includesVideo: linkResult.data?.include_video === true,
          includesStatistics:
            linkResult.data?.include_statistics !== false && !kept.statistics,
          kept,
          madeBy,
          madeOn: createdAt ? shortDate(createdAt) : null,
        }
      : null,
    canShare,
    canShareVideo: canShare && canShareVideoResult.data === true,
    canShareStatistics: canShare && (!programId || staffFacts.staffOrAdmin),
    publicLinkOn: Boolean(token) || linkExists,
    audience,
    hold: staffFacts.hold,
  };
}

const NOTHING_KEPT: SharedInsightViews = {
  statistics: false,
  visualizations: false,
};
const KEEP_BOTH: SharedInsightViews = {
  statistics: true,
  visualizations: true,
};

/** The link's maker: the viewer from their own session, anyone else by id. */
async function resolveLinkMaker(
  makerId: string | null,
  viewer: {
    id: string;
    name: string;
    initials: string;
    avatarUrl: string | null;
  } | null,
): Promise<(SharePerson & { isViewer: boolean }) | null> {
  if (!makerId) return null;
  if (viewer && makerId === viewer.id) {
    return {
      name: viewer.name,
      initials: viewer.initials,
      photoUrl: viewer.avatarUrl,
      isViewer: true,
    };
  }
  const person = await resolveUserIdentity(lazyAdminClient(), makerId);
  return person ? { ...person, isViewer: false } : null;
}

/** Who turned the link on, for the rail's footer. */
export interface SharedBy {
  name: string;
  initials: string;
  photoUrl: string | null;
  /** When the link was made, formatted for display ("September 26, 2026"). */
  sharedOn: string;
}

export interface SharedMatchData {
  match: Match;
  /**
   * The match's statistics. Null when it has none, and always null when the
   * link leaves statistics out (`includesStatistics` false): they are then
   * not in the payload at all, not merely hidden.
   */
  statsResult: MatchStatisticsResult | null;
  /**
   * The link shows the Statistics view (`include_statistics`). False means
   * `statsResult` and `summary` are null whatever the match holds, and
   * `points` is empty unless another view on the link reads them.
   */
  includesStatistics: boolean;
  points: MatchPoint[];
  /**
   * The match's playlists a player may see (`visible_to_players`), oldest
   * first, each with its note and point ids. Empty unless `videoShared`
   * (playlists live in the Video view), and always empty for scouting film.
   */
  playlists: SharedPlaylist[];
  /**
   * The point notes written by the match's staff (its program's owner,
   * coaches and staff, or a personal match's creator), oldest first. Never a
   * player's reply. Empty unless `videoShared`. No author id is included.
   */
  staffNotes: SharedNote[];
  /**
   * The link also shows the Visualizations view — its option is on AND the
   * match is past analysis (see the `settled` note). `points` carry their shots
   * when it does, or when `videoShared` (the film room reads them too).
   */
  includesVisualizations: boolean;
  /**
   * The link carries the match video AND whoever added it may still share it
   * (`sharedVideoAllowed`) AND the match is past analysis — the page's leave
   * to call `getSharedMatchVideo`.
   * Nothing is signed here: this loader also feeds the layout, the page
   * metadata and the Open Graph image, none of which play anything.
   */
  videoShared: boolean;
  /**
   * The depth/contact bands the Visualizations view buckets by: the ones the
   * match's own workspace follows (its program's, or the sharer's personal
   * ones), so the public court reads as the sharer's does. `DEFAULT_BANDS`
   * when that workspace never saved any, or the link has no visualizations.
   */
  bandSettings: BandSettings;
  /**
   * The insight summary for the side the page is turned to, in the observer
   * voice (`insight-voice.ts`): written about the player, by name. Null when
   * the match has none, or only the wording that says "you", or the link
   * leaves statistics out (the summary quotes them).
   */
  summary: string | null;
  /**
   * The person who shared it. Null when their account is gone
   * (`created_by` nulls on delete) or their profile has no name to show —
   * the footer then falls back to the product alone rather than an email.
   */
  sharedBy: SharedBy | null;
  /**
   * Who the public page may name as the winner, from the RAW score
   * (`sharedMatchWinner`); null for an unscored, level or unfinished match.
   * Never `match.score.winner`, which defaults to player2 when the score
   * cannot say.
   */
  winner: "player1" | "player2" | null;
}

/**
 * A user's display name and photo, by id. Their name is what they chose to
 * show to their team; their email is not, so a profile with no name yields
 * null rather than a fallback to the address.
 */
async function resolveUserIdentity(
  admin: SupabaseClient,
  userId: string,
): Promise<SharePerson | null> {
  const { data } = await admin
    .from("users")
    .select("first_name, last_name, avatar_path")
    .eq("id", userId)
    .maybeSingle();
  const name = displayName(data?.first_name ?? null, data?.last_name ?? null);
  if (!name) return null;
  const photoUrl = data?.avatar_path
    ? admin.storage.from(USER_AVATARS_BUCKET).getPublicUrl(data.avatar_path)
        .data.publicUrl
    : null;
  return { name, initials: getInitials(name), photoUrl };
}

/** The sharer's identity, dated for the rail footer. */
async function resolveSharedBy(
  admin: SupabaseClient,
  sharerUserId: string | null,
  createdAt: string,
): Promise<SharedBy | null> {
  if (!sharerUserId) return null;
  const person = await resolveUserIdentity(admin, sharerUserId);
  if (!person) return null;
  const sharedOn = new Date(createdAt).toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  return { ...person, sharedOn };
}

/**
 * Every id that names the sharer as a player: their login, plus every roster
 * profile they have claimed. The service-role spelling of `my_player_ids()`,
 * which cannot run for an anonymous request.
 */
async function resolveSharerIds(
  admin: SupabaseClient,
  sharerUserId: string | null,
): Promise<string[]> {
  if (!sharerUserId) return [];
  const { data } = await admin
    .from("program_players")
    .select("id")
    .eq("claimed_by_user_id", sharerUserId);
  return [sharerUserId, ...(data ?? []).map((row) => row.id as string)];
}

/**
 * The bands of the workspace a shared match lives in — `viz_band_settings`
 * is keyed by `Workspace.id`, the program's id for a team match and the
 * user's own for a personal one. Any miss is `DEFAULT_BANDS`, as in
 * `getBandSettings`.
 */
async function resolveSharedBands(
  admin: SupabaseClient,
  accountId: string | null,
): Promise<BandSettings> {
  if (!accountId) return DEFAULT_BANDS;
  const { data, error } = await admin
    .from("viz_band_settings")
    .select(BAND_COLUMNS)
    .eq("account_id", accountId)
    .maybeSingle();
  if (error) {
    logShareError("read the shared match's bands", error, { accountId });
    return DEFAULT_BANDS;
  }
  return rowToBandSettings((data as BandSettingsDbRow | null) ?? null);
}

/** How a user's row prints as a note's author. */
function toNoteAuthor(
  admin: SupabaseClient,
  user: {
    first_name?: string | null;
    last_name?: string | null;
    avatar_path?: string | null;
  } | null,
): SharedNoteAuthor {
  const name =
    displayName(user?.first_name ?? null, user?.last_name ?? null) || null;
  return {
    name,
    initials: name ? getInitials(name) : "?",
    avatarUrl: user?.avatar_path
      ? admin.storage.from(USER_AVATARS_BUCKET).getPublicUrl(user.avatar_path)
          .data.publicUrl
      : null,
  };
}

/** The match's staff, by user id, as a note prints each (`sharedNoteStaffIds`). */
async function resolveNoteStaff(
  admin: SupabaseClient,
  match: Pick<DbMatch, "id" | "program_id" | "created_by">,
): Promise<Map<string, SharedNoteAuthor>> {
  type UserRow = {
    first_name: string | null;
    last_name: string | null;
    avatar_path: string | null;
  };
  const people = new Map<string, UserRow | null>();
  const members: { user_id: string; role: string | null }[] = [];
  if (match.program_id) {
    // Roles and names in one read: `program_members.user_id` points at
    // `public.users` (`point_notes.author_id` points at `auth.users`, which
    // PostgREST cannot embed from).
    const { data, error } = await admin
      .from("program_members")
      .select(
        "user_id, role, users!program_members_user_id_fkey(first_name, last_name, avatar_path)",
      )
      .eq("program_id", match.program_id)
      .in("role", [...SHARED_NOTE_STAFF_ROLES]);
    if (error) throw error;
    for (const row of (data ?? []) as unknown as {
      user_id: string;
      role: string | null;
      users: UserRow | UserRow[] | null;
    }[]) {
      members.push({ user_id: row.user_id, role: row.role });
      people.set(
        row.user_id,
        Array.isArray(row.users) ? (row.users[0] ?? null) : row.users,
      );
    }
  } else if (match.created_by) {
    const { data, error } = await admin
      .from("users")
      .select("first_name, last_name, avatar_path")
      .eq("id", match.created_by)
      .maybeSingle();
    if (error) throw error;
    people.set(match.created_by, (data as UserRow | null) ?? null);
  }
  const staff = new Map<string, SharedNoteAuthor>();
  for (const userId of sharedNoteStaffIds(
    {
      programId: match.program_id ?? null,
      createdBy: match.created_by ?? null,
    },
    members,
  )) {
    staff.set(userId, toNoteAuthor(admin, people.get(userId) ?? null));
  }
  return staff;
}

/**
 * The playlists and staff notes a link's Video view shows, as raw reads: one
 * for the playlists with their items, one for the match's notes, one for who
 * its staff are. Asked only for a link whose video is on. Each half fails
 * closed on its own, to "none": a link never shows a note or a playlist on a
 * guess, and never loses the report over them.
 */
async function readSharedFilmExtras(
  admin: SupabaseClient,
  dbRow: DbMatch,
): Promise<{
  playlistRows: Parameters<typeof sharedPlaylists>[0];
  noteRows: Parameters<typeof sharedStaffNotes>[0];
  staff: Map<string, SharedNoteAuthor>;
}> {
  const matchId = dbRow.id;
  const [playlists, notes, staff] = await Promise.all([
    // Never asked for scouting film; the eye is filtered here and again in
    // `sharedPlaylists`.
    isScoutingMatch(dbRow)
      ? Promise.resolve({ data: [], error: null })
      : admin
          .from("match_playlists")
          .select(
            "id, name, note, visible_to_players, match_playlist_items(point_id)",
          )
          .eq("match_id", matchId)
          .eq("visible_to_players", true)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true }),
    // By the match, through the point: no list of point ids in the URL.
    admin
      .from("point_notes")
      .select(
        "id, point_id, author_id, body, created_at, points!inner(match_id)",
      )
      .eq("points.match_id", matchId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true }),
    resolveNoteStaff(admin, dbRow).catch((error: unknown) => {
      console.error("[match-share] could not read the match's staff", {
        matchId,
        message: error instanceof Error ? error.message : String(error),
      });
      return new Map<string, SharedNoteAuthor>();
    }),
  ]);
  logShareError("read the shared match's playlists", playlists.error, {
    matchId,
  });
  logShareError("read the shared match's notes", notes.error, { matchId });
  return {
    playlistRows: (playlists.error
      ? []
      : (playlists.data ?? [])) as unknown as Parameters<
      typeof sharedPlaylists
    >[0],
    noteRows: (notes.error ? [] : (notes.data ?? [])) as unknown as Parameters<
      typeof sharedStaffNotes
    >[0],
    staff,
  };
}

const NO_FILM_EXTRAS: Awaited<ReturnType<typeof readSharedFilmExtras>> = {
  playlistRows: [],
  noteRows: [],
  staff: new Map(),
};

/** What `videoStillAllowed` reads off the match and its link. */
interface SharedVideoSubject {
  /** `match_share_links.video_shared_by` — who added the video. */
  sharerId: string | null;
  match: Pick<
    DbMatch,
    "created_by" | "player1_id" | "player2_id" | "program_id" | "scouting"
  >;
}

/**
 * `sharedVideoAllowed` over the live rows, on the service role: the
 * service-role spelling of `can_share_match_video` for an explicit user,
 * since that function reads `auth.uid()` and an anonymous request has none.
 * It asks about whoever ADDED the video — their seat on the match (their
 * login or a roster profile they claimed, as `my_player_ids()` names them),
 * their role on the match's program, and the program's own setting. A failed
 * read is "not allowed": the video is the one thing here that must not be
 * shown on a guess.
 */
async function videoStillAllowed(
  admin: SupabaseClient,
  { sharerId, match }: SharedVideoSubject,
): Promise<boolean> {
  if (!sharerId) return false;
  const programId = match.program_id;
  const [profiles, member, program, account] = await Promise.all([
    admin
      .from("program_players")
      .select("id")
      .eq("claimed_by_user_id", sharerId)
      .is("merged_into_id", null),
    programId
      ? admin
          .from("program_members")
          .select("role")
          .eq("program_id", programId)
          .eq("user_id", sharerId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    programId
      ? admin
          .from("programs")
          .select("players_can_share_video")
          .eq("id", programId)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    programId
      ? admin.from("users").select("is_admin").eq("id", sharerId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  const failed =
    profiles.error ?? member.error ?? program.error ?? account.error;
  if (failed) {
    logShareError("read who may share the video", failed, { programId });
    return false;
  }
  const playerIds = new Set<string>([
    sharerId,
    ...(profiles.data ?? []).map((row) => row.id as string),
  ]);
  return sharedVideoAllowed({
    sharerId,
    programId,
    sharerRole: (member.data?.role as string | undefined) ?? null,
    sharerOnMatch:
      match.created_by === sharerId ||
      (match.player1_id !== null && playerIds.has(match.player1_id)) ||
      (match.player2_id !== null && playerIds.has(match.player2_id)),
    playersCanShareVideo: program.data?.players_can_share_video === true,
    sharerIsAdmin: account.data?.is_admin === true,
    scouting: isScoutingMatch(match),
  });
}

/** The match's own player settings, embedded on the share loaders' match read. */
const SHARED_SETTINGS_EMBED =
  "player_settings:match_player_settings(players_see_statistics, players_see_visualizations, held_from_players)";

type SharedSettingsRow = {
  players_see_statistics: boolean | null;
  players_see_visualizations: boolean | null;
  held_from_players?: boolean | null;
};

function heldFromPlayers(
  embed: SharedSettingsRow | SharedSettingsRow[] | null | undefined,
): boolean {
  return one(embed)?.held_from_players === true;
}

function settingsOverrides(
  embed: SharedSettingsRow | SharedSettingsRow[] | null | undefined,
) {
  const row = one(embed);
  return {
    statistics: row?.players_see_statistics ?? null,
    visualizations: row?.players_see_visualizations ?? null,
  };
}

/**
 * Whether a link's own choices stand (`sharedInsightViews`): `keeps` on a
 * personal match, or for a maker who is the team's staff or an admin;
 * `player` for anyone else, a former member and a link with no maker
 * included; `failed` when a read failed, which shows neither view.
 */
async function resolveSharerStanding(
  admin: SupabaseClient,
  programId: string | null,
  sharerId: string | null,
): Promise<"keeps" | "player" | "failed"> {
  if (!programId) return "keeps";
  if (!sharerId) return "player";
  const [member, account] = await Promise.all([
    admin
      .from("program_members")
      .select("role")
      .eq("program_id", programId)
      .eq("user_id", sharerId)
      .maybeSingle(),
    admin.from("users").select("is_admin").eq("id", sharerId).maybeSingle(),
  ]);
  const failed = member.error ?? account.error;
  if (failed) {
    logShareError("read who made the link", failed, { programId });
    return "failed";
  }
  const role = (member.data?.role as ProgramRole | undefined) ?? null;
  return (role !== null && LINK_KEEPING_ROLES.includes(role)) ||
    account.data?.is_admin === true
    ? "keeps"
    : "player";
}

/**
 * What a team match's link can show at all, given who made it: the views the
 * Share popover locks because the page would drop them whatever the box said.
 * A staff or admin maker's link carries both; anyone else's carries only what
 * players may open. That rule's facts come off the page's own
 * `getMatchDetailData` read, handed over rather than requested again, wherever
 * it holds them: the team setting and overrides for staff, the reader's own refusal for
 * a player. Only a reader it says nothing for (a player with both views open,
 * a non-member) costs one service-role read of the match, made only once the
 * caller has shown it can open the match. A failed read keeps both, as the
 * page does.
 */
async function resolveLinkKept(
  matchId: string,
  programId: string,
  makerId: string | null,
  detailRead: Promise<ViewerMatchDetailData | null> | undefined,
): Promise<SharedInsightViews> {
  const admin = lazyAdminClient();
  const [detail, standing] = await Promise.all([
    detailRead ? detailRead.catch(() => null) : Promise.resolve(undefined),
    resolveSharerStanding(admin, programId, makerId),
  ]);
  if (standing === "failed") return KEEP_BOTH;
  if (standing === "keeps") return NOTHING_KEPT;
  // The report read came back empty: the match is kept from this reader (or
  // the read failed). They see no report, so they learn nothing of the team's
  // settings from the popover either: both views locked, no fallback read.
  if (detail === null) return KEEP_BOTH;
  const access = playerAccessFromDetail(detail);
  if (access) {
    return {
      statistics: access.statistics !== "open",
      visualizations: access.visualizations !== "open",
    };
  }
  const match = await admin
    .from("matches")
    .select(
      `program:programs!matches_program_id_fkey(players_see_insights), ${SHARED_SETTINGS_EMBED}`,
    )
    .eq("id", matchId)
    .maybeSingle();
  logShareError("read what the link can show", match.error, { matchId });
  if (match.error || !match.data) return KEEP_BOTH;
  const program = one(
    match.data.program as
      | { players_see_insights: boolean | null }
      | { players_see_insights: boolean | null }[]
      | null,
  );
  const open = sharedInsightViews({
    held: false,
    matchProgramId: programId,
    sharerKeepsLink: false,
    playersSeeInsights: program?.players_see_insights,
    overrides: settingsOverrides(match.data.player_settings),
    link: KEEP_BOTH,
  });
  return {
    statistics: !open?.statistics,
    visualizations: !open?.visualizations,
  };
}

/**
 * What a link `makerId` has just made on this match can carry, for the Share
 * popover's own answer right after it turns the link on (the page's next
 * render recomputes it in `getMatchShareState`). The match's program comes
 * from the caller's own RLS read, so the service-role reads behind it run only
 * for a match the caller can open. A personal match, or one the read cannot
 * place, keeps nothing.
 */
export async function linkKeptFor(
  supabase: SupabaseClient,
  matchId: string,
  makerId: string,
): Promise<SharedInsightViews> {
  const { data } = await supabase
    .from("matches")
    .select("program_id")
    .eq("id", matchId)
    .maybeSingle();
  const programId = (data?.program_id as string | null | undefined) ?? null;
  return programId
    ? resolveLinkKept(matchId, programId, makerId, undefined)
    : NOTHING_KEPT;
}

/**
 * What a player may open of this match, as far as the page's own detail read
 * says: from the team setting and overrides it hands staff, or from the
 * reader's own access when it refuses a view (only a player of the team is
 * ever refused one). Null when it cannot say.
 */
function playerAccessFromDetail(
  detail: ViewerMatchDetailData | undefined,
): InsightAccess | null {
  if (!detail) return null;
  const settings = detail.playerViewSettings;
  if (settings) {
    return {
      statistics: playerViewAccess(
        settings.teamShows,
        settings.overrides.statistics,
      ),
      visualizations: playerViewAccess(
        settings.teamShows,
        settings.overrides.visualizations,
      ),
    };
  }
  const own = detail.insightAccess;
  return own.statistics !== "open" || own.visualizations !== "open"
    ? own
    : null;
}

/**
 * The share loaders' read of a match: the report's columns plus the match's
 * own player settings, so a held match (and what players may see of it) is
 * known from the same request. Read with the service role, which the table
 * grants.
 */
const SHARED_MATCH_COLUMNS = `${MATCH_DETAIL_COLUMNS}, ${SHARED_SETTINGS_EMBED}`;

/**
 * When the match behind a share token was Verified by Advantage — the one
 * fact `GET /api/share/[token]/verification` answers, so an open share page
 * can tell that a review has landed since it rendered (`VerificationWatch`).
 * `undefined` for a token that names no live link (the route's single 404);
 * `null` for a match nobody has verified, or one mid-republish.
 */
export async function sharedMatchVerifiedAt(
  token: string,
): Promise<string | null | undefined> {
  if (!token || token.length > 128) return undefined;
  const admin = lazyAdminClient();
  const { data: link, error } = await admin
    .from("match_share_links")
    .select("match_id")
    .eq("token", token)
    .maybeSingle();
  if (error) {
    logShareError("resolve a share token for verification", error, {});
    return undefined;
  }
  if (!link) return undefined;
  const matchId = link.match_id as string;
  const { data: match, error: matchError } = await admin
    .from("matches")
    .select(`verified, verified_at, ${SHARED_SETTINGS_EMBED}`)
    .eq("id", matchId)
    .maybeSingle();
  if (matchError || !match) {
    logShareError("read the shared match's verification", matchError, {
      matchId,
    });
    return undefined;
  }
  // A held match has no link: the same 404 as an unknown token.
  if (heldFromPlayers(match.player_settings)) return undefined;
  return verificationFor(match)?.verifiedAt ?? null;
}

/**
 * The match behind a share token, or null. `cache()`d so `page.tsx`,
 * `generateMetadata` and `opengraph-image.tsx` share one read per request.
 */
export const getSharedMatchData = cache(
  async (token: string): Promise<SharedMatchData | null> => {
    if (!token || token.length > 128) return null;
    const admin = lazyAdminClient();

    const { data: link, error: linkError } = await admin
      .from("match_share_links")
      .select(
        "match_id, created_by, created_at, include_visualizations, include_video, include_statistics, video_shared_by",
      )
      .eq("token", token)
      .maybeSingle();
    if (linkError) {
      console.error("[match-share] could not resolve a share token", {
        message: linkError.message,
      });
      return null;
    }
    if (!link) return null;

    const matchId = link.match_id as string;
    const { data: row, error } = await admin
      .from("matches")
      .select(SHARED_MATCH_COLUMNS)
      .eq("id", matchId)
      .maybeSingle();
    if (error) {
      console.error("[match-share] could not read the shared match", {
        matchId,
        message: error.message,
      });
      return null;
    }
    if (!row) return null;
    const dbRow = row as unknown as DbMatch;
    // A held match has no link, whoever made it and however it was made: the
    // reader gets "That link isn't valid", as for a turned-off link.
    if (heldFromPlayers(dbRow.player_settings)) return null;

    const seatIds = [dbRow.player1_id, dbRow.player2_id].filter(
      (id): id is string => id != null,
    );
    const sharerUserId = (link.created_by as string | null) ?? null;
    const linkVisualizations = link.include_visualizations === true;
    // On unless the link says otherwise, as the Share popover reads it.
    const linkStatistics = link.include_statistics !== false;
    const [
      statsResult,
      points,
      sharerIds,
      rosterIds,
      profileResult,
      windowSeconds,
      sharedBy,
      bandSettings,
      videoAllowed,
      jobs,
      opponentPlayerOnRoster,
      labelPending,
      filmExtras,
      sharerStanding,
    ] = await Promise.all([
      getMatchStatisticsFromSupabase(matchId, admin),
      getMatchPointsFromSupabase(matchId, admin, { includeBookmarks: false }),
      resolveSharerIds(admin, sharerUserId),
      resolveRosterSeatIds(admin, dbRow),
      seatIds.length > 0
        ? admin.from("users").select("id, hand, backhand").in("id", seatIds)
        : Promise.resolve({
            data: [] as {
              id: string;
              hand: string | null;
              backhand: string | null;
            }[],
          }),
      resolveAnalysedWindowSeconds(dbRow),
      resolveSharedBy(admin, sharerUserId, link.created_at as string),
      linkVisualizations
        ? resolveSharedBands(admin, dbRow.program_id ?? sharerUserId)
        : Promise.resolve(DEFAULT_BANDS),
      link.include_video === true
        ? videoStillAllowed(admin, {
            sharerId: (link.video_shared_by as string | null) ?? null,
            match: dbRow,
          })
        : Promise.resolve(false),
      // The job's state, read as the dashboard reads it — never reaped or
      // reconciled from here: an anonymous page view must not move a job.
      loadMatchAnalysis(admin, [matchId], { allJobsReadable: true }),
      // The Teammate pill and the two-name practice notice: an existence read
      // on the match's own roster, spent only when `opponent_player_id` is not
      // already a seat. Only the boolean leaves this loader.
      resolveOpponentPlayerOnRoster(admin, dbRow),
      // "Verification pending" for a reader with no account (a coach's
      // forwarded link is exactly where a badge must not go missing).
      resolveSharedLabelPending(admin, dbRow),
      // Playlists and staff notes belong to the Video view, so they are read
      // only for a link that carries the video (and returned only once
      // `videoShared` holds, below).
      link.include_video === true
        ? readSharedFilmExtras(admin, dbRow)
        : Promise.resolve(NO_FILM_EXTRAS),
      // Who made the link: on a team match only staff's and an admin's links
      // keep their own choices (`sharedInsightViews`).
      resolveSharerStanding(admin, dbRow.program_id ?? null, sharerUserId),
    ]);

    // An unknown maker is not staff: a failed read shows neither view, so a
    // link never shows more than its maker could.
    const views =
      sharerStanding === "failed"
        ? { statistics: false, visualizations: false }
        : sharedInsightViews({
            held: false,
            matchProgramId: dbRow.program_id,
            sharerKeepsLink: sharerStanding === "keeps",
            playersSeeInsights: one(dbRow.program)?.players_see_insights,
            overrides: settingsOverrides(dbRow.player_settings),
            link: {
              statistics: linkStatistics,
              visualizations: linkVisualizations,
            },
          });
    const includesStatistics = views?.statistics ?? false;
    const includesVisualizations = views?.visualizations ?? false;

    // A failed points read is unknown, not zero points: same as every other
    // failed read here, never draw a report built on it.
    if (!points) {
      console.error("[match-share] could not read the shared match's points", {
        matchId,
      });
      return null;
    }

    const profiles = new Map<string, PlayerProfile>();
    for (const profile of profileResult.data ?? []) {
      profiles.set(profile.id, {
        hand: profile.hand,
        backhand: profile.backhand,
      });
    }

    const match = transformDbMatchToMatch(
      dbRow,
      sharerIds,
      profiles,
      rosterIds,
    );
    // Oriented by the sharer's `isUserPlayer1` the transform just decided, as
    // `loadMatchDetail` does for the dashboard.
    match.opponentIsTeammate = opponentIsTeammate(
      dbRow,
      match.isUserPlayer1,
      rosterIds,
      opponentPlayerOnRoster,
    );
    setSeatCrests(match, dbRow, admin);
    // No "Unknown Event" on a public page: the facts line, the preview card
    // and the page description all skip an empty name.
    match.tournamentName = realTournamentName(dbRow.tournament_name) ?? "";
    if (!(match.durationSec && match.durationSec > 0) && windowSeconds) {
      match.durationSec = windowSeconds;
      match.duration = formatMatchDuration(windowSeconds * 1000);
    }

    // The single attribution point (guardrails §4), same as `page.tsx`.
    const sides = getMatchSides(match, statsResult);
    const insight = sides.pick(
      dbRow.insights?.player1,
      dbRow.insights?.player2,
    );
    // Always the observer voice, for the sharer too: the page is one URL
    // read signed out. A match summarised before that voice existed shows no
    // summary here rather than "you" spoken to a stranger.
    const summary = insightSummaryFor(
      insight,
      "observer",
      { you: sides.you.name, opp: sides.opp.name },
      "none",
    );

    const winner = sharedMatchWinner(dbRow.score, match.matchContext);

    // Guardrails §3.3, for a reader with a link. The dashboard stops at the
    // analysis steps while a match is in flight or failed, and never draws
    // its views; this page has no steps to show, so it keeps to Statistics
    // (which says there is no point-by-point data yet) and offers neither the
    // courts nor the film. The same predicates as `matches/[matchId]/page.tsx`
    // — a match can already hold points and a file mid-derivation, so "has
    // points" alone would let both views through.
    const jobAnalysis = analysisFor(jobs, {
      id: matchId,
      sourceProvider: match.sourceProvider,
    });
    const statsPublished = Boolean(
      statsResult?.statistics?.player1Stats &&
      statsResult?.statistics?.player2Stats,
    );
    const settled =
      matchPageKind({
        ...jobAnalysis,
        status: withStatsPublished(jobAnalysis.status, statsPublished),
      }) !== "steps";
    // The dashboard's rule (`resolveVerificationPending`): never while a
    // reprocess is in flight, never on a match whose statistics were refused.
    match.verificationPending = showsVerificationPending({
      verification: match.verification,
      pending: labelPending,
      analysis: jobAnalysis,
    });
    const showsVisualizations = includesVisualizations && settled;
    const videoShared = videoAllowed && settled;

    // Shot rows stay on the server unless a view that reads `point.shots` is
    // on the page — Visualizations, or the Video view's point card and court.
    // Shipping every shot of a full match to the browser would otherwise be
    // most of the page's serialized payload for nothing. `shots` is optional
    // on `MatchPoint`.
    //
    // A link without statistics, courts or film has no view that reads a
    // point at all, so none are sent.
    const pagePoints =
      showsVisualizations || videoShared
        ? points
        : includesStatistics
          ? points.map((point) => ({ ...point, shots: undefined }))
          : [];

    // The access rule for what staff wrote on the film: only with the video,
    // only this match's points, only playlists whose eye is on, only notes by
    // the match's staff.
    const pointIds = new Set(points.map((point) => point.id));
    const playlists = videoShared
      ? sharedPlaylists(filmExtras.playlistRows, {
          scouting: isScoutingMatch(dbRow),
          pointIds,
        })
      : [];
    const staffNotes = videoShared
      ? sharedStaffNotes(filmExtras.noteRows, filmExtras.staff, pointIds)
      : [];

    return {
      match,
      // Read above either way (the sides and `settled` need it); left out of
      // the result, and so of the page's payload, when the link says so.
      statsResult: includesStatistics ? statsResult : null,
      includesStatistics,
      points: pagePoints,
      playlists,
      staffNotes,
      includesVisualizations: showsVisualizations,
      videoShared,
      // The team's court bands only travel with the courts that use them.
      bandSettings: includesVisualizations ? bandSettings : DEFAULT_BANDS,
      summary: includesStatistics ? summary : null,
      sharedBy,
      winner,
    };
  },
);
