/**
 * The browser's side of a plan change that waits for renewal
 * (`/api/billing/change`): ask for it, or take it back.
 */

import type { ScheduledChange } from "./checkout-view";
import type { PlanAt } from "./plan-change";

export type PlanChangeAnswer =
  /** The change now waiting at Stripe, or null when none is. */
  { ok: true; change: ScheduledChange | null } | { ok: false; message: string };

async function post(
  body: Record<string, unknown>,
  failed: string,
): Promise<PlanChangeAnswer> {
  try {
    const response = await fetch("/api/billing/change", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const answer = (await response.json().catch(() => null)) as {
      change?: { to?: PlanAt; on?: string } | null;
      error?: string;
    } | null;
    if (response.ok) {
      const change = answer?.change;
      return {
        ok: true,
        change:
          change?.to && change.on
            ? { to: change.to, effectiveOn: change.on.slice(0, 10) }
            : null,
      };
    }
    return {
      ok: false,
      message: answer?.error ?? `${failed} Try again in a moment.`,
    };
  } catch {
    return {
      ok: false,
      message: `${failed} Check your connection and try again.`,
    };
  }
}

/** Move to `to` when the current period ends. Nothing is charged. */
export function requestPlanChange(to: PlanAt): Promise<PlanChangeAnswer> {
  return post(
    { plan: to.plan, period: to.period },
    "The change couldn't be scheduled.",
  );
}

/** Take a waiting change back: the plan renews as it is. */
export function keepPlanAsIs(): Promise<PlanChangeAnswer> {
  return post({ keep: true }, "The plan couldn't be kept.");
}
