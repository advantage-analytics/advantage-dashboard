/**
 * Affiliate commissions from Stripe's webhook (T5 of
 * docs/plans/affiliate-program.md) — server only.
 *
 * `invoice.paid`, after the subscription is synced:
 *
 *  1. A code typed at checkout (`affiliate_typed` on the subscription's
 *     metadata) is saved on the account when its FIRST invoice is paid, so
 *     "Remove" before paying leaves no trace (board 2b). Write-once: a saved
 *     referral is never replaced.
 *  2. The referring affiliate earns, one `affiliate_commissions` row keyed by
 *     the invoice id:
 *       coach    `rate_bps` of the invoice before tax, for invoices paid
 *                within 12 months of the account's first payment; the
 *                `higher_rate_bps` once `higher_rate_threshold` of the
 *                affiliate's referred accounts are paying (decided by Cj,
 *                2026-12-03: an active paid subscription when the invoice is
 *                paid). The rates are those in effect on the invoice's date:
 *                a `pending_rate_change` counts from its `starts_at`.
 *       creator  a fixed fee by plan (`bounty_player_cents`,
 *                `bounty_player_pro_cents`) on the account's SECOND paid
 *                invoice only.
 *       player   no commission: an hour each side on the friend's first
 *                paid invoice (`invite-hours.ts`, T6).
 *
 * `charge.refunded` and `charge.dispute.created` void the invoice's
 * commission (`voided_reason`), unless it has been paid out already. An
 * `invoice.paid` handled after its charge was refunded or disputed (a retry
 * that lands late) writes nothing: the charge is read before the write.
 *
 * Every write is keyed (`stripe_invoice_id` unique; the referral's guarded
 * update), so a replayed event changes nothing.
 */

import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { PersonalPlanId } from "@/lib/billing/plans";
import { expandableId } from "@/lib/services/credits/checkout";
import {
  PAID_PLAN_IDS,
  planProductId,
  type PaidPlanId,
} from "@/lib/stripe/prices";

import { grantInviteHours } from "./invite-hours";
import { CLAIM } from "./payout";
import type { AffiliateRow, PendingRateChange } from "./types";

/** How long after the first payment a coach earns on an account. */
export const COACH_COMMISSION_MONTHS = 12;
/** The paid invoice a creator's fixed fee is earned on. */
export const CREATOR_FEE_INVOICE = 2;
/** Referred accounts that count as "paying" for the higher rate. */
const PAYING_STATUSES = ["active"];

export type CommissionOutcome =
  | { outcome: "written"; affiliateId: string; commissionCents: number }
  | { outcome: "duplicate" }
  /** A player's invite: the bonus hours newly granted (0 on a replay). */
  | { outcome: "invite_hours"; granted: number }
  | {
      outcome: "skipped";
      reason:
        | "not_referred"
        | "affiliate_gone"
        | "affiliate_ended"
        | "player_invite"
        | "past_window"
        | "not_second_invoice"
        | "no_rate"
        | "nothing_paid"
        | "free_plan"
        | "reversed";
    };

/** What a paid invoice says, read from either API shape. */
export interface PaidInvoice {
  id: string;
  customerId: string | null;
  /** What the invoice came to before tax, after discounts. */
  amountCents: number;
  paidAt: Date;
  billingReason: string | null;
  subscriptionMetadata: Record<string, string>;
  /**
   * The plan the invoice charged for, from its own lines; null when no line
   * is a plan's. Read from the invoice, not the subscription, which may have
   * been cancelled or changed plan by the time the event is handled.
   */
  plan: PaidPlanId | null;
}

type LooseLine = {
  amount?: number | null;
  price?: { product?: string | { id: string } | null } | null;
  plan?: { product?: string | { id: string } | null } | null;
  /** `2025-03-31.basil` on. */
  pricing?: {
    price_details?: { product?: string | { id: string } | null } | null;
  } | null;
};

