/**
 * "Apply" on a code typed at checkout: `POST { code }`. Signed in, same
 * origin. Checks the code and saves nothing; checkout checks it again and the
 * webhook saves it when the first invoice is paid.
 *
 * Answers `{ affiliateType, ownerName, firstMonthGranted }` — never a price.
 *
 * Refusal codes: `unauthenticated`, `rate_limited` (429 after
 * `CODE_REFUSALS_PER_HOUR` refused codes), `invalid_code` (with
 * `reason`: malformed 400, unknown 404, own 409, ended 410),
 * `code_not_allowed` (409), `checkout_unavailable`.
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
