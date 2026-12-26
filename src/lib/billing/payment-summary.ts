/**
 * The payment step's words and figures (the order on the blue panel, the Pay
 * button, what pressing it agrees to), as data, so each purchase's can be
 * checked without rendering (`tests/payment-summary.spec.ts`).
 *
 * Client-safe and pure. Until Stripe's own totals arrive the figures are the
 * plan module's; from then on every amount is Stripe's, so the dialog never
 * shows a total the card is not charged.
 */

import {
  planPricing,
  receiptAmount,
  type CheckoutAction,
} from "./checkout-view";
import {
  EXTRA_HOUR_VALIDITY_MONTHS,
  CODE_DISCOUNT_MONTHS,
  codeOffer,
  formatUsdCents,
  billedPeriod,
  planPrice,
  personalPlan,
  planHoursLine,
  usd,
} from "./plans";

/** What Stripe's form is opened for: a new plan, or extra hours. */
export type PaidAction = Extract<CheckoutAction, { kind: "plan" | "hours" }>;

/** What Stripe says the open checkout comes to, in cents. */
export interface CheckoutTotals {
  subtotalCents: number;
  discountCents: number;
  /** Null until the billing address is in. */
  taxCents: number | null;
  totalCents: number;
}

export interface PaymentSummary {
  /** "Player, monthly" / "2 extra hours" */
  name: string;
  /** The large figure. */
  amount: string;
  /** Under the figure: "Today, then $150 a month". */
  after: string;
  lines: { label: string; detail?: string; amount: string }[];
  tax: string;
  due: string;
  pay: string;
  /** Under Pay: what pressing it agrees to. */
  terms: string;
  /** At the foot of the panel. */
  note: string;
  /** The way back to the rows. */
  back: string;
}

/** "Player, monthly" / "2 extra hours": what is being paid for. */
export function paidActionName(action: PaidAction): string {
  return action.kind === "plan"
    ? `${personalPlan(action.plan).name}, ${action.period}`
    : action.matchSeconds !== undefined
      ? "One verified match"
      : `${action.hours} extra ${action.hours === 1 ? "hour" : "hours"}`;
}

export function buildPaymentSummary(input: {
  action: PaidAction;
  /** The server's word on the discount, or the account's until it answers. */
  firstMonth: boolean;
  totals: CheckoutTotals | null;
  /** The wizard carries on and sends the match once it is paid. */
  sendsAfterPay?: boolean;
  /** The wizard is behind the dialog with a picked video. */
  keepsVideo?: boolean;
}): PaymentSummary {
  const { action, totals } = input;
  const order =
    action.kind === "plan" ? planOrder(action, input.firstMonth) : null;
  const dueCents = totals?.totalCents ?? order?.dueCents ?? action.amountCents;
  const subtotalCents =
    totals?.subtotalCents ?? order?.fullCents ?? action.amountCents;
  const discountCents =
    totals?.discountCents ?? (order ? order.fullCents - order.dueCents : 0);
  const taxed = (totals?.taxCents ?? 0) > 0;
  const due = receiptAmount(dueCents);
  const verb = input.sendsAfterPay
    ? " and send"
    : order
      ? " and subscribe"
      : "";
  const note = order
    ? "Cancel any time in Settings › Plan."
    : "All sales final, except where required by law.";

  return {
    name: paidActionName(action),
    amount: formatUsdCents(dueCents),
    after: order
      ? `${order.discountedMonths ? `A month for ${CODE_DISCOUNT_MONTHS} months` : "Today"}, then ${order.then}${taxed ? " plus tax" : ""}`
      : `Once · Lasts ${EXTRA_HOUR_VALIDITY_MONTHS} months`,
    lines: [
      {
        label: order?.label ?? paidActionName(action),
        ...(order?.detail ? { detail: order.detail } : {}),
        amount: receiptAmount(subtotalCents),
      },
      ...(discountCents > 0
        ? [
            {
              label: codeOffer(),
              ...(action.kind === "plan" && action.codeLabel
                ? { detail: action.codeLabel }
                : {}),
              amount: receiptAmount(-discountCents),
            },
          ]
        : []),
    ],
    tax:
      totals && totals.taxCents !== null
        ? receiptAmount(totals.taxCents)
        : "Added with your address",
    due,
    pay: `Pay ${due}${verb}`,
    terms: `You authorize Advantage to charge this card ${
      order ? `each ${order.unit} until you cancel` : "once"
    }. Payments by Stripe.`,
    note: input.keepsVideo
      ? `${note} Your trim and video stay put while you pay.`
      : note,
    back: order ? "Change plan" : "Change hours",
  };
}

function planOrder(
  action: Extract<PaidAction, { kind: "plan" }>,
  firstMonth: boolean,
) {
  const plan = personalPlan(action.plan);
  const yearly = billedPeriod(action.plan, action.period) === "yearly";
  const unit = yearly ? "year" : "month";
  const price = planPrice(action.plan, action.period);
  const hours = planHoursLine(action.plan);
  return {
    label: plan.name,
    detail: hours ? `${hours} a month` : null,
    unit,
    fullCents: price * 100,
    dueCents: planPricing(action.plan, action.period, firstMonth).dueCents,
    // A monthly plan's code discount lasts its first months, not one charge.
    discountedMonths: firstMonth && !yearly,
    then: `${usd(price)} a ${unit}`,
  };
}
