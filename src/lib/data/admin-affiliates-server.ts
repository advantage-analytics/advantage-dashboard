import type { SupabaseClient } from "@supabase/supabase-js";

import { readAllPages } from "@/lib/data/admin-range-read";
import {
  monthKey,
  rateLabel,
  sortAffiliates,
  type AdminAffiliateDetail,
  type AdminAffiliateRow,
  type AdminCommissionRow,
  type AffiliatePay,
  type CommissionedType,
} from "@/lib/data/admin-affiliates-view";
import type {
  CommissionStatus,
  PendingRateChange,
} from "@/lib/services/affiliates/types";
import { requireAdminOrNotFound } from "@/lib/services/programs/admin-guard";
import { affiliateLink } from "@/lib/services/affiliates/link";
import {
  loadPayoutStripe,
  payoutsReady,
  type PayoutStripe,
} from "@/lib/services/affiliates/payout";
import { createAdminClient } from "@/lib/supabase/admin";

/**
 * Admin › Affiliates (boards 5a and 5b): coaches and creators, what they are
 * paid, how many of their referrals pay, and what they earned.
 *
 * Service role, because `affiliates` and `affiliate_commissions` are
 * admin-only and `users` RLS is own-row. Re-runs the admin gate rather than
 * trusting the layout (see `requireAdminOrNotFound()`). Players' invite rows
 * (`type = 'player'`) are not affiliates anyone manages, so they are left out.
 */

/** Rows the detail page lists before "Show all". */
export const COMMISSIONS_SHOWN = 20;

const AFFILIATE_COLUMNS =
  "id, name, email, organization, code, type, active, created_at, rate_bps, higher_rate_bps, higher_rate_threshold, bounty_player_cents, bounty_player_pro_cents, stripe_account_id, pending_rate_change";

interface AffiliateRecord extends Omit<AffiliatePay, "type"> {
  id: string;
  name: string;
  email: string | null;
  organization: string | null;
  code: string;
  type: CommissionedType;
  active: boolean;
  created_at: string;
  stripe_account_id: string | null;
  pending_rate_change: PendingRateChange | null;
}

interface ReferredRecord {
  id: string;
  referred_by_affiliate_id: string;
  plan: string | null;
  plan_status: string | null;
  first_name?: string | null;
  last_name?: string | null;
}

interface CommissionRecord {
  id: string;
  affiliate_id: string;
  referred_user_id: string | null;
  plan: string;
  invoice_amount_cents: number;
  rate_bps: number | null;
  commission_cents: number;
  status: CommissionStatus;
  approved_at: string | null;
  paid_at: string | null;
  voided_reason: string | null;
  created_at: string;
}

/** A referred account that pays now: an active paid plan. */
function isPaying(row: Pick<ReferredRecord, "plan" | "plan_status">): boolean {
  return (
    row.plan !== null && row.plan !== "free" && row.plan_status === "active"
  );
}

function payOf(row: AffiliateRecord): AffiliatePay {
  return {
    type: row.type,
    rate_bps: row.rate_bps,
    higher_rate_bps: row.higher_rate_bps,
    higher_rate_threshold: row.higher_rate_threshold,
    bounty_player_cents: row.bounty_player_cents,
    bounty_player_pro_cents: row.bounty_player_pro_cents,
  };
}

function rowOf(
  affiliate: AffiliateRecord,
  paying: number,
  earnedCents: number,
): AdminAffiliateRow {
  return {
    id: affiliate.id,
    name: affiliate.name,
    type: affiliate.type,
    organization: affiliate.organization,
    code: affiliate.code,
    active: affiliate.active,
    createdAt: affiliate.created_at,
    rate: rateLabel(payOf(affiliate), paying),
    paying,
    earnedCents,
  };
}

export { affiliateLink };

/** Every coach and creator, for the list. */
export async function listAdminAffiliates(
  now: Date = new Date(),
  admin: SupabaseClient = createAdminClient(),
  guard: () => Promise<unknown> = requireAdminOrNotFound,
): Promise<AdminAffiliateRow[]> {
  await guard();
  const { data, error } = await admin
    .from("affiliates")
    .select(AFFILIATE_COLUMNS)
    .in("type", ["coach", "creator"]);
  if (error) throw new Error(`affiliates read: ${error.message}`);
  const affiliates = (data ?? []) as AffiliateRecord[];
  if (affiliates.length === 0) return [];
  const ids = affiliates.map((row) => row.id);

  const referred = await readAllPages<ReferredRecord>(
    admin
      .from("users")
      .select("id, referred_by_affiliate_id, plan, plan_status")
      .in("referred_by_affiliate_id", ids)
      .order("id"),
    "referred accounts read",
  );
  const month = monthKey(now);
  const monthStart = `${month}-01T00:00:00.000Z`;
  const commissions = await readAllPages<
    Pick<
      CommissionRecord,
      "affiliate_id" | "commission_cents" | "status" | "created_at"
    >
  >(
    admin
      .from("affiliate_commissions")
      .select("affiliate_id, commission_cents, status, created_at")
      .in("affiliate_id", ids)
      .gte("created_at", monthStart)
      .order("created_at"),
    "commissions read",
  );

  const paying = new Map<string, number>();
  for (const row of referred) {
    if (isPaying(row)) {
      paying.set(
        row.referred_by_affiliate_id,
        (paying.get(row.referred_by_affiliate_id) ?? 0) + 1,
      );
    }
  }
  const earned = new Map<string, number>();
  for (const row of commissions) {
    if (row.status === "void" || monthKey(row.created_at) !== month) continue;
    earned.set(
      row.affiliate_id,
      (earned.get(row.affiliate_id) ?? 0) + row.commission_cents,
    );
  }

  return sortAffiliates(
    affiliates.map((affiliate) =>
      rowOf(
        affiliate,
        paying.get(affiliate.id) ?? 0,
        earned.get(affiliate.id) ?? 0,
      ),
    ),
  );
}

