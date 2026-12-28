/**
 * Workspaces — the personal/team split the collegiate pilot introduces.
 *
 * A workspace is the scope every query runs inside. There are exactly two
 * kinds and they are not a filter over one dataset: a personal workspace is
 * one player's own matches, a team workspace is a collegiate program with
 * members, roles, and a shared 75-hour monthly budget. They get different
 * navigation because they are different products.
 *
 * One user may hold several — a coach running both the men's and women's teams
 * is common — so this is a switcher, never a boolean on the user row.
 *
 * See `docs/ui-revamp-guardrails.md` and the program claim spec for why
 * membership lives in its own table rather than on `users.role`: that column is
 * nullable free text with no constraint, and overloading it would make an
 * entitlement out of a field nothing validates.
 */

import { squadLabel, type Squad } from "@/lib/data/squad";
import type { ProgramStatus } from "@/lib/services/programs/claim-state";
import type { RecordingSource } from "@/app/onboarding/answers";
import type { PlanPeriod, ProgramPlanRef } from "@/lib/billing/plans";

/** A member's standing inside a team workspace. Personal is always `owner`. */
export type ProgramRole = "owner" | "coach" | "staff" | "player";

/** A program role as a title — "Coach", "Staff" — for rows, facts and emails. */
export const PROGRAM_ROLE_LABEL: Record<ProgramRole, string> = {
  owner: "Owner",
  coach: "Coach",
  staff: "Staff",
  player: "Player",
};

/**
 * `programs.upload_policy` — who may send team video. A ladder, top to bottom:
 * the owner alone; the owner and coaches; anyone on the coaching staff; or
 * everyone, players included (each player still subject to their own row's
 * `upload_enabled`). `players_can_upload` is derived from it — true exactly
 * at `everyone` — so the boolean readers keep their meaning.
 */
export type UploadPolicy = "owner" | "owner_coaches" | "staff" | "everyone";

export const UPLOAD_POLICIES: readonly UploadPolicy[] = [
  "owner",
  "owner_coaches",
  "staff",
  "everyone",
];

/**
 * `programs.events_policy` — who may change the program's schedule. The upload
 * ladder's staff rungs only: players are read-only on the schedule.
 */
export type EventsPolicy = Exclude<UploadPolicy, "everyone">;

export const EVENTS_POLICIES: readonly EventsPolicy[] = [
  "owner",
  "owner_coaches",
  "staff",
];

/**
 * The policy as a settings row reads it.
 *
 * Named for the upload ladder, but `EventsPolicy` is a subset of the same
 * type (`owner` | `owner_coaches` | `staff`) sharing the same three rungs and
 * wording, so `team-policies-card.tsx` and the schedule-manager refusal in
 * `schedule/actions.ts` call this for events-policy labels too. `"everyone"`
 * is unreachable from an `EventsPolicy` value.
 */
export function uploadPolicyLabel(policy: UploadPolicy): string {
  switch (policy) {
    case "owner":
      return "Owner only";
    case "owner_coaches":
      return "Owner and coaches";
    case "staff":
      return "All staff";
    case "everyone":
      return "Everyone on the team";
  }
}

export type WorkspaceKind = "personal" | "team";

/**
 * `programs.org_type` — what kind of organization backs a team workspace.
 *
 * 'college' rows come from the seeded ITA directory and enter ownership
 * through the claim flow's verification; every other value is a self-serve
 * org whose creator simply owns it (`create_custom_program`). The distinction
 * is entitlement-bearing: a verified collegiate program draws the program
 * processing tier on its own; a custom org draws it only once an admin grants
 * `pilotEligible` — see `quotaTierFor()` in `services/splitstep/quota.ts`.
 */
export type ProgramOrgType =
  "college" | "club" | "high_school" | "academy" | "other";

