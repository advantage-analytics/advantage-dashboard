import posthog from "posthog-js";
import { isPostHogConfigured } from "@/lib/posthog-client";
import type {
  ProviderId,
  VideoRejectionReason,
} from "@/lib/services/upload/types";
import type { ClaimRoleValue } from "@/lib/services/programs/claim-roles";
import type { ConnectorApp } from "@/lib/auth/oauth-consent";
import type { AskErrorCode } from "@/lib/services/ask/events";
import type {
  OnboardingRefusalReason,
  StepViewedProps,
} from "@/app/onboarding/steps";
import type { LoginDestination } from "@/lib/auth/next-area";
import type { Workspace, WorkspaceKind } from "@/lib/workspace/types";
import type { LoginFailureReason, LoginMethod } from "@/lib/auth/login-failure";
import type { AuthErrorField, PasswordPart } from "@/lib/auth/error-messages";
import type { AuthErrorPageReason } from "@/lib/auth/auth-error-reason";
import type { SignUpRefusalReason } from "@/lib/auth/sign-up-refusal";
import type { LabelBoardViewedProperties } from "@/lib/services/labels/board-viewed";
import type { LabelJobClaimedProperties } from "@/lib/services/labels/job-claimed";
import type { LabelSessionSubmittedProperties } from "@/lib/services/labels/session-submitted";
import type { TrimSkipReason } from "@/lib/video/trim-plan";
import type {
  TrimDiscardedTrack,
  TrimFailureCause,
} from "@/lib/video/trim-diagnostics";
import type { PlaybackFailure } from "@/components/dashboard/matches/match-detail/film/playback-failure";
import type { AttachmentPlaybackProblem } from "@/components/dashboard/matches/match-detail/film/use-attachment-playback";
import type {
  AcquisitionSource,
  RosterSizeBand,
  WeeklyFilmBand,
} from "@/app/onboarding/answers";

/**
 * The typed registry of product-analytics events captured from the browser.
 *
 * One entry per event: the snake_case name PostHog stores and the properties
 * it carries. `track()` only accepts names listed here, with exactly these
 * properties, so the same event can never be sent under two spellings or
 * with a drifting shape.
 *
 * Privacy (see instrumentation-client.ts): ids, enums, counts and durations
 * only. Never a name, email, URL, file name, note text or anything read out
 * of a video — the athletes include minors, and the content stays in
 * Supabase. Events captured before this file existed (`staff_invite_sent`,
 * …) still call posthog-js directly; move one here when
 * you next touch it.
 */
export type MatchViewSource = "list" | "share_link" | "dashboard";
export type ShareMethod = "copy_link" | "native_share" | "email";

/** The transfer milestones `upload_progress` marks, once each per match. */
export const UPLOAD_PROGRESS_MILESTONES = [25, 50, 75] as const;
export type UploadProgressMilestone =
  (typeof UPLOAD_PROGRESS_MILESTONES)[number];

/**
 * What a picked video measured as, on `video_selected` and `upload_failed`.
 * Numbers read from the file's header, never its name. All null where the
 * file was never probed (a failure after the picker) or the browser would not
 * say.
 */
export interface VideoFacts {
  video_width: number | null;
  video_height: number | null;
  /** The frame rate the browser sampled. */
  video_fps: number | null;
  /** Frames over length for the whole file: what a variable-rate file hides. */
  video_average_fps: number | null;
  video_duration_sec: number | null;
}

/**
 * One step-1 answer of the upload wizard, on `upload_choice_changed`. Each
 * field's value is a closed enum: nothing typed, picked by name or read from
 * a file can reach it. `source` is `"none"` when the selection is cleared.
 */
export type UploadChoice =
  | { field: "workspace"; value: "personal" | "team" }
  | { field: "for"; value: "self" | "roster" | "scouting" }
  | { field: "source"; value: ProviderId | "none" }
  | { field: "format"; value: "singles" | "doubles" };

/**
 * Why the upload wizard's Continue could not advance when it was pressed, on
 * `upload_continue_blocked`. A closed set of slugs: never a field's value, a
 * player or a file name. `continueBlockedReason()` (`wizard-view.ts`) is the
 * one place that picks it.
 */
