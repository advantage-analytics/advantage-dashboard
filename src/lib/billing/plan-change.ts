/**
 * Moves to a smaller plan, or from yearly to monthly: the changes that wait
 * for the current period to end and charge nothing today (the landing page's
 * "downgrades take effect at renewal"). A bigger plan is an upgrade, which is
 * immediate (`upgrade.ts`); Free is a cancellation (`cancel.ts`).
 *
 * Pure, safe on the client.
 */

import type { PlanPeriod } from "@/lib/billing/plans";
import type { PaidPlanId } from "@/lib/stripe/prices";

export interface PlanAt {
  plan: PaidPlanId;
  period: PlanPeriod;
}

/**
 * Where an account on `current` may move at renewal, or null when there is
 * nowhere down to go:
 *
 *  - Player Verified (monthly only) → Player, monthly;
 *  - Player, yearly → Player, monthly.
 *
 * Player monthly has nothing smaller but Free.
 */
export function changeAtRenewalFor(current: PlanAt): PlanAt | null {
  if (current.plan === "player-pro") {
    return { plan: "player", period: "monthly" };
  }
  if (current.plan === "player" && current.period === "yearly") {
    return { plan: "player", period: "monthly" };
  }
  return null;
}

export function samePlanAt(a: PlanAt | null, b: PlanAt | null): boolean {
  return a !== null && b !== null && a.plan === b.plan && a.period === b.period;
}
