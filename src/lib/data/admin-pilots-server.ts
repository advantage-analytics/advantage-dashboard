import type { SupabaseClient } from "@supabase/supabase-js";
import { isFresh, lookAtSurface } from "@/lib/admin/seen-server";
import { requireAdminOrNotFound } from "@/lib/services/programs/admin-guard";
import { readAllPages } from "@/lib/data/admin-range-read";
import {
  NO_PLAN_WINDOW,
  readPlanWindows,
  type PlanWindowFacts,
} from "@/lib/billing/plan-fields";
import {
  allowanceFor,
  type VideoAllowance,
} from "@/lib/services/splitstep/allowance";
import { scopeToAllowance } from "@/lib/services/splitstep/quota";
import { createAdminClient } from "@/lib/supabase/admin";
import { USER_AVATARS_BUCKET } from "@/lib/user/avatar";
import {
  pilotPlacesLabel,
  pilotUsageState,
  type AccountAllowance,
  type AdminPilotRow,
} from "@/lib/data/admin-pilots-view";

/**
 * Admin › Pilots — every pilot individual (`users.individual_pilot`) with
 * the personal-workspace video used in their allowance's window, the
 * allowance and their match count.
 *
 * Service role, because `users` RLS is own-row only and `processing_usage` is
 * scoped to its creator. Re-runs the admin gate rather than trusting the
 * layout (see `requireAdminOrNotFound()`).
 *
 * Usage counts the PERSONAL ledger only (`account_type = 'individual'`, keyed
 * by the user id) — that is the workspace the pilot's allowance applies to.
 * Video a pilot sends inside a team files under the team and is not theirs.
 */

/** The `users` columns an allowance is computed from. */
export const ALLOWANCE_COLUMNS =
  "individual_pilot, is_admin, video_hours_override, plan" as const;

interface AllowanceSource {
  individual_pilot: boolean | null;
  is_admin: boolean | null;
  video_hours_override: number | string | null;
  /** `users.plan` — from January 1, 2027 the plan is what grants hours. */
  plan?: string | null;
}

/**
 * One account's personal video allowance — the cap AND the window it covers —
 * through the same `allowanceFor()` every meter and `reserveQuota()` use, so
 * this page names the figure the database will enforce over the rows it
 * counts. `planWindow` is `readPlanWindows()`'s: a paid plan's own period, and
 * whether its last payment failed.
 */
export function personalVideoAllowance(
  user: AllowanceSource,
  planWindow: PlanWindowFacts = NO_PLAN_WINDOW,
  now?: Date,
): VideoAllowance {
  const override = overrideHoursOf(user);
  return allowanceFor(
    {
      kind: "personal",
      orgType: null,
      individualPilot: user.individual_pilot === true,
      pilotEligible: false,
      unlimitedVideo: user.is_admin === true,
      videoHoursOverride: override,
      plan: user.plan ?? null,
      ...planWindow,
    },
    now,
  );
}

function overrideHoursOf(user: AllowanceSource): number | null {
  return user.video_hours_override == null
    ? null
    : Number(user.video_hours_override);
}

/** The two figures of it the page prints. */
export function personalAllowance(
  user: AllowanceSource,
  planWindow: PlanWindowFacts = NO_PLAN_WINDOW,
): AccountAllowance {
  return {
    overrideHours: overrideHoursOf(user),
    capSeconds: personalVideoAllowance(user, planWindow).capSeconds,
  };
}

/** One personal ledger's rows inside its allowance's window, oldest first. */
export async function readPersonalUsageRows(
  db: SupabaseClient,
  userId: string,
  allowance: VideoAllowance,
): Promise<{ seconds: number; at: string }[]> {
  const rows = await readAllPages<{
    reserved_seconds: number | null;
    actual_seconds: number | null;
    created_at: string;
  }>(
    scopeToAllowance(
      db
        .from("processing_usage")
        .select("reserved_seconds, actual_seconds, created_at")
        .eq("account_id", userId)
        .eq("account_type", "individual")
        .eq("released", false),
      allowance,
    )
      .order("created_at", { ascending: true })
      .order("id"),
    "Could not read pilot usage",
  );
  return rows.map((row) => ({
    seconds: Number(row.actual_seconds ?? row.reserved_seconds ?? 0),
    at: row.created_at,
  }));
}

export function avatarUrlFor(
  db: SupabaseClient,
  avatarPath: string | null,
): string | null {
  return avatarPath
    ? db.storage.from(USER_AVATARS_BUCKET).getPublicUrl(avatarPath).data
        .publicUrl
    : null;
}

export function displayName(
  first: string | null,
  last: string | null,
  email: string,
): string {
  const full = [first, last].filter(Boolean).join(" ").trim();
  return full || (email.split("@")[0] ?? email);
}

