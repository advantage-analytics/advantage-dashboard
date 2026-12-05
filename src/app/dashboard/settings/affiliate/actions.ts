"use server";

import {
  payoutDashboardLink,
  startPayoutSetup,
  type PayoutSetupResult,
} from "@/lib/services/affiliates/connect";
import { siteUrl } from "@/lib/site-url";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthUser } from "@/lib/supabase/auth-user-server";

/**
 * Settings › Affiliate's Payouts card (T12). Both actions act on the signed-in
 * user's own affiliate row only; the id comes from the session, never from
 * the caller. Each answers a one-time Stripe URL the card opens.
 */

/** "Set up payouts": Stripe's onboarding form for their Express account. */
export async function setUpPayouts(): Promise<PayoutSetupResult> {
  const user = await getAuthUser();
  const { stripe } = await import("@/lib/stripe/client");
  return startPayoutSetup({
    admin: createAdminClient(),
    stripe,
    userId: user?.id ?? null,
    origin: siteUrl(),
  });
}

/** "Manage in Stripe": a sign-in link to their Express dashboard. */
export async function manageInStripe(): Promise<PayoutSetupResult> {
  const user = await getAuthUser();
  const { stripe } = await import("@/lib/stripe/client");
  return payoutDashboardLink({
    admin: createAdminClient(),
    stripe,
    userId: user?.id ?? null,
  });
}