export type ContinueBlockedReason =
  | "no_source"
  | "no_player"
  | "doubles"
  | "no_file"
  | "checking_file"
  | "window_too_short"
  | "camera_unanswered"
  | "camera_position_unanswered"
  | "saving"
  | "score_check"
  | "duplicate_match"
  | "roster_loading"
  | "eligibility"
  | "import_identity"
  | "unknown";

export interface AnalyticsEvents {
  // Match engagement
  match_viewed: {
    match_id: string;
    tab: string;
    source: MatchViewSource | null;
  };
  // The match detail's "Match not found" screen, once per render of it: a
  // missing match, or one the viewer cannot read, which `match_viewed` never
  // sees. `match_id` only when the address held a UUID, so nothing typed into
  // it is sent. Never whose match it was: the browser does not know.
  match_not_found: { match_id: string | null };
  // A match the viewer deleted, once the delete route answered ok, so it can be
  // tied to a later `match_not_found` for the same id. `source` is where the
  // dialog was opened: "match_detail" on that match's own page, "list" on any
  // other (the matches list, or the schedule drawer while it is built). No
  // label, score or name: the id alone, and only when it is a UUID.
  match_deleted: {
    match_id: string | null;
    source: "match_detail" | "list";
  };
  stat_clicked: { match_id: string; stat_name: string; section: string };
  key_moment_clicked: {
    match_id: string;
    moment_type: string;
    timestamp_sec: number | null;
  };
  video_played: { match_id: string; position_sec: number };
  match_shared: { match_id: string; method: ShareMethod };
  filter_changed: { view: string; filter_name: string; value: string };
  // One per roster player page and tab shown: the team's other way into a
  // match's numbers, which `match_viewed` never sees.
  player_profile_viewed: {
    player_id: string;
    tab: string;
    /** The viewer is looking at their own page, not a coach at a player's. */
    is_self: boolean;
  };

