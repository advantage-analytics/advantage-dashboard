import { juniorNameOf } from "@/lib/data/person-name";
import { toSquad } from "@/lib/data/squad";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
// Defined in a client-safe module so the shell can read the same cookie.
import { WORKSPACE_COOKIE } from "./workspace-cookie";
import { createClient } from "@/lib/supabase/server";
import { getAuthUser, getClaimedUserId } from "@/lib/supabase/auth-user-server";
import { getInitials } from "@/lib/data/match-utils";
import { isRecordingSource } from "@/app/onboarding/answers";
import { USER_AVATARS_BUCKET } from "@/lib/user/avatar";
import type { ProgramPlanRef } from "@/lib/billing/plans";
import {
  VERSIONS_ABSENT_RETRY_MS,
  isMissingTable,
} from "@/lib/data/season-points-cache";
import {
  readPlanWindow,
  toProgramPlanRef,
  withHoursFrom,
  type PlanWindowFacts,
  type ProgramPlanRow,
  pilotHoursOf,
  withPilotHours,
  type PilotHoursEmbed,
} from "@/lib/billing/plan-fields";
import { PROGRAM_CRESTS_BUCKET } from "@/lib/data/teams-server";
import type { ProgramStatus } from "@/lib/services/programs/claim-state";
import type {
  EventsPolicy,
  ProgramOrgType,
  ProgramRole,
  Viewer,
  Workspace,
  WorkspaceContextValue,
  UploadPolicy,
} from "./types";

/** A bucket object's public URL, or null when there is no object. */
function publicUrlOrNull(
  supabase: SupabaseClient,
  bucket: string,
  path: string | null,
): string | null {
  return path
    ? supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl
    : null;
}

/**
 * Resolve the viewer's workspaces for one request.
 *
 * Wrapped in React `cache()` for the same reason `getMatchDetailData()` is —
 * the layout and the pages beneath it both need this, and without it every
 * segment refetches the user row. One fetch per request, shared.
 *
 * The active workspace is a cookie, not a URL segment. That keeps every
 * existing route path intact; the cost is that a shared `/dashboard/matches`
 * link resolves per-viewer. When sharing becomes a real workflow the upgrade is
 * `/dashboard/w/[workspaceId]/…`, and this function is where it starts.
 */

/** A cookie naming a workspace the viewer no longer belongs to falls back here. */
function personalWorkspace(
  viewer: Viewer,
  individualPilot: boolean,
  unlimitedVideo: boolean,
  videoHoursOverride: number | null,
  planWindow: PlanWindowFacts,
): Workspace {
  return {
    // Not an invention: `processing_usage` already keys an individual's
    // allowance by user id with account_type 'individual', so this IS the
    // account id that ledger uses. A synthetic row would be a second source of
    // truth for something already keyed.
    id: viewer.id,
    kind: "personal",
    name: "Personal",
    team: null,
    orgType: null,
    // A personal workspace has no program row and so no stated zone; the
    // server's own is UTC on Vercel and nobody's in particular anywhere else,
    // so this says UTC rather than pretending to know.
    timeZone: "UTC",
    role: "owner",
    mark: viewer.initials,
    // The workspace is you, so its icon is your photo — see `Workspace.iconUrl`.
    iconUrl: viewer.avatarUrl,
    canSubmitVideo: true,
    // Read off the viewer's own row — see `Workspace.individualPilot`.
    individualPilot,
    // `users.is_admin` — see `Workspace.unlimitedVideo`.
    unlimitedVideo,
    // `users.video_hours_override` — see `Workspace.videoHoursOverride`.
    videoHoursOverride,
    // The owner's plan and its period — see `Workspace.plan`.
    plan: viewer.plan,
    ...planWindow,
    // No program row, so no status to carry — see `Workspace.programStatus`.
    programStatus: null,
    // A program-wide policy about *other* people, in a workspace whose only
    // member is its owner. False is the honest value; `canUploadForProgram()`
    // never consults it here because it answers on `kind` first.
    playersCanUpload: false,
    uploadPolicy: "everyone",
    // No team schedule to manage; the neutral rung.
    eventsPolicy: "staff",
    // The opposite default, for the opposite reason. There is no
    // `program_members` row to read here and the viewer is the only person in
    // this workspace, so false would not be cautious — it would assert that
    // this person is barred from sending their own video, which nothing has
    // ever said. `/dashboard/matches/new` has no such gate.
    memberUploadEnabled: true,
    // No program, so no profile row to point at. The footer link that reads
    // this only exists on a team workspace anyway.
    myPlayerId: null,
  };
}

