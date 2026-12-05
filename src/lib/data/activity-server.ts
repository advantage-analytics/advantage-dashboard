/**
 * The header activity tray's feed.
 *
 * Built from `processing_jobs`, projected through the same status vocabulary
 * the matches list and match detail use — `resolveAnalysisStatus`,
 * `pipelinePercent`, `ANALYSIS_LABEL`. The tray is the third surface to show a
 * job's progress and it must not grow a fourth set of words for the same states.
 *
 * ── Scoped on the JOB, not the match ────────────────────────────────────────
 * The tray answers "what is happening with the work I sent", and the unit of
 * work is the job. Scoping on `matches.created_by` looked equivalent and is
 * not: a job can belong to someone who did not create the match row. There is
 * one on this database right now — the pipeline's first real submission — and
 * scoping by match hid it from the person who actually submitted it.
 *
 * It is also why this cannot lean on RLS alone. The program policy is a UNION,
 * so once `matches.program_id` is populated a coach sitting in their PERSONAL
 * workspace would start seeing the whole program's uploads in the header, with
 * no code change to cause it. RLS decides what a viewer MAY see; this decides
 * which workspace they are LOOKING at.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  type MatchAnalysis,
  chainAttempts,
  isWorking,
  jobRecoveryFacts,
  pipelinePercent,
  stoppedUploadPercent,
  recoveryFields,
  resolveAnalysisStatus,
} from "./match-analysis";
import { shortName } from "./match-utils";
import { scopeToWorkspace } from "@/lib/workspace/scope";
import { hideInFlightReprocess } from "@/lib/services/splitstep/reprocess";
import {
  readReferralHours,
  type GrantRow,
} from "@/lib/services/affiliates/referral-hours";
import {
  isProgramStaff,
  PROGRAM_ROLE_LABEL,
  type ProgramRole,
  type Workspace,
} from "@/lib/workspace/types";

/**
 * The window the tray reads. It was 10 when the tray listed settled work too,
 * and 10 was the list. The tray now renders only what is moving or waiting —
 * settled successes fall out client-side — so the window has to be wide
 * enough that a running upload behind a run of finished ones still lands in
 * it. Still a window: a season's history is the matches list's, not the
 * header's.
 */
const MAX_ITEMS = 50;

/**
 * The fields the tray renders, plus what a failed row's action is decided on.
 *
 * Narrower than `MatchAnalysis` because every item crosses the server/client
 * boundary on each dashboard navigation. It still satisfies `LiveAnalysisPatch`,
 * so the shared `withLiveAnalysis` merge works on it unchanged.
 *
 * `recovery` is the failed row's class (`classifyFailure()`), decided here
 * because the tray only subscribes to live patches while something is
 * live-updating — a failure that settled before the page loaded never gets a
 * patch. `jobId` / `attemptsUsed` let `withLiveAnalysis` re-decide it after a
 * live resubmit. `errorCode` is the code only (e.g. `QUOTA_EXCEEDED`), input
 * to `waitOrAskVariant()`. Deliberately absent: `note`, `failNote`, any error
 * message, and any storage key.
 */
export type ActivityAnalysis = Pick<
  MatchAnalysis,
  | "status"
  | "progressPercent"
  | "uploadPercent"
  | "stoppedUploadPercent"
  | "updatedAt"
  | "startedAt"
  | "recovery"
  | "jobId"
  | "attemptsUsed"
  | "errorCode"
>;

export interface ActivityItem {
  matchId: string;
  /** "M. Reid vs J. Park" — the same abbreviation the home activity rail uses. */
  title: string;
  analysis: ActivityAnalysis;
  /** When the job started. The tray orders and dates by this, not the match. */
  at: string;
}

export interface ActivityFeed {
  items: ActivityItem[];
}

/**
 * Work moving in a workspace the viewer is NOT looking at.
 *
 * The feed above is scoped to the active workspace, and that is correct — a
 * coach in their personal workspace must not see the program's uploads
 * interleaved with their own. The cost of that correctness is that an upload
 * running in the other workspace is invisible, dot and all. This is the one
 * row that admits it exists: a count and a name, never the items themselves.
 */
export interface ElsewhereWork {
  workspaceId: string;
  workspaceName: string;
  /** Jobs that are WORKING right now — the word the tray prints is "running". */
  count: number;
}