  // Upload flow (/dashboard/matches/new)
  upload_started: { provider: string | null };
  // Step 1's Format field, sent on a change only. Doubles is refused there,
  // so the doubles count is how many people tried to upload one.
  upload_format_selected: {
    format: "singles" | "doubles";
    provider: string | null;
  };
  // A step-1 field answered differently: which field, and the enum it now
  // holds. The workspace's kind, never its id or name; the For field's kind
  // of subject, never the player; the source's provider id; the format. A
  // visitor who idles on step 1 and leaves still says what they tried.
  upload_choice_changed: UploadChoice & { provider: string | null };
  // One per step a visitor lands on, and one more when they change the source
  // on step 1. The last one before the visit ends is where they left from.
  upload_step_viewed: {
    step: string;
    /** 1-based position in this provider's step order. */
    step_number: number;
    step_count: number;
    provider: string | null;
    /** A video or export is attached. A boolean only: never its name. */
    file_attached: boolean;
    time_since_upload_started_sec: number | null;
  };
  // Continue was pressed while it was asleep. A disabled button fires no
  // click, so autocapture never saw these presses: a visitor who pressed it
  // ten times and left looked like one who never tried.
  upload_continue_blocked: {
    step: string;
    reason: ContinueBlockedReason;
    provider: string | null;
  };
  video_selected: {
    file_size_mb: number;
    duration_sec: number | null;
    mime_type: string;
  } & VideoFacts;
  upload_failed: {
    step: string;
    /**
     * Why the picker refused the video, as a stable slug to break down by —
     * `error_message` is the sentence and moves with every copy edit (for an
     * unreadable file, the probe's own error instead of the fixed one). Null
     * for a failure after the picker (transfer, submit, save), where `step`
     * already says what failed.
     */
    failure_reason: VideoRejectionReason | null;
    error_message: string;
    file_size_mb: number | null;
    /**
     * How far the transfer got (0–100, whole percent) and seconds since it
     * started, so a cancel after 31 minutes at 90% reads apart from one at
     * 2%. Null where no transfer had started (a refusal at the picker).
     */
    percent_uploaded: number | null;
    upload_elapsed_sec: number | null;
  } & VideoFacts;
  // A transfer crossed 25, 50 or 75% — once each per match. Between
  // `match_created` and `upload_completed` nothing else is sent, so a stalled
  // upload could not be told from a slow one still moving.
  upload_progress: {
    milestone: UploadProgressMilestone;
    percent_uploaded: number;
    bytes_uploaded_mb: number;
    file_size_mb: number;
    elapsed_sec: number;
  };
  upload_completed: { file_size_mb: number; upload_duration_sec: number };
  // The browser could not cut/convert the picked video, so the ORIGINAL is
  // being uploaded whole — the one record of why, which otherwise reached only
  // the uploader's console (see trim-telemetry.ts). A whole-clip window is the
  // normal no-cut case and is never sent.
  video_cut_skipped: {
    /** Which upload path: the match wizard, or adding/replacing on a match. */
    surface: "wizard" | "attachment";
    reason: Exclude<TrimSkipReason, "whole-clip">;
    /**
     * What went wrong when something failed or threw, as a slug; null for a
     * skip that was simply decided.
     */
    failure_cause: TrimFailureCause | null;
    /** The thrown error's name ("Error", "TypeError"); null when none threw. */
    error_name: string | null;
    /**
     * The error's message reduced to lowercase words, the file's name and
     * every digit removed (`errorSignature`); null when there was none.
     */
    error_signature: string | null;
    match_id: string | null;
    job_id: string | null;
    file_size_mb: number;
    /** Tracks Mediabunny would have dropped; empty when that wasn't why. */
    discarded_tracks: TrimDiscardedTrack[];
    /** `type:codec:reason` (the codec, else the container's id for it) per discarded track, for a flat breakdown. */
    discarded_summary: string | null;
  };
  /**
   * The re-encode failed part-way and the trimmed window was cut by copying
   * instead (`prepareVideoForUpload`): the trim was kept, but the browser's
   * converter gave up. Separate from `video_cut_skipped`, which is a whole
   * file going up uncut.
   */
  video_cut_fell_back: {
    surface: "wizard" | "attachment";
    /** Why the re-encode failed, as a slug. */
    failure_cause: TrimFailureCause;
    match_id: string | null;
    job_id: string | null;
    file_size_mb: number;
  };
  match_created: {
    match_id: string | null;
    time_since_upload_started_sec: number | null;
  };

  // Growth funnels. `program_claim_completed`, `invite_accepted` and
  // `analysis_ready` end in a server redirect or a webhook, so they are
  // captured on the server: see analytics-server.ts.
  program_claim_started: { program_id: string };
  // The coach path's last screen, the program intake at `/claim/team/about`,
  // reached after a directory claim (`/claim/ready`) or a new custom team.
  // Same event name as the player's finish so one insight counts both; the
  // player's is still captured directly in `onboarding-flow.tsx` and carries
  // no `path`. Bands and the source are enums; Skip sends them null.
  // `path: "guardian"` is the junior branch's finish (`/onboarding` step 4):
  // the persona only — never the player's name, class year or the consent.
  onboarding_completed:
    | {
        path: "claim";
        persona: "coach";
        skipped: boolean;
        roster_size_band: RosterSizeBand | null;
        weekly_film_band: WeeklyFilmBand | null;
        acquisition_source: AcquisitionSource | null;
      }
    | { path: "guardian"; persona: "junior" };
  // The player's first run (`/onboarding`). One `onboarding_step_viewed` per
  // page turn, forward or back, and step 1 on mount: the last one before a
  // visit ends is where the person stopped. `step` is the `Step` id from
  // `src/app/onboarding/steps.ts` (4 is the guardian step), `step_number` and
  // `step_count` its position on the persona's path (`stepViewedProps`).
  onboarding_step_viewed: StepViewedProps;
  // A finishing action that answered with an error line instead of
  // redirecting. Never the error text or any answer; the age gate's refusal
  // is not sent at all (`isAgeRefusal`), since it would mark a minor.
  onboarding_submit_failed: Pick<StepViewedProps, "step" | "persona">;
  // A Continue that refused a press before any action ran: a sleeping button
  // (which fires no click, so autocapture never saw it) or step 1's date
  // check. The step, the persona and the check's slug (`stepRefusalReason`,
  // `steps.ts`); never a value typed or picked, and never the age gate.
  onboarding_step_refused: Pick<StepViewedProps, "step" | "persona"> & {
    reason: OnboardingRefusalReason;
  };
  // "Request an invite" to a directory program, sent only once the request is
  // on file. `claimed` is a program with an owner or a claim in progress (the
  // request reaches them), `unclaimed` one with nobody yet (it waits for the
  // first claim). The role is the form's allowlisted answer; never the name,
  // address or note.
  program_join_requested: {
    program_status: "claimed" | "unclaimed";
    role: ClaimRoleValue | null;
  };

