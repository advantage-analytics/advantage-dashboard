/**
 * `POST {}` — cancel the signed-in user's plan at the end of what they have
 * paid for. `POST { keep: true }` takes that back while it can be.
 *
 * Answers `{ ends, on }`: whether the plan now ends, and when. Only the
 * caller's own subscription is ever read; nothing in the body names one.
 *
 * Refusal codes: `unauthenticated`, `invalid_request`, `no_subscription`,
 * `past_due`, `has_schedule`, `checkout_unavailable`.
 */

import { stripe } from "@/lib/stripe/client";
import { createAdminClient } from "@/lib/supabase/admin";
import { errorResponse, transportError } from "@/lib/services/match-video/http";
import {
  readCancelRequest,
  setPlanEnding,
} from "@/lib/services/billing/cancel";
import { billingResponse } from "@/lib/services/billing/http";
import { billingRouteContext } from "@/lib/services/billing/route-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request): Promise<Response> {
  const context = await billingRouteContext(request, { body: "optional" });
  if (!context.ok) return context.response;

  const asked = readCancelRequest(context.body);
  if (!asked)
    return errorResponse(transportError("invalid_request", "bad_keep"));

  const result = await setPlanEnding({
    stripe,
    admin: createAdminClient(),
    user: context.user,
    keep: asked.keep,
  });
  return billingResponse(result);
}