/**
 * Running-job counts for every workspace other than the active one.
 *
 * Its own read, not `getActivityFeed` reused: the feed is a display list,
 * capped at `MAX_ITEMS` of any status, and a count taken through that cap
 * missed a running job sitting behind ten settled ones. This reads only the
 * two status columns, uncapped, and shares nothing with the feed but the
 * scoping rule — which is `scopeToWorkspace`'s, not this file's.
 *
 * `isWorking`, not `isInFlight`: the tray says "running", and `processed` —
 * in flight, but moving only on a deploy — is not running. Counting it drew
 * a hollow ring that never cleared.
 *
 * One round trip per other workspace. A real viewer holds two or three, and
 * it streams inside the tray's Suspense boundary, off the shell's critical
 * path. Workspaces with nothing moving are dropped here so the tray never
 * renders "0 running in".
 */
export async function getElsewhereWork(
  supabase: SupabaseClient,
  active: Workspace,
  available: readonly Workspace[],
): Promise<ElsewhereWork[]> {
  const others = available.filter((workspace) => workspace.id !== active.id);

  const counted = await Promise.all(
    others.map(async (workspace) => {
      // Same `!inner` as the feed, for the same reason: a job whose match the
      // viewer cannot read is not theirs to count.
      const query = scopeToWorkspace(
        supabase
          .from("processing_jobs")
          .select(
            "id, match_id, status, derivation_version, created_at, resubmitted_from_job_id, matches!inner(program_id)",
          )
          .order("created_at", { ascending: false }),
        workspace,
        workspace.id,
        { column: "matches.program_id" },
      );
      const { data, error } = await query;
      if (error) {
        console.error("[activity] could not count elsewhere", {
          workspace: workspace.id,
          error: error.message,
        });
        return {
          workspaceId: workspace.id,
          workspaceName: workspace.name,
          count: 0,
        };
      }

      // Newest first, so the first row for a match is its current attempt —
      // the feed's own dedupe, for the same reason.
      const seen = new Set<string>();
      let count = 0;
      // An admin reprocess still running is not the viewer's work.
      for (const row of hideInFlightReprocess(
        (data ?? []) as Pick<
          JobRow,
          | "id"
          | "match_id"
          | "status"
          | "derivation_version"
          | "resubmitted_from_job_id"
        >[],
      )) {
        if (seen.has(row.match_id)) continue;
        seen.add(row.match_id);
        const status = resolveAnalysisStatus(
          row.status,
          row.derivation_version,
        );
        if (status && isWorking(status)) count++;
      }
      return {
        workspaceId: workspace.id,
        workspaceName: workspace.name,
        count,
      };
    }),
  );

  return counted.filter((work) => work.count > 0);
}

/** Fits two names into a ~300px row that also carries a timestamp. */
function titleFor(player1: string | null, player2: string | null): string {
  return `${shortName(player1 ?? "Unknown", 12)} vs ${shortName(player2 ?? "Unknown", 12)}`;
}

interface JobRow {
  id: string;
  match_id: string;
  status: string;
  upload_progress_percent: number | null;
  derivation_version: string | null;
  created_at: string;
  updated_at: string;
  error_code: string | null;
  error_category: string | null;
  error_step: string | null;
  /**
   * Storage keys, read ONLY to become `hasVideo` / `hasResults` below. Never
   * copied onto an item: the feed crosses to the client.
   */
  video_object_key: string | null;
  results_object_key: string | null;
  /** The parent in a resubmission chain — what `chainAttempts()` walks. */
  resubmitted_from_job_id: string | null;
  external_job_id: string | null;
  matches: {
    player1_name: string | null;
    player2_name: string | null;
    program_id: string | null;
  } | null;
}

