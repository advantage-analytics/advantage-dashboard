/**
 * The last step's verify switch (pricing 2027, option E): whether a person
 * checks this match, and what that costs. Pure, so the card, the footer's
 * Send label and the submit read one answer.
 *
 * - Player and Free: a switch, off by default (AI analysis). On, it spends
 *   verified hours when the account holds enough, and is otherwise one
 *   verified match paid for at Send ("Pay $X and send"). A paid match no
 *   upload has used yet turns it on by itself: the player bought it for this.
 * - Player Verified: on and locked. Every match is verified by the plan.
 * - A team on a season or pilot: on and locked. Every college match is.
 * - Anyone else (before plans, an import, an admin's hours, a custom org):
 *   no card, and the upload sends no answer, so the plan decides.
 *
 * The server decides at Send (`reserve_plan_personal_quota`'s `p_verify`):
 * this only says what the player is offered and what the wizard sends.
 */

import {
  formatUsdCents,
  verifiedMatchPriceCents,
  type PersonalPlanId,
} from "@/lib/billing/plans";
import { formatHoursLong } from "@/lib/data/usage-format";
import type { AllowanceKind } from "@/lib/services/splitstep/allowance";

export interface VerifyOfferInput {
  workspaceKind: "personal" | "team";
  /**
   * Scouting film: no card. Nothing has ever queued film for a labeller, so
   * the card would promise a check that may not happen.
   */
  scouting?: boolean;
  /** The billed account's plan; ignored for a team. */
  plan: PersonalPlanId;
  /** The billed allowance's kind, and whether plans (windows) apply to it. */
  allowanceKind: AllowanceKind;
  windowed: boolean;
  /** An admin console upload: never offered, the target's plan decides. */
  admin: boolean;
  /** What this video costs: the trimmed, billable length. */
  neededSeconds: number;
  /** Unspent, unexpired verified extra hours (`video_credits.kind`). */
  verifiedCreditSeconds: number;
  /** A paid verified match that no upload has used yet. */
  paidMatch: boolean;
  /**
   * Hours that would cover this video's AI analysis: the plan's hours left
   * plus AI extra hours, or the free first match when it is long enough.
   * Enough of them, and Verify costs the check alone, paid after Send.
   */
  aiCoveredSeconds?: number;
  /** The player's own answer; null until they touch the switch. */
  chosen: boolean | null;
}

export type VerifyOffer =
  /** No card: the upload sends no answer. */
  | { kind: "none" }
  /** On and locked. `send` is what the upload sends (null for a team). */
  | { kind: "locked"; title: string; line: string; send: true | null }
  | {
      kind: "switch";
      on: boolean;
      title: string;
      line: string;
      /** The price to pay at Send, or null when nothing is owed. */
      payCents: number | null;
      /**
       * The account's own hours cover the analysis, so the match is SENT on
       * those and the check (`payCents`, at the covered rate) is paid for
       * right after, for that match. The upload itself sends "not verified".
       */
      afterSend?: boolean;
      /** What the upload sends. */
      send: boolean;
    };

export const VERIFY_SWITCH_TITLE = "Have a person verify this match";
export const VERIFY_LOCKED_TITLE = "A person verifies this match";
/** The switch's accessible name. */
export const VERIFY_SWITCH_LABEL = "Verify this match";

export function verifyOffer(input: VerifyOfferInput): VerifyOffer {
  if (input.admin || !input.windowed || input.scouting) {
    return { kind: "none" };
  }
  const length = formatHoursLong(input.neededSeconds);

  if (input.workspaceKind === "team") {
    if (input.allowanceKind !== "season" && input.allowanceKind !== "pilot") {
      return { kind: "none" };
    }
    return {
      kind: "locked",
      title: VERIFY_LOCKED_TITLE,
      line: `Every team match is Verified by Advantage · Uses ${length} of season hours`,
      send: null,
    };
  }

  if (input.allowanceKind !== "plan" && input.allowanceKind !== "none") {
    return { kind: "none" };
  }

  // Every Player Verified match is checked by a person: locked on, whatever
  // hours the account holds. Short of verified hours, Send asks for them.
  if (input.plan === "player-pro") {
    return {
      kind: "locked",
      title: VERIFY_LOCKED_TITLE,
      line: `Included in Player Verified · Uses ${length} of your verified hours`,
      send: true,
    };
  }

  const on = input.chosen ?? input.paidMatch;
  const covered =
    input.neededSeconds > 0 &&
    input.verifiedCreditSeconds >= input.neededSeconds;
  // With hours of their own for the analysis, only the check is charged, on
  // top of those hours. A paid match already bought covers both.
  const onOwnHours =
    !covered &&
    !input.paidMatch &&
    input.neededSeconds > 0 &&
    (input.aiCoveredSeconds ?? 0) >= input.neededSeconds;
  const matchCents = verifiedMatchPriceCents(
    input.neededSeconds,
    false,
    onOwnHours,
  );
  const price = formatUsdCents(matchCents);
  const forThis = onOwnHours
    ? `${price} for this match, on top of ${length} of your hours`
    : `${price} for this match`;
  const line = covered
    ? on
      ? `Uses ${length} of your ${formatHoursLong(input.verifiedCreditSeconds)} verified hours · Nothing to pay`
      : `Every point checked and marked Verified by Advantage · Uses ${length} of your verified hours`
    : on
      ? `Verified by Advantage · ${forThis} · Shows Verification pending until done`
      : `Every point checked and marked Verified by Advantage · ${forThis}`;
  const afterSend = on && onOwnHours;
  return {
    kind: "switch",
    on,
    title: VERIFY_SWITCH_TITLE,
    line,
    payCents: on && !covered ? matchCents : null,
    ...(afterSend ? { afterSend: true } : {}),
    // Sent on the account's own hours: the check is bought apart from them.
    send: on && !afterSend,
  };
}

/** The Send label while the switch asks for a payment. */
export function verifySendLabel(offer: VerifyOffer): string | null {
  if (offer.kind !== "switch" || offer.payCents === null) return null;
  return offer.afterSend
    ? `Send, then pay ${formatUsdCents(offer.payCents)}`
    : `Pay ${formatUsdCents(offer.payCents)} and send`;
}