/** Personal-workspace matches per user — the same scope the dashboard lists. */
export async function countPersonalMatches(
  db: SupabaseClient,
  ids: readonly string[],
): Promise<Map<string, number>> {
  const counts = await Promise.all(
    ids.map(async (id) => {
      const { count, error } = await db
        .from("matches")
        .select("id", { count: "exact", head: true })
        .eq("created_by", id)
        .is("program_id", null);
      if (error) throw new Error(`Could not count matches: ${error.message}`);
      return [id, count ?? 0] as const;
    }),
  );
  return new Map(counts);
}

interface PilotUser extends AllowanceSource {
  id: string;
  email: string | null;
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
  created_at: string | null;
  individual_pilot_at: string | null;
}

async function readPilots(db: SupabaseClient): Promise<PilotUser[]> {
  const { data, error } = await db
    .from("users")
    .select(
      `id, email, first_name, last_name, avatar_path, created_at, individual_pilot_at, ${ALLOWANCE_COLUMNS}`,
    )
    .eq("individual_pilot", true)
    .order("first_name", { ascending: true, nullsFirst: false });
  if (error) throw new Error(`Could not read pilots: ${error.message}`);
  return (data ?? []) as PilotUser[];
}

/** Allowance hours used per user, each over their own window. */
async function readUsedSeconds(
  db: SupabaseClient,
  allowances: ReadonlyMap<string, VideoAllowance>,
): Promise<Map<string, number>> {
  const used = await Promise.all(
    [...allowances].map(async ([id, allowance]) => {
      const rows = await readPersonalUsageRows(db, id, allowance);
      return [id, rows.reduce((sum, row) => sum + row.seconds, 0)] as const;
    }),
  );
  return new Map(used);
}

/** Credit-paid video per user over the same windows. Spends carry no billing
 *  month, so they are counted by when they were made. */
async function readCreditSeconds(
  db: SupabaseClient,
  allowances: ReadonlyMap<string, VideoAllowance>,
): Promise<Map<string, number>> {
  const from = Math.min(
    ...[...allowances.values()].map((a) => a.windowStart.getTime()),
  );
  const rows = await readAllPages<{
    user_id: string;
    seconds: number | null;
    created_at: string;
  }>(
    db
      .from("video_credit_spends")
      .select("user_id, seconds, created_at")
      .eq("released", false)
      .gte("created_at", new Date(from).toISOString())
      .in("user_id", [...allowances.keys()])
      .order("id"),
    "Could not read pilot credit use",
  );
  const credit = new Map<string, number>();
  for (const row of rows) {
    const start = allowances.get(row.user_id)?.windowStart.getTime();
    if (start === undefined || Date.parse(row.created_at) < start) continue;
    credit.set(
      row.user_id,
      (credit.get(row.user_id) ?? 0) + Number(row.seconds ?? 0),
    );
  }
  return credit;
}

/**
 * How many accounts are pilot individuals — the "Pilot players" pill's count
 * on Admin › Teams while the Programs view is showing, so that view need not
 * run `listAdminPilots()` (and record a look at the Pilots list) for a number.
 * A failed count is null, which the pill prints as no number.
 */
export async function countAdminPilots(): Promise<number | null> {
  await requireAdminOrNotFound();
  const { count, error } = await createAdminClient()
    .from("users")
    .select("id", { count: "exact", head: true })
    .eq("individual_pilot", true);
  return error ? null : (count ?? 0);
}

export async function listAdminPilots(): Promise<AdminPilotRow[]> {
  const admin = await requireAdminOrNotFound();
  const db = createAdminClient();

  const users = await readPilots(db);
  if (users.length === 0) {
    await lookAtSurface(admin.id, "pilots");
    return [];
  }

  const ids = users.map((user) => user.id);
  const planWindows = await readPlanWindows(db, ids);
  const allowances = new Map(
    users.map((user) => [
      user.id,
      personalVideoAllowance(user, planWindows.get(user.id)),
    ]),
  );
  const [used, matches, seen, credit] = await Promise.all([
    readUsedSeconds(db, allowances),
    countPersonalMatches(db, ids),
    lookAtSurface(admin.id, "pilots"),
    readCreditSeconds(db, allowances),
  ]);

  return users.map((user) => {
    const email = user.email ?? "";
    return {
      id: user.id,
      name: displayName(user.first_name, user.last_name, email),
      email,
      avatarUrl: avatarUrlFor(db, user.avatar_path),
      usedSeconds: used.get(user.id) ?? 0,
      creditSeconds: credit.get(user.id) ?? 0,
      matchCount: matches.get(user.id) ?? 0,
      addedAt: user.individual_pilot_at,
      fresh: isFresh(seen, `pilot:${user.id}`, user.individual_pilot_at),
      ...personalAllowance(user, planWindows.get(user.id)),
    };
  });
}
