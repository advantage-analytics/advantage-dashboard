/**
 * Pilot processing caps.
 *
 * The pilot allows 75 processing-hours/month per collegiate program and 2 per
 * individual. Those numbers were written down long before anything enforced
 * them; this is the enforcement.
 *
 * Every call goes through a database function rather than a read-then-write
 * here, because the check and the insert must be atomic — two submissions
 * racing would both see the same "used" total, both pass, and the cap would be
 * exceeded by exactly the amount that matters. See
 * 20260807070337_splitstep_processing_quota_functions.sql.
 *
 * ── On `program` ─────────────────────────────────────────────────────────────
 * The membership model this section once said was missing exists now
 * (`program_members`), and `accountTypeFor()` reads it via the workspace. Two
 * different questions hang off it, split across two functions below: which
 * LEDGER a submission files under (`accountTypeFor` — every team workspace is
 * `'program'`, keyed by program id) and which FIGURE caps it (`allowanceFor`
 * in `./allowance` — the beta's tiers until January 1, 2027, the plan after).
 * Collapsing them into one answer is exactly how a custom org would either
 * vanish from Settings › Usage or mint a 75-hour allowance, depending on
 * which half won.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { PAST_DUE_SENTENCE } from "@/lib/billing/checkout-view";
import {
  creditKindForPlan,
  FREE_MATCH_HOURS,
  type CreditKind,
} from "@/lib/billing/plans";
import {
  formatHoursLong,
  secondsLeft,
  UNLIMITED_CAP_SECONDS,
} from "@/lib/data/usage-format";
import {
  explainVideoRefusal,
  pendingReviewRefusal,
  type Workspace,
} from "@/lib/workspace/types";
import { withMonthFallback } from "@/lib/supabase/missing-function";
import {
  allowanceFor,
  allowanceResetsOn,
  type AllowanceKind,
  type AllowanceScope,
  type AllowanceWorkspace,
  type VideoAllowance,
} from "./allowance";
import { freeHoursReturnOn, type AccountType } from "./config";

export { quotaTierFor } from "./allowance";

/**
 * Which allowance a submission draws against.
 *
 * Takes the workspace, because the workspace already knows. It used to take
 * nothing and return `'individual'` unconditionally, which was correct only
 * while no team workspace could exist — the moment one could, a coach in a
 * program would have billed their personal 2-hour cap instead of the program's
 * 75, silently and with no error anywhere.
 *
 * `Workspace.id` IS `processing_usage.account_id`: a personal workspace is
 * keyed by user id, which is what that ledger has always used, and a team one
 * by program id.
 */
export function accountTypeFor(
  workspace: Pick<Workspace, "kind">,
): AccountType {
  return workspace.kind === "team" ? "program" : "individual";
}

/**
 * The cap for a workspace's current window, in seconds. The one spelling of
 * `allowanceFor(…).capSeconds`, because the surfaces that show a cap (the
 * wizard meter, Settings › Usage, Team home, the header pill) and the one
 * that enforces it (`reserveQuota`) must all name the same number.
 *
 * Until January 1, 2027 that is the beta's monthly figure: a pilot
 * individual's PERSONAL workspace draws the pilot figure
 * (`Workspace.individualPilot`), a college or a team on the pilot the program
 * figure, everyone else the individual one. From then it is the plan's — see
 * `allowanceFor()` in `./allowance`, which also says over which window.
 *
 * On both sides an admin-set allowance (`Workspace.videoHoursOverride`)
 * replaces every personal figure, and an admin's PERSONAL workspace
 * (`Workspace.unlimitedVideo`) has no cap at all: `UNLIMITED_CAP_SECONDS`,
 * which the reserve RPCs never reach, so plan hours cover every upload and
 * credits are never spent. A team the admin uploads into keeps its own cap —
 * that budget is the program's, not theirs.
 */
export function monthlyCapSecondsFor(
  workspace: AllowanceWorkspace,
  now: Date = new Date(),
): number {
  return allowanceFor(workspace, now).capSeconds;
}

/** The filters `scopeToAllowance()` needs of a PostgREST query. */
interface WindowFilterable {
  eq(column: string, value: string): WindowFilterable;
  gte(column: string, value: string): WindowFilterable;
  lt(column: string, value: string): WindowFilterable;
}

/**
 * Narrow a `processing_usage` read to the rows an allowance counts: the
 * calendar `billing_month` before January 1, 2027, the rows created inside
 * the window after — the same two sums the month-keyed and window-keyed
 * reserve RPCs make. Every ledger read that feeds a meter goes through here.
 *
 * The query keeps its own type: PostgREST's filters return the builder they
 * were called on, and asking TypeScript to prove that generically sends it
 * through the builder's whole recursive type.
 */
