/**
 * The plan facts a video allowance hangs off that are not on the row every
 * loader already reads: a player's `users.plan_period` and its dates and
 * `plan_status`, and a team's `program_plans` row. Each builder of a billing `Workspace` — the
 * dashboard's loader, the admin console's, the auto-retry's — asks here, so
 * they cannot differ on what a missing migration means.
 *
 * Both arrive with `20261126060000_plans_2027_plan_model`, a migration
 * applied by hand, and this code can be deployed before it. A missing column
 * or table reads as "no period" / "no plan", which is true until billing or
 * an admin can write one, and is not logged. Any other failure is logged and
 * answers the same: the fail-closed direction for a number that meters paid
 * vendor spend. The missing-migration branches can go once it is live.
 *
 * `program_plans.hours_from` arrives later still, with
 * `20261126110000_plans_2027_followups`. A select that names a missing column
 * fails whole (42703), so each read of the row asks with it and, on exactly
 * that error, again without (`withHoursFrom()`): the plan then reads as
 * counting from its first day, which is what it did before the column.
 *
 * No server-only import: the client is handed in, so this works with the
 * session client (its own row, its own teams) and the service role alike.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { isMissingTable } from "@/lib/data/season-points-cache";
import {
  isMissingColumn,
  isMissingRelationship,
} from "@/lib/supabase/missing-function";
import {
  isCollegePlanId,
  isPlanTerm,
  type PlanPeriod,
  type ProgramPlanRef,
} from "./plans";

/** The `program_plans` columns a `ProgramPlanRef` is built from. */
export const PROGRAM_PLAN_REF_COLUMNS =
  "program_id, plan_id, plan_term, starts_on, ends_on";
/** The same, with the instant the season pool starts counting from. */
export const PROGRAM_PLAN_REF_COLUMNS_WITH_HOURS_FROM = `${PROGRAM_PLAN_REF_COLUMNS}, hours_from`;

/** A `program_plans` row as either column list returns it. */
export interface ProgramPlanRow {
  program_id?: string;
  plan_id: unknown;
  plan_term: unknown;
  starts_on: string;
  ends_on: string;
  hours_from?: string | null;
}

/**
 * Run a `program_plans` read with `hours_from`, and without it when this
 * database does not have the column yet. Any other error is the first read's.
 */
export async function withHoursFrom<
  T extends { error: { code?: string } | null },
>(read: (columns: string) => PromiseLike<T>): Promise<T> {
  const first = await read(PROGRAM_PLAN_REF_COLUMNS_WITH_HOURS_FROM);
  return first.error && isMissingColumn(first.error)
    ? read(PROGRAM_PLAN_REF_COLUMNS)
    : first;
}

/** What a `programs` select adds to read the team's own pilot hours. */
const PILOT_HOURS_EMBED = ", program_pilot_hours(monthly_hours)";

/** `program_pilot_hours` as a `programs` select embeds it: one row or none. */
export type PilotHoursEmbed =
  { monthly_hours: number } | { monthly_hours: number }[] | null | undefined;

/**
 * Run a `programs` read with the team's pilot hours embedded, so they cost no
 * request of their own, and without them when this database does not have
 * `program_pilot_hours` yet (`20261224044207_school_pilot_hours`): every pilot
 * then has the standard 75. Any other error is the first read's, so hours that
 * could not be read never pass for 75.
 */
export async function withPilotHours<
  T extends { error: { code?: string } | null },
>(read: (embed: string) => PromiseLike<T>): Promise<T> {
  const first = await read(PILOT_HOURS_EMBED);
  return first.error && isMissingRelationship(first.error) ? read("") : first;
}

/** The hours in that embed, or null for a team on the standard 75. */
export function pilotHoursOf(embed: PilotHoursEmbed): number | null {
  const row = Array.isArray(embed) ? embed[0] : embed;
  return row?.monthly_hours ?? null;
}

/**
 * A `program_plans` row as a `ProgramPlanRef`, or null for a value this
 * build does not know — a plan newer than this code reads as no plan rather
 * than a guess. The table's CHECKs pin both value sets.
 */
export function toProgramPlanRef(
  row: ProgramPlanRow | null,
): ProgramPlanRef | null {
  if (!row || !isCollegePlanId(row.plan_id) || !isPlanTerm(row.plan_term)) {
    return null;
  }
  return {
    id: row.plan_id,
    term: row.plan_term,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    // Absent without the column: the pool then counts from `startsOn`.
    ...(row.hours_from ? { hoursFrom: row.hours_from } : {}),
  };
}

