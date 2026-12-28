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
 * - A team on a season or pilot: on and locked. Every college match is,
 *   scouting film included.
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
   * Scouting film. A team on a season or pilot gets the same locked card as
   * its other matches: analysts verify its film like every team match
   * (decided 2026-12-28; neither `label_review_eligibility()` nor the
   * automatic To do leaves scouting out). Anywhere else, no card.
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
   * Plan hours left in the window (a Player's are AI). With enough to cover
   * the video, a Player pays for the check alone, on top of them.
   */
  planLeftSeconds?: number;
  /** The longest video an unspent paid check covers (`readCheckSeconds`). */
  checkSeconds?: number;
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
      /** What the upload sends. */
      send: boolean;
      /** The check alone is charged: the analysis comes off plan hours. */
      onPlanHours?: true;
    };

export const VERIFY_SWITCH_TITLE = "Have a person verify this match";
export const VERIFY_LOCKED_TITLE = "A person verifies this match";
/** The switch's accessible name. */
export const VERIFY_SWITCH_LABEL = "Verify this match";

export function verifyOffer(input: VerifyOfferInput): VerifyOffer {
  if (input.admin || !input.windowed) {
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
  // Scouting film is a team's: nobody else is offered a check of it.
  if (input.scouting) return { kind: "none" };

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
  // A Player whose plan hours cover the video pays for the check alone, on
  // top of them (the reservation draws the analysis from plan hours); with
  // that check already paid, nothing. Anyone else pays for the whole match.
  const onPlanHours =
    !covered &&
    input.plan === "player" &&
    input.neededSeconds > 0 &&
    (input.planLeftSeconds ?? 0) >= input.neededSeconds;
  const checkPaid =
    onPlanHours && (input.checkSeconds ?? 0) >= input.neededSeconds;
  const matchCents = verifiedMatchPriceCents(
    input.neededSeconds,
    false,
    onPlanHours,
  );
  const price = formatUsdCents(matchCents);
  // What the row says, switched on and off.
  const [onLine, offLine] = covered
    ? [
        `Uses ${length} of your ${formatHoursLong(input.verifiedCreditSeconds)} verified hours · Nothing to pay`,
        `Every point checked and marked Verified by Advantage · Uses ${length} of your verified hours`,
      ]
    : checkPaid
      ? [
          `Paid for · Uses ${length} of your plan hours · Shows Verification pending until done`,
          `Every point checked and marked Verified by Advantage · Paid for, uses ${length} of your plan hours`,
        ]
      : onPlanHours
        ? [
            `Verified by Advantage · ${price} on top of ${length} of your plan hours · Shows Verification pending until done`,
            `Every point checked and marked Verified by Advantage · ${price} on top of your plan hours`,
          ]
        : [
            `Verified by Advantage · ${price} for this match · Shows Verification pending until done`,
            `Every point checked and marked Verified by Advantage · ${price} for this match`,
          ];
  const line = on ? onLine : offLine;
  return {
    kind: "switch",
    on,
    title: VERIFY_SWITCH_TITLE,
    line,
    payCents: on && !covered && !checkPaid ? matchCents : null,
    send: on,
    ...(onPlanHours ? { onPlanHours: true as const } : {}),
  };
}

/** The Send label while the switch asks for a payment. */
export function verifySendLabel(offer: VerifyOffer): string | null {
  return offer.kind === "switch" && offer.payCents !== null
    ? `Pay ${formatUsdCents(offer.payCents)} and send`
    : null;
}