export function scopeToAllowance<Q>(query: Q, allowance: AllowanceScope): Q {
  const filterable = query as unknown as WindowFilterable;
  return (allowance.windowed
    ? filterable
        .gte("created_at", allowance.windowStart.toISOString())
        .lt("created_at", allowance.windowEnd.toISOString())
    : filterable.eq("billing_month", allowance.billingMonth)) as unknown as Q;
}

/** The window arguments every window-keyed RPC takes. */
export function windowArgs(
  allowance: Pick<VideoAllowance, "windowStart" | "windowEnd">,
): { p_window_start: string; p_window_end: string } {
  return {
    p_window_start: allowance.windowStart.toISOString(),
    p_window_end: allowance.windowEnd.toISOString(),
  };
}

/**
 * A team's used seconds for its allowance, read as a MEMBER (the RPCs carry
 * the membership check; `processing_usage` RLS shows a member only their own
 * rows). `program_usage_total` before January 1, 2027, its window sibling
 * after — and the month read again if that sibling is not on this database
 * yet, so a meter degrades to the month's figure rather than to an error.
 * `byMonth` says which of the two the figure is.
 */
export async function readProgramUsedSeconds(
  supabase: SupabaseClient,
  programId: string,
  allowance: AllowanceScope,
): Promise<{
  usedSeconds: number;
  byMonth: boolean;
  error: { message: string } | null;
}> {
  let readByMonth = false;
  const byMonth = () => {
    readByMonth = true;
    return supabase.rpc("program_usage_total", {
      p_program_id: programId,
      p_billing_month: allowance.billingMonth,
    });
  };
  const result = allowance.windowed
    ? await withMonthFallback(
        () =>
          supabase.rpc("program_usage_total_between", {
            p_program_id: programId,
            ...windowArgs(allowance),
          }),
        byMonth,
      )
    : await byMonth();
  return {
    usedSeconds: Number(result.data ?? 0),
    byMonth: readByMonth,
    error: result.error,
  };
}

export type QuotaReservation =
  | { ok: true; usedSeconds: number; capSeconds: number }
  | {
      ok: false;
      usedSeconds: number;
      capSeconds: number;
      message: string;
      /**
       * Refused because of who is asking, not because of what is left.
       *
       * Set only by the upload-permission check below. A caller that turns a
       * refusal into an HTTP status wants 403 for these and 429 for a real
       * allowance refusal — the two are not the same answer and retrying next
       * month does not help one of them.
       */
      permission?: boolean;
    };

/**
 * A reservation RPC that failed outright — neither granted nor refused.
 *
 * Distinct from a refusal (`{ ok: false }`), which is an answer: this is the
 * absence of one, so nothing was reserved and the caller must not assume
 * either way. `code` is the RPC error's SQLSTATE when there was one —
 * `23505` is `processing_usage`'s unique index on `job_id`, i.e. this job
 * already holds a reservation, which a caller answers as "already submitted"
 * rather than "try again".
 */
export class QuotaReserveError extends Error {
  readonly code: string | null;

  constructor(message: string, code: string | null = null) {
    super(message);
    this.name = "QuotaReserveError";
    this.code = code;
  }
}

/** The one construction both reserve RPCs share. */
function reserveFailure(
  error: { message: string; code?: string } | null,
): QuotaReserveError {
  return new QuotaReserveError(
    `Could not reserve processing quota: ${error?.message ?? "no row returned"}`,
    error?.code ?? null,
  );
}

/**
 * Reserve `seconds` against a user's monthly allowance.
 *
 * Reserves the trimmed length rather than waiting for the vendor's figure: an
 * allowance that is only spent after the fact cannot refuse anything. The
 * estimate is replaced by `reconcileQuota` when the job completes, and handed
 * back by `releaseQuota` if it fails.
 */
