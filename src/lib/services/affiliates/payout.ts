/**
 * The affiliate payout (T10, board 5c) — server only, service role.
 *
 * What is owed is every `approved` commission not yet paid, summed per
 * affiliate. "Pay" sends each affiliate whose Stripe Express account pays
 * out (`payouts_enabled`, asked of Stripe at pay time — a stored account id
 * only says they pressed "Set up payouts") one Stripe transfer, then marks
 * those commissions `paid` with `paid_at` and the transfer's id. `pending`
 * and `void` rows are never read. An affiliate not set up is listed and left
 * out: their commissions stay `approved` and join the next payout.
 *
 * A transfer can't be pulled back, so a payout never sends twice:
 *
 *  1. Claim. Before any money moves, the batch's rows are stamped with
 *     `stripe_transfer_id = 'claim:<nonce>'`, only where they are still
 *     approved, unpaid and unclaimed. The transfer covers exactly the rows
 *     the claim stamped, and a refund's void (`voidInvoiceCommission`) skips
 *     a claimed row as it skips a paid one.
 *  2. Send, with the idempotency key and metadata named by that nonce.
 *  3. Mark the claimed rows paid with the transfer's id.
 *
 * A run that stops between 2 and 3 leaves the claim in place. The next run
 * resumes that batch first: it looks the transfer up by its metadata (Stripe
 * forgets idempotency keys after a day; the list does not) and only sends if
 * none went, under the same key. Commissions approved meanwhile are a batch
 * of their own, claimed after the resumed one is finished.
 */

import { randomUUID } from "node:crypto";

import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";

import { readAllPages } from "@/lib/data/admin-range-read";

import type { AffiliateType } from "./types";

export type PayoutStripe = Pick<Stripe, "transfers" | "accounts">;

const CLAIM = "claim:";

export interface PayoutQueueRow {
  affiliateId: string;
  name: string;
  type: AffiliateType;
  /** Their Express account; null until they press "Set up payouts". */
  stripeAccountId: string | null;
  /** The approved, unpaid commissions, by id. */
  commissionIds: string[];
  totalCents: number;
}

interface ApprovedCommission {
  id: string;
  affiliate_id: string;
  commission_cents: number;
  stripe_transfer_id: string | null;
}

interface PayoutAffiliate {
  id: string;
  name: string;
  type: AffiliateType;
  stripe_account_id: string | null;
}

async function readApproved(
  admin: SupabaseClient,
): Promise<ApprovedCommission[]> {
  return readAllPages<ApprovedCommission>(
    admin
      .from("affiliate_commissions")
      .select("id, affiliate_id, commission_cents, stripe_transfer_id")
      .eq("status", "approved")
      .is("paid_at", null)
      .order("id"),
    "payout commissions read failed",
  );
}

/** Every affiliate with approved, unpaid commissions, largest sum first. */
export async function readPayoutQueue(
  admin: SupabaseClient,
): Promise<PayoutQueueRow[]> {
  return groupQueue(admin, await readApproved(admin));
}