type LooseInvoice = {
  id?: string;
  customer?: string | { id: string } | null;
  amount_paid?: number | null;
  total_excluding_tax?: number | null;
  tax?: number | null;
  created?: number | null;
  billing_reason?: string | null;
  lines?: { data?: LooseLine[] | null } | null;
  status_transitions?: { paid_at?: number | null } | null;
  /** `2025-02-24.acacia`. */
  subscription_details?: { metadata?: Record<string, string> | null } | null;
  /** `2025-03-31.basil` on, which the webhook endpoint sends. */
  parent?: {
    subscription_details?: {
      metadata?: Record<string, string> | null;
    } | null;
  } | null;
};

const paidAtOf = (invoice: LooseInvoice): Date =>
  new Date(
    (invoice.status_transitions?.paid_at ?? invoice.created ?? 0) * 1000,
  );

/** The paid plan the invoice's largest plan line is for, if any. */
function invoicePlan(invoice: LooseInvoice): PaidPlanId | null {
  let best: { plan: PaidPlanId; amount: number } | null = null;
  for (const line of invoice.lines?.data ?? []) {
    const product = expandableId(
      line.price?.product ??
        line.plan?.product ??
        line.pricing?.price_details?.product ??
        null,
    );
    const plan = PAID_PLAN_IDS.find((id) => planProductId(id) === product);
    const amount = line.amount ?? 0;
    if (plan && amount > 0 && (!best || amount > best.amount)) {
      best = { plan, amount };
    }
  }
  return best?.plan ?? null;
}

/** The invoice's facts in the shape this module uses. */
export function readPaidInvoice(object: object): PaidInvoice {
  const invoice = object as LooseInvoice;
  const paid = invoice.amount_paid ?? 0;
  const beforeTax =
    invoice.total_excluding_tax ?? Math.max(0, paid - (invoice.tax ?? 0));
  return {
    id: invoice.id ?? "",
    customerId: expandableId(invoice.customer ?? null),
    // Never more than the card paid (a balance can cover part of it).
    amountCents: Math.max(0, Math.min(paid, beforeTax)),
    paidAt: paidAtOf(invoice),
    billingReason: invoice.billing_reason ?? null,
    subscriptionMetadata:
      invoice.parent?.subscription_details?.metadata ??
      invoice.subscription_details?.metadata ??
      {},
    plan: invoicePlan(invoice),
  };
}

type LooseCharge = {
  amount?: number | null;
  amount_refunded?: number | null;
  refunded?: boolean | null;
  disputed?: boolean | null;
};

/** A charge refunded in full. A partial refund (a goodwill credit) is not. */
export function fullyRefunded(charge: LooseCharge): boolean {
  const refunded = charge.amount_refunded ?? 0;
  return (
    refunded > 0 &&
    (charge.refunded === true || refunded >= (charge.amount ?? 0))
  );
}

/**
 * Whether the invoice's charge has been refunded in full or disputed. The
 * client pins `2025-02-24.acacia`, where an invoice still names its charge.
 */
async function invoiceReversed(
  stripe: Stripe,
  invoiceId: string,
): Promise<boolean> {
  const invoice = (await stripe.invoices.retrieve(invoiceId, {
    expand: ["charge"],
  })) as { charge?: string | LooseCharge | null };
  const charge = invoice.charge;
  if (!charge || typeof charge === "string") return false;
  return charge.disputed === true || fullyRefunded(charge);
}

/** `date` plus whole calendar months, in UTC. */
export function addMonths(date: Date, months: number): Date {
  const next = new Date(date.getTime());
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + months);
  const last = new Date(
    Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0),
  ).getUTCDate();
  next.setUTCDate(Math.min(day, last));
  return next;
}

type Rates = Pick<
  AffiliateRow,
  | "rate_bps"
  | "higher_rate_bps"
  | "higher_rate_threshold"
  | "bounty_player_cents"
  | "bounty_player_pro_cents"
>;

