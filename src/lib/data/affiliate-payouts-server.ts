import {
  readPayoutState,
  type PayoutState,
} from "@/lib/services/affiliates/connect";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthUser } from "@/lib/supabase/auth-user-server";

/**
 * Settings › Affiliate's Payouts card state for the signed-in user (T12).
 * The one service-role read on that page: `affiliates.stripe_account_id` has
 * no grant to `authenticated` (20261205051919_affiliate_column_grants.sql), so
 * the user's own row is read by their session's id with the service role, and
 * Stripe is asked whether the account pays out. Everything else on the page
 * stays on the viewer's session (`affiliate-server.ts`).
 */
export async function readOwnPayoutState(): Promise<PayoutState> {
  const user = await getAuthUser();
  if (!user) return { kind: "none" };
  let stripe;
  try {
    // Throws without STRIPE_SECRET_KEY: the card says Stripe isn't answering
    // rather than the whole page failing.
    ({ stripe } = await import("@/lib/stripe/client"));
  } catch {
    return { kind: "unknown" };
  }
  return readPayoutState({
    admin: createAdminClient(),
    stripe,
    userId: user.id,
  });
}