export interface Workspace {
  /**
   * The account this workspace bills and scopes against — the user's id for a
   * personal workspace, the program's id for a team one. This is the value
   * that becomes `processing_usage.account_id`, so the two kinds share one
   * ledger rather than needing a second table.
   */
  id: string;
  kind: WorkspaceKind;
  /** "Personal", or the school name for a program. */
  name: string;
  /**
   * Which squad — `programs.team`. A college is always men's or women's; a
   * club, high school or academy may also be co-ed. Null for personal
   * workspaces, and for a custom org that has never said (the ones created
   * before setup asked). Null is "not set", never a squad: see `lib/data/squad.ts`.
   */
  team: Squad | null;
  /**
   * The backing program's `org_type` for a team workspace; null for personal.
   *
   * Rides on the workspace for the same reason `playersCanUpload` does: the
   * quota tier has to be answerable with only a `Workspace` in hand, at the
   * spend (`reserveQuota`), in the wizard's meter, and on Settings › Usage —
   * three surfaces that must all name the same allowance.
   */
  orgType: ProgramOrgType | null;
  /**
   * Raw `programs.division` ('d1', 'naia', …) for a team workspace; null or
   * absent for personal and for an org without one. Read only by analytics
   * (the PostHog `program` group) — display goes through `divisionLabel()`.
   */
  division?: string | null;
  /**
   * IANA zone the program's calendar arithmetic runs in — `programs.time_zone`,
   * NOT NULL with default `'UTC'`. "Personal" for a personal workspace reads as
   * the server's, which is the only answer available there.
   *
   * Here rather than fetched per page because "is this event today" must be
   * asked in the program's zone, not the server's: on Vercel the server is UTC,
   * and a schedule computing "today" from its own clock is a day out for every
   * coach west of Greenwich for the whole evening.
   */
  timeZone: string;
  /** The viewer's role here — drives what the workspace is allowed to show. */
  role: ProgramRole;
  /** One or two characters for the switcher's mark. */
  mark: string;
  /**
   * Public URL of the workspace's icon, drawn in place of `mark` wherever the
   * workspace is shown. Absent or null draws `mark`.
   *
   * On a team, the program's crest in `program-crests`, set by the owner. On
   * personal, the viewer's profile photo (`Viewer.avatarUrl`): personal is one
   * person's own matches and never gains members, so its icon is that person
   * and there is no second upload — it changes on Settings › Profile.
   */
  iconUrl?: string | null;
  /**
   * May video be submitted against this workspace's allowance yet?
   *
   * Always true for a personal workspace. For a program it follows the claim:
   * one still in `pending_review` can invite and browse but must not spend the
   * budget, because that spend cannot be taken back. `canSubmitVideo()` in
   * `services/programs/claim-state.ts` is the rule; this is where its answer
   * has to live, or the switcher and the upload wizard end up asking different
   * questions about the same program.
   */
  canSubmitVideo: boolean;
  /**
   * A personal workspace whose owner is a pilot individual
   * (`users.individual_pilot`) — it draws the pilot's 10h a month instead of
   * the 2h individual figure. See `monthlyCapSecondsFor()`.
   *
   * Absent or false for everyone else, and always for a team workspace: the
   * pilot raises the player's own allowance, never a team's.
   */
  individualPilot?: boolean;
  /**
   * A personal workspace whose owner is an admin (`users.is_admin`) — no
   * monthly video cap at all. See `monthlyCapSecondsFor()`.
   *
   * Absent or false for everyone else, and always for a team workspace: an
   * admin uploading into a program still spends that program's budget.
   * Optional so a constructor that does not read the column fails closed.
   */
  unlimitedVideo?: boolean;
  /**
   * `users.video_hours_override` — an admin gave this person a monthly video
   * allowance of their own (Admin › Pilots › Set hours), in hours. Replaces
   * every other personal figure, the pilot's 10h and an admin's unlimited
   * allowance included. See `monthlyCapSecondsFor()`.
   *
   * Null or absent means the normal cap, and always for a team workspace: the
   * override is the person's, never a program's. `reserve_personal_quota`
   * re-reads the column under its own lock, so a stale value here can only
   * mislabel a meter, never spend past the real figure.
   */
  videoHoursOverride?: number | null;
  /**
   * `programs.pilot_eligible` — an admin put this team on the pilot's
   * program processing pool (Admin › Teams › Pilot card, through
   * `admin_set_pilot_eligible`). In the beta it raises `quotaTierFor()` to the
   * program figure for a custom org exactly as `org_type = 'college'` does for
   * a verified program; from `PLANS_BEGIN` it is half of `pilotIsRunning()`
   * for every kind of team, a college included. Absent or false otherwise.
   *
   * Optional, like `individualPilot`, so a constructor that does not read the
   * column fails CLOSED to the individual figure — the right direction for a
   * number that meters paid vendor spend.
   */
  pilotEligible?: boolean;
  /**
   * The season plan an admin assigned to this team (Admin › Teams, through
   * `admin_set_program_plan`): this program's row in `program_plans`, less
   * the note and who set it, which no client can read. Null for a team with
   * no plan; absent or null for a personal workspace, whose plan is the
   * viewer's own (`Viewer.plan`).
   *
   * It is what was assigned, not whether today is inside the window. Read it
   * through `programPlanFor()` in `lib/billing/plans.ts`, which adds the
   * plan's name, hours and price.
   *
   * Optional, like `pilotEligible`, so a constructor that does not read the
   * table fails CLOSED to "no plan".
   */
  programPlan?: ProgramPlanRef | null;
  /**
   * `programs.pilot_ends_on` — the pilot's last free day, inclusive,
   * `YYYY-MM-DD`. With `pilotEligible` and `pilotEndedAt` it decides whether
   * a team's pilot is still running from January 1, 2027 — see
   * `pilotIsRunning()` in `services/splitstep/allowance.ts`.
   *
   * Optional and fail-closed: a constructor that does not read the column
   * leaves the team off the pilot. Absent for a personal workspace.
   */
  pilotEndsOn?: string | null;
  /** `programs.pilot_ended_at` — set when an admin ended the pilot early. */
  pilotEndedAt?: string | null;
  /**
   * `program_pilot_hours.monthly_hours` — this team's own pilot hours a
   * month, 1 to 75, from January 1, 2027. Null or absent is the standard 75.
   * Every builder of a team workspace reads it with the pilot columns above
   * (`withPilotHours()` in `lib/billing/plan-fields.ts`);
   * `tests/school-pilot-hours.spec.ts` fails for one that does not.
   */
  pilotMonthlyHours?: number | null;
  /**
   * `users.plan` of the PERSONAL workspace's owner — the plan whose hours
   * this workspace draws from January 1, 2027. Carried here, not only on
   * `Viewer`, because the admin console builds a personal workspace for
   * someone else and the hours are the owner's. Read it through `planFor()`.
   *
   * Absent or null reads as Free, and always for a team workspace.
   */
  plan?: string | null;
  /**
   * `users.plan_period_start` of the personal workspace's owner, an ISO
   * instant — the anchor of the month-long window a paid plan's hours cover
   * (`hoursWindow()`). Null or absent falls back to the calendar month.
   */
  planPeriodStart?: string | null;
  /**
   * `users.plan_period` of the personal workspace's owner, when it is one this
   * build knows. A `monthly` plan's hours cover the subscription's own period,
   * to `planPeriodEnd`; a yearly one's step by month (`hoursWindow()`).
   */
  planPeriod?: PlanPeriod | null;
  /** `users.plan_period_end` of the same owner, an ISO instant. */
  planPeriodEnd?: string | null;
  /**
   * `users.plan_status` of the personal workspace's owner: `active`,
   * `past_due`, `canceled`, or null for never subscribed. Only `past_due`
   * changes anything: the plan stays but its unpaid window carries no plan
   * hours (`allowanceFor()`). Absent reads as paid.
   */
  planStatus?: string | null;
  /**
   * `programs.status` as the server read it — the column `canSubmitVideo` is
   * derived from, carried raw. Null for a personal workspace, which has no
   * program row.
   *
   * Here because the boolean above answers one question ("may the budget be
   * spent") and collapses two different reasons for "no": a `claim_pending`
   * program is waiting on a person, a `suspended` one is not. The upload
   * wizard has to tell those apart — "your team is awaiting approval" is a
   * false statement on a suspended program — and the boolean cannot say which.
   * `uploadEligibility()` in `upload-eligibility.ts` is the reader; the video
   * seams keep reading `canSubmitVideo`, because theirs is the one-question
   * version.
   *
   * Derived in the same constructor as `canSubmitVideo`, from the same select,
   * so the two cannot disagree without the constructor itself being wrong.
   */
  programStatus: ProgramStatus | null;
  /**
   * `programs.players_can_upload` — may this program's *players* send video,
   * or only its staff?
   *
   * Always false for a personal workspace, where it means nothing: there is
   * one member and they are the owner.
   *
   * It rides on the workspace for the same reason `canSubmitVideo` does. The
   * upload page reads it to decide who it admits, and `landingPath()` in
   * `workspace/actions.ts` has to predict that answer *before* navigating —
   * with only a `Workspace` to go on. Leaving it in the database would mean
   * the switcher guessing at a rule it cannot see, and diverting a player to
   * the schedule from a page that would have let them in.
   *
   * Orthogonal to `canSubmitVideo` and not a substitute for it: that one is
   * the claim state — may *anyone* here spend the budget yet — and this one is
   * who, among the people who may, is allowed to start.
   *
   * `program_members.upload_enabled` is a THIRD, per-person answer to a
   * similar-sounding question, and it rides here too — as
   * `memberUploadEnabled`, below. The two compose in one direction only: this
   * flag says whether a program's players may upload at all, that one says
   * whether THIS player may, and a player needs both to pass. Staff need
   * neither.
   *
   * That was not true of any deployed code until `canUploadForProgram()` below
   * started reading it, alongside
   * `20260824223337_enforce_member_upload_enabled.sql`. The column had been
   * written since the membership migration — by invite acceptance, by claim
   * completion — and read straight back by `program_roster_full` to render the
   * roster's "Can send video" switch, while no policy, no trigger and no page
   * gated an upload on it. `20260818040338`'s `comment on column` for
   * `programs.players_can_upload` claimed otherwise ("A member still needs
   * program_members.upload_enabled"), and this doc comment carried the
   * correction, because an applied migration is never edited in place
   * (`.claude/skills/create-migration/SKILL.md`).
   *
   * The migration that made that sentence true restated it in the database in
   * the same breath, which is what a schema change buys that a COMMENT-only
   * migration would not have. So `\d+ public.programs` and this file now agree,
   * and neither is the other's correction.
   */
  playersCanUpload: boolean;
  /**
   * `program_members.upload_enabled` — may THIS member spend the budget?
   *
   * The per-person half of the question `playersCanUpload` answers for players
   * in general. A coach handing the budget to one senior without opening it to
   * the whole squad is the ordinary case, and a single program-wide toggle
   * cannot express it — which is why the roster row carries a "Can send video"
   * switch of its own, writing through `set_member_upload_enabled`.
   *
   * IT ONLY EVER NARROWS A PLAYER. `canUploadForProgram()` answers for staff
   * before it reads this, so an owner or coach whose row says false is
   * unaffected — there is no arrangement of switches that locks a program's
   * staff out of their own budget.
   *
   * True for a personal workspace: there is no membership row to consult, the
   * viewer is the only member, and "may this person send their own video" has
   * one honest answer there. Unlike `playersCanUpload`, false would not be the
   * conservative reading — it would be a claim that this person is barred.
   *
   * Resolved server-side with the rest of the workspace for the same reason
   * `playersCanUpload` is: `landingPath()` has to predict the upload page's
   * answer with only a `Workspace` in hand.
   */
  memberUploadEnabled: boolean;
  /**
   * `programs.upload_policy` — the ladder `playersCanUpload` is the bottom
   * rung of. Read by `canUploadForProgram()` for the levels the boolean
   * cannot express (owner only; owner and coaches). `'everyone'` for a
   * personal workspace, where the question does not arise.
   */
  uploadPolicy: UploadPolicy;
  /**
   * `programs.events_policy` — who may create, edit, score and delete schedule
   * events. Read by `canManageTeamSchedule()`, the twin of the SQL
   * `can_manage_program_schedule`. `'staff'` for a personal workspace, where
   * there is no team schedule.
   */
  eventsPolicy: EventsPolicy;
  /**
   * The id this viewer's matches carry inside this program, when they are a
   * player here — the `program_players.id` they have claimed, else their own
   * user id for a player-role membership with no live profile (arm 3 of
   * `program_roster_full`). For an owner, coach or staff member it is the
   * profile they hold after adding themselves to the roster, and null until
   * they do — never their user id, since a staff login is not a player. Null
   * for a personal workspace.
   *
   * On the workspace rather than fetched by the rail, because the rail is a
   * client component and this id comes from `program_players`, which only a
   * server read can resolve. It is what the sidebar's footer links to on a
   * player's own team workspace (Platform Audit `Te`): their name at the foot
   * of the rail opens their profile, not Settings.
   */
  myPlayerId: string | null;
}

