/**
 * The affiliate payout (T10, board 5c) — server only, service role.
 *
 * What is owed is every `approved` commission not yet paid, summed per
 * affiliate. "Pay" sends each affiliate whose Stripe Express account is set up
 * (`stripe_account_id`, T12's onboarding) one Stripe transfer for that sum,
 * then marks those commissions `paid` with `paid_at` and the transfer's id.
 * `pending` and `void` rows are never read. An affiliate without an account
 * is listed as not set up and left out: their commissions stay `approved` and
 * join the next payout.
 *
 * Idempotent twice over: a paid commission is no longer `approved`, so a
 * second run finds nothing to send; and each transfer's idempotency key is
 * derived from the exact commissions it covers, so a retry after a transfer
 * that went through but was not marked gets Stripe's first answer back
 * instead of a second transfer.
 */

import { createHash } from "node:crypto";

import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";

import { readAllPages } from "@/lib/data/admin-range-read";

import type { AffiliateType } from "./types";

export type PayoutStripe = Pick<Stripe, "transfers">;

export interface PayoutQueueRow {
  affiliateId: string;
  name: string;
  type: AffiliateType;
  /** Their Express account; null until they finish payout setup. */
  stripeAccountId: string | null;
  /** The approved, unpaid commissions, by id. */
  commissionIds: string[];
  totalCents: number;
}

interface ApprovedCommission {
  id: string;
  affiliate_id: string;
  commission_cents: number;
}

interface PayoutAffiliate {
  id: string;
  name: string;
  type: AffiliateType;
  stripe_account_id: string | null;
}

/** Every affiliate with approved, unpaid commissions, largest sum first. */
export async function readPayoutQueue(
  admin: SupabaseClient,
): Promise<PayoutQueueRow[]> {
  const commissions = await readAllPages<ApprovedCommission>(
    admin
      .from("affiliate_commissions")
      .select("id, affiliate_id, commission_cents")
      .eq("status", "approved")
      .is("paid_at", null)
      .order("id"),
    "payout commissions read failed",
  );
  if (commissions.length === 0) return [];

  const ids = [...new Set(commissions.map((row) => row.affiliate_id))];
  const { data: affiliates, error } = await admin
    .from("affiliates")
    .select("id, name, type, stripe_account_id")
    .in("id", ids)
    .returns<PayoutAffiliate[]>();
  if (error) throw new Error(`payout affiliates read: ${error.message}`);
  const byId = new Map((affiliates ?? []).map((row) => [row.id, row]));

  const rows = new Map<string, PayoutQueueRow>();
  for (const commission of commissions) {
    const affiliate = byId.get(commission.affiliate_id);
    if (!affiliate) continue;
    const row = rows.get(affiliate.id) ?? {
      affiliateId: affiliate.id,
      name: affiliate.name,
      type: affiliate.type,
      stripeAccountId: affiliate.stripe_account_id,
      commissionIds: [],
      totalCents: 0,
    };
    row.commissionIds.push(commission.id);
    row.totalCents += commission.commission_cents;
    rows.set(affiliate.id, row);
  }
  return [...rows.values()].sort(
    (a, b) => b.totalCents - a.totalCents || a.name.localeCompare(b.name),
  );
}

/** The transfer's idempotency key: the affiliate and exactly what it covers. */
export function payoutKey(
  affiliateId: string,
  commissionIds: string[],
): string {
  const digest = createHash("sha256")
    .update([...commissionIds].sort().join(","))
    .digest("hex")
    .slice(0, 32);
  return `affiliate-payout-${affiliateId}-${digest}`;
}

export interface PayoutSent {
  affiliateId: string;
  name: string;
  cents: number;
  commissions: number;
  transferId: string;
}

export interface PayoutFailed {
  affiliateId: string;
  name: string;
  message: string;
}

export type PayoutRunResult =
  | {
      ok: true;
      sent: PayoutSent[];
      failed: PayoutFailed[];
      /** Affiliates owed money who have not set up payouts yet. */
      notSetUp: number;
    }
  | { ok: false; code: "forbidden"; message: string };

export async function payApprovedCommissions(params: {
  /** Re-checked here: the page's guard protects the page, not the write. */
  isAdmin: () => Promise<boolean>;
  admin: SupabaseClient;
  stripe: PayoutStripe;
  now?: Date;
}): Promise<PayoutRunResult> {
  if (!(await params.isAdmin())) {
    return { ok: false, code: "forbidden", message: "Admins only." };
  }
  const { admin, stripe } = params;
  const now = params.now ?? new Date();
  const queue = await readPayoutQueue(admin);

  const sent: PayoutSent[] = [];
  const failed: PayoutFailed[] = [];
  let notSetUp = 0;
  for (const row of queue) {
    if (!row.stripeAccountId) {
      notSetUp++;
      continue;
    }
    if (row.totalCents <= 0) continue;

    let transfer: Stripe.Transfer;
    try {
      transfer = await stripe.transfers.create(
        {
          amount: row.totalCents,
          currency: "usd",
          destination: row.stripeAccountId,
          description: "Advantage affiliate payout",
          metadata: {
            affiliate_id: row.affiliateId,
            commissions: String(row.commissionIds.length),
          },
        },
        { idempotencyKey: payoutKey(row.affiliateId, row.commissionIds) },
      );
    } catch (error) {
      failed.push({
        affiliateId: row.affiliateId,
        name: row.name,
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    const { error } = await admin
      .from("affiliate_commissions")
      .update({
        status: "paid",
        paid_at: now.toISOString(),
        stripe_transfer_id: transfer.id,
      })
      .in("id", row.commissionIds)
      .eq("status", "approved")
      .is("paid_at", null);
    if (error) {
      // The money went; a rerun sends the same key and gets this transfer back.
      console.error("[affiliates] payout sent but not marked", {
        affiliateId: row.affiliateId,
        transferId: transfer.id,
        message: error.message,
      });
      failed.push({
        affiliateId: row.affiliateId,
        name: row.name,
        message: `Sent (${transfer.id}) but not marked paid. Pay again to finish.`,
      });
      continue;
    }
    sent.push({
      affiliateId: row.affiliateId,
      name: row.name,
      cents: row.totalCents,
      commissions: row.commissionIds.length,
      transferId: transfer.id,
    });
  }
  return { ok: true, sent, failed, notSetUp };
}