export async function reserveQuota(params: {
  supabase: SupabaseClient;
  jobId: string;
  userId: string;
  /** The workspace being billed. Decides both the ledger and the cap. */
  workspace: Workspace;
  seconds: number;
  /**
   * Whether a person checks this match (the upload's verify switch). Null or
   * absent: as the plan says (`reserve_plan_personal_quota`'s `p_verify`
   * null). Personal workspaces only; a team's plan decides for it.
   */
  verify?: boolean | null;
  now?: Date;
}): Promise<QuotaReservation> {
  const { supabase, jobId, userId, workspace, seconds, now } = params;

  // The one choke point every submission passes through, which is why the
  // check belongs here rather than in the wizard. A program still under review
  // can invite staff and build a roster but must not spend the vendor budget —
  // that spend cannot be taken back, and /claim/review promises it is paused.
  if (!workspace.canSubmitVideo) {
    return {
      ok: false,
      usedSeconds: 0,
      capSeconds: 0,
      // The words moved to `workspace/types.ts` because
      // `/api/splitstep/upload-url` says them too, before the browser is handed
      // a write credential; a second copy here is a second copy to edit. The
      // check did not move: this is the choke point, and it answers first so a
      // program under review is refused on its claim state, never on a flag.
      message: pendingReviewRefusal(workspace),
    };
  }

  // The other half of the same argument, and the reason it is HERE.
  //
  // The two upload flags — `programs.players_can_upload` and this member's
  // `program_members.upload_enabled` — were enforced in exactly one place: the
  // route guard on `/dashboard/team/upload`. But `/dashboard/matches/new`
  // renders the identical wizard with no guard at all, `useUploadMatchWizard`
  // files under the active workspace whatever the viewer's role, and the "New
  // match" button plus the global ⌘U reach that route from five surfaces. So a
  // coach who switched a player's "Can send video" off got a switch that
  // persisted, looked like it had worked, and stopped nothing.
  //
  // A guard on the second page would have closed that door and left the next
  // one open. This line is the door: nothing spends a minute of anyone's
  // allowance without passing through here, so it holds whichever page opened
  // the wizard and whichever caller is added later.
  //
  // Personal uploads are untouched — `explainVideoRefusal()` answers on `kind`
  // before it reads a flag, because `canUploadForProgram()` says false for a
  // personal workspace and a bare call here would refuse every individual in
  // the product. Staff are untouched for the same structural reason one level
  // in. See both notes in `workspace/types.ts`.
  const refusal = explainVideoRefusal(workspace);
  if (refusal) {
    return {
      ok: false,
      usedSeconds: 0,
      capSeconds: 0,
      message: refusal,
      permission: true,
    };
  }

  const accountType = accountTypeFor(workspace);
  // The cap and its window come from the one resolver, not from the ledger: a
  // custom org files under the program ledger but does not draw a program's
  // hours. See allowanceFor().
  const allowance = allowanceFor(workspace, now);
  const capSeconds = allowance.capSeconds;

  // A personal workspace spends its free hours and then the player's own
  // credits, in one transaction. Credits are personal: a team workspace —
  // collegiate or custom org — never touches them, and there is no shared
  // house-wide band in front of either (Cj, 2026-10-16).
  if (workspace.kind === "personal") {
    return reservePersonal({
      supabase,
      jobId,
      userId,
      workspace,
      allowance,
      seconds,
      verify: params.verify ?? null,
      now,
    });
  }

  // The window-keyed function from January 1, 2027: a season is one pool, so
  // the sum cannot be a calendar month's. No fallback if it is missing — a
  // reservation against the wrong window is worse than a refused upload.
  const { data, error } = await (
    allowance.windowed
      ? supabase.rpc("reserve_plan_program_quota", {
          p_job_id: jobId,
          p_account_id: workspace.id,
          p_created_by: userId,
          ...windowArgs(allowance),
          p_seconds: Math.ceil(seconds),
          p_cap_seconds: capSeconds,
        })
      : supabase.rpc("reserve_processing_quota", {
          p_job_id: jobId,
          // The workspace's own id: the user for a personal workspace, the
          // program for a team one. Two workspaces, one ledger.
          p_account_id: workspace.id,
          p_account_type: accountType,
          p_created_by: userId,
          p_billing_month: allowance.billingMonth,
          p_seconds: Math.ceil(seconds),
          p_cap_seconds: capSeconds,
        })
  ).single();

  if (error || !data) throw reserveFailure(error);

  const row = data as {
    ok: boolean;
    used_seconds: number;
    cap_seconds: number;
  };

  if (row.ok) {
    return {
      ok: true,
      usedSeconds: row.used_seconds,
      capSeconds: row.cap_seconds,
    };
  }

  const remaining = secondsLeft(row.used_seconds, row.cap_seconds);

  return {
    ok: false,
    usedSeconds: row.used_seconds,
    capSeconds: row.cap_seconds,
    message: capRefusalMessage({
      neededSeconds: seconds,
      remainingSeconds: remaining,
      capSeconds: row.cap_seconds,
      resetsOn: allowanceResetsOn(allowance),
      kind: allowance.kind,
    }),
  };
}

