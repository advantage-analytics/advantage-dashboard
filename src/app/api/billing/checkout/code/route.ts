/**
 * Check a code typed at checkout and save it on the account:
 * `POST { code }`. Signed in, same origin, `CODE_ATTEMPTS_PER_HOUR` tries per
 * account per hour.
 *
 * Answers `{ affiliateType, firstMonthGranted }`. The price is never in this
 * answer: the dialog opens checkout again and shows what that answer says.
 *
 * Refusal codes: `unauthenticated`, `rate_limited` (429), `invalid_code`
 * (400 malformed, 404 unknown, inactive or your own), `code_not_allowed`
 * (409: already has a code, or has paid before), `checkout_unavailable`.
 * See `services/billing/checkout-code.ts`.
 */

import { createAdminClient } from "@/lib/supabase/admin";
import { databaseCodeAttemptLimiter } from "@/lib/services/affiliates/code-attempts";
import { applyCheckoutCode } from "@/lib/services/billing/checkout-code";
import { billingResponse } from "@/lib/services/billing/http";
import { billingRouteContext } from "@/lib/services/billing/route-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const context = await billingRouteContext(request, { body: true });
  if (!context.ok) return context.response;

  const admin = createAdminClient();
  const result = await applyCheckoutCode({
    admin,
    user: context.user,
    body: context.body,
    limiter: databaseCodeAttemptLimiter(admin),
  });
  return billingResponse(result);
}