export async function getActivityFeed(
  supabase: SupabaseClient,
  workspace: Workspace,
): Promise<ActivityFeed> {
  // One round trip with the match embedded, rather than reading a page of
  // matches and discarding the ones without a job.
  //
  // `!inner` is load-bearing, not a join hint. `processing_jobs` keeps its own
  // `created_by` policy — the row carries a live SAS credential — so a viewer
  // can own a job whose MATCH they cannot read. There is one such row on this
  // database. The inner join drops it, which is right: the tray would otherwise
  // render both players' names off a match the viewer has no access to.
  let query = supabase
    .from("processing_jobs")
    .select(
      // The recovery columns mirror `loadMatchAnalysis`'s, less
      // `error_message`: the tray renders no note, so the message is not read.
      "id, match_id, status, upload_progress_percent, derivation_version, created_at, updated_at, error_code, error_category, error_step, video_object_key, results_object_key, resubmitted_from_job_id, external_job_id, matches!inner(player1_name, player2_name, program_id)",
    )
    .order("created_at", { ascending: false })
    .limit(MAX_ITEMS);

  // The rule lives in `scopeToWorkspace`; only the column path is this
  // file's. Personal keeps the tray scoped on the JOB (see the header) so a
  // submitter never loses sight of their own upload, and the null
  // `matches.program_id` keeps a coach's team uploads out of their personal
  // header — RLS cannot supply that half, its program policy is a UNION.
  query = scopeToWorkspace(query, workspace, workspace.id, {
    column: "matches.program_id",
  });

  const { data, error } = await query;

  if (error) {
    // Never fatal. The tray is chrome — a header that renders without it beats
    // a dashboard that does not render.
    console.error("[activity] could not load jobs", { error: error.message });
    return { items: [] };
  }

  // An admin reprocess child that has not completed is not the athlete's
  // work (splitstep/reprocess.ts): the match's completed job stands in the
  // tray instead. Judged inside the fetched window, so a parent past row 50
  // would let a reprocess show — a cosmetic miss, never a wrong report.
  const rows = hideInFlightReprocess((data ?? []) as unknown as JobRow[]);

  // Every fetched row per match, so the current attempt's resubmission chain
  // can be counted without a second query — `loadMatchAnalysis`'s grouping.
  // The count only sees rows inside the `MAX_ITEMS` window: a chain whose
  // older attempts fell past row 50 counts short, and a third attempt could
  // then read `retry` where the match page says `wait_or_ask`. The route
  // still refuses past the ceiling, so the cost is one button that answers
  // with a refusal.
  const rowsByMatch = new Map<string, JobRow[]>();
  for (const row of rows) {
    const list = rowsByMatch.get(row.match_id);
    if (list) list.push(row);
    else rowsByMatch.set(row.match_id, [row]);
  }

  const items: ActivityItem[] = [];
  const seen = new Set<string>();

  for (const row of rows) {
    // Newest first, so the first row for a match is its current attempt. A
    // resubmitted match must not appear twice in the tray.
    if (seen.has(row.match_id)) continue;

    const status = resolveAnalysisStatus(row.status, row.derivation_version);
    if (!status) {
      console.warn("[activity] unmapped processing_jobs.status", {
        status: row.status,
      });
      continue;
    }
    seen.add(row.match_id);

    const uploadPercent =
      status === "uploading" && row.upload_progress_percent !== null
        ? row.upload_progress_percent
        : undefined;

    const attemptsUsed = chainAttempts(
      rowsByMatch.get(row.match_id) ?? [row],
      row.id,
    );
    // The same projection `loadMatchAnalysis` and the live patch use. The keys
    // become booleans here and go no further; the message is passed as null
    // and `note` dropped, since the tray prints neither.
    const { recovery, errorCode } = recoveryFields(
      jobRecoveryFacts({
        ...row,
        hasVideo: row.video_object_key !== null,
        hasResults: row.results_object_key !== null,
      }),
      attemptsUsed,
      null,
    );

    items.push({
      matchId: row.match_id,
      title: titleFor(
        row.matches?.player1_name ?? null,
        row.matches?.player2_name ?? null,
      ),
      analysis: {
        status,
        progressPercent: pipelinePercent(status, uploadPercent),
        // Only the upload has a measured number. The vendor sends its status
        // transitions without a percentage, so anything shown for queued or
        // processing would be invented.
        uploadPercent,
        // A failed upload keeps the upload row's shape in the tray, frozen
        // where it stopped. The tray draws it for `upload_again` only.
        stoppedUploadPercent: stoppedUploadPercent(row),
        // When the row last moved — what `isUploadPaused()` reads.
        updatedAt: row.updated_at,
        startedAt: row.created_at,
        recovery,
        jobId: row.id,
        attemptsUsed,
        errorCode,
      },
      at: row.created_at,
    });
  }

  return { items };
}

