/**
 * The browser's side of a plan change that waits for renewal
 * (`/api/billing/change`): ask for it, or take it back.
 */

import type { PlanAt } from "./plan-change";

export type PlanChangeAnswer = { ok: true } | { ok: false; message: string };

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
    if (response.ok) return { ok: true };
    const answer = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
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