/** Everything the dashboard shell needs to render, resolved once per request. */
export interface WorkspaceContextValue {
  active: Workspace;
  available: Workspace[];
  /** The signed-in person, for the profile menu and sidebar footer. */
  viewer: Viewer;
}

export interface Viewer {
  id: string;
  email: string;
  /** Display name, already falling back to the email local part. */
  name: string;
  /**
   * `users.first_name` on its own, or null when the profile never set one —
   * the word the header's greeting addresses on the personal Home (Platform
   * Audit Pa2). Separate from `name` because that one falls back to the email
   * local part, and "Good morning, fluffybuddycj" is the one greeting worse
   * than "Good morning" alone. A null here drops the name, never substitutes.
   */
  firstName: string | null;
  /**
   * On a parent's account, the junior its personal matches are about
   * (`juniorNameOf`): the upload wizard names them, never the parent, as the
   * player. Null, or absent, when the matches are the account holder's own.
   */
  juniorName?: string | null;
  initials: string;
  /**
   * Public URL of the profile photo in `user-avatars`, or null for none — in
   * which case every avatar falls back to `initials`. Built from
   * `users.avatar_path` at read time; the row never stores a URL.
   */
  avatarUrl: string | null;
  /**
   * `users.plan` — 'free' | 'player' | 'player-pro', plus the legacy 'pro'. The
   * paid entitlement, and only that. Read it through `planFor()` in
   * `lib/user/plan.ts`, which is where legacy and unknown values become Free.
   */
  plan: string;
  /**
   * An admin or an address in `POSTHOG_INTERNAL_EMAILS`, resolved on the
   * server — PostHog's `is_internal` person property, so insights can filter
   * the team's own use out. Absent reads as false.
   */
  isInternal?: boolean;
  /**
   * `users.role` — the self-described persona (player/coach/parent/academy).
   * Written by onboarding only and shown nowhere in Settings; it gates nothing (team
   * surfaces key off `Workspace.role` above) and is never what the account
   * is entitled to. See `lib/user/plan.ts` for why those two had to be split.
   */
  role: string | null;
  /** `users.created_at` as "Mon YYYY", or null for a row without one. */
  memberSince: string | null;
  /**
   * `users.onboarded_at` — when first-run onboarding completed. Null means the
   * dashboard layout redirects this viewer to `/onboarding`. Accounts created
   * by invite acceptance or a program claim are stamped by those flows' own
   * server actions, with the admin client — never from auth metadata, which
   * any signUp() caller can craft — so an account that already exists never
   * re-onboards.
   */
  onboardedAt: string | null;
  /**
   * `users.recording_source` — how the player said they capture matches on
   * onboarding screen 1.5 (`swing-vision` | `video` | `none`). Read by the
   * upload wizard to pick a default provider via `providerForRecordingSource`;
   * it gates nothing. Null for an account that never answered — and for any
   * value outside the vocabulary, which the mapper drops rather than passes
   * through, so a stale row can never select a provider that does not exist.
   */
  recordingSource: RecordingSource | null;
  /**
   * `users.workspace_hint_done_at` — when the sidebar's workspace-switcher
   * hint was dismissed (Done or Skip). Null means never shown through to
   * either, so the shell offers it; a dismissal writes through
   * `markTourDone("workspace-switcher")`. Read here, on the once-per-request
   * workspace context, because the sidebar already has `useWorkspace()` and
   * needs no second query for it.
   */
  workspaceHintDoneAt: string | null;
  /**
   * `users.activity_hint_done_at` — when the header's activity-tray hint was
   * dismissed (Done or Skip). Null means never shown through to either, so
   * the shell offers it; a dismissal writes through
   * `markTourDone("activity-tray")`. On the context for the same reason as
   * `workspaceHintDoneAt`: the tray already reads `useWorkspace()`.
   */
  activityHintDoneAt: string | null;
  /** `users.created_at`. What's new never says New to an account made since. */
  joinedAt: string | null;
  /** When the What's new panel was last opened (`markTourDone("whats-new")`). */
  whatsNewSeenAt: string | null;
  /** When the Video tab's playlist hint was closed or answered. */
  playlistHintDoneAt: string | null;
  /** When Check match's tour ended. */
  checkMatchTourDoneAt: string | null;
  /**
   * `users.sample_tour_done_at` — when the sample report's tour was finished
   * or skipped. Null means never, so `/dashboard/matches/sample` opens it on
   * its own. On the context so the sample page reads the row it already has.
   */
  sampleTourDoneAt: string | null;
  /**
   * `users.first_report_tour_done_at` — when the first-report tour was
   * finished or skipped, or settled for a player with more than one finished
   * match (who can never be offered it). Null means neither, so a first
   * report may still offer it. On the context so a report costs no extra
   * row read for it.
   */
  firstReportTourDoneAt: string | null;
  /**
   * `users.first_report_seen_at` — when the player first opened a published
   * report of a personal match they filed, stamped by the match page
   * (`markFirstReportSeen`). Null means not yet. With `lastSignInAt` and
   * `firstMatchFeedbackDoneAt` it decides whether the shell asks the
   * first-match feedback question (`firstMatchFeedbackDue`).
   */
  firstReportSeenAt: string | null;
  /**
   * `users.first_match_feedback_done_at` — when the first-match feedback
   * prompt was answered (`submit_product_feedback`) or dismissed
   * (`markTourDone("first-match-feedback")`). Null means it may still be
   * asked.
   */
  firstMatchFeedbackDoneAt: string | null;
  /**
   * The auth user's `last_sign_in_at`: set by a password, OAuth or magic-link
   * sign-in, never by a token refresh. Null when Supabase has none. Read off
   * the `getAuthUser()` result the context already has, so it costs nothing.
   */
  lastSignInAt: string | null;
}

