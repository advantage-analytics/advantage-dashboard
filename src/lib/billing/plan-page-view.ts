/**
 * What Settings › Plan says once plans are on sale — the Video hours figure
 * and its one line, and the Plan card's rows — as data, so the rows each
 * plan gets can be checked without rendering (`tests/plan-page-view.spec.ts`).
 *
 * Two cards for every player, so the page reads as one page with different
 * values: Free's "Choose a plan" sits where a subscriber's "Upgrade" sits.
 * No meter here; the meter and the history live on Usage.
 *
 * A monthly subscriber also has a Pay yearly row. After a failed renewal
 * (`billing.status === "past_due"`) the plan stays: its row and the Video
 * hours line say so, the row's action is Update card, and no plan change is
 * offered until the card is fixed.
 *
 * Client-safe and pure. Every figure is the plan module's.
 */

import { changeAtRenewalFor } from "./plan-change";
import { formatHoursLong, isUnlimitedCap } from "@/lib/data/usage-format";
import {
  hoursLeftLabel,
  totalLeftLabel,
  utcDayLabel,
  type CheckoutMode,
  type ScheduledChange,
} from "./checkout-view";
import type { PlanBilling } from "./plan-fields";
import type { HoursLot } from "./video-hours-view";
import type { PlanIntent } from "./plan-intent";
import {
  ASK_QUESTIONS_PER_MONTH,
  EXTRA_HOUR_VALIDITY_MONTHS,
  YEARLY_FREE_MONTHS,
  planPrice,
  extraHourRate,
  personalPlan,
  planHeadline,
  planHoursLine,
  usd,
  formatUsdCents,
  type PersonalPlanId,
  type PlanPeriod,
} from "./plans";

/**
 * What Stripe says happens at the end of the current period
 * (`readPlanRenewal()`). `ends` carries the day when it is not the period's
 * end; `unknown` is a read that did not come back, and promises neither.
 */
export type PlanRenewal =
  | {
      kind: "renews";
      /**
       * What the subscription itself charges at renewal, in cents before
       * tax: its own Price (a founding price stays locked to it) less a code
       * still running then. Left out where it could not be read, and the
       * line falls back to the plan's list price.
       */
      amountCents?: number;
      /** A move to a smaller plan (or to monthly) waiting for this renewal. */
      change?: ScheduledChange;
    }
  | { kind: "ends"; on: string | null }
  | { kind: "unknown" };

export interface PlanPageInput {
  /** `planFor(users.plan).id`. */
  plan: PersonalPlanId;
  billing: PlanBilling;
  /** Left out (the design preview): the plan renews. */
  renewal?: PlanRenewal;
  /** `VideoAllowance.kind` for the viewer's personal workspace. */
  allowanceKind: string;
  capSeconds: number;
  /** Hours left in the window that are not extra hours. */
  planLeftSeconds: number;
  /** Extra hours (credits) left. */
  extraSeconds: number;
  /** When the soonest extra hours expire, an ISO instant. */
  nextExtraExpiresAt: string | null;
  /** When the window turns over — "Feb 14" — or null. */
  resetsOn: string | null;
  /** The beta's last day — "Dec 31, 2026" — for an account still on it. */
  freeEnds: string;
  /**
   * Usable extra hours, lot by lot with their kind (`buildVideoHours()`).
   * Absent (the design preview): the single-figure Video hours card.
   */
  lots?: readonly HoursLot[];
  /**
   * A Free account's first match is still unused: the free-match tile takes
   * the Video hours card's place and holds the page's one primary button.
   */
  freeMatchOpen?: boolean;
  /**
   * MOCK ONLY — set by `/design/plans-2027` and by nothing else. How the plan
   * row would carry a change at renewal, before that is built.
   */
  mock?: PlanPageMock;
}

/**
 * MOCK ONLY. `change-plan`: the plan row offers a quiet "Change plan", which
 * is where the change dialog would open from. `scheduled`: a change is
 * waiting for renewal, and the row says so and offers to keep the plan.
 */
export type PlanPageMock =
  | { kind: "change-plan"; change: ScheduledChange }
  | { kind: "scheduled"; change: ScheduledChange };

/**
 * What Settings › Plan says of a failed renewal, on the plan row and on the
 * Video hours card: the plan stays, this month's hours wait on the card.
 */
export const PLAN_PAST_DUE_LINE =
  "Payment failed. Update your card to get this month's hours.";