/**
 * How far back "joined the team" rows reach. Two weeks: long enough that a
 * coach away for a week still sees who arrived, short enough that the tray
 * stays a list of what is new rather than a roster.
 */
const JOIN_WINDOW_DAYS = 14;

/** Enough to cover a signing day; the roster is the full answer. */
const MAX_JOINS = 5;

/** Someone who accepted an invitation to the active program. */
export interface MemberJoin {
  userId: string;
  name: string;
  /** Null for a role this copy has not learned; the row drops the word. */
  role: ProgramRole | null;
  /** Their invitation answered a join request staff approved. */
  viaRequest: boolean;
  at: string;
}

interface DbRecentJoinRow {
  joined_at: string;
  user_id: string;
  first_name: string | null;
  last_name: string | null;
  role: string | null;
  via_request: boolean;
}

const KNOWN_ROLES: readonly string[] = Object.keys(PROGRAM_ROLE_LABEL);

/**
 * Recent joins, for staff of a team workspace only.
 *
 * Read from `program_audit_log` through `program_recent_joins()`: the log is
 * where `accept_program_invite` already records the join, and the function
 * adds the one thing staff cannot read themselves — the member's name. Staff
 * only, because the log is (and a player's roster view is the roster); the
 * function also answers a non-staff caller with no rows, so this check only
 * saves the round trip.
 *
 * Informational: these rows never light the tray's dot. Nothing is waiting on
 * the reader, and a dot that only an open-and-close could clear would be the
 * "mark all read" the tray was designed not to have.
 */
export async function getRecentJoins(
  supabase: SupabaseClient,
  workspace: Workspace,
): Promise<MemberJoin[]> {
  if (!isProgramStaff(workspace)) return [];

  const since = new Date(
    Date.now() - JOIN_WINDOW_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  const { data, error } = await supabase.rpc("program_recent_joins", {
    p_program_id: workspace.id,
    p_since: since,
    p_limit: MAX_JOINS,
  });

  if (error) {
    // Chrome, so never fatal — same rule as the feed.
    console.error("[activity] could not load recent joins", {
      error: error.message,
    });
    return [];
  }

  return ((data ?? []) as DbRecentJoinRow[]).map((row) => ({
    userId: row.user_id,
    name:
      [row.first_name, row.last_name].filter(Boolean).join(" ").trim() ||
      "A new member",
    role:
      row.role && KNOWN_ROLES.includes(row.role)
        ? (row.role as ProgramRole)
        : null,
    viaRequest: row.via_request,
    at: row.joined_at,
  }));
}

/** A bonus hour from a friend who subscribed with the viewer's invite. */
export interface ReferralNews {
  friendId: string;
  /** "Maya K."; null when the friend's account is gone. */
  name: string | null;
  /** When the hour was added. */
  at: string;
  expiresAt: string;
}

/**
 * The inviter's side of board 4: a news row per hour added in the last two
 * weeks, personal workspace only (the hour is the person's). Like a join it
 * never lights the dot: nothing waits on the reader. Read with the viewer's
 * own session; a failed read is no rows.
 */
export async function getReferralNews(
  supabase: SupabaseClient,
  workspace: Workspace,
  userId: string,
  now: Date = new Date(),
  readGrants?: () => Promise<GrantRow[]>,
): Promise<ReferralNews[]> {
  if (workspace.kind !== "personal") return [];
  try {
    const since = now.getTime() - JOIN_WINDOW_DAYS * 24 * 60 * 60 * 1000;
    const hours = await readReferralHours({
      client: supabase,
      userId,
      readGrants,
    });
    return hours
      .filter(
        (hour) =>
          hour.side === "inviter" && Date.parse(hour.createdAt) >= since,
      )
      .slice(0, MAX_JOINS)
      .map((hour) => ({
        friendId: hour.friendId,
        name: hour.name,
        at: hour.createdAt,
        expiresAt: hour.expiresAt,
      }));
  } catch (error) {
    console.error("[activity] could not load referral hours", {
      error: error instanceof Error ? error.message : String(error),
    });
    return [];
  }
}