/**
 * The claimed profile row per program for one login — `program_players.id`
 * keyed by `program_id`.
 *
 * Mirrors arm 1 of `program_roster_full`: live (not archived, not merged)
 * rows bound to this user. Readable under RLS by any member of the program.
 * Never fatal — a failed read leaves the map empty, and the caller falls back
 * to the user id, which is what arm 3 of that function would answer.
 */
async function claimedProfilesByProgram(
  supabase: SupabaseClient,
  userId: string,
): Promise<Map<string, string>> {
  const { data, error } = await supabase
    .from("program_players")
    .select("id, program_id")
    .eq("claimed_by_user_id", userId)
    .is("archived_at", null)
    .is("merged_into_id", null);

  if (error) {
    console.error("[workspace] could not load claimed profiles", {
      error: error.message,
    });
    return new Map();
  }

  const byProgram = new Map<string, string>();
  for (const row of data ?? []) {
    if (!byProgram.has(row.program_id)) byProgram.set(row.program_id, row.id);
  }
  return byProgram;
}

/**
 * The season plan of every team the viewer can see one for —
 * `program_plans`, keyed by `program_id`.
 *
 * Not filtered here: the table's own policy returns a member their teams'
 * rows and nothing else, so this can run beside the membership read instead
 * of after it. An admin gets every team's row, one per paying program, and
 * the caller only looks up the ids it has a membership for.
 *
 * `note` and `set_by` are not asked for and could not be: no client holds a
 * grant on them (`admin_get_program_plan` is the admin page's read).
 *
 * Never fatal, like `claimedProfilesByProgram`. `program_plans` arrives with
 * `20261126060000_plans_2027_plan_model`, a migration applied by hand, and
 * this code can be deployed before it: a missing table then reads as "no team
 * has a plan", which is true until an admin can assign one, and is not worth
 * a log line on every request. Any other failure is logged and degrades the
 * same way. The missing-table branch can go once the migration is live.
 */
/**
 * Until when `program_plans` counts as missing, per server instance: no
 * query is sent before then, so a database without the plan-model migration
 * costs one failed read every `VERSIONS_ABSENT_RETRY_MS`, not one per
 * dashboard request. Applying the migration turns plans on within that,
 * with no deploy (`season-points-cache.ts` does the same for its table).
 */
let programPlansAbsentUntil = 0;

async function programPlansByProgram(
  supabase: SupabaseClient,
): Promise<Map<string, ProgramPlanRef>> {
  if (Date.now() < programPlansAbsentUntil) return new Map();
  // `hours_from` arrives with a later migration than the table: asked for,
  // and done without where the column is not there yet — `withHoursFrom()`.
  const { data, error } = await withHoursFrom((columns) =>
    supabase.from("program_plans").select(columns),
  );

  if (error) {
    if (isMissingTable(error)) {
      programPlansAbsentUntil = Date.now() + VERSIONS_ABSENT_RETRY_MS;
    } else {
      console.error("[workspace] could not load program plans", {
        error: error.message,
      });
    }
    return new Map();
  }

  const byProgram = new Map<string, ProgramPlanRef>();
  for (const row of (data ?? []) as unknown as (ProgramPlanRow & {
    program_id: string;
  })[]) {
    // The CHECKs pin both value sets; a value this build does not know is a
    // plan newer than this code, and reads as no plan rather than a guess.
    const ref = toProgramPlanRef(row);
    if (ref) byProgram.set(row.program_id, ref);
  }
  return byProgram;
}