export type PlanPageAction =
  | {
      kind: "dialog";
      label: string;
      tone: "primary" | "outline";
      mode: CheckoutMode;
    }
  | {
      kind: "portal";
      label: string;
      tone: "primary" | "outline";
      /** Drawn with the arrow of a control that leaves the page. */
      arrow?: true;
    }
  /** Asks first (`cancelCopy()`), then ends the plan at the period's end. */
  | { kind: "cancel"; label: string; copy: CancelCopy }
  /** Takes a cancellation back. */
  | { kind: "keep"; label: string }
  /** Takes back a change that waits for renewal (`/api/billing/change`). */
  | { kind: "keep-change"; label: string }
  /**
   * MOCK ONLY: a quiet text action. With a `mode` it opens the checkout
   * dialog on it; without, it does nothing. `buildPlanPage()` makes one only
   * from `PlanPageInput.mock`.
   */
  | { kind: "quiet"; label: string; mode?: CheckoutMode };

/** "Cancel Player?": what ending the plan costs and leaves alone. */
export interface CancelCopy {
  title: string;
  contract: string;
  keep: string;
  /** "Until then nothing changes, and you keep **3h 12m** of video hours." */
  until: { lead: string; hours: string | null; rest: string };
  /** What Free includes. */
  after: string;
}

export interface PlanPageRow {
  id: "plan" | "yearly" | "extra" | "billing" | "cancel";
  label: string;
  /** A grey `StatePill` beside the label ("Monthly"). */
  pill?: string;
  description: string;
  action?: PlanPageAction;
}

export interface PlanPageView {
  hours: { figure: string; unit: string; line: string };
  rows: PlanPageRow[];
}

/** When the plan ends if it is cancelled now, or is ending already. */
function endDay(
  input: PlanPageInput,
  withYear = input.billing.period === "yearly",
): string | null {
  const ends = input.renewal?.kind === "ends" ? input.renewal.on : null;
  const on = ends ?? input.billing.periodEnd;
  return on ? utcDayLabel(on, withYear) : null;
}

/**
 * The day the hours reset, or null when the plan ends that day instead: a
 * canceled plan has no reset to promise, here or in the dialog it opens.
 */
export function hoursResetDay(input: PlanPageInput): string | null {
  const ends =
    input.renewal?.kind === "ends" && endDay(input, false) === input.resetsOn;
  return ends ? null : input.resetsOn;
}

/** "Resets May 14" / "Ends May 14" for the plan's month, or null. */
export function resetNote(input: PlanPageInput): string | null {
  return input.resetsOn
    ? `${hoursResetDay(input) ? "Resets" : "Ends"} ${input.resetsOn}`
    : null;
}

/** "**Player ends May 14.** You won't be charged again." Null when it renews. */
export function endingNote(
  input: PlanPageInput,
): { lead: string; rest: string } | null {
  if (input.plan === "free" || input.renewal?.kind !== "ends") return null;
  const day = endDay(input);
  return {
    lead: `${personalPlan(input.plan).name} ends ${day ?? "soon"}.`,
    rest: "You won't be charged again.",
  };
}

function cancelCopy(input: PlanPageInput, name: string): CancelCopy {
  const day = endDay(input);
  // Hours are monthly on a yearly plan too, so what is left now says nothing
  // about the months still paid for.
  const hours =
    input.billing.period === "monthly" &&
    input.allowanceKind === "plan" &&
    input.planLeftSeconds > 0
      ? hoursLeftLabel(input.planLeftSeconds)
      : null;
  return {
    title: `Cancel ${name}?`,
    contract: `${name} ends ${day ?? "when the time you've paid for does"} and you won't be charged again.`,
    keep: `Keep ${name}`,
    until: hours
      ? {
          lead: "Until then nothing changes, and you keep ",
          hours,
          rest: " of video hours.",
        }
      : { lead: "Until then nothing changes.", hours: null, rest: "" },
    after: `SwingVision uploads and ${ASK_QUESTIONS_PER_MONTH.free} Ask questions a month.`,
  };
}