async function groupQueue(
  admin: SupabaseClient,
  commissions: ApprovedCommission[],
): Promise<PayoutQueueRow[]> {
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

/** Whether an affiliate can be paid now, as Stripe answers for the account. */
export type PayoutReadiness = "ready" | "not_set_up" | "incomplete" | "unknown";

async function readiness(
  stripe: PayoutStripe,
  accountId: string | null,
): Promise<PayoutReadiness> {
  if (!accountId) return "not_set_up";
  try {
    const account = await stripe.accounts.retrieve(accountId);
    return account.payouts_enabled ? "ready" : "incomplete";
  } catch {
    return "unknown";
  }
}

/** The board's row: no account id leaves the server. */
export interface PayoutBoardRow {
  affiliateId: string;
  name: string;
  type: AffiliateType;
  commissions: number;
  totalCents: number;
  readiness: PayoutReadiness;
}

export async function readPayoutBoard(
  admin: SupabaseClient,
  stripe: PayoutStripe | null,
): Promise<PayoutBoardRow[]> {
  const queue = await readPayoutQueue(admin);
  return Promise.all(
    queue.map(async (row) => ({
      affiliateId: row.affiliateId,
      name: row.name,
      type: row.type,
      commissions: row.commissionIds.length,
      totalCents: row.totalCents,
      readiness: stripe
        ? await readiness(stripe, row.stripeAccountId)
        : row.stripeAccountId
          ? "unknown"
          : "not_set_up",
    })),
  );
}

/** A batch's idempotency key, named by its claim. */
export function payoutKey(nonce: string): string {
  return `affiliate-payout-${nonce}`;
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
      /** Affiliates owed money whose payouts Stripe can't take yet. */
      notSetUp: number;
    }
  | { ok: false; code: "forbidden" | "read_failed"; message: string };

interface Batch {
  nonce: string;
  ids: string[];
  cents: number;
  /** Claimed by an earlier run: a transfer may already have gone. */
  resumed: boolean;
}

/** Stamp the affiliate's unclaimed approved rows; answer what was stamped. */
async function claim(
  admin: SupabaseClient,
  ids: string[],
): Promise<Batch | null> {
  if (ids.length === 0) return null;
  const nonce = randomUUID();
  const { data, error } = await admin
    .from("affiliate_commissions")
    .update({ stripe_transfer_id: `${CLAIM}${nonce}` })
    .in("id", ids)
    .eq("status", "approved")
    .is("paid_at", null)
    .is("stripe_transfer_id", null)
    .select("id, commission_cents")
    .returns<Array<{ id: string; commission_cents: number }>>();
  if (error) throw new Error(`payout claim: ${error.message}`);
  const rows = data ?? [];
  if (rows.length === 0) return null;
  return {
    nonce,
    ids: rows.map((row) => row.id),
    cents: rows.reduce((sum, row) => sum + row.commission_cents, 0),
    resumed: false,
  };
}

/** The transfer an earlier run sent for this claim, if one went. */
async function findSent(
  stripe: PayoutStripe,
  destination: string,
  nonce: string,
): Promise<Stripe.Transfer | null> {
  for await (const transfer of stripe.transfers.list({
    destination,
    limit: 100,
  })) {
    if (transfer.metadata?.payout_claim === nonce) return transfer;
  }
  return null;
}

async function send(
  admin: SupabaseClient,
  stripe: PayoutStripe,
  affiliate: PayoutQueueRow & { stripeAccountId: string },
  batch: Batch,
  now: Date,
): Promise<{ sent: PayoutSent } | { failed: string }> {
  let transfer: Stripe.Transfer | null = null;
  try {
    if (batch.resumed) {
      transfer = await findSent(stripe, affiliate.stripeAccountId, batch.nonce);
    }
    transfer ??= await stripe.transfers.create(
      {
        amount: batch.cents,
        currency: "usd",
        destination: affiliate.stripeAccountId,
        description: "Advantage affiliate payout",
        metadata: {
          affiliate_id: affiliate.affiliateId,
          payout_claim: batch.nonce,
          commissions: String(batch.ids.length),
        },
      },
      { idempotencyKey: payoutKey(batch.nonce) },
    );
  } catch (error) {
    // The claim stays: the next run resumes this batch and finds the
    // transfer if it went after all.
    return { failed: error instanceof Error ? error.message : String(error) };
  }

  const { data, error } = await admin
    .from("affiliate_commissions")
    .update({
      status: "paid",
      paid_at: now.toISOString(),
      stripe_transfer_id: transfer.id,
    })
    .eq("stripe_transfer_id", `${CLAIM}${batch.nonce}`)
    .select("id");
  if (error || (data ?? []).length !== batch.ids.length) {
    console.error("[affiliates] payout sent but not marked", {
      affiliateId: affiliate.affiliateId,
      transferId: transfer.id,
      marked: (data ?? []).length,
      claimed: batch.ids.length,
      message: error?.message,
    });
    return {
      failed: error
        ? `Sent (${transfer.id}) but not marked paid. Pay again to finish.`
        : `Sent (${transfer.id}) but only ${(data ?? []).length} of ${batch.ids.length} commissions were marked paid. Check them by hand.`,
    };
  }
  return {
    sent: {
      affiliateId: affiliate.affiliateId,
      name: affiliate.name,
      cents: batch.cents,
      commissions: batch.ids.length,
      transferId: transfer.id,
    },
  };
}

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

  let queue: PayoutQueueRow[];
  let commissions: ApprovedCommission[];
  try {
    commissions = await readApproved(admin);
    queue = await groupQueue(admin, commissions);
  } catch (error) {
    console.error("[affiliates] payout read failed", error);
    return {
      ok: false,
      code: "read_failed",
      message: "Couldn't read what is owed. Nothing was sent.",
    };
  }
  const byId = new Map(commissions.map((row) => [row.id, row]));

  const sent: PayoutSent[] = [];
  const failed: PayoutFailed[] = [];
  let notSetUp = 0;
  for (const row of queue) {
    const accountId = row.stripeAccountId;
    if (!accountId) {
      notSetUp++;
      continue;
    }
    const ready = await readiness(stripe, accountId);
    if (ready !== "ready") {
      if (ready === "unknown") {
        failed.push({
          affiliateId: row.affiliateId,
          name: row.name,
          message: "Stripe didn't answer for their account.",
        });
      } else notSetUp++;
      continue;
    }
    const affiliate = { ...row, stripeAccountId: accountId };

    // An earlier run's claims first, one batch per claim.
    const claimed = new Map<string, Batch>();
    const unclaimed: string[] = [];
    for (const id of row.commissionIds) {
      const commission = byId.get(id);
      const marker = commission?.stripe_transfer_id;
      if (!commission) continue;
      if (!marker) {
        if (commission.commission_cents > 0) unclaimed.push(id);
        continue;
      }
      if (!marker.startsWith(CLAIM)) continue;
      const nonce = marker.slice(CLAIM.length);
      const batch = claimed.get(nonce) ?? {
        nonce,
        ids: [],
        cents: 0,
        resumed: true,
      };
      batch.ids.push(id);
      batch.cents += commission.commission_cents;
      claimed.set(nonce, batch);
    }

    let stopped = false;
    for (const batch of claimed.values()) {
      const outcome = await send(admin, stripe, affiliate, batch, now);
      if ("failed" in outcome) {
        failed.push({
          affiliateId: row.affiliateId,
          name: row.name,
          message: outcome.failed,
        });
        stopped = true;
        break;
      }
      sent.push(outcome.sent);
    }
    if (stopped) continue;

    let batch: Batch | null;
    try {
      batch = await claim(admin, unclaimed);
    } catch (error) {
      failed.push({
        affiliateId: row.affiliateId,
        name: row.name,
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }
    if (!batch) continue;
    const outcome = await send(admin, stripe, affiliate, batch, now);
    if ("failed" in outcome) {
      failed.push({
        affiliateId: row.affiliateId,
        name: row.name,
        message: outcome.failed,
      });
    } else sent.push(outcome.sent);
  }
  return { ok: true, sent, failed, notSetUp };
}