/**
 * One affiliate's name, for a tab title: a link's prefetch on hover runs the
 * page's metadata, so not `readAdminAffiliate` (referrals, commissions, Stripe).
 */
export async function readAdminAffiliateName(
  id: string,
  options: { admin?: SupabaseClient; guard?: () => Promise<unknown> } = {},
): Promise<string | null> {
  await (options.guard ?? requireAdminOrNotFound)();
  const { data, error } = await (options.admin ?? createAdminClient())
    .from("affiliates")
    .select("name")
    .eq("id", id)
    .in("type", ["coach", "creator"])
    .maybeSingle<{ name: string }>();
  if (error) throw new Error(`affiliate name read: ${error.message}`);
  return data?.name ?? null;
}

/** One coach or creator, for the detail page; null when there is none. */
export async function readAdminAffiliate(
  id: string,
  options: {
    all?: boolean;
    now?: Date;
    admin?: SupabaseClient;
    guard?: () => Promise<unknown>;
    base?: string;
    /** Asked whether payouts are set up; loaded when not given. */
    stripe?: PayoutStripe | null;
  } = {},
): Promise<AdminAffiliateDetail | null> {
  const now = options.now ?? new Date();
  const admin = options.admin ?? createAdminClient();
  await (options.guard ?? requireAdminOrNotFound)();

  const { data, error } = await admin
    .from("affiliates")
    .select(AFFILIATE_COLUMNS)
    .eq("id", id)
    .in("type", ["coach", "creator"])
    .maybeSingle<AffiliateRecord>();
  if (error) throw new Error(`affiliate read: ${error.message}`);
  if (!data) return null;

  const referred = await readAllPages<ReferredRecord>(
    admin
      .from("users")
      .select(
        "id, referred_by_affiliate_id, plan, plan_status, first_name, last_name",
      )
      .eq("referred_by_affiliate_id", id)
      .order("id"),
    "referred accounts read",
  );
  const commissions = await readAllPages<CommissionRecord>(
    admin
      .from("affiliate_commissions")
      .select(
        "id, affiliate_id, referred_user_id, plan, invoice_amount_cents, rate_bps, commission_cents, status, approved_at, paid_at, voided_reason, created_at",
      )
      .eq("affiliate_id", id)
      .order("created_at", { ascending: false }),
    "commissions read",
  );

  const names = new Map(
    referred.map((row) => [
      row.id,
      [row.first_name, row.last_name].filter(Boolean).join(" ").trim() || null,
    ]),
  );
  const paying = referred.filter(isPaying).length;
  const month = monthKey(now);
  let earnedCents = 0;
  let nextPayoutCents = 0;
  let paidToDateCents = 0;
  let firstPaidAt: string | null = null;
  for (const row of commissions) {
    if (row.status !== "void" && monthKey(row.created_at) === month) {
      earnedCents += row.commission_cents;
    }
    if (row.status === "approved") nextPayoutCents += row.commission_cents;
    if (row.status === "paid") {
      paidToDateCents += row.commission_cents;
      if (row.paid_at && (!firstPaidAt || row.paid_at < firstPaidAt)) {
        firstPaidAt = row.paid_at;
      }
    }
  }
  const shown = options.all
    ? commissions
    : commissions.slice(0, COMMISSIONS_SHOWN);

  return {
    ...rowOf(data, paying, earnedCents),
    email: data.email,
    link: affiliateLink(data.code, options.base),
    payoutsReady: await payoutsReady(
      options.stripe === undefined && data.stripe_account_id
        ? await loadPayoutStripe()
        : (options.stripe ?? null),
      data.stripe_account_id,
    ),
    signedUp: referred.length,
    nextPayoutCents,
    paidToDateCents,
    firstPaidAt,
    commissionCount: commissions.length,
    pay: payOf(data),
    pending: data.pending_rate_change,
    commissions: shown.map((row): AdminCommissionRow => ({
      id: row.id,
      paidAt: row.created_at,
      player: row.referred_user_id
        ? (names.get(row.referred_user_id) ?? null)
        : null,
      plan: row.plan,
      invoiceCents: row.invoice_amount_cents,
      rateBps: row.rate_bps,
      commissionCents: row.commission_cents,
      status: row.status,
      approvedAt: row.approved_at,
      paidOutAt: row.paid_at,
      voidedReason: row.voided_reason,
    })),
  };
}
