/**
 * Open a checkout: `POST { kind: "plan", plan, period }` for Player or Player
 * Pro, monthly or yearly, or `POST { kind: "hours", hours }` for 1–50 extra
 * hours.
 *
 * `replaces` names the caller's own earlier session, when its payment's answer
 * was lost: it is expired first, so the two can never both be paid.
 *
 * A plan request may carry `code`, a code typed at checkout: checked again
 * here (refused as `invalid_code` / `code_not_allowed`), and saved on the
 * account when the first invoice is paid.
 *
 * Answers `{ clientSecret, sessionId, firstMonthDiscount, referral }` for the
 * Stripe fields in the one checkout dialog — never a redirect
 * (see `services/billing/checkout.ts`). The buyer is this request's own
 * signed-in user; the price, the amount and the first-month discount are the
 * server's, and nothing in the body can name them.
 *
 * Refusal codes: `unauthenticated`, `invalid_request`, `plans_not_on_sale`,
 * `price_not_configured`, `already_subscribed`, `payment_found` (`replaces`
 * was paid), `invalid_code`, `code_not_allowed`, `rate_limited` (too many refused
 * codes, counted with "Apply"'s), `checkout_unavailable`.
 */

import { stripe } from "@/lib/stripe/client";
import { createAdminClient } from "@/lib/supabase/admin";
import { startCheckout } from "@/lib/services/billing/checkout";
import { billingResponse } from "@/lib/services/billing/http";
import { billingRouteContext } from "@/lib/services/billing/route-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const context = await billingRouteContext(request, { body: true });
  if (!context.ok) return context.response;

  const result = await startCheckout({
    stripe,
    admin: createAdminClient(),
    user: context.user,
    body: context.body,
  });
  return billingResponse(result);
}
