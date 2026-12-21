/**
 * Mint a browser upload credential for a match video.
 *
 * Lives in the Next runtime rather than an edge function because the same
 * Azure account key signs the vendor's read SAS — one credential store — and
 * auth goes through the normal `createClient()` session instead of a
 * hand-parsed bearer header.
 *
 * The returned URL is a write credential for exactly one blob name: `cw`, no
 * read, no delete, no list. Whoever holds it can put bytes at that one name and
 * can do nothing else with the container. It is still a credential — the
 * caller must not log it (see the note in useUploadMatchWizard).
 *
 * The decision lives in `handler.ts`; this file is the wiring — the real
 * session, service-role, workspace, roster and Azure seams — and nothing else,
 * so the refusal ladder can be tested without a database and without signing.
 */

import { authorizeAdminVideo } from "@/lib/services/programs/admin-video-access";
import { type NextRequest } from "next/server";

import { createClient } from "@/lib/supabase/server";
import { callerReadsMatch } from "@/lib/services/matches/caller-reads-match";
import { createAdminClient } from "@/lib/supabase/admin";
import { loadEligibleRoster } from "@/lib/services/splitstep/eligible-roster";
import { peekQuota } from "@/lib/services/splitstep/quota";
import { mintUploadSas } from "@/lib/services/splitstep/video-url";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";

import {
  handleUploadUrl,
  type UploadUrlDeps,
  type UploadUrlMatch,
} from "./handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  // Lazily, so an unauthenticated caller never constructs the service-role
  // client — the handler asks for the user first and returns 401 before any
  // other seam is touched.
  let admin: ReturnType<typeof createAdminClient> | null = null;
  const adminClient = () => (admin ??= createAdminClient());
  let userId: string | null = null;

  const deps: UploadUrlDeps = {
    authorizeAdminVideo(actorId, matchId) {
      return authorizeAdminVideo(
        adminClient(),
        actorId,
        matchId,
        null,
        "upload",
      );
    },
    async currentUserId() {
      const {
        data: { user },
        error,
      } = await supabase.auth.getUser();
      userId = error || !user ? null : user.id;
      return userId;
    },

    callerReadsMatch: (matchId) => callerReadsMatch(supabase, matchId),

    async loadMatch(matchId) {
      const { data, error } = await adminClient()
        .from("matches")
        // `program_id` for the permission check: NULL is a personal upload,
        // and a program id is whose budget this video will eventually be
        // charged to. `player1_id` and `event_entry_id` for the upload
        // contract — whose match this is, and whether it sits on a line.
        .select(
          "id, created_by, program_id, player1_id, event_entry_id, scouting",
        )
        .eq("id", matchId)
        .maybeSingle();
      return {
        match: (data as UploadUrlMatch | null) ?? null,
        error: error?.message ?? null,
      };
    },

    async availableWorkspaces() {
      return (await getWorkspaceContext())?.available ?? [];
    },

    async loadRoster(programId) {
      // One roster read for both video seams — see `loadEligibleRoster()`,
      // where this dep's body and its reasoning moved (T16).
      return loadEligibleRoster({
        supabase,
        programId,
        userId,
        log: "[splitstep-upload-url]",
      });
    },

    async loadBillableSeconds(matchId) {
      // Keyed on match_id. A match normally has one row here; if a resubmit
      // has added more, the newest is the one this upload belongs to.
      const { data, error } = await adminClient()
        .from("processing_jobs")
        .select("billable_seconds")
        .eq("match_id", matchId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw new Error(error.message);
      const seconds = (data as { billable_seconds: number | null } | null)
        ?.billable_seconds;
      return typeof seconds === "number" ? seconds : null;
    },

    async remainingQuotaSeconds(workspace, _userId, verify) {
      // Throws on a failed read; the handler logs it and fails open.
      // Player Verified spends verified hours whatever the body says.
      return peekQuota(
        adminClient(),
        workspace,
        new Date(),
        workspace.plan === "player-pro" ? true : verify,
      );
    },

    mintUploadSas,

    async recordBlobName(matchId, blobName, adminJobId) {
      if (adminJobId) {
        const { error } = await adminClient().rpc("admin_video_access", {
          p_actor_id: userId,
          p_match_id: matchId,
          p_job_id: adminJobId,
          p_action: "blob",
          p_blob_name: blobName,
        });
        return { error: error?.message ?? null };
      }
      // The live job only. `processing_jobs_one_live_per_match`
      // (20260829184210) allows at most one row per match outside
      // failed/completed/derivation_failed, so this touches at most one row.
      // Unfiltered, `.eq("match_id")` also rewrote the `video_object_key` of a
      // match's finished or failed jobs, pointing them at a blob they never
      // uploaded.
      const { error } = await adminClient()
        .from("processing_jobs")
        .update({ video_object_key: blobName })
        .eq("match_id", matchId)
        .in("status", ["pending", "uploading", "uploaded"]);
      return { error: error?.message ?? null };
    },
  };

  return handleUploadUrl(request, deps);
}