/** The affiliate's rates on `at`: a pending change counts from its start. */
export function ratesOn(
  affiliate: Rates & { pending_rate_change: PendingRateChange | null },
  at: Date,
): Rates {
  const change = affiliate.pending_rate_change;
  const base: Rates = {
    rate_bps: affiliate.rate_bps,
    higher_rate_bps: affiliate.higher_rate_bps,
    higher_rate_threshold: affiliate.higher_rate_threshold,
    bounty_player_cents: affiliate.bounty_player_cents,
    bounty_player_pro_cents: affiliate.bounty_player_pro_cents,
  };
  if (!change?.starts_at || Date.parse(change.starts_at) > at.getTime()) {
    return base;
  }
  // A key present in the change wins, null included ("no higher rate").
  const pick = <K extends keyof Rates>(key: K): Rates[K] =>
    key in change ? ((change as Rates)[key] ?? null) : base[key];
  return {
    rate_bps: pick("rate_bps"),
    higher_rate_bps: pick("higher_rate_bps"),
    higher_rate_threshold: pick("higher_rate_threshold"),
    bounty_player_cents: pick("bounty_player_cents"),
    bounty_player_pro_cents: pick("bounty_player_pro_cents"),
  };
}

/** The coach's rate for an invoice, given how many referred accounts pay. */
export function coachRateBps(
  rates: Pick<Rates, "rate_bps" | "higher_rate_bps" | "higher_rate_threshold">,
  paying: number,
): number | null {
  if (
    rates.higher_rate_bps !== null &&
    rates.higher_rate_threshold !== null &&
    paying >= rates.higher_rate_threshold
  ) {
    return rates.higher_rate_bps;
  }
  return rates.rate_bps;
}

/** Basis points of an amount, to the cent. */
export function commissionCents(amountCents: number, rateBps: number): number {
  return Math.round((amountCents * rateBps) / 10_000);
}

/**
 * The account's paid invoices, oldest first, from Stripe (this one included
 * even if the list has not caught up). `complete` is false when there are
 * more than one page holds, in which case the account is long past every
 * window here.
 */
async function paidHistory(
  stripe: Stripe,
  invoice: PaidInvoice,
): Promise<{ paid: Array<{ id: string; paidAt: Date }>; complete: boolean }> {
  if (!invoice.customerId) {
    return {
      paid: [{ id: invoice.id, paidAt: invoice.paidAt }],
      complete: true,
    };
  }
  const page = await stripe.invoices.list({
    customer: invoice.customerId,
    status: "paid",
    limit: 100,
  });
  const paid = (page.data as unknown as LooseInvoice[])
    .filter((row) => (row.amount_paid ?? 0) > 0 && row.id)
    .map((row) => ({ id: row.id!, paidAt: paidAtOf(row) }));
  if (!paid.some((row) => row.id === invoice.id)) {
    paid.push({ id: invoice.id, paidAt: invoice.paidAt });
  }
  paid.sort(
    (a, b) =>
      a.paidAt.getTime() - b.paidAt.getTime() || a.id.localeCompare(b.id),
  );
  return { paid, complete: !page.has_more };
}

/**
 * Save a code typed at checkout, on the subscription's first paid invoice.
 * Guarded: an account that already has a referral keeps it, and a code ended
 * between checkout and payment is not saved.
 */
async function saveTypedCode(
  admin: SupabaseClient,
  userId: string,
  invoice: PaidInvoice,
): Promise<void> {
  const affiliateId = invoice.subscriptionMetadata.affiliate_id;
  if (
    !affiliateId ||
    invoice.subscriptionMetadata.affiliate_typed !== "1" ||
    invoice.billingReason !== "subscription_create"
  ) {
    return;
  }
  const { data: affiliate, error: readError } = await admin
    .from("affiliates")
    .select("active")
    .eq("id", affiliateId)
    .maybeSingle<{ active: boolean }>();
  if (readError) throw new Error(`affiliate read: ${readError.message}`);
  if (!affiliate?.active) return;
  const { error } = await admin
    .from("users")
    .update({
      referred_by_affiliate_id: affiliateId,
      referred_at: invoice.paidAt.toISOString(),
    })
    .eq("id", userId)
    .is("referred_by_affiliate_id", null);
  if (error) throw new Error(`referral write: ${error.message}`);
}

