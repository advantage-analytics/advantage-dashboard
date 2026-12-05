/**
 * Stripe Connect Express onboarding for affiliates (T12, board 7's Payouts
 * card) — server only.
 *
 * A coach or creator affiliate gets one Express account, made the first time
 * they press "Set up payouts" and stored on their `affiliates` row
 * (`stripe_account_id`). Stripe's own form takes their bank and tax details:
 * we keep none of it, and Stripe files their 1099. Everything is keyed by the
 * signed-in user's own id, never by anything they send.
 *
 * `stripe_account_id` has no grant to `authenticated`
 * (20261205051919_affiliate_column_grants.sql), so the row is read and written
 * with the service-role client.
 */

import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { AffiliateType } from "./types";

/** Where Stripe's form sends them back, and where an expired link restarts. */
export const PAYOUTS_PATH = "/dashboard/settings/affiliate";

export type ConnectStripe = Pick<Stripe, "accounts" | "accountLinks">;

interface PayoutAffiliate {
  id: string;
  email: string | null;
  type: AffiliateType;
  active: boolean;
  stripe_account_id: string | null;
}

export type PayoutSetupResult =
  | { ok: true; url: string }
  | { ok: false; code: "no_affiliate" | "stripe_failed"; message: string };

const NO_AFFILIATE: PayoutSetupResult = {
  ok: false,
  code: "no_affiliate",
  message: "Payouts are for coach and creator affiliates.",
};

/** The caller's own active coach or creator row, or null. */
async function readPayoutAffiliate(
  admin: SupabaseClient,
  userId: string,
): Promise<PayoutAffiliate | null> {
  const { data, error } = await admin
    .from("affiliates")
    .select("id, email, type, active, stripe_account_id")
    .eq("user_id", userId)
    .maybeSingle<PayoutAffiliate>();
  if (error) throw new Error(`payout affiliate read: ${error.message}`);
  if (!data || !data.active) return null;
  return data.type === "coach" || data.type === "creator" ? data : null;
}

/**
 * The affiliate's Express account id: the stored one, or a new account,
 * stored when the row still has none. The create call is idempotent on the
 * affiliate's id, so two presses at once make one account in Stripe; the
 * write only fills an empty column, so a second press never replaces it.
 */
async function ensureAccount(
  admin: SupabaseClient,
  stripe: ConnectStripe,
  affiliate: PayoutAffiliate,
): Promise<string> {
  if (affiliate.stripe_account_id) return affiliate.stripe_account_id;
  const account = await stripe.accounts.create(
    {
      type: "express",
      ...(affiliate.email ? { email: affiliate.email } : {}),
      capabilities: { transfers: { requested: true } },
      metadata: { affiliate_id: affiliate.id },
    },
    { idempotencyKey: `affiliate-connect-${affiliate.id}` },
  );
  const { data, error } = await admin
    .from("affiliates")
    .update({ stripe_account_id: account.id })
    .eq("id", affiliate.id)
    .is("stripe_account_id", null)
    .select("stripe_account_id");
  if (error) throw new Error(`payout account save: ${error.message}`);
  if (data && data.length > 0) return account.id;
  // Another press stored one first: use what the row holds.
  const { data: stored, error: rereadError } = await admin
    .from("affiliates")
    .select("stripe_account_id")
    .eq("id", affiliate.id)
    .maybeSingle<{ stripe_account_id: string | null }>();
  if (rereadError)
    throw new Error(`payout account read: ${rereadError.message}`);
  return stored?.stripe_account_id ?? account.id;
}

/**
 * "Set up payouts": the caller's Express account (made when there is none)
 * and a one-time link into Stripe's form. Its return and refresh URLs both
 * come back to Settings › Affiliate.
 */
export async function startPayoutSetup(params: {
  admin: SupabaseClient;
  stripe: ConnectStripe;
  userId: string | null;
  /** The site origin, `https://…`, no trailing slash. */
  origin: string;
}): Promise<PayoutSetupResult> {
  if (!params.userId) return NO_AFFILIATE;
  const affiliate = await readPayoutAffiliate(params.admin, params.userId);
  if (!affiliate) return NO_AFFILIATE;
  try {
    const account = await ensureAccount(params.admin, params.stripe, affiliate);
    const back = `${params.origin}${PAYOUTS_PATH}`;
    const link = await params.stripe.accountLinks.create({
      account,
      type: "account_onboarding",
      refresh_url: back,
      return_url: back,
    });
    return { ok: true, url: link.url };
  } catch (error) {
    console.error("[affiliates] payout setup failed", {
      affiliateId: affiliate.id,
      message: error instanceof Error ? error.message : String(error),
    });
    return {
      ok: false,
      code: "stripe_failed",
      message: "Stripe didn't answer. Try again in a moment.",
    };
  }
}

/** What the Payouts card shows. */
export type PayoutState =
  | { kind: "none" }
  /** An account exists but Stripe can't pay it yet: the form isn't done. */
  | { kind: "incomplete" }
  /** Stripe pays it out: "Chase checking ••4410". */
  | { kind: "ready"; bank: string | null }
  /** Stripe didn't answer; the card says so and offers nothing. */
  | { kind: "unknown" };

/** "Chase ••4410", from the account's first bank account. */
function bankLine(account: Stripe.Account): string | null {
  const external = account.external_accounts?.data?.[0];
  if (!external || external.object !== "bank_account") return null;
  const bank = external as Stripe.BankAccount;
  return (
    [bank.bank_name, bank.last4 ? `••${bank.last4}` : null]
      .filter(Boolean)
      .join(" ") || null
  );
}

/** The caller's payout state, from their row and Stripe. Never throws. */
export async function readPayoutState(params: {
  admin: SupabaseClient;
  stripe: Pick<Stripe, "accounts">;
  userId: string;
}): Promise<PayoutState> {
  try {
    const affiliate = await readPayoutAffiliate(params.admin, params.userId);
    if (!affiliate?.stripe_account_id) return { kind: "none" };
    const account = await params.stripe.accounts.retrieve(
      affiliate.stripe_account_id,
    );
    return account.payouts_enabled
      ? { kind: "ready", bank: bankLine(account) }
      : { kind: "incomplete" };
  } catch (error) {
    console.error("[affiliates] payout state read failed", {
      message: error instanceof Error ? error.message : String(error),
    });
    return { kind: "unknown" };
  }
}

/**
 * "Manage in Stripe": a one-time sign-in link to the affiliate's Express
 * dashboard, for an account that exists.
 */
export async function payoutDashboardLink(params: {
  admin: SupabaseClient;
  stripe: Pick<Stripe, "accounts">;
  userId: string | null;
}): Promise<PayoutSetupResult> {
  if (!params.userId) return NO_AFFILIATE;
  const affiliate = await readPayoutAffiliate(params.admin, params.userId);
  if (!affiliate?.stripe_account_id) return NO_AFFILIATE;
  try {
    const link = await params.stripe.accounts.createLoginLink(
      affiliate.stripe_account_id,
    );
    return { ok: true, url: link.url };
  } catch (error) {
    console.error("[affiliates] payout dashboard link failed", {
      affiliateId: affiliate.id,
      message: error instanceof Error ? error.message : String(error),
    });
    return {
      ok: false,
      code: "stripe_failed",
      message: "Stripe didn't answer. Try again in a moment.",
    };
  }
}
