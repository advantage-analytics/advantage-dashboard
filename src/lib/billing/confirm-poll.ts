/**
 * Asking `/api/billing/confirm` what a checkout came to, and what the dialog
 * may do next. No browser or Stripe in it, so every ending can be checked
 * (`tests/billing-confirm-poll.spec.ts`).
 *
 * The rule it keeps: Pay is offered again only on the SAME session, and only
 * while Stripe says that session is open and unpaid. One session completes
 * once, so paying it again can never charge twice. A session that expired
 * unpaid can never be paid, so a new one is safe after it. Anything else may
 * have moved money and stays pending.
 */

import {
  PAYMENT_NOT_MADE,
  afterConfirmRefusal,
  type CheckoutResult,
} from "./checkout-view";

/** What the server answered; null when nobody did. */
export type ConfirmAnswer = {
  ok: boolean;
  status: number;
  body: Record<string, unknown> | null;
} | null;

type Purchase = Extract<CheckoutResult, { kind: "hours" | "plan" | "verify" }>;

export type ConfirmOutcome =
  | { kind: "done"; result: Purchase }
  /** A second plan: it is being refunded and never arrives. */
  | { kind: "refused"; message: string }
  /** Not charged, and the same session can still be paid. */
  | { kind: "unpaid"; message: string }
  /** Not charged, and that session no longer can be. */
  | { kind: "expired"; message: string }
  /** Paid but not recorded yet, or nobody knows. */
  | { kind: "pending" };

function purchaseOf(body: Record<string, unknown>): Purchase | null {
  if (body.kind === "hours") {
    return {
      kind: "hours",
      hours: typeof body.hours === "number" ? body.hours : 0,
      seconds: typeof body.seconds === "number" ? body.seconds : 0,
      expiresAt: typeof body.expiresAt === "string" ? body.expiresAt : "",
      // One verified match, bought at Send: the wizard sends on this.
      ...(body.verifiedMatch === true ? { verifiedMatch: true as const } : {}),
    };
  }
  if (body.kind === "verify" && typeof body.matchId === "string") {
    return { kind: "verify", matchId: body.matchId };
  }
  return body.kind === "plan" &&
    (body.plan === "player" || body.plan === "player-pro")
    ? {
        kind: "plan",
        plan: body.plan,
        period: body.period === "yearly" ? "yearly" : "monthly",
      }
    : null;
}

/**
 * Up to `attempts` tries: the payment can settle a moment after Checkout says
 * it is complete, and the webhook may also land first (a no-op here). With
 * `unsure` (Stripe's own answer was lost) the last try's word on the session
 * decides whether Pay may be offered again; without it Stripe said paid, and
 * nothing here takes that back.
 */
export async function pollConfirm(params: {
  ask: () => Promise<ConfirmAnswer>;
  wait: () => Promise<void>;
  attempts: number;
  unsure: boolean;
}): Promise<ConfirmOutcome> {
  const { ask, wait, attempts, unsure } = params;
  let session: { status?: unknown; paymentStatus?: unknown } | null = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await wait();
    const answer = await ask();
    session = null;
    if (answer?.ok && answer.body) {
      const result = purchaseOf(answer.body);
      return result ? { kind: "done", result } : { kind: "pending" };
    }
    const code = answer?.body?.code;
    const next = afterConfirmRefusal(
      answer && {
        status: answer.status,
        code: typeof code === "string" ? code : undefined,
      },
    );
    if (next === "refused") {
      const message = answer?.body?.error;
      return {
        kind: "refused",
        message:
          typeof message === "string" ? message : "You already have a plan.",
      };
    }
    if (next === "pending") return { kind: "pending" };
    const detail = answer?.body?.detail;
    // Only `not_paid` speaks for the session; a 503 does not.
    if (code === "not_paid" && detail && typeof detail === "object") {
      session = detail;
    }
  }
  if (unsure && session?.paymentStatus === "unpaid") {
    if (session.status === "open") {
      return { kind: "unpaid", message: PAYMENT_NOT_MADE };
    }
    if (session.status === "expired") {
      return { kind: "expired", message: PAYMENT_NOT_MADE };
    }
  }
  return { kind: "pending" };
}