  // Sign-in (`/login`). `next_area` / `has_next` say where the sign-in was
  // headed, as a coarse area only (`next-area.ts`): the captured URL has its
  // query stripped, so without them a lost `?next=` cannot be told from a
  // bare visit. Never the path, its query, or anything typed. The Google
  // `login_completed` is captured on the server: see analytics-server.ts.
  login_completed: { method: "password" } & LoginDestination;
  login_failed: {
    method: LoginMethod;
    reason: LoginFailureReason;
  } & LoginDestination;

  // The connector sign-in (claude.ai, ChatGPT, … → /oauth/consent). Which app
  // is asking is read from its allowlisted callback (`connectorApp`), never
  // the self-registered client name, the authorization id or a token.
  oauth_consent_viewed: { connector: ConnectorApp | null };
  oauth_consent_decided: {
    decision: "approve" | "deny";
    connector: ConnectorApp | null;
  };

  // The labeller's board (`/label`), once per page load: how many jobs it
  // offered and how many the viewer could claim. Counts and flags only.
  label_board_viewed: LabelBoardViewedProperties;
  // Each press of Claim on that board, landed or refused: the job id, `ok`
  // and a fixed code (`job-claimed.ts`). Never the refusal's sentence.
  label_job_claimed: LabelJobClaimedProperties;
  // Each labeller's Publish (a practice copy's Submit) on `/label/[sessionId]`,
  // once it answers: the session id, `ok`, a fixed `code` and the finer
  // `reason` naming which refusal (`session-submitted.ts`). Never the
  // refusal's sentence or any label.
  label_session_submitted: LabelSessionSubmittedProperties;
  // The labelling console's film never became playable, or failed
  // (`use-label-video-problem-report.ts`): at most once per source per
  // mount. Never the URL, its signature or an id beyond the collapsed route.
  label_video_problem: {
    /** `slow`: no `canplay` within `LABEL_VIDEO_SLOW_MS` of the source. */
    reason: "error" | "slow";
    /** `MediaError.code` (1–4) for `error`; null for `slow`. */
    error_code: number | null;
    /** Milliseconds from the source being set to this event, rounded. */
    waited_ms: number;
    /** Whether the film had become playable before this event. */
    ready: boolean;
    /** The page was in a background tab, where Chrome defers media loads. */
    hidden: boolean;
    /** The path with every id and token collapsed (`mobileGateRoute`). */
    route: string;
  };
  // A click on the console film's frame (`label-video.tsx`), which plays or
  // pauses it. That layer is a plain `div`, which autocapture never records,
  // so this is its only trace; the Play overlay over a paused frame is a
  // button and autocaptures as `label_video_play_overlay`.
  label_video_frame_clicked: {
    /** What the click asked for: the element was paused, or playing. */
    action: "play" | "pause";
    /** Whether the film had become playable before the click. */
    ready: boolean;
  };