/** One team's season plan, or null. Never throws. */
export async function readProgramPlanRef(
  supabase: SupabaseClient,
  programId: string,
): Promise<ProgramPlanRef | null> {
  try {
    const { data, error } = await withHoursFrom((columns) =>
      supabase
        .from("program_plans")
        .select(columns)
        .eq("program_id", programId)
        .maybeSingle(),
    );
    if (error) {
      if (!isMissingTable(error)) {
        console.error("[plans] could not read the program plan", {
          programId,
          error: error.message,
        });
      }
      return null;
    }
    return toProgramPlanRef(data as ProgramPlanRow | null);
  } catch (error) {
    console.error("[plans] could not read the program plan", {
      programId,
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/**
 * The season plans of several teams in one read, keyed by program id — for a
 * list that would otherwise ask once per row. A team with no plan has no
 * entry. Never throws; a failed read (or no table yet) is an empty map, the
 * same fail-closed "no plan" `readProgramPlanRef()` answers.
 */
export async function readProgramPlanRefs(
  supabase: SupabaseClient,
  programIds: readonly string[],
): Promise<Map<string, ProgramPlanRef>> {
  const plans = new Map<string, ProgramPlanRef>();
  if (programIds.length === 0) return plans;
  try {
    const { data, error } = await withHoursFrom((columns) =>
      supabase
        .from("program_plans")
        .select(columns)
        .in("program_id", [...programIds]),
    );
    if (error) {
      if (!isMissingTable(error)) {
        console.error("[plans] could not read the program plans", {
          error: error.message,
        });
      }
      return plans;
    }
    for (const row of (data ?? []) as unknown as (ProgramPlanRow & {
      program_id: string;
    })[]) {
      const ref = toProgramPlanRef(row);
      if (ref) plans.set(row.program_id, ref);
    }
  } catch (error) {
    console.error("[plans] could not read the program plans", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return plans;
}

/** What Settings › Plan and the checkout dialog say about a subscription. */
export interface PlanBilling {
  /** `users.plan` as the row holds it. Read it through `planFor()`. */
  plan: string | null;
  /** `users.plan_period_start`, an ISO instant: the hours window's anchor. */
  periodStart: string | null;
  /** `users.plan_period`, when it is one this build knows. */
  period: PlanPeriod | null;
  /** `users.plan_status`: `active`, `past_due`, `canceled`, or null for never. */
  status: string | null;
  /** `users.plan_period_end`, an ISO instant: the day the plan renews. */
  periodEnd: string | null;
  /**
   * Whether this account has ever held a subscription, by our own row. The
   * first-month discount is for accounts that have not — and checkout, which
   * also asks Stripe, has the last word (`customerHistory()`).
   */
  everSubscribed: boolean;
  /**
   * `public.users.created_at`. The row's own user can write it, so it only
   * decides what a page says about the beta offer; checkout reads
   * `auth.users.created_at` instead and has the last word.
   */
  accountCreatedAt: string | null;
}

export const NO_PLAN_BILLING: PlanBilling = {
  plan: null,
  periodStart: null,
  period: null,
  status: null,
  periodEnd: null,
  everSubscribed: false,
  accountCreatedAt: null,
};

/**
 * Whether a page should show this account a discounted price before any code
 * is entered. Never, since the beta offer ended: the only discount is a code's
 * (`CODE_DISCOUNT_PERCENT`), which the dialog applies once a code is saved or
 * typed (`codeGivesFirstMonth`), and checkout decides again from Stripe.
 */
export function firstMonthEligible(
  _billing: PlanBilling,
  _now: Date = new Date(),
): boolean {
  return false;
}

/**
 * One user's own subscription facts, read under RLS. Never throws, and a
 * database the plan-model migration has not reached reads as "never
 * subscribed", like `readPlanWindow()` below. No Stripe id is selected:
 * the browser calls this too, and has no use for one.
 */
export async function readPlanBilling(
  supabase: SupabaseClient,
  userId: string,
): Promise<PlanBilling> {
  try {
    const { data, error } = await supabase
      .from("users")
      .select(
        "plan, plan_period, plan_status, plan_period_start, plan_period_end, created_at",
      )
      .eq("id", userId)
      .maybeSingle();
    if (error) {
      if (!isMissingColumn(error)) {
        console.error("[plans] could not read the plan billing", {
          error: error.message,
        });
      }
      return NO_PLAN_BILLING;
    }
    const row = data as {
      plan?: string | null;
      plan_period_start?: string | null;
      plan_period?: string | null;
      plan_status?: string | null;
      plan_period_end?: string | null;
      created_at?: string | null;
    } | null;
    return {
      plan: row?.plan ?? null,
      periodStart: row?.plan_period_start ?? null,
      period: toPlanPeriod(row?.plan_period),
      status: row?.plan_status ?? null,
      periodEnd: row?.plan_period_end ?? null,
      everSubscribed: (row?.plan_status ?? null) !== null,
      accountCreatedAt: row?.created_at ?? null,
    };
  } catch (error) {
    console.error("[plans] could not read the plan billing", {
      error: error instanceof Error ? error.message : String(error),
    });
    return NO_PLAN_BILLING;
  }
}

/**
 * The `users` columns a paid plan's hours window is read from, under the
 * `Workspace` field names they spread onto.
 */
export interface PlanWindowFacts {
  /** `users.plan_period`, when it is one this build knows. */
  planPeriod: PlanPeriod | null;
  /** `users.plan_period_start`, an ISO instant: the window's anchor. */
  planPeriodStart: string | null;
  /** `users.plan_period_end`, an ISO instant: a monthly window's end. */
  planPeriodEnd: string | null;
  /** `users.plan_status`; `past_due` is a window with no plan hours. */
  planStatus: string | null;
}

export const NO_PLAN_WINDOW: PlanWindowFacts = {
  planPeriod: null,
  planPeriodStart: null,
  planPeriodEnd: null,
  planStatus: null,
};

/** The columns `PlanWindowFacts` is read from. */
const PLAN_WINDOW_COLUMNS =
  "plan_period, plan_period_start, plan_period_end, plan_status";

interface PlanWindowRow {
  plan_period?: string | null;
  plan_period_start?: string | null;
  plan_period_end?: string | null;
  plan_status?: string | null;
}

function toPlanPeriod(value: unknown): PlanPeriod | null {
  return value === "monthly" || value === "yearly" ? value : null;
}

function toPlanWindow(row: PlanWindowRow | null): PlanWindowFacts {
  return {
    planPeriod: toPlanPeriod(row?.plan_period),
    planPeriodStart: row?.plan_period_start ?? null,
    planPeriodEnd: row?.plan_period_end ?? null,
    planStatus: row?.plan_status ?? null,
  };
}

/**
 * One user's plan period, its two dates and `plan_status` — the paid plan's
 * hours window, and whether its last payment failed — or nulls. Never throws.
 *
 * Its own read, never names in a wider select: a select that names a missing
 * column fails whole, and would take the rest of the row with it. They arrive
 * with the same migration, so they are asked for together.
 */
export async function readPlanWindow(
  supabase: SupabaseClient,
  userId: string,
): Promise<PlanWindowFacts> {
  try {
    const { data, error } = await supabase
      .from("users")
      .select(PLAN_WINDOW_COLUMNS)
      .eq("id", userId)
      .maybeSingle();
    if (error) {
      if (!isMissingColumn(error)) {
        console.error("[plans] could not read the plan period", {
          error: error.message,
        });
      }
      return NO_PLAN_WINDOW;
    }
    return toPlanWindow(data as PlanWindowRow | null);
  } catch (error) {
    console.error("[plans] could not read the plan period", {
      error: error instanceof Error ? error.message : String(error),
    });
    return NO_PLAN_WINDOW;
  }
}

/**
 * The same for several users in one read, keyed by user id — for a list that
 * would otherwise ask once per row. A user it could not read has no entry.
 * Never throws.
 */
export async function readPlanWindows(
  supabase: SupabaseClient,
  userIds: readonly string[],
): Promise<Map<string, PlanWindowFacts>> {
  const windows = new Map<string, PlanWindowFacts>();
  if (userIds.length === 0) return windows;
  try {
    const { data, error } = await supabase
      .from("users")
      .select(`id, ${PLAN_WINDOW_COLUMNS}`)
      .in("id", [...userIds]);
    if (error) {
      if (!isMissingColumn(error)) {
        console.error("[plans] could not read the plan periods", {
          error: error.message,
        });
      }
      return windows;
    }
    for (const row of (data ?? []) as unknown as (PlanWindowRow & {
      id: string;
    })[]) {
      windows.set(row.id, toPlanWindow(row));
    }
  } catch (error) {
    console.error("[plans] could not read the plan periods", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
  return windows;
}