function hoursCard(input: PlanPageInput): PlanPageView["hours"] {
  const { planLeftSeconds: left, extraSeconds: extra, resetsOn } = input;
  if (isUnlimitedCap(input.capSeconds)) {
    return {
      figure: "Unlimited",
      unit: "",
      line: "Admin accounts have no monthly cap.",
    };
  }
  const figure = totalLeftLabel(left, extra);
  const plusExtra = extra > 0 ? ` + ${formatHoursLong(extra)} extra` : "";
  const note = resetNote(input);
  const resets = note ? ` · ${note}` : "";

  // A failed renewal: the line is that, where the reset day would be.
  if (isPastDue(input)) {
    return { figure, unit: "left this month", line: PLAN_PAST_DUE_LINE };
  }

  if (input.allowanceKind === "plan" && input.plan !== "free") {
    return {
      figure,
      unit: "left this month",
      line: `${hoursLeftLabel(left)} of ${personalPlan(input.plan).name} this month${plusExtra}${resets}`,
    };
  }
  if (input.allowanceKind === "beta") {
    return {
      figure,
      unit: "left this month",
      line: `${hoursLeftLabel(left)} free this month${plusExtra} · Free hours end ${input.freeEnds}`,
    };
  }
  if (input.allowanceKind === "override") {
    return {
      figure,
      unit: "left this month",
      line: `${hoursLeftLabel(left)} of your ${formatHoursLong(input.capSeconds)} this month${plusExtra}${resets}`,
    };
  }
  if (extra > 0) {
    const expires = input.nextExtraExpiresAt
      ? utcDayLabel(input.nextExtraExpiresAt, true)
      : null;
    return {
      figure,
      unit: "left",
      line: `${formatHoursLong(extra)} of extra hours${expires ? ` · Next to expire ${expires}` : ""}`,
    };
  }
  return {
    figure,
    unit: "left this month",
    line: "No plan hours or extra hours yet",
  };
}

/** A paid plan whose last payment failed, by the subscription's own status. */
export function isPastDue(
  input: Pick<PlanPageInput, "plan" | "billing">,
): boolean {
  return input.plan !== "free" && input.billing.status === "past_due";
}

/** `Feb 14`, or `Jan 14, 2028` for a change a year's renewal brings. */
function changeDay(change: ScheduledChange, withYear: boolean): string {
  return utcDayLabel(change.effectiveOn, withYear) ?? "renewal";
}