/**
 * Team workspaces the viewer belongs to.
 *
 * Filtered to `userId` explicitly. RLS alone is NOT enough here: the select
 * policy is `user_id = auth.uid() OR is_program_staff(program_id)`, so a coach
 * reading this table gets the whole roster back. Every one of those rows maps
 * to the same program id, and the cookie lookup downstream takes the first
 * match by `joined_at` — so a coach who joined after one of their players
 * resolved as `role: 'player'` and lost every staff control on their own team,
 * with the workspace name still correct on screen.
 *
 * `canSubmitVideo` comes from the program's claim state, not from the
 * membership: a program still in review can invite people and build a roster
 * but must not spend the vendor budget, because that spend cannot be taken
 * back. `programStatusFor()` maps a claim to `claim_pending`, which is exactly
 * the state that withholds it.
 */
async function listProgramWorkspaces(
  supabase: SupabaseClient,
  userId: string,
): Promise<Workspace[]> {
  const [{ data, error }, claimedProfiles, programPlans] = await Promise.all([
    withPilotHours((embed) =>
      supabase
        .from("program_members")
        .select(
          `role, upload_enabled, programs!inner(id, school_name, team, status, players_can_upload, upload_policy, events_policy, org_type, pilot_eligible, pilot_ends_on, pilot_ended_at, time_zone, crest_path, division${embed})`,
        )
        .eq("user_id", userId)
        .order("joined_at"),
    ),
    claimedProfilesByProgram(supabase, userId),
    programPlansByProgram(supabase),
  ]);

  if (error) {
    // Never fatal: a viewer who cannot load their programs should still get
    // their personal workspace rather than a broken dashboard.
    console.error("[workspace] could not load program memberships", {
      error: error.message,
    });
    return [];
  }

  const rows = (data ?? []) as unknown as {
    role: string;
    upload_enabled: boolean | null;
    programs: unknown;
  }[];
  return rows.flatMap((row) => {
    const program = (
      Array.isArray(row.programs) ? row.programs[0] : row.programs
    ) as
      | {
          id: string;
          school_name: string;
          team: string | null;
          status: string;
          players_can_upload: boolean;
          upload_policy: string;
          events_policy: string;
          org_type: string;
          pilot_eligible: boolean;
          pilot_ends_on: string | null;
          pilot_ended_at: string | null;
          program_pilot_hours?: PilotHoursEmbed;
          time_zone: string;
          crest_path: string | null;
          division: string | null;
        }
      | undefined;
    if (!program) return [];

    return [
      {
        id: program.id,
        kind: "team" as const,
        name: program.school_name,
        // Null for a custom org that never said — `teamLabel(null)` then
        // renders the name alone rather than inventing "Men's" for a
        // workspace that never chose one.
        team: toSquad(program.team),
        // NOT NULL with default 'college' in the schema, and the CHECK pins
        // the value set, so the cast is a naming ceremony rather than a guess.
        // The quota tier hangs off this — see `quotaTierFor()`.
        orgType: program.org_type as ProgramOrgType,
        // Raw `programs.division` — analytics groups only (dashboard-shell).
        division: program.division,
        // NOT NULL with default false. The admin-granted half of the quota
        // tier: a custom org on the program pool — see `quotaTierFor()`.
        pilotEligible: program.pilot_eligible === true,
        // Whether that pilot is still running — see `Workspace.pilotEndsOn`.
        pilotEndsOn: program.pilot_ends_on,
        pilotEndedAt: program.pilot_ended_at,
        pilotMonthlyHours: pilotHoursOf(program.program_pilot_hours),
        // The season plan an admin assigned, or null — see
        // `Workspace.programPlan`.
        programPlan: programPlans.get(program.id) ?? null,
        // NOT NULL with default 'UTC', so a program that never set one still
        // reads as a real zone. Rides on the workspace for the reason the
        // fields around it do: "what day is it for this program" has to be
        // answerable with only a `Workspace` in hand, and a page computing it
        // from the server's own clock gets UTC on Vercel — which is nobody's
        // today. See `zonedDayString` in `lib/data/match-utils.ts`.
        timeZone: program.time_zone,
        role: row.role as ProgramRole,
        mark: program.school_name.trim().charAt(0).toUpperCase(),
        iconUrl: publicUrlOrNull(
          supabase,
          PROGRAM_CRESTS_BUCKET,
          program.crest_path,
        ),
        // 'active' means the claim settled. 'claim_pending' is a live workspace
        // whose video submission waits — see /claim/review, which promises
        // exactly that.
        canSubmitVideo: program.status === "active",
        // The same column, raw, for the reader that needs to know WHICH
        // non-active state this is. The CHECK pins the value set, so the cast
        // is a naming ceremony — see `Workspace.programStatus`.
        programStatus: program.status as ProgramStatus,
        // The program's own answer to "anyone, or coaches?" from Team
        // settings. Read here rather than at the page, so the upload page's
        // gate and the switcher's `landingPath()` are looking at one value
        // resolved once per request — see `Workspace.playersCanUpload`.
        playersCanUpload: program.players_can_upload,
        // The ladder the boolean above is the bottom rung of; the CHECK pins
        // the value set, so the cast is a naming ceremony.
        uploadPolicy: program.upload_policy as UploadPolicy,
        // Same ceremony: the CHECK pins the three rungs.
        eventsPolicy: program.events_policy as EventsPolicy,
        // This membership's own grant, from the row the join is already
        // reading. `Boolean(...)` rather than `?? true`: the column is NOT
        // NULL, so the coalesce would only ever fire when the select did not
        // return what it asked for, and a permission that fails open on a
        // broken read is the wrong way round. See
        // `Workspace.memberUploadEnabled` for why staff never feel it.
        memberUploadEnabled: Boolean(row.upload_enabled),
        // A player's matches carry their claimed profile's id; a player-role
        // member who never claimed one is listed under their user id (arm 3
        // of `program_roster_full`). Staff have a player page only once they
        // have added themselves to the roster — and then it is that profile's
        // id, never the login's: a staff login is not a player to fall back to.
        myPlayerId:
          row.role === "player"
            ? (claimedProfiles.get(program.id) ?? userId)
            : (claimedProfiles.get(program.id) ?? null),
      },
    ];
  });
}