async function reservePersonal(params: {
  supabase: SupabaseClient;
  jobId: string;
  userId: string;
  workspace: Workspace;
  allowance: VideoAllowance;
  seconds: number;
  verify: boolean | null;
  now?: Date;
}): Promise<QuotaReservation> {
  const {
    supabase,
    jobId,
    userId,
    workspace,
    allowance,
    seconds,
    verify,
    now,
  } = params;

  // The personal workspace's id IS the user's id; the SQL keys both the free
  // ledger and the credits on it. A mismatch would spend one person's credits
  // on another's ledger, so refuse it outright rather than trust the caller.
  if (workspace.id !== userId) {
    throw new QuotaReserveError(
      "Could not reserve processing quota: personal workspace is not the uploader's",
    );
  }

  // Atomic: plan (or free) hours first, then credits soonest-expiring first,
  // under the same account+month lock reserve_processing_quota takes. The
  // window-keyed function from January 1, 2027 — see reserveQuota().
  const { data, error } = await (
    allowance.windowed
      ? supabase.rpc("reserve_plan_personal_quota", {
          p_job_id: jobId,
          p_user_id: userId,
          ...windowArgs(allowance),
          p_seconds: Math.ceil(seconds),
          p_cap_seconds: allowance.capSeconds,
          p_verify: verify,
        })
      : supabase.rpc("reserve_personal_quota", {
          p_job_id: jobId,
          p_user_id: userId,
          p_billing_month: allowance.billingMonth,
          p_seconds: Math.ceil(seconds),
          p_cap_seconds: allowance.capSeconds,
        })
  ).single();

  if (error || !data) throw reserveFailure(error);

  const row = data as {
    ok: boolean;
    used_seconds: number;
    cap_seconds: number;
    credit_seconds: number;
    credit_spent_seconds: number;
  };

  if (row.ok) {
    return {
      ok: true,
      usedSeconds: row.used_seconds,
      capSeconds: row.cap_seconds,
    };
  }

  if (
    verify === true &&
    allowance.windowed &&
    defaultCreditKind(workspace.plan) !== "verified"
  ) {
    return {
      ok: false,
      usedSeconds: row.used_seconds,
      capSeconds: row.cap_seconds,
      message: verifiedRefusalMessage(seconds),
    };
  }

  return {
    ok: false,
    usedSeconds: row.used_seconds,
    capSeconds: row.cap_seconds,
    message: personalRefusalMessage({
      neededSeconds: seconds,
      remainingSeconds:
        secondsLeft(row.used_seconds, row.cap_seconds) + row.credit_seconds,
      now,
      pastDue: allowance.pastDue === true,
    }),
  };
}

/**
 * The refusal for a match sent to be verified without the verified hours to
 * cover it: a Player or Free account switched verification on and has not
 * paid for this match. The wizard asks for the payment before Send, so this
 * is the server's answer to a stale page or a lost payment.
 */
export function verifiedRefusalMessage(neededSeconds: number): string {
  return (
    `Verifying this match needs ${formatHoursLong(neededSeconds)} of ` +
    `verified hours. Pay for this match, or turn verification off to send ` +
    `it with AI analysis.`
  );
}

/**
 * A personal player's refusal: what it needs, what is left (free hours plus
 * credits), and the next step — add hours, shorten the trim, or wait for the
 * 1st. In December there is no 1st to wait for (free hours end Dec 31), so
 * the wait drops out. Never says "allowance": the player owns these hours.
 *
 * A subscriber whose last payment failed (`pastDue`) is told that instead of
 * the next step: this month's plan hours are waiting on the card, and adding
 * hours is not the first thing to say to someone already paying for some.
 */
export function personalRefusalMessage(params: {
  neededSeconds: number;
  remainingSeconds: number;
  now?: Date;
  /** `VideoAllowance.pastDue` for the allowance refused against. */
  pastDue?: boolean;
}): string {
  const { neededSeconds, remainingSeconds, now } = params;
  const back = freeHoursReturnOn(now);
  const lead =
    remainingSeconds <= 0
      ? "You're out of video hours."
      : `This video needs ${formatHoursLong(neededSeconds)}. You have ` +
        `${formatHoursLong(remainingSeconds)} left.`;
  if (params.pastDue) return `${lead} ${PAST_DUE_SENTENCE}`;
  const next = back
    ? `Add hours on Settings › Plan to send it now, shorten the trim, or ` +
      `wait for your free hours on ${back}.`
    : `Add hours on Settings › Plan to send it now, or shorten the trim.`;
  return `${lead} ${next}`;
}

/**
 * A team workspace's allowance refusal, in one place. `reserveQuota()` says it at the spend;
 * `/api/splitstep/upload-url` says it before a credential exists, from
 * `peekQuota()`'s reading — the same words for the same answer.
 */
