/**
 * `POST { plan, period }` — move the signed-in user's plan to a smaller one
 * (or from yearly to monthly) when the period they have paid for ends.
 * Nothing is charged. `POST { keep: true }` takes that back while it waits.
 *
 * Answers `{ change }`: the change now waiting (`{ to, on }`), or null. Only
 * the caller's own subscription is ever read; nothing in the body names one.
 *
 * Refusal codes: `unauthenticated`, `invalid_request`, `no_subscription`,
 * `past_due`, `has_schedule`, `plan_ending`, `not_a_change`,
 * `price_not_configured`, `checkout_unavailable`.
 */

import { stripe } from "@/lib/stripe/client";
import { createAdminClient } from "@/lib/supabase/admin";
import { errorResponse, transportError } from "@/lib/services/match-video/http";
import {
  readChangeRequest,
  setPlanChange,
} from "@/lib/services/billing/change";
import { billingResponse } from "@/lib/services/billing/http";
import { billingRouteContext } from "@/lib/services/billing/route-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const context = await billingRouteContext(request, { body: "optional" });
  if (!context.ok) return context.response;

  const asked = readChangeRequest(context.body);
  if (!asked)
    return errorResponse(transportError("invalid_request", "bad_change"));

  const result = await setPlanChange({
    stripe,
    admin: createAdminClient(),
    user: context.user,
    request: asked,
  });
  return billingResponse(result);
}