  // Ask (`/dashboard/ask`, `/dashboard/team/ask`). The server's `ask_run`
  // only sees a question that reached the run; these also catch one refused
  // before it or abandoned in flight. Never the question text or its tags.
  ask_submitted: { scope: "personal" | "team" };
  ask_ended: {
    scope: "personal" | "team";
    /**
     * `interrupted`: a response arrived and stopped short. `network_error`:
     * none arrived (offline, DNS, a blocked request). `error`: the stream's
     * own `error` event, or the flight itself threw.
     */
    status:
      | "done"
      | "error"
      | "refused"
      | "interrupted"
      | "network_error"
      | "aborted";
    /** The route's refusal slug; `other` for any slug not listed; null when not refused. */
    refusal_code: AskRefusalCode | null;
    http_status: number | null;
    /**
     * The stream's `error` event code (`cannot_answer`, `llm_unavailable`, …);
     * `other` for any code not listed; null for every other status, and for an
     * `error` whose flight threw before any event said why.
     */
    error_code: AskStreamErrorCode | null;
  };

  // Sign-in and sign-up attempts that go nowhere. `login_started` is sent
  // when the Google button is tapped, or a password submit passes the form's
  // email check, before any await, so an attempt that never gets an answer
  // (its `login_failed`, or nothing at all) is told from one never made. A
  // password submit the form refuses is a `login_failed` with reason
  // `invalid_email` and no `login_started`. `sign_up_refused` is one per
  // refused /sign-up submit: the field that owns the message and the rule's
  // slug (`sign-up-refusal.ts`), never anything typed.
  login_started: { method: LoginMethod };
  sign_up_refused: {
    field: AuthErrorField;
    reason: SignUpRefusalReason;
    /**
     * `password_rule` only: the parts of the rule missed (`passwordMissing`),
     * never the password, its length or a character of it.
     */
    password_missing?: PasswordPart[];
  };

  // The "Built for the bigger screen" gate (`MobileGate`), once per mount
  // when it actually covers the screen: a phone at any width, or a window
  // under 768px. Never while it sits CSS-hidden at desktop widths. A share
  // link's reader is anonymous, so this is often the only event of the visit.
  mobile_gate_shown: {
    surface: MobileGateSurface;
    /** The path with every id and token collapsed (`mobileGateRoute`). */
    route: string;
    /** A phone at any width (`usePhoneDevice`), not a narrow desktop window. */
    is_phone: boolean;
  };

  // The `/error` page, once per sentence shown: a spent or expired email
  // link, a link missing its token, a failed Google or connector sign-in.
  // The sentence travels in the address and is free text, so only its slug
  // is sent (`auth-error-reason.ts`), never the text itself.
  auth_error_shown: { reason: AuthErrorPageReason };

  // The Video tab's player gave up and drew a panel in place of the film
  // (`use-playback-failed-report.ts`), once per panel shown: the format or reload panel of
  // a URL nothing renews, or the renewal hook's terminal problem. Never the
  // URL, its signature or anything about the match: the slug the player
  // already computed, the element's `MediaError` code, and where it happened.
  film_playback_failed: {
    /** `PlaybackFailure` (`format`/`link`) or the hook's problem reason. */
    failure: FilmPlaybackFailure;
    /** `MediaError.code` (1–4) of the element's last error; null when none. */
    error_code: number | null;
    /** The URL is renewed by `useAttachmentPlayback` (the sample match). */
    renewable: boolean;
    /** A read-only room: the share page or the sample match. */
    read_only: boolean;
    /** The fullscreen room's own element, not the report player's. */
    fullscreen: boolean;
    surface: MobileGateSurface;
    /** The path with every id and token collapsed (`mobileGateRoute`). */
    route: string;
  };

  // A click that asks to move into another workspace
  // (`trackWorkspaceSwitch`), sent just before the switch action runs. The
  // action redirects to the new workspace's home, so `from_path` is the page
  // the person left, which the next `$pageview` cannot say. Kinds, never the
  // workspace's name: the super properties already carry who is switching.
  // The wizard's in-place switch is `upload_choice_changed`, not this.
  workspace_switched: {
    from_kind: WorkspaceKind;
    to_kind: WorkspaceKind;
    /** The page it was made on, ids collapsed (`mobileGateRoute`). */
    from_path: string;
    surface: WorkspaceSwitchSurface;
  };
}