export function capRefusalMessage(params: {
  neededSeconds: number;
  remainingSeconds: number;
  capSeconds: number;
  /**
   * `allowanceResetsOn()` for the allowance refused against: the day its
   * window turns over, or null when nothing comes back. Omitted, the line
   * says "the start of next month", which is true of every beta allowance.
   */
  resetsOn?: string | null;
  /**
   * The allowance's kind. A `season` is one pool for the season: it is
   * named as that, and nothing resets. A team on `none` has no plan and no
   * pilot, so there is no allowance to have run out. Omitted, the monthly
   * wording.
   */
  kind?: AllowanceKind;
}): string {
  const { neededSeconds, remainingSeconds, capSeconds, resetsOn, kind } =
    params;
  if (kind === "none" && capSeconds <= 0) {
    return (
      "Your team has no plan or video hours yet. Its page in Settings › " +
      "Teams says how to set one up."
    );
  }
  if (kind === "season") {
    return (
      `This match needs ${formatMinutes(neededSeconds)} of analysis but only ` +
      `${formatMinutes(remainingSeconds)} is left of your team's hours this ` +
      `season (${formatMinutes(capSeconds)}). A shorter trim will fit sooner.`
    );
  }
  const lead =
    `This match needs ${formatMinutes(neededSeconds)} of analysis but only ` +
    `${formatMinutes(remainingSeconds)} is left in your monthly allowance ` +
    `(${formatMinutes(capSeconds)}).`;
  if (resetsOn === null) return lead;
  const when =
    resetsOn === undefined ? "at the start of next month" : `on ${resetsOn}`;
  return `${lead} It resets ${when}; a shorter trim will fit sooner.`;
}

/** The two columns of `processing_usage` a month's total is summed from. */
export interface UsageRow {
  reserved_seconds: number | null;
  actual_seconds: number | null;
}

/**
 * Seconds a set of unreleased ledger rows count for, the way
 * `reserve_processing_quota` sums them: the vendor's actual figure where one
 * has landed, the reservation otherwise. Pure — the wizard's meter sums its
 * own rows with it too.
 */
export function sumUsedSeconds(rows: readonly UsageRow[]): number {
  return rows.reduce(
    (total, row) => total + (row.actual_seconds ?? row.reserved_seconds ?? 0),
    0,
  );
}

export interface QuotaPeek {
  /** Free hours used this month. */
  usedSeconds: number;
  /** The workspace's own monthly free figure. */
  capSeconds: number;
  /** Free hours left this month, never negative. */
  freeRemainingSeconds: number;
  /**
   * Usable credits (unexpired, unspent). Always 0 for a team workspace:
   * credits are personal and spend only in the owner's personal workspace.
   */
  creditSeconds: number;
  /**
   * The part of `creditSeconds` an admin added rather than the player bought
   * (`video_credits.source = 'grant'`). Decides the word the meters use:
   * "added" when every usable lot was granted, "credits" otherwise — see
   * `extraHoursWord()`.
   */
  grantedSeconds: number;
  /** ISO instant the oldest usable credit lot expires, or null with none. */
  nextCreditExpiresAt: string | null;
  /** What the next upload can spend: free hours left plus credits. */
  remainingSeconds: number;
  /**
   * `allowanceResetsOn()` for the allowance the peek read: the day the window
   * turns over, or null when nothing comes back. Set by `peekQuota()`; absent
   * on a peek a meter built from bare figures.
   */
  resetsOn?: string | null;
  /** The kind of that allowance, set with `resetsOn` — a refusal's wording. */
  allowanceKind?: AllowanceKind;
  /** `VideoAllowance.pastDue`: the plan's hours are waiting on a payment. */
  pastDue?: boolean;
  /**
   * The free first match still open to this account: up to this long, on its
   * own (it never adds to credits). 0 or absent once used, or when the account
   * has a plan.
   */
  freeMatchSeconds?: number;
}

/**
 * `/api/splitstep/hours-left`'s answer, for the header's Beta pill: a peek cut
 * down to what the pill draws. `workspaceId` lets the pill drop an answer for
 * a workspace it has since left.
 */
export interface HoursLeft {
  workspaceId: string;
  /** Free hours left this month. */
  remainingSeconds: number;
  /** The workspace's own monthly figure — the ring's denominator. */
  capSeconds: number;
  /** Usable credits; 0 for a team workspace. */
  creditSeconds: number;
  /** The granted part of `creditSeconds` — see `QuotaPeek.grantedSeconds`. */
  grantedSeconds: number;
  /** ISO instant the oldest usable credit lot expires, or null with none. */
  nextCreditExpiresAt: string | null;
  /**
   * The day a TEAM's allowance window turns over (`allowanceResetsOn()`), or
   * null when nothing comes back. Absent from an older answer.
   */
  resetsOn?: string | null;
  /**
   * `QuotaPeek.pastDue`, always a boolean: a subscriber's plan hours are
   * waiting on a failed payment. Absent from an older answer, which says
   * nothing either way.
   */
  pastDue?: boolean;
  /** `QuotaPeek.freeMatchSeconds`: absent once used, or on a plan. */
  freeMatchSeconds?: number;
}

/**
 * The refusal an upload that needs `neededSeconds` gets from a peek, or null
 * when it fits. The same words `reserveQuota()` would say.
 */