/** How many accounts the affiliate referred are paying now. */
async function payingReferrals(
  admin: SupabaseClient,
  affiliateId: string,
): Promise<number> {
  const { data, error } = await admin
    .from("users")
    .select("id, plan, plan_status")
    .eq("referred_by_affiliate_id", affiliateId);
  if (error) throw new Error(`referrals read: ${error.message}`);
  return (
    (data ?? []) as Array<{ plan: string | null; plan_status: string | null }>
  ).filter(
    (row) =>
      row.plan !== null &&
      row.plan !== "free" &&
      PAYING_STATUSES.includes(row.plan_status ?? ""),
  ).length;
}

/**
 * Credit the referring affiliate for a paid invoice of `userId`'s
 * subscription. Throws on a failed read or write (the webhook answers 500 and
 * Stripe retries; nothing is written twice).
 */
export async function recordInvoiceCommission(params: {
  admin: SupabaseClient;
  stripe: Stripe;
  userId: string;
  /**
   * The plan the subscription is on, as the sync wrote it: used only when
   * the invoice's own lines name no plan.
   */
  plan: PersonalPlanId;
  invoice: PaidInvoice;
}): Promise<CommissionOutcome> {
  const { admin, stripe, userId, invoice } = params;
  const plan: PersonalPlanId = invoice.plan ?? params.plan;

  await saveTypedCode(admin, userId, invoice);

  const { data: user, error: userError } = await admin
    .from("users")
    .select("referred_by_affiliate_id")
    .eq("id", userId)
    .maybeSingle<{ referred_by_affiliate_id: string | null }>();
  if (userError) throw new Error(`user read: ${userError.message}`);
  const affiliateId = user?.referred_by_affiliate_id ?? null;
  if (!affiliateId) return { outcome: "skipped", reason: "not_referred" };

  const { data: affiliate, error: affiliateError } = await admin
    .from("affiliates")
    .select(
      "id, type, user_id, active, rate_bps, higher_rate_bps, higher_rate_threshold, bounty_player_cents, bounty_player_pro_cents, pending_rate_change",
    )
    .eq("id", affiliateId)
    .maybeSingle<
      Pick<
        AffiliateRow,
        | "id"
        | "type"
        | "user_id"
        | "active"
        | "rate_bps"
        | "higher_rate_bps"
        | "higher_rate_threshold"
        | "bounty_player_cents"
        | "bounty_player_pro_cents"
        | "pending_rate_change"
      >
    >();
  if (affiliateError)
    throw new Error(`affiliate read: ${affiliateError.message}`);
  if (!affiliate) return { outcome: "skipped", reason: "affiliate_gone" };
  // An ended code earns nothing more, and its invites grant nothing more.
  if (!affiliate.active)
    return { outcome: "skipped", reason: "affiliate_ended" };
  if (plan === "free") return { outcome: "skipped", reason: "free_plan" };
  if (invoice.amountCents <= 0) {
    return { outcome: "skipped", reason: "nothing_paid" };
  }

  const history = await paidHistory(stripe, invoice);
  if (affiliate.type === "player") {
    if (!history.complete || history.paid[0]?.id !== invoice.id) {
      return { outcome: "skipped", reason: "player_invite" };
    }
    if (await invoiceReversed(stripe, invoice.id)) {
      return { outcome: "skipped", reason: "reversed" };
    }
    const granted = await grantInviteHours({
      admin,
      invitedUserId: userId,
      inviterUserId: affiliate.user_id,
      paidAt: invoice.paidAt,
    });
    return { outcome: "invite_hours", granted };
  }
  let rateBps: number | null;
  let cents: number;
  if (affiliate.type === "coach") {
    const first = history.paid[0]?.paidAt ?? invoice.paidAt;
    if (
      !history.complete ||
      invoice.paidAt.getTime() >=
        addMonths(first, COACH_COMMISSION_MONTHS).getTime()
    ) {
      return { outcome: "skipped", reason: "past_window" };
    }
    rateBps = coachRateBps(
      ratesOn(affiliate, invoice.paidAt),
      await payingReferrals(admin, affiliate.id),
    );
    if (!rateBps) return { outcome: "skipped", reason: "no_rate" };
    cents = commissionCents(invoice.amountCents, rateBps);
  } else {
    const position = history.paid.findIndex((row) => row.id === invoice.id) + 1;
    if (!history.complete || position !== CREATOR_FEE_INVOICE) {
      return { outcome: "skipped", reason: "not_second_invoice" };
    }
    rateBps = null;
    const fees = ratesOn(affiliate, invoice.paidAt);
    const fee =
      plan === "player-pro"
        ? fees.bounty_player_pro_cents
        : fees.bounty_player_cents;
    if (!fee) return { outcome: "skipped", reason: "no_rate" };
    cents = fee;
  }

  if (await invoiceReversed(stripe, invoice.id)) {
    return { outcome: "skipped", reason: "reversed" };
  }

  const { error } = await admin.from("affiliate_commissions").insert({
    affiliate_id: affiliate.id,
    referred_user_id: userId,
    stripe_invoice_id: invoice.id,
    plan,
    invoice_amount_cents: invoice.amountCents,
    rate_bps: rateBps,
    commission_cents: cents,
    status: "pending",
  });
  if (error?.code === "23505") return { outcome: "duplicate" };
  if (error) throw new Error(`commission write: ${error.message}`);
  return {
    outcome: "written",
    affiliateId: affiliate.id,
    commissionCents: cents,
  };
}