/** Which control asked for a workspace switch. */
export type WorkspaceSwitchSurface =
  "sidebar" | "profile_menu" | "activity_tray" | "team_settings";

/** `workspace_switched`, from the page the browser is on now. */
export function trackWorkspaceSwitch(
  surface: WorkspaceSwitchSurface,
  from: Pick<Workspace, "kind">,
  to: Pick<Workspace, "kind">,
): void {
  track("workspace_switched", {
    from_kind: from.kind,
    to_kind: to.kind,
    from_path: mobileGateRoute(window.location.pathname),
    surface,
  });
}

/** The panel's reason: the player's own guess, or the renewal hook's. */
export type FilmPlaybackFailure =
  PlaybackFailure | AttachmentPlaybackProblem["reason"];

export type MobileGateSurface = "share" | "dashboard" | "admin" | "label";

/** Which area the gate covered, from the path it mounted on. */
export function mobileGateSurface(pathname: string): MobileGateSurface {
  if (pathname.startsWith("/m/")) return "share";
  if (pathname === "/admin" || pathname.startsWith("/admin/")) return "admin";
  if (pathname === "/label" || pathname.startsWith("/label/")) return "label";
  return "dashboard";
}

/**
 * A path safe to send: the share token becomes `[token]`, and every segment
 * that is not a plain lowercase route word (a UUID, a session id, anything
 * with a digit or a capital) becomes `[id]`. `/dashboard/matches/9f…/` →
 * `/dashboard/matches/[id]`. A `usePathname()` value carries no query.
 */
export function mobileGateRoute(pathname: string): string {
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] === "m") return "/m/[token]";
  const kept = segments.map((segment) =>
    /^[a-z]+(-[a-z]+)*$/.test(segment) && segment.length <= 40
      ? segment
      : "[id]",
  );
  return `/${kept.join("/")}`;
}

/**
 * The refusal slugs `/api/ask` answers with: its own (`AskRefusalCode` in
 * `src/app/api/ask/route.ts`) and the transport ones from
 * `src/lib/services/match-video/http.ts`. A body's `code` outside this list
 * is sent as `other`, so a free string never reaches an event.
 */
export const ASK_REFUSAL_CODES = [
  "unauthenticated",
  "not_a_member",
  "conversation_not_found",
  "no_matches",
  "ask_limit_reached",
  "invalid_request",
  "cross_origin",
  "request_too_large",
  "internal_error",
] as const;

export type AskRefusalCode = (typeof ASK_REFUSAL_CODES)[number] | "other";

/**
 * The codes an Ask stream's `error` event carries. Keyed by `AskErrorCode`,
 * so a code added there fails the build here instead of reading as `other`.
 */
const ASK_STREAM_ERROR_CODE_KEYS = {
  cannot_answer: true,
  no_data: true,
  llm_unavailable: true,
  answer_failed: true,
  needs_clarification: true,
  app_help: true,
} as const satisfies Record<AskErrorCode, true>;

export const ASK_STREAM_ERROR_CODES = Object.keys(
  ASK_STREAM_ERROR_CODE_KEYS,
) as AskErrorCode[];

export type AskStreamErrorCode = AskErrorCode | "other";

export type AnalyticsEvent = keyof AnalyticsEvents;

/** Capture one registered event. A no-op while PostHog is off. */
export function track<E extends AnalyticsEvent>(
  event: E,
  properties: AnalyticsEvents[E],
): void {
  if (!isPostHogConfigured) return;
  posthog.capture(event, properties);
}

/** Bytes → megabytes, two decimals: a size readable on a chart axis. */
export function toMb(bytes: number): number {
  return Math.round((bytes / (1024 * 1024)) * 100) / 100;
}

/**
 * Whole seconds since a `Date.now()` mark. Epoch milliseconds only: a
 * `performance.now()` mark would be measured against the wrong clock.
 */
export function secondsSince(startMs: number, nowMs = Date.now()): number {
  return Math.max(0, Math.round((nowMs - startMs) / 1000));
}