/**
 * Whether PostHog should mark this person `is_internal` — every admin, plus
 * any address listed in the server-only `POSTHOG_INTERNAL_EMAILS`
 * (comma-separated). Decided here, on the server, so the list never ships in
 * a client bundle and the email itself never reaches PostHog: only the
 * boolean does.
 */
function isInternalAccount(isAdmin: boolean, email: string | undefined) {
  if (isAdmin) return true;
  const list = (process.env.POSTHOG_INTERNAL_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return Boolean(email) && list.includes(email!.toLowerCase());
}

function toViewer(
  id: string,
  email: string,
  row: {
    first_name: string | null;
    last_name: string | null;
    plan: string | null;
    role: string | null;
    junior_player_name: string | null;
    created_at: string | null;
    onboarded_at: string | null;
    recording_source: string | null;
    workspace_hint_done_at: string | null;
    activity_hint_done_at: string | null;
    whats_new_seen_at: string | null;
    playlist_hint_done_at: string | null;
    check_match_tour_done_at: string | null;
    sample_tour_done_at: string | null;
    first_report_tour_done_at: string | null;
    first_report_seen_at: string | null;
    first_match_feedback_done_at: string | null;
  } | null,
  avatarUrl: string | null,
  lastSignInAt: string | null,
): Viewer {
  const firstName = row?.first_name ?? null;
  const lastName = row?.last_name ?? null;
  const recordingSource = row?.recording_source ?? null;

  const fullName = [firstName, lastName].filter(Boolean).join(" ").trim();
  const localPart = email.split("@")[0] ?? email;

  return {
    id,
    email,
    name: fullName || localPart,
    // Trimmed and nulled rather than defaulted: see `Viewer.firstName`.
    firstName: firstName?.trim() || null,
    juniorName: juniorNameOf(row),
    // The shared rule, which also handles single-word and "A & B" names the
    // inline version here did not.
    initials:
      (fullName && getInitials(fullName)) ||
      localPart.slice(0, 2).toUpperCase(),
    avatarUrl,
    plan: row?.plan ?? "free",
    role: row?.role ?? null,
    // Formatted here rather than on each page: Profile and Plan both rendered
    // "Mon YYYY" from their own client-side fetch of this same column, in two
    // copies that were not pinned to the same timezone.
    memberSince: row?.created_at
      ? new Date(row.created_at).toLocaleDateString("en-US", {
          month: "short",
          year: "numeric",
          timeZone: "UTC",
        })
      : null,
    // Null both for a genuinely un-onboarded account and for a missing profile
    // row — either way the dashboard layout sends them to /onboarding, which
    // is the screen that knows how to finish the setup.
    onboardedAt: row?.onboarded_at ?? null,
    // Narrowed through the shared vocabulary, so an unknown value reads as
    // "never answered" instead of leaking into the wizard's provider default.
    recordingSource: isRecordingSource(recordingSource)
      ? recordingSource
      : null,
    // Null for a missing row as for an unseen hint: either way the hint is
    // offered, and a dismissal writes through `markTourDone` to the same
    // columns — see `TOUR_COLUMN`.
    workspaceHintDoneAt: row?.workspace_hint_done_at ?? null,
    activityHintDoneAt: row?.activity_hint_done_at ?? null,
    joinedAt: row?.created_at ?? null,
    whatsNewSeenAt: row?.whats_new_seen_at ?? null,
    playlistHintDoneAt: row?.playlist_hint_done_at ?? null,
    checkMatchTourDoneAt: row?.check_match_tour_done_at ?? null,
    sampleTourDoneAt: row?.sample_tour_done_at ?? null,
    firstReportTourDoneAt: row?.first_report_tour_done_at ?? null,
    // The first-match feedback prompt's three facts (`firstMatchFeedbackDue`).
    firstReportSeenAt: row?.first_report_seen_at ?? null,
    firstMatchFeedbackDoneAt: row?.first_match_feedback_done_at ?? null,
    lastSignInAt,
  };
}

export const getWorkspaceContext = cache(
  async (): Promise<WorkspaceContextValue | null> => {
    const supabase = await createClient();

    // Own row only — `users` RLS is a blanket `auth.uid() = id`, which is also
    // why other members' names need a SECURITY DEFINER lookup rather than a
    // select from here.
    // Memberships depend only on the authenticated id, not the profile row.
    const readFor = (userId: string) =>
      Promise.all([
        supabase
          .from("users")
          .select(
            "first_name, last_name, plan, role, junior_player_name, created_at, onboarded_at, avatar_path, recording_source, individual_pilot, is_admin, video_hours_override, workspace_hint_done_at, activity_hint_done_at, whats_new_seen_at, playlist_hint_done_at, check_match_tour_done_at, sample_tour_done_at, first_report_tour_done_at, first_report_seen_at, first_match_feedback_done_at",
          )
          .eq("id", userId)
          .single(),
        listProgramWorkspaces(supabase, userId),
        // Its own tolerant read — see `readPlanWindow`.
        readPlanWindow(supabase, userId),
      ]);

    // Every dashboard page waits for this, so the reads start beside the auth
    // check instead of after it, on the id the session token carries
    // (`getClaimedUserId`). The auth server still decides who is signed in:
    // the early reads count only when they were made for that user.
    const claimedId = await getClaimedUserId();
    const [user, early] = await Promise.all([
      // Shared with every other loader in this render — see `getAuthUser`.
      getAuthUser(),
      claimedId ? readFor(claimedId).catch(() => null) : null,
    ]);
    if (!user) return null;

    const [{ data: row }, programs, planWindow] =
      early && user.id === claimedId ? early : await readFor(user.id);

    const avatarPath = row?.avatar_path ?? null;
    const avatarUrl = publicUrlOrNull(
      supabase,
      USER_AVATARS_BUCKET,
      avatarPath,
    );

    const viewer = {
      ...toViewer(
        user.id,
        user.email ?? "",
        row,
        avatarUrl,
        user.last_sign_in_at ?? null,
      ),
      isInternal: isInternalAccount(row?.is_admin === true, user.email),
    };

    const available = [
      personalWorkspace(
        viewer,
        row?.individual_pilot === true,
        row?.is_admin === true,
        row?.video_hours_override == null
          ? null
          : Number(row.video_hours_override),
        planWindow,
      ),
      ...programs,
    ];

    const cookieStore = await cookies();
    const requested = cookieStore.get(WORKSPACE_COOKIE)?.value;

    // Validate against membership rather than trusting the cookie. A stale or
    // hand-edited value must land on the personal workspace, never on someone
    // else's program.
    const active =
      available.find((workspace) => workspace.id === requested) ?? available[0];

    return { active, available, viewer };
  },
);

export { WORKSPACE_COOKIE };