/**
 * May this viewer administer the active workspace?
 *
 * The presentation-side twin of the SQL `is_program_staff`, and the single
 * spelling of a rule the rail and the Team page each used to write in the
 * opposite direction ("kind === team && role !== player" vs "kind !== team ||
 * role === player"). Neither is authorization — the database is — but they have
 * to agree, or a rail item bounces you off the page it points at.
 */
export function isProgramStaff(
  workspace: Pick<Workspace, "kind" | "role">,
): boolean {
  return workspace.kind === "team" && workspace.role !== "player";
}

/**
 * May this viewer change the active workspace's Visualizations-tab
 * depth/contact bands (Phase 2B)? Personal workspaces have exactly one
 * member — their sole owner — always able to edit; a team workspace follows
 * `isProgramStaff` (owner/coach/staff may write, a player may only read).
 *
 * `kind`/`role` are nullable so a caller can pass them straight through a
 * lost-session fallback WITHOUT choosing a permissive default itself: unlike
 * `workspaceRole`'s existing `?? "player"` fallback (deliberately the
 * least-privileged real role), `kind` has no such value to fall back to
 * here, and a `null`/`undefined`/unrecognised `kind` reads as "cannot edit"
 * — the restrictive direction, matching `workspaceRole`'s own fallback
 * rather than defaulting an authorization input permissively. A save this
 * wrongly allowed in the UI would still be refused by `viz_band_settings`'s
 * own RLS, but showing an enabled editor whose Save always fails is its own
 * bug — never show it in the first place.
 */