export function peekRefusalMessage(
  peek: QuotaPeek,
  neededSeconds: number,
  workspace: Pick<Workspace, "kind">,
): string | null {
  if (neededSeconds <= peek.remainingSeconds) {
    return null;
  }
  // The free first match covers a short enough video by itself.
  if (peek.freeMatchSeconds && neededSeconds <= peek.freeMatchSeconds) {
    return null;
  }
  if (workspace.kind === "personal") {
    return personalRefusalMessage({
      neededSeconds,
      remainingSeconds: peek.remainingSeconds,
      pastDue: peek.pastDue === true,
    });
  }
  return capRefusalMessage({
    neededSeconds,
    remainingSeconds: peek.remainingSeconds,
    capSeconds: peek.capSeconds,
    resetsOn: peek.resetsOn,
    kind: peek.allowanceKind,
  });
}

export type { CreditKind };

/**
 * The kind of extra hours an upload spends when nothing chooses otherwise:
 * what `reserve_plan_personal_quota` does with `p_verify` null.
 */
export const defaultCreditKind = creditKindForPlan;

/**
 * Whether the account holds a verified match it paid for that no upload has
 * used yet (`video_credits.pack = 'match'` with no live spend). While it does,
 * the next upload is a verified match: `reserve_plan_personal_quota` spends
 * verified hours. Reads `video_credit_spends`: the service-role client
 * `peekQuota()` is given, or the player's own (both tables let an owner read
 * their rows), which is how the upload wizard's verify switch asks.
 */
export async function hasPaidMatch(
  supabase: SupabaseClient,
  userId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const { data, error } = await supabase
    .from("video_credits")
    .select("id")
    .eq("user_id", userId)
    .eq("pack", "match")
    .gt("remaining_seconds", 0)
    .gt("expires_at", now.toISOString());
  if (error) throw new Error(`Could not read a paid match: ${error.message}`);
  const ids = ((data ?? []) as { id: string }[]).map((row) => row.id);
  if (ids.length === 0) return false;
  const spent = await supabase
    .from("video_credit_spends")
    .select("credit_id")
    .in("credit_id", ids)
    .eq("released", false);
  if (spent.error) {
    throw new Error(`Could not read a paid match: ${spent.error.message}`);
  }
  const used = new Set(
    ((spent.data ?? []) as { credit_id: string }[]).map((row) => row.credit_id),
  );
  return ids.some((id) => !used.has(id));
}

/**
 * `video_credits.kind` of a paid check: one person's check of a match,
 * bought at upload "on top of plan hours". It pays for no analysis, so it is
 * never an hour of anything.
 */
export const CHECK_CREDIT_KIND = "check";

/**
 * The longest video an unspent check covers, in seconds; 0 with none. The
 * reservation uses one check per upload, and only one that covers the whole
 * video (`reserve_plan_personal_quota`). Either client: an owner reads their
 * own rows. Throws on a failed read.
 */
export async function readCheckSeconds(
  supabase: SupabaseClient,
  userId: string,
  now: Date = new Date(),
): Promise<number> {
  const { data, error } = await supabase
    .from("video_credits")
    .select("remaining_seconds")
    .eq("user_id", userId)
    .eq("kind", CHECK_CREDIT_KIND)
    .gt("remaining_seconds", 0)
    .gt("expires_at", now.toISOString());
  if (error) throw new Error(`Could not read a paid check: ${error.message}`);
  return ((data ?? []) as { remaining_seconds: number }[]).reduce(
    (longest, row) => Math.max(longest, row.remaining_seconds),
    0,
  );
}

/**
 * The longest video a VERIFIED upload can be, as the reservation decides it:
 * verified hours that cover it, or, for a Player, a paid check that covers
 * it with plan hours that cover it too. The two never add up: an upload goes
 * one way or the other.
 */
export function verifiedFitSeconds(input: {
  plan: string | null | undefined;
  verifiedSeconds: number;
  planLeftSeconds: number;
  checkSeconds: number;
}): number {
  const onPlanHours =
    input.plan === "player"
      ? Math.min(input.planLeftSeconds, input.checkSeconds)
      : 0;
  return Math.max(input.verifiedSeconds, onPlanHours);
}

/** A player's usable credit balance and when the next of it expires. */
export interface CreditBalance {
  seconds: number;
  /**
   * The part of `seconds` an admin added (`source = 'grant'`) rather than the
   * player bought. The meters say "added" for these, never "credits".
   */
  grantedSeconds: number;
  /** ISO instant the oldest usable lot expires, or null with no credits. */
  nextExpiresAt: string | null;
}

/** An empty balance — the shape a failed or team read answers with. */
export const NO_CREDITS: CreditBalance = {
  seconds: 0,
  grantedSeconds: 0,
  nextExpiresAt: null,
};

/**
 * Sum a user's usable credits: unspent and unexpired, the rows
 * `reserve_personal_quota` would draw from. Works with either client — the
 * owner can read their own rows under RLS, and the service role reads anyone's.
 */