export function buildPlanPage(input: PlanPageInput): PlanPageView {
  const { plan, billing } = input;
  const rows: PlanPageRow[] = [];
  // What the Billing row says where there is no renewal to name.
  let billingLine = "Card, receipts and cancelling.";

  if (plan === "free") {
    rows.push({
      id: "plan",
      label: "Free",
      // One line: the offer is the Choose a plan button's and the dialog's.
      description: `${planHeadline("free")} · ${ASK_QUESTIONS_PER_MONTH.free} Ask questions a month`,
      action: {
        kind: "dialog",
        label: "Choose a plan",
        // The free match's Upload is the page's one primary while it is open.
        tone: input.freeMatchOpen ? "outline" : "primary",
        mode: { kind: "choose" },
      },
    });
  } else {
    const current = personalPlan(plan);
    const yearly = billing.period === "yearly";
    const pastDue = isPastDue(input);
    // Player Verified is monthly only, so the upgrade is offered on monthly
    // Player; a yearly Player's move waits for the Stripe stage.
    const upgrade: PlanPageAction | undefined =
      plan === "player" && !yearly
        ? {
            kind: "dialog",
            label: `Upgrade to ${personalPlan("player-pro").name}`,
            tone: "primary",
            mode: { kind: "upgrade" },
          }
        : undefined;
    // A failed renewal: the row says so and its action is the card, the same
    // portal Manage billing opens. No plan change is offered until then.
    const action: PlanPageAction | undefined = pastDue
      ? { kind: "portal", label: "Update card", tone: "primary" }
      : upgrade;
    const planRow: PlanPageRow = {
      id: "plan",
      label: current.name,
      ...(billing.period ? { pill: yearly ? "Yearly" : "Monthly" } : {}),
      description: pastDue
        ? PLAN_PAST_DUE_LINE
        : `${planHeadline(plan)} · ${planHoursLine(plan)}`,
      ...(action ? { action } : {}),
    };

    // MOCK ONLY: a change at renewal, drawn on the plan row.
    const mock = pastDue ? undefined : input.mock;
    const ending =
      !pastDue && !mock && input.renewal?.kind === "ends"
        ? (endDay(input) ?? "soon")
        : null;
    if (ending) {
      planRow.pill = `Ends ${ending}`;
      planRow.description =
        "Then you move to Free. Your matches and extra hours stay.";
      planRow.action = { kind: "keep", label: `Keep ${current.name}` };
    }
    // A change at renewal. What is waiting comes from Stripe (the mock's
    // stands in on the design page); what can be asked for is the plan
    // module's own rule, offered where the row has no other action and
    // Stripe has said the plan renews.
    const waiting =
      mock?.kind === "scheduled"
        ? mock.change
        : !pastDue && !mock && input.renewal?.kind === "renews"
          ? (input.renewal.change ?? null)
          : null;
    const down =
      billing.period && billing.periodEnd
        ? changeAtRenewalFor({ plan, period: billing.period })
        : null;
    const offered: ScheduledChange | null =
      mock?.kind === "change-plan"
        ? mock.change
        : !pastDue &&
            !mock &&
            !waiting &&
            !planRow.action &&
            down &&
            billing.periodEnd &&
            input.renewal?.kind === "renews"
          ? { to: down, effectiveOn: billing.periodEnd.slice(0, 10) }
          : null;
    if (waiting) {
      const to = personalPlan(waiting.to.plan);
      const where = waiting.to.plan === plan ? waiting.to.period : to.name;
      planRow.description = `Moves to ${where} on ${changeDay(waiting, yearly)}`;
      planRow.action = mock
        ? { kind: "quiet", label: `Keep ${current.name}` }
        : { kind: "keep-change", label: `Keep ${current.name}` };
    } else if (offered) {
      planRow.action = {
        kind: "quiet",
        label: "Change plan",
        mode: { kind: "change", change: offered },
      };
    }
    const scheduled = waiting !== null;
    rows.push(planRow);

    // The renewal, on the Billing row: the plan row's one line has no room.
    // A failed payment has no renewal to promise, and a change waiting for
    // renewal is already the plan row's line.
    const renewal = input.renewal ?? { kind: "renews" };
    const turnsOn =
      (renewal.kind === "ends" ? renewal.on : null) ?? billing.periodEnd;
    const day = turnsOn ? utcDayLabel(turnsOn, yearly) : null;
    if (day && !pastDue && !scheduled) {
      billingLine =
        renewal.kind === "renews"
          ? `Renews ${day} at ${
              typeof renewal.amountCents === "number"
                ? formatUsdCents(renewal.amountCents)
                : usd(planPrice(plan, yearly ? "yearly" : "monthly"))
            }`
          : renewal.kind === "ends"
            ? `Ends ${day}`
            : `Current period ends ${day}`;
    }

    // Pay yearly: two months free, for a monthly subscriber in good standing
    // on a plan that has a yearly price.
    if (
      current.yearly !== null &&
      billing.period === "monthly" &&
      !pastDue &&
      !ending &&
      !scheduled
    ) {
      rows.push({
        id: "yearly",
        label: "Pay yearly",
        description: `${usd(current.yearly)} a year. ${YEARLY_FREE_MONTHS} months free.`,
        action: {
          kind: "dialog",
          label: "Switch to yearly",
          tone: "outline",
          mode: { kind: "yearly" },
        },
      });
    }
  }

  // An admin's hours cover every upload, so extra hours would never be spent.
  // Extra hours are for subscribers: Free has its first match, then a plan.
  const rate = extraHourRate(plan);
  if (!isUnlimitedCap(input.capSeconds) && rate) {
    rows.push({
      id: "extra",
      label: "Extra hours",
      description: `${rate} · Last ${EXTRA_HOUR_VALIDITY_MONTHS} months${
        plan !== "free" ? " · Used after your plan's hours" : ""
      }`,
      action: {
        kind: "dialog",
        label: "Buy hours",
        tone: "outline",
        mode: { kind: "hours" },
      },
    });
  }

  if (plan !== "free") {
    rows.push({
      id: "billing",
      label: "Billing",
      description: billingLine,
      action: {
        kind: "portal",
        label: "Manage billing",
        tone: "outline",
        arrow: true,
      },
    });
    // Not after a failed payment, which Stripe is still retrying: Manage
    // billing settles that. Not when it is ending already: the plan row has
    // Keep. A renewal Stripe did not answer about still offers it, since
    // cancelling twice changes nothing.
    if (
      !isPastDue(input) &&
      input.renewal?.kind !== "ends" &&
      // Nor while a change waits for renewal: the plan row has Keep.
      input.mock?.kind !== "scheduled" &&
      !(input.renewal?.kind === "renews" && input.renewal.change)
    ) {
      const { name } = personalPlan(plan);
      const day = endDay(input);
      rows.push({
        id: "cancel",
        label: "Cancel plan",
        description: day
          ? `You keep ${name} until ${day}.`
          : `You keep ${name} for the time you've paid for.`,
        action: {
          kind: "cancel",
          label: "Cancel plan",
          copy: cancelCopy(input, name),
        },
      });
    }
  }

  return { hours: hoursCard(input), rows };
}

/**
 * The dialog `?plan=&period=` opens on arrival, for the plan the account is
 * already on: a Free player gets that plan chosen; a Player subscriber who
 * picked Player Pro gets the upgrade; anyone already on the plan they picked,
 * or above it, gets nothing.
 */
export function dialogForIntent(
  intent: PlanIntent | null,
  plan: PersonalPlanId,
  period: PlanPeriod | null = null,
): CheckoutMode | null {
  if (!intent) return null;
  if (plan === "free") {
    return { kind: "choose", plan: intent.plan, period: intent.period };
  }
  if (plan === "player" && intent.plan === "player-pro" && period !== "yearly")
    return { kind: "upgrade" };
  return null;
}