export function canEditBandsFor(
  kind: WorkspaceKind | null | undefined,
  role: ProgramRole | null | undefined,
): boolean {
  if (kind === "personal") return true;
  if (kind === "team") return isProgramStaff({ kind, role: role ?? "player" });
  return false;
}

/** The Schedule actions exposed to a viewer in the active workspace. */
export interface ScheduleCapabilities {
  canView: boolean;
  canCreate: boolean;
  canEdit: boolean;
  canScore: boolean;
  canDelete: boolean;
}

type ScheduleWorkspace = Pick<Workspace, "kind" | "role" | "eventsPolicy">;

/** May this viewer open and browse the team Schedule? */
export function canViewTeamSchedule(workspace: ScheduleWorkspace): boolean {
  return workspace.kind === "team";
}

/**
 * May this viewer create, edit, or score team Schedule events and lines?
 *
 * Upload entitlement is intentionally absent from this answer. A player may
 * be allowed to submit an unscheduled match, but attaching data to a scheduled
 * line is a staff-only write enforced independently by the database.
 */
export function canManageTeamSchedule(workspace: ScheduleWorkspace): boolean {
  // One spelling of the rule, so the Schedule's presentation gate and
  // `requireScheduleManager()`'s server-action gate cannot drift apart. The
  // ladder is `can_manage_program_schedule` in SQL, rung for rung.
  if (!isProgramStaff(workspace)) return false;
  switch (workspace.eventsPolicy) {
    case "owner":
      return workspace.role === "owner";
    case "owner_coaches":
      return workspace.role === "owner" || workspace.role === "coach";
    case "staff":
      return true;
  }
}