/**
 * Error text safe to send: the message only, cut short. Upload errors carry
 * Azure SAS URLs (signed credentials) and Supabase detail, so anything that
 * looks like a URL is dropped before it leaves the browser. A signature can
 * also turn up without its URL — a query string quoted on its own — so the
 * credential parameters of an Azure SAS (`sig`) and an R2 presigned URL
 * (`X-Amz-Signature`, `X-Amz-Credential`) are dropped wherever they appear.
 */
export function safeErrorMessage(error: unknown): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === "string"
        ? error
        : "unknown";
  return raw
    .replace(/https?:\/\/\S+/g, "[url]")
    .replace(
      /\b(sig|X-Amz-Signature|X-Amz-Credential)=[^&\s]+/gi,
      "$1=[redacted]",
    )
    .slice(0, 200);
}

// -- Navigation ------------------------------------------------------------

let lastDashboardPath: string | null = null;
let previousDashboardPath: string | null = null;

/**
 * Remember each dashboard path visited. Called by `DashboardShell` on every
 * path change. Two are kept because the order is not fixed: a route with a
 * `loading.tsx` commits the new path (and the shell notes it) before the page
 * mounts, while one without lets the page's effect run first.
 */
export function noteDashboardPath(pathname: string): void {
  if (pathname === lastDashboardPath) return;
  previousDashboardPath = lastDashboardPath;
  lastDashboardPath = pathname;
}

/**
 * Where the page at `currentPath` was opened from: the matches list, any
 * other dashboard page, or null for a direct load (a bookmark, a pasted
 * link, a refresh). The share page answers `share_link` itself.
 */
export function matchViewSource(currentPath: string): MatchViewSource | null {
  const origin =
    lastDashboardPath === currentPath
      ? previousDashboardPath
      : lastDashboardPath;
  if (origin == null) return null;
  return /^\/dashboard\/(team\/)?matches\/?$/.test(origin)
    ? "list"
    : "dashboard";
}

// -- Attribution -----------------------------------------------------------

const UTM_KEYS = ["utm_source", "utm_medium", "utm_campaign"] as const;
const UTM_STORAGE_KEY = "adv_first_utm";

/** The UTM parameters on the current URL, each cut to 100 characters. */
function utmsFromLocation(): Record<string, string> {
  const params = new URLSearchParams(window.location.search);
  const found: Record<string, string> = {};
  for (const key of UTM_KEYS) {
    const value = params.get(key);
    if (value) found[key] = value.slice(0, 100);
  }
  return found;
}

/**
 * Keep the first landing's UTM parameters for this browser session, so a
 * visitor who lands on `/?utm_source=…` and signs up three pages later is
 * still attributed. Called once from instrumentation-client.ts.
 */
export function rememberLandingUtms(): void {
  if (typeof window === "undefined") return;
  try {
    if (sessionStorage.getItem(UTM_STORAGE_KEY)) return;
    const found = utmsFromLocation();
    if (Object.keys(found).length > 0) {
      sessionStorage.setItem(UTM_STORAGE_KEY, JSON.stringify(found));
    }
  } catch {
    // Storage blocked (private mode): attribution is best-effort.
  }
}

/**
 * On sign-up: write the UTM parameters to the person with `$set_once`, so the
 * first campaign that brought them is never overwritten by a later visit.
 * With the new account's id the browser is identified on the spot — the
 * confirmation link may be opened on another device, and an anonymous
 * person's properties would then never meet the account.
 */
export function setSignupAttribution(userId: string | null): void {
  if (!isPostHogConfigured || typeof window === "undefined") return;
  let utms: Record<string, string> = {};
  try {
    utms = utmsFromLocation();
    if (Object.keys(utms).length === 0) {
      utms = JSON.parse(sessionStorage.getItem(UTM_STORAGE_KEY) ?? "{}");
    }
  } catch {
    // Best-effort, as above.
  }
  if (Object.keys(utms).length === 0) return;
  if (userId && posthog.get_distinct_id() !== userId) {
    posthog.identify(userId, undefined, utms);
  } else {
    posthog.setPersonProperties(undefined, utms);
  }
}
