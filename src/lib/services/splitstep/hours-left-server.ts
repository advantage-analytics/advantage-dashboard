import { createAdminClient } from "@/lib/supabase/admin";
import { peekQuota, type HoursLeft } from "@/lib/services/splitstep/quota";
import type { Workspace } from "@/lib/workspace/types";

/**
 * Video hours left for one workspace, cut down to what the header pill draws.
 *
 * One read for both callers: `/api/splitstep/hours-left` and the dashboard
 * layout, which starts it beside the page so a refresh does not send the
 * browser back for a figure the server could already see. Through the service
 * role because a team's ledger is everybody's rows and `processing_usage` RLS
 * is per-creator — so `active` must be a workspace `getWorkspaceContext()`
 * resolved for the signed-in viewer, never one named by the caller.
 *
 * Advisory, like every peek: `reserveQuota()` at submit time still decides.
 */
export async function readHoursLeft(active: Workspace): Promise<HoursLeft> {
  const peek = await peekQuota(createAdminClient(), active);
  return {
    workspaceId: active.id,
    remainingSeconds: peek.freeRemainingSeconds,
    // The peek's own cap: one `allowanceFor()` answer for the figure, the
    // window it was read over and the date it turns over.
    capSeconds: peek.capSeconds,
    creditSeconds: peek.creditSeconds,
    grantedSeconds: peek.grantedSeconds,
    nextCreditExpiresAt: peek.nextCreditExpiresAt,
    resetsOn: peek.resetsOn,
    // For the upload wizard's re-read once a failed payment is fixed.
    pastDue: peek.pastDue === true,
    ...(peek.freeMatchSeconds
      ? { freeMatchSeconds: peek.freeMatchSeconds }
      : {}),
  };
}