/** May this viewer delete an otherwise-safe, empty team Schedule event? */
export function canDeleteTeamScheduleEvent(
  workspace: ScheduleWorkspace,
): boolean {
  // The events policy first, then deleting's own extra rung — as
  // `delete_schedule_event` checks it.
  return (
    canManageTeamSchedule(workspace) &&
    (workspace.role === "owner" || workspace.role === "coach")
  );
}

/**
 * Resolve the shared Schedule presentation/action policy in one place.
 * Database authorization remains authoritative for every write.
 */
export function scheduleCapabilitiesFor(
  workspace: ScheduleWorkspace,
): ScheduleCapabilities {
  const canManage = canManageTeamSchedule(workspace);

  return {
    canView: canViewTeamSchedule(workspace),
    canCreate: canManage,
    canEdit: canManage,
    canScore: canManage,
    canDelete: canDeleteTeamScheduleEvent(workspace),
  };
}

/**
 * May this viewer open the program's upload wizard?
 *
 * Staff always. A player needs two answers pointing the same way: the
 * program's `players_can_upload`, which the settings form has offered as
 * "anyone" vs "coaches" since it shipped while nothing read the answer, and
 * their own `program_members.upload_enabled`, which the roster row's "Can send
 * video" switch writes. Policy for players in general, then this player.
 *
 * Staff are answered by the early return and never reach the second half, so
 * `upload_enabled` narrows a player and nobody else. That is deliberate: a
 * coach's own row carries whatever an invitation happened to leave there, and
 * letting it decide would lock a program's staff out of its budget by
 * accident. It also means the roster's switch is only worth offering on a
 * player's row.
 *
 * The single spelling of the rule, for the same reason `isProgramStaff` is:
 * `team/upload/page.tsx` enforces it and `landingPath()` predicts it, and a
 * workspace switch that lands on a page which then bounces is the exact bug
 * that map exists to prevent. Neither is authorization — the database is (see
 * `matches_block_client_regraft`, which requires membership to file a match
 * under a program) — but they have to agree with each other.
 *
 * This admits someone to the page; it does not say what they may file there.
 * Attaching a match to a SCHEDULED LINE is a stricter rule that the same
 * trigger enforces on `event_entry_id` and only staff pass, so the page keeps
 * `isProgramStaff` for that half. Widening this predicate to cover it would
 * hand a player a queue of lines the database will refuse.
 */
export function canUploadForProgram(
  workspace: Pick<
    Workspace,
    "kind" | "role" | "uploadPolicy" | "memberUploadEnabled"
  >,
): boolean {
  if (workspace.kind !== "team") return false;
  switch (workspace.uploadPolicy) {
    case "owner":
      return workspace.role === "owner";
    case "owner_coaches":
      return workspace.role === "owner" || workspace.role === "coach";
    case "staff":
      return isProgramStaff(workspace);
    case "everyone":
      // Staff always; a player only with their own row's grant as well —
      // see `memberUploadEnabled` for why the grant narrows nobody else.
      return isProgramStaff(workspace) || workspace.memberUploadEnabled;
  }
}

/**
 * Which workspace's allowance a match bills against.
 *
 * The match's own `program_id`, never the cookie's active workspace: somebody
 * can switch workspaces between starting an upload and finishing it, and the
 * budget that pays for a match is the one the match belongs to. NULL means a
 * personal upload, whose ledger is keyed by user id — see
 * `personalWorkspace()`.
 *
 * One spelling because two server seams resolve it — `/api/splitstep/upload-url`
 * before the bytes move and `/api/splitstep/jobs` at the spend — and a
 * permission asked about one workspace but charged to another would be a check
 * that looks enforced and is not.
 */
export function billingWorkspaceFor(
  available: Workspace[],
  programId: string | null,
): Workspace | undefined {
  return programId
    ? available.find((workspace) => workspace.id === programId)
    : available.find((workspace) => workspace.kind === "personal");
}

/**
 * What both video seams say when a match names a program the viewer is not in.
 *
 * `billingWorkspaceFor()` returning `undefined` MEANS this sentence, so the
 * two live together: `/api/splitstep/jobs` and `/api/splitstep/upload-url`
 * both refuse on that `undefined`, and a second copy of the wording is a
 * second copy to edit.
 */
export const NO_BILLING_WORKSPACE_REFUSAL =
  "You do not have access to the workspace this match belongs to.";