export async function readCreditBalance(
  supabase: SupabaseClient,
  userId: string,
  now: Date = new Date(),
  /** Only this kind (`video_credits.kind`); every kind when omitted. */
  kind?: CreditKind,
): Promise<CreditBalance> {
  let query = supabase
    .from("video_credits")
    .select("remaining_seconds, expires_at, source, kind")
    .eq("user_id", userId)
    .gt("remaining_seconds", 0)
    .gt("expires_at", now.toISOString());
  if (kind) query = query.eq("kind", kind);
  const { data, error } = await query.order("expires_at", { ascending: true });

  if (error) {
    throw new Error(`Could not read video credits: ${error.message}`);
  }

  // A paid check (`kind = 'check'`) is a person's time on one match, never
  // hours: no balance counts it, whichever kinds were asked for.
  const rows = (
    (data ?? []) as {
      remaining_seconds: number;
      expires_at: string;
      source: string;
      kind?: string | null;
    }[]
  ).filter((row) => row.kind !== CHECK_CREDIT_KIND);
  return {
    seconds: rows.reduce((sum, row) => sum + row.remaining_seconds, 0),
    grantedSeconds: rows
      .filter((row) => row.source === "grant")
      .reduce((sum, row) => sum + row.remaining_seconds, 0),
    nextExpiresAt: rows[0]?.expires_at ?? null,
  };
}

/**
 * READ the ledger for a workspace's current allowance. Reserves nothing.
 *
 * For `/api/splitstep/upload-url`, which wants to refuse an upload that cannot
 * fit BEFORE the browser pushes gigabytes. Not the authority — it is a plain
 * read, so two uploads racing can both pass it; `reserveQuota()` at
 * `/api/splitstep/jobs` is atomic and still decides. Keyed exactly as that
 * reservation is (`accountTypeFor`, `workspace.id`, and the month or window
 * `allowanceFor()` names) and
 * summed the way the reserve functions sum: the vendor's actual figure where
 * one has landed, the reservation otherwise, released rows excluded. A
 * personal workspace adds the player's credits on top.
 *
 * `supabase` must be the service-role client, because `processing_usage` RLS
 * is per-creator and a program's ledger is everybody's rows. Handed in, like
 * `reserveQuota()`'s, rather than imported: `useUploadMatchWizard` (a client
 * hook) imports this module for its pure helpers, and any import of the
 * service-role factory here — dynamic included — puts it in that module graph
 * (`tests/client-bundle-boundary.spec.ts`). Throws on a failed read; the
 * caller decides what a missing answer means.
 */
export async function peekQuota(
  supabase: SupabaseClient,
  workspace: Workspace,
  now: Date = new Date(),
  /**
   * The upload's own answer to the verify switch, when it has one: the peek
   * then counts the hours THAT upload spends (`reserve_plan_personal_quota`'s
   * `p_verify`), not the plan's default kind. A Player with verified hours
   * and Verify on spends those and not the plan's AI hours; a Player Verified
   * account sending unverified spends its AI extra hours and not the plan's.
   * Left out, as the plan says. Personal workspaces under plans only.
   */
  verify?: boolean | null,
): Promise<QuotaPeek> {
  const allowance = allowanceFor(workspace, now);
  const capSeconds = allowance.capSeconds;

  const personal = workspace.kind === "personal";
  // The free first match: an unpaid personal account once plans apply, until
  // a live `free_match` row says it is used.
  const chosenKind: CreditKind | null =
    personal && allowance.windowed && typeof verify === "boolean"
      ? verify
        ? "verified"
        : "ai"
      : null;
  // The free first match is AI only: Verify on never spends it.
  const freeMatchOpen =
    personal &&
    allowance.windowed &&
    allowance.kind === "none" &&
    verify !== true;
  const [usage, credits, freeMatch, checkSeconds] = await Promise.all([
    scopeToAllowance(
      supabase
        .from("processing_usage")
        .select("reserved_seconds, actual_seconds")
        .eq("account_id", workspace.id)
        .eq("account_type", accountTypeFor(workspace))
        .eq("released", false),
      allowance,
    ),
    personal
      ? // In its own async function: an `await` written straight into this
        // list would hold every read beside it until the paid-match check
        // came back (a query is only sent once `Promise.all` reaches it).
        (async () =>
          readCreditBalance(
            supabase,
            workspace.id,
            now,
            // Before plans begin the reservation has no kinds to follow.
            chosenKind ??
              (allowance.windowed &&
              (await hasPaidMatch(supabase, workspace.id, now))
                ? "verified"
                : defaultCreditKind(workspace.plan)),
          ))()
      : Promise.resolve<CreditBalance>(NO_CREDITS),
    freeMatchOpen
      ? supabase
          .from("processing_usage")
          .select("id", { count: "exact", head: true })
          .eq("account_id", workspace.id)
          .eq("paid_basis", "free_match")
          .eq("released", false)
      : Promise.resolve(null),
    // A Player's verified upload can also go on plan hours, with a paid check.
    chosenKind === "verified" && workspace.plan === "player"
      ? readCheckSeconds(supabase, workspace.id, now)
      : Promise.resolve(0),
  ]);
  if (freeMatch?.error) {
    throw new Error(
      `Could not read the free match: ${freeMatch.error.message}`,
    );
  }
  const freeMatchSeconds =
    freeMatchOpen && (freeMatch?.count ?? 0) === 0
      ? FREE_MATCH_HOURS * 3600
      : 0;

  if (usage.error) {
    throw new Error(`Could not read processing usage: ${usage.error.message}`);
  }

  const usedSeconds = sumUsedSeconds((usage.data ?? []) as UsageRow[]);
  // Plan hours are the plan's own kind. An upload that spends the other kind
  // gets none of them, so they read as used up for this peek.
  const planHoursFit =
    chosenKind === null || chosenKind === defaultCreditKind(workspace.plan);
  // That paid check is counted as what a verified upload may be, never added
  // to verified hours.
  const creditSeconds = verifiedFitSeconds({
    plan: workspace.plan,
    verifiedSeconds: credits.seconds,
    planLeftSeconds: secondsLeft(usedSeconds, capSeconds),
    checkSeconds,
  });
  return {
    ...buildPeek(
      planHoursFit ? usedSeconds : Math.max(usedSeconds, capSeconds),
      capSeconds,
      creditSeconds,
      credits,
    ),
    resetsOn: allowanceResetsOn(allowance),
    allowanceKind: allowance.kind,
    ...(allowance.pastDue ? { pastDue: true } : {}),
    ...(freeMatchSeconds > 0 ? { freeMatchSeconds } : {}),
  };
}

