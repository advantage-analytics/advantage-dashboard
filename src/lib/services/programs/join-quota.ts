import { getMonthlyCapSeconds } from "@/lib/services/splitstep/config";
import { monthlyCapSecondsFor } from "@/lib/services/splitstep/quota";
import { plansHaveBegun } from "@/lib/billing/plans";
import type { Workspace } from "@/lib/workspace/types";

/** What `JoinQuotaNote` prints. Both figures, or neither. */
export type JoinHours =
  | { programHours: number; personalHours: number }
  | { programHours: null; personalHours: null };

/**
 * The two allowances 8.2's footer compares, in hours.
 *
 * Read on the server, from the function `reserveQuota()` asks when it decides
 * whether a submission is refused — so the number a player is shown at the
 * moment they agree to join is the number that will actually be enforced.
 * Which is why it takes the program's org type and its admin-granted
 * `pilot_eligible`: a custom org's allowance is the reduced tier until an
 * admin raises it (`quotaTierFor()`), and quoting a club's invitee the
 * collegiate 75 hours — or an eligible club's invitee the 2 — would break
 * exactly the promise this comment makes.
 *
 * Null once plans begin (January 1, 2027): a team's hours then come from its
 * season or its pilot and a personal account may have none, so the note says
 * whose hours a team match uses and quotes no figure.
 *
 * The one rule: this file is server-only by construction and must stay that
 * way. Pages hand the join components two plain numbers rather than letting
 * them import it, because the modules it reads carry the vendor's internal
 * name and none of that belongs in a client bundle. It lives here rather than
 * in a page so the second surface that shows the footer reads the same
 * numbers instead of copying them.
 */
export function quotaHours(
  tier: Pick<Workspace, "orgType" | "pilotEligible">,
  now: Date = new Date(),
): JoinHours {
  if (plansHaveBegun(now)) return { programHours: null, personalHours: null };
  return {
    programHours: monthlyCapSecondsFor({ kind: "team", ...tier }, now) / 3600,
    personalHours: getMonthlyCapSeconds("individual") / 3600,
  };
}