/**
 * Could the caller's workspaces be resolved at all?
 *
 * Every resolved context carries the viewer's personal workspace, so a list
 * without one is not an answer about membership: `getWorkspaceContext()`
 * returned null (a transient auth or read failure). `billingWorkspaceFor()`
 * returns `undefined` then too, and reporting that as
 * `NO_BILLING_WORKSPACE_REFUSAL` told people they had no access to their own
 * personal workspace. Both video seams ask this first and answer 503 with
 * `WORKSPACE_UNRESOLVED_REFUSAL`, which asserts nothing about membership.
 */
export function workspacesUnresolved(available: Workspace[]): boolean {
  return !available.some((workspace) => workspace.kind === "personal");
}

export const WORKSPACE_UNRESOLVED_REFUSAL =
  "We couldn't confirm your workspace just now. Try again in a moment.";

/**
 * The one wording for "this program is still being confirmed, so nobody here
 * may spend its video budget yet". A function rather than a constant only
 * because it names the program.
 *
 * Two seams say it: `reserveQuota()` at the spend, where the answer is
 * authoritative, and `/api/splitstep/upload-url` before the browser is handed a
 * write credential. Kept as one spelling because a rule explained one way
 * before an upload and another way after it reads as two rules — the same
 * reason `explainVideoRefusal()` returns a sentence rather than a boolean.
 */
export function pendingReviewRefusal(
  workspace: Pick<Workspace, "name">,
): string {
  return (
    `${workspace.name} is still being confirmed. Video analysis opens as ` +
    `soon as it is. SwingVision imports, your roster and staff invites work ` +
    `now.`
  );
}

/**
 * Why this viewer may not spend that workspace's video allowance, in a
 * sentence — or null when they may.
 *
 * Two gates, in the order `reserveQuota()` asks them: the claim state
 * (`canSubmitVideo` — may ANYONE here spend the budget yet), then the two
 * upload switches (`canUploadForProgram()` — may this person). One call and one
 * sentence covers both, so a seam that asks cannot close one door and leave the
 * other standing open.
 *
 * `canUploadForProgram()` answers who may OPEN the team upload page.
 * This answers the same question one layer down, where the minutes are
 * actually committed, and it exists as a separate function for exactly one
 * reason: **`canUploadForProgram()` returns false for a personal workspace.**
 * That is right for a page that only exists inside a program, and calling it
 * bare at the spend point would refuse every individual upload in the product.
 * So `kind` is answered first here, and a personal upload never reaches the
 * flags at all.
 *
 * Staff are unaffected by both flags, because `canUploadForProgram()` answers
 * them from `isProgramStaff` before it reads either one. There is no
 * arrangement of switches that locks a program's own coaches out of its budget.
 *
 * It returns the SENTENCE rather than a boolean because both seams that ask
 * need to say something to the person: a refusal worded one way before the
 * upload and another way after it is two rules as far as the reader is
 * concerned. Copy lives here for the same reason `workspaceSubtitle()` and
 * `teamLabel()` do — the rule and the way it is explained change together or
 * they drift.
 *
 * This is the VIDEO question — may the allowance be spent. "May a match be
 * recorded here at all, and for whom" is a different one that an import asks
 * too, and it lives in `upload-eligibility.ts` (`uploadEligibility()`), which
 * reuses `canUploadForProgram()` for the role half and never reads
 * `canSubmitVideo`. The two seams stay separate on purpose. A pending program
 * blocks video only — an import spends no minutes and asks nobody — which is
 * why `uploadEligibility()` takes `recordsVideo`.
 */
export function explainVideoRefusal(workspace: Workspace): string | null {
  if (workspace.kind !== "team") return null;

  // Claim state before the switches, because it is a different question and it
  // answers for everyone: while a program sits in `pending_review` nobody there
  // may spend the budget, its own coaches included, however the two switches
  // are set. `reserveQuota()` asks it first for exactly the same reason.
  if (!workspace.canSubmitVideo) return pendingReviewRefusal(workspace);

  if (canUploadForProgram(workspace)) return null;

  // Staff turned away by a policy above their standing. Only the owner can
  // widen it, and the message says so rather than pointing at a switch they
  // cannot reach.
  if (isProgramStaff(workspace)) {
    return (
      `${workspace.name} limits video uploads to ${uploadPolicyLabel(workspace.uploadPolicy).toLowerCase()}, ` +
      `so this match can't be sent for analysis from your account. The owner ` +
      `can widen it in Team settings.`
    );
  }

  // A player, having failed one of the two flags. Which one decides who can
  // fix it, so they are not one message.
  if (workspace.uploadPolicy !== "everyone") {
    // Both switches off: name both, or a coach who opens uploads to players
    // as told finds the player still refused, now pointed at the roster row.
    if (!workspace.memberUploadEnabled) {
      return (
        `${workspace.name} limits video uploads to ${uploadPolicyLabel(workspace.uploadPolicy).toLowerCase()}, ` +
        `and "Can send video" is off on your roster row. A coach can send ` +
        `this match. To send it yourself, a coach needs to open uploads to ` +
        `players in Team settings and turn on "Can send video" for you.`
      );
    }
    return (
      `${workspace.name} limits video uploads to ${uploadPolicyLabel(workspace.uploadPolicy).toLowerCase()}, ` +
      `so this match can't be sent for analysis from your account. A coach ` +
      `can send it, or the program can open uploads to players in Team settings.`
    );
  }

  return (
    `Sending video for ${workspace.name} isn't switched on for your account. ` +
    `A coach can turn on "Can send video" on your roster row.`
  );
}