/**
 * A peek from its three figures. Pure, so meters can build one too. The
 * credit detail (what was granted, when the next lot expires) is optional:
 * a caller with only a total gets a peek whose credits all read as bought.
 */
export function buildPeek(
  usedSeconds: number,
  capSeconds: number,
  creditSeconds: number,
  credits: Partial<
    Pick<CreditBalance, "grantedSeconds" | "nextExpiresAt">
  > = {},
): QuotaPeek {
  const freeRemainingSeconds = secondsLeft(usedSeconds, capSeconds);
  return {
    usedSeconds,
    capSeconds,
    freeRemainingSeconds,
    creditSeconds,
    grantedSeconds: Math.min(creditSeconds, credits.grantedSeconds ?? 0),
    nextCreditExpiresAt: credits.nextExpiresAt ?? null,
    remainingSeconds: freeRemainingSeconds + creditSeconds,
  };
}

/**
 * How an upload of `seconds` splits between free hours and credits, in the
 * order `reserve_personal_quota` spends them. `fits` is false when the two
 * together fall short. Pure — the wizard footer (B2) and paywall read it.
 */
export function splitSpend(
  peek: Pick<QuotaPeek, "freeRemainingSeconds" | "creditSeconds">,
  seconds: number,
): {
  freeSeconds: number;
  creditSeconds: number;
  shortBySeconds: number;
  fits: boolean;
} {
  const freeSeconds = Math.min(peek.freeRemainingSeconds, seconds);
  const need = seconds - freeSeconds;
  const creditSeconds = Math.min(peek.creditSeconds, need);
  const shortBySeconds = need - creditSeconds;
  return {
    freeSeconds,
    creditSeconds,
    shortBySeconds,
    fits: shortBySeconds <= 0,
  };
}

/** Hand back a reservation. Safe to call twice. */
export async function releaseQuota(
  supabase: SupabaseClient,
  jobId: string,
): Promise<void> {
  const { error } = await supabase.rpc("release_processing_quota", {
    p_job_id: jobId,
  });

  if (error) {
    // Never fatal to the caller: this runs on failure paths that have already
    // gone wrong, and an un-refunded reservation is recoverable by hand.
    console.error("[splitstep] could not release quota", {
      jobId,
      error: error.message,
    });
  }
}

/** Replace the reserved estimate with the vendor's actual billed seconds. */
export async function reconcileQuota(
  supabase: SupabaseClient,
  jobId: string,
  actualSeconds: number,
): Promise<void> {
  const { error } = await supabase.rpc("reconcile_processing_quota", {
    p_job_id: jobId,
    p_actual_seconds: Math.ceil(actualSeconds),
  });

  if (error) {
    console.error("[splitstep] could not reconcile quota", {
      jobId,
      error: error.message,
    });
  }
}

function formatMinutes(seconds: number): string {
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `${mins} min`;
  const hours = Math.floor(mins / 60);
  const rest = mins % 60;
  return rest === 0 ? `${hours} hr` : `${hours} hr ${rest} min`;
}
