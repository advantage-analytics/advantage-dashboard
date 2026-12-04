/**
 * The daily affiliate run (T7 of docs/plans/affiliate-program.md) — server
 * only, from `GET /api/cron/affiliate-approvals`.
 *
 *  1. A `pending` commission 60 days old or more is `approved` (`approved_at`
 *     set): past the window a refund or dispute normally lands in. A `void`
 *     one is never touched, nor a younger one.
 *  2. A `pending_rate_change` whose `starts_at` has passed is copied onto the
 *     affiliate's pay fields and cleared. Invoices already read it by date
 *     (`ratesOn()`), so this only makes the row say what is in force.
 *
 * Both are guarded on the state they move from, so a second run with the
 * same clock changes nothing.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import type { AffiliateRow, PendingRateChange } from "./types";

export const APPROVAL_DAYS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface ApprovalRun {
  approved: number;
  rateChanges: number;
}

export async function runAffiliateApprovals(
  admin: SupabaseClient,
  now: Date = new Date(),
): Promise<ApprovalRun> {
  const cutoff = new Date(now.getTime() - APPROVAL_DAYS * DAY_MS).toISOString();
  const { data: approved, error } = await admin
    .from("affiliate_commissions")
    .update({ status: "approved", approved_at: now.toISOString() })
    .eq("status", "pending")
    .lte("created_at", cutoff)
    .select("id");
  if (error) throw new Error(`approve commissions: ${error.message}`);

  const { data: changing, error: readError } = await admin
    .from("affiliates")
    .select("id, pending_rate_change")
    .not("pending_rate_change", "is", null);
  if (readError) throw new Error(`read rate changes: ${readError.message}`);

  let rateChanges = 0;
  for (const row of (changing ?? []) as Pick<
    AffiliateRow,
    "id" | "pending_rate_change"
  >[]) {
    const change = row.pending_rate_change as PendingRateChange | null;
    if (!change?.starts_at || Date.parse(change.starts_at) > now.getTime()) {
      continue;
    }
    const fields: Partial<AffiliateRow> = { pending_rate_change: null };
    if (change.rate_bps !== undefined) fields.rate_bps = change.rate_bps;
    if (change.higher_rate_bps !== undefined) {
      fields.higher_rate_bps = change.higher_rate_bps;
    }
    if (change.higher_rate_threshold !== undefined) {
      fields.higher_rate_threshold = change.higher_rate_threshold;
    }
    const { data: written, error: writeError } = await admin
      .from("affiliates")
      .update(fields)
      .eq("id", row.id)
      // Only the change that was read: an edit meanwhile stays pending.
      .eq("pending_rate_change->>starts_at", change.starts_at)
      .select("id");
    if (writeError) throw new Error(`apply rate change: ${writeError.message}`);
    rateChanges += (written ?? []).length;
  }

  return { approved: (approved ?? []).length, rateChanges };
}