/**
 * The label under the workspace name in the switcher.
 *
 * The squad rides here rather than on the name line above it. A collegiate
 * name is long enough on its own — "University of California, Los Angeles"
 * truncates in a 232px rail before the possessive is even reached — and the
 * squad is a qualifier, not part of what the program is called. On the quiet
 * second line it costs nothing and still answers which half of the program
 * you are looking at.
 */
export function workspaceSubtitle(workspace: Workspace): string {
  if (workspace.kind !== "team") return "Personal workspace";
  const squad = teamLabel(workspace.team);
  return squad ? `${squad} team workspace` : "Team workspace";
}

/**
 * The squad a switcher row must carry on its NAME line, given the list it sits
 * in — `teamLabel` where a school name alone is a coin flip, null everywhere
 * else. Bind it once per list, then ask it per row.
 *
 * Two rows both reading "Meridian State" need the possessive; it is the only
 * thing separating them. A list of three different schools does not, and
 * appending "· Men's" to all three made every row longer to solve a problem
 * that list does not have. So the label appears exactly where it works.
 *
 * It disambiguates by SCHOOL NAME, which is the case that exists: a program
 * fields at most one men's and one women's squad. It does NOT rescue two
 * workspaces sharing a name *and* a squad — duplicate program rows for the
 * same school, which the claim flow is not proven to prevent. Those render
 * identically here, as they did when every row carried its squad
 * unconditionally, and nothing short of a second distinguishing field on
 * `Workspace` would separate them: the mark is the name's first letter and
 * the role is the same word on both. Fix that upstream by not creating the
 * duplicate, not with a longer label.
 *
 * A row that drops it has not lost the squad — the sidebar menu's dark tooltip
 * says "Men's team · Coach" either way, and the row a switcher is *sitting in*
 * says it on the subtitle line (`workspaceSubtitle`).
 *
 * It returns the label rather than a set of ids so the rule and the wording
 * stay in one place: two call sites holding a bare "is this one ambiguous"
 * answer would each have to reach for `teamLabel` again and write the same
 * ternary, which is how the two lists start disagreeing.
 */
export function squadDisambiguator(
  available: Workspace[],
): (workspace: Workspace) => string | null {
  const counts = new Map<string, number>();
  for (const workspace of available) {
    counts.set(workspace.name, (counts.get(workspace.name) ?? 0) + 1);
  }
  // No `team` guard: `teamLabel` already answers null for a workspace that
  // fields no squad, so a shared name between two such rows adds nothing.
  return (workspace) =>
    (counts.get(workspace.name) ?? 0) > 1 ? teamLabel(workspace.team) : null;
}

/**
 * Squad shown beside a team workspace's name.
 *
 * Men's and women's programs at one school are separate workspaces with
 * separate budgets, so the switcher has to tell them apart — two rows reading
 * only "Meridian State" would be a coin flip.
 */
export function teamLabel(team: Workspace["team"]): string | null {
  return squadLabel(team);
}

/**
 * The header's leading slot on the pages whose subject is the workspace itself
 * rather than a position within a flow (design 9g, and 1a–1g for personal).
 *
 * The workspace carries the weight and a quiet qualifier sits beside it, so the
 * two are returned separately rather than joined into one string: the caller
 * renders them as two spans in different type, and a workspace with nothing to
 * qualify — a program that fields a single team — must render the name alone
 * rather than an empty element and its gap.
 *
 * What the qualifier *is* differs by kind, because the ambiguity differs:
 *
 * - **team** — the squad. Two workspaces at one school are called the same
 *   thing, so this is the only thing telling them apart. `teamLabel()` yields
 *   the possessive on its own because the switcher already sits under the word
 *   "workspace"; a header naming nothing else has to say what sport it is.
 * - **personal** — the viewer's name. Every personal workspace is called
 *   "Personal", so alone it says which *kind* of workspace this is without
 *   saying whose. That is the pairing 1a–1g draw ("Personal · Marcus Reid"),
 *   and it is what makes the slot worth spending on a page whose body already
 *   greets you by name: the greeting says who is reading, this says whose data
 *   is on screen. Falls back to the email local part, since `Viewer.name`
 *   already does — an unnamed account gets *something* it recognises here
 *   rather than the bare word "Personal". That is the opposite call from the
 *   Home greeting, which drops the name entirely when it is absent: a greeting
 *   addressing "fluffybuddycj" is worse than one addressing nobody, but a
 *   scope label reading "fluffybuddycj" is still a correct scope label.
 */
export function workspaceTitle(
  workspace: Workspace,
  viewer: Viewer,
): {
  name: string;
  qualifier: string | null;
} {
  if (workspace.kind === "personal") {
    return { name: workspace.name, qualifier: viewer.name.trim() || null };
  }

  const squad = teamLabel(workspace.team);
  return {
    name: workspace.name,
    qualifier: squad ? `${squad} tennis` : null,
  };
}
