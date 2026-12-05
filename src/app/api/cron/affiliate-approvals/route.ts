/**
 * `GET /api/cron/affiliate-approvals` — the daily affiliate run: commissions
 * 60 days old are approved, and rate changes whose day has come are applied.
 * The work is `runAffiliateApprovals` (`services/affiliates/approvals.ts`);
 * this file is the wiring.
 *
 * A `vercel.json` cron, once a day at 07:00 UTC. Vercel crons run in
 * Production only. Excluded from the proxy matcher with the rest of
 * `api/cron`.
 *
 * The service-role client is built only after the bearer has matched, as on
 * the other cron routes, so an unauthorized request never constructs it.
 */

import { runAffiliateApprovals } from "@/lib/services/affiliates/approvals";
import { authorizeCronRequest } from "@/lib/services/cron-auth";
import {
  errorResponse,
  jsonResponse,
  transportError,
} from "@/lib/services/match-video/http";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const auth = authorizeCronRequest(request, process.env.CRON_SECRET);
  if (!auth.ok) {
    if (auth.refusal === "secret_not_configured") {
      console.error(
        "[affiliate-approvals] CRON_SECRET is not set — refusing every call",
      );
    } else {
      console.warn("[affiliate-approvals] refused", { refusal: auth.refusal });
    }
    return errorResponse({
      code: "unauthenticated",
      status: 401,
      message: "Unauthorized",
      detail: auth.refusal,
    });
  }

  try {
    const result = await runAffiliateApprovals(createAdminClient());
    console.info("[affiliate-approvals] ran", { ...result });
    return jsonResponse(result);
  } catch (error) {
    console.error("[affiliate-approvals] failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return errorResponse(transportError("internal_error", "run_failed"));
  }
}
