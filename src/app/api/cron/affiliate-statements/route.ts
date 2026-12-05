/**
 * `GET /api/cron/affiliate-statements` — the monthly statement to every coach
 * and creator affiliate with last month's activity (board 6). The work is
 * `runAffiliateStatements` (`services/affiliates/statements.ts`); this file
 * is the wiring.
 *
 * A `vercel.json` cron on the 1st at 08:00 UTC, after the 07:00 approvals
 * run, so the statement's "going to your bank" includes what that run just
 * approved. It runs again on the 2nd and 3rd: only a statement whose send
 * failed goes out then. Vercel crons run in Production only. Excluded from the proxy
 * matcher with the rest of `api/cron`.
 *
 * The service-role client is built only after the bearer has matched, as on
 * the other cron routes, so an unauthorized request never constructs it.
 */

import { loadPayoutStripe } from "@/lib/services/affiliates/payout";
import { runAffiliateStatements } from "@/lib/services/affiliates/statements";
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
        "[affiliate-statements] CRON_SECRET is not set — refusing every call",
      );
    } else {
      console.warn("[affiliate-statements] refused", {
        refusal: auth.refusal,
      });
    }
    return errorResponse({
      code: "unauthenticated",
      status: 401,
      message: "Unauthorized",
      detail: auth.refusal,
    });
  }

  try {
    const result = await runAffiliateStatements({
      admin: createAdminClient(),
      stripe: await loadPayoutStripe(),
    });
    console.info("[affiliate-statements] ran", { ...result });
    return jsonResponse(result);
  } catch (error) {
    console.error("[affiliate-statements] failed", {
      error: error instanceof Error ? error.message : String(error),
    });
    return errorResponse(transportError("internal_error", "run_failed"));
  }
}