/**
 * The invoice a charge or dispute paid, through its payment intent. The
 * client pins `2025-02-24.acacia`, where a payment intent still names its
 * invoice; the charge's own `invoice` is read first when the payload has it.
 */
export async function invoiceForPayment(
  stripe: Stripe,
  object: Stripe.Charge | Stripe.Dispute,
): Promise<string | null> {
  const direct = expandableId(
    (object as { invoice?: string | { id: string } | null }).invoice ?? null,
  );
  if (direct) return direct;
  const paymentIntent = expandableId(object.payment_intent);
  if (!paymentIntent) return null;
  const intent = (await stripe.paymentIntents.retrieve(paymentIntent)) as {
    invoice?: string | { id: string } | null;
  };
  return expandableId(intent.invoice ?? null);
}

/**
 * Void the commission on a refunded or disputed invoice. One already paid
 * out, or claimed by a payout in flight (`payout.ts`), is left as it is and
 * logged, for whoever reconciles the transfer.
 */
export async function voidInvoiceCommission(params: {
  admin: SupabaseClient;
  invoiceId: string;
  reason: "refunded" | "disputed";
}): Promise<{ voided: number }> {
  const { admin, invoiceId, reason } = params;
  const { data, error } = await admin
    .from("affiliate_commissions")
    .update({ status: "void", voided_reason: reason })
    .eq("stripe_invoice_id", invoiceId)
    .in("status", ["pending", "approved"])
    // A row claimed by a payout in flight (`claim:` in stripe_transfer_id) is
    // being paid out: left as a paid one is, and logged below.
    .is("stripe_transfer_id", null)
    .select("id");
  if (error) throw new Error(`commission void: ${error.message}`);
  const voided = (data ?? []).length;
  if (voided === 0) {
    const { data: rows, error: readError } = await admin
      .from("affiliate_commissions")
      .select("status, stripe_transfer_id")
      .eq("stripe_invoice_id", invoiceId);
    if (readError) throw new Error(`commission read: ${readError.message}`);
    const out = (
      (rows ?? []) as Array<{
        status: string;
        stripe_transfer_id: string | null;
      }>
    ).some(
      (row) =>
        row.status === "paid" ||
        (row.status === "approved" &&
          row.stripe_transfer_id?.startsWith(CLAIM)),
    );
    if (out) {
      console.error("[affiliates] a paid-out commission was refunded", {
        invoiceId,
        reason,
      });
    }
  }
  return { voided };
}
