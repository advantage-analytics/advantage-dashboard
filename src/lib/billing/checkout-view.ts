/**
 * What the one checkout dialog says — every line, price and button label, as
 * data, for each of its entry points.
 *
 * `PlanCheckoutDialog` (`components/dashboard/billing/`) draws exactly this
 * and holds no copy of its own, so the rows a player reads can be checked
 * without a browser (`tests/plan-checkout-view.spec.ts`). Every figure comes
 * from the plan module or from `/api/billing/upgrade/preview`; nothing here is
 * a typed price.
 *
 * Six scenes from five ways in, and one more that is a mock:
 *
 *   choose               Settings › Plan "Choose a plan", or `?plan=&period=`
 *   hours                "Buy hours" anywhere: 1–50 extra hours
 *   paywall-free         the upload wizard at Send, a Free player
 *   paywall-subscriber   the upload wizard at Send, a subscriber out of hours
 *   upgrade              Player → Player Pro, charged to the card on file
 *   pay-yearly           monthly → yearly on the same plan, charged the same way
 *   change               MOCK ONLY: a move that waits for renewal (a smaller
 *                        plan, yearly → monthly). No page opens it and no
 *                        endpoint makes it; `/design/plans-2027` draws it.
 *
 * The mode is what the caller asked for; the scene is what this account can
 * actually be shown (`checkoutScene()`): a subscriber asking to "choose a
 * plan" is shown the upgrade, and Player Pro has nothing above it to move to.
 *
 * Client-safe and pure.
 */

import { formatHoursLong } from "@/lib/data/usage-format";
import {
  EXTRA_HOUR_VALIDITY_MONTHS,
  CODE_DISCOUNT_MONTHS,
  codeDiscountedCents,
  codeOffer,
  PERSONAL_PLAN_AUDIENCE,
  extraHourRate,
  formatUsdCents,
  matchesPhrase,
  personalPlan,
  planHeadline,
  planHoursShort,
  planHoursSeconds,
  usd,
  VERIFIED_HOUR_PRICE,
  VERIFY_HOUR_PRICE,
  VERIFY_MIN_HOURS,
  YEARLY_FREE_MONTHS,
  verifiedMatchPriceCents,
  billedPeriod,
  hasYearly,
  planPrice,
  planPriceLabel,
  type PersonalPlanId,
  type PlanPeriod,
} from "./plans";
import type { UpgradeQuote } from "./upgrade";
import {
  CODE_CLOSED,
  codeChecking,
  codeDiscountLabel,
  codeGivesFirstMonth,
  codeStripView,
  typedCode,
  type CheckoutCodeAccount,
  type CodeEntry,
  type CodeStripView,
} from "./checkout-code-view";

export const PAYMENT_NOT_MADE =
  "The payment couldn't be made. Try again in a moment.";

/** A plan that is sold: every `PersonalPlanId` but Free. */
export type PaidPlan = Exclude<PersonalPlanId, "free">;

/**
 * What every surface says to a subscriber whose renewal failed. The plan and
 * everything else on it stay while Stripe retries; this month's plan hours
 * arrive when the invoice is paid.
 */
export const PAST_DUE_SENTENCE =
  "Your last payment failed. Update your card to get this month's hours.";

/** Whole hours one purchase may hold — `MIN/MAX_EXTRA_HOURS` on the server. */
export const EXTRA_HOURS_MIN = 1;
export const EXTRA_HOURS_MAX = 50;

/** How the dialog was opened. */
export type CheckoutMode =
  | { kind: "choose"; plan?: PaidPlan; period?: PlanPeriod }
  | { kind: "hours" }
  /** The upload wizard, at Send: the trimmed video costs `neededSeconds`. */
  | { kind: "paywall"; neededSeconds: number }
  /**
   * The upload wizard's verify switch, at Send: pay for this one match to be
   * verified (checkout `kind: "match"`), priced by its `neededSeconds`.
   */
  // `onPlanHours`: a Player whose plan hours cover the video pays for the
  // check alone (checkout `kind: "match"` with `onPlanHours`).
  | { kind: "verify-match"; neededSeconds: number; onPlanHours?: boolean }
  /**
   * The match report: a person's check of a match that is ALREADY analysed
   * (checkout `kind: "verify"`). Its AI analysis is paid for, so only the
   * check is charged, by the video's `neededSeconds`.
   */
  | { kind: "verify-match"; neededSeconds: number; matchId: string }
  | { kind: "upgrade" }
  /** Settings › Plan "Switch to yearly": the same plan, paid yearly from today. */
  | { kind: "yearly" }
  /**
   * MOCK ONLY — nothing on a real page builds this mode and no endpoint
   * carries it out. A change that takes effect at renewal, as data.
   */
  | { kind: "change"; change: ScheduledChange };

/** A plan change that waits for the current period to end. Data only. */
export interface ScheduledChange {
  to: { plan: PaidPlan; period: PlanPeriod };
  /** The renewal day it takes effect, `YYYY-MM-DD` (UTC). */
  effectiveOn: string;
}

export type CheckoutScene =
  | "choose"
  | "hours"
  | "paywall-free"
  | "paywall-subscriber"
  | "verify-match"
  | "upgrade"
  | "pay-yearly"
  | "change";

/** What the dialog knows about the buyer. */
export interface CheckoutAccount {
  /** The plan the account is on — `planFor(users.plan).id`. */
  plan: PersonalPlanId;
  /** `users.plan_period`, when subscribed. */
  period: PlanPeriod | null;
  /** Hours left in the current window that are not extra hours. */
  planLeftSeconds: number;
  /** Extra hours (credits) left. */
  extraSeconds: number;
  /** When the plan's hours reset — "Feb 14" — or null when nothing does. */
  resetsOn: string | null;
  /**
   * Whether our own row says this account never subscribed. Checkout asks
   * Stripe too and has the last word (`firstMonthDiscount` in its answer).
   */
  firstMonthEligible: boolean;
  /**
   * A coach's, creator's or player's code (boards 2 and 2b): offered to type
   * (`entry`) or already saved. Left out: no code is shown at all.
   */
  code?: CheckoutCodeAccount | null;
  /**
   * The subscriber's last payment failed (`users.plan_status = 'past_due'`):
   * the plan stays, this month's plan hours wait on the card, and no plan
   * change is offered until it is updated.
   */
  pastDue?: boolean;
}

/**
 * The account for a scene that only needs the plan (a check of one match,
 * whose price is the video's): everything else is empty.
 */
export function planOnlyAccount(plan: PersonalPlanId): CheckoutAccount {
  return {
    plan,
    period: null,
    planLeftSeconds: 0,
    extraSeconds: 0,
    resetsOn: null,
    firstMonthEligible: false,
    pastDue: false,
  };
}

/**
 * `/api/billing/upgrade/preview`'s answer. `period` is how the subscription
 * is billed AFTER the change; `fromPeriod` how it is billed now, which
 * differs only for the switch to yearly (left out, the same).
 */
export type UpgradePreviewView = UpgradeQuote & {
  period: PlanPeriod;
  fromPeriod?: PlanPeriod;
  /** The day the new period starts, `YYYY-MM-DD`. */
  startsOn?: string;
  /** Tax inside `totalCents`; null or left out when Stripe did not say. */
  taxCents?: number | null;
  /**
   * What the card is charged, as Stripe has it. Null or left out when it did
   * not say: no exact total is stated then, only the quote "plus tax".
   */
  totalCents?: number | null;
  /** `totalCents` without its tax; null when Stripe's preview was not read. */
  beforeTaxCents?: number | null;
  /** The card that is charged; null or left out when Stripe did not say. */
  card?: { brand: string; last4: string } | null;
};

export type PreviewState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; preview: UpgradePreviewView }
  | { status: "failed"; message: string };

/**
 * What a refused `POST /api/billing/upgrade` does to the quote on screen.
 * A refusal says why the charge did not go through, not that the price is
 * gone: the rows, the receipt and "Pay $X and upgrade" stay, the sentence
 * shows beside them and the button stays pressable once the card is fixed.
 * Only `quote_changed` — the figure moved — asks for the price again.
 */
export function afterUpgradeRefusal(
  preview: PreviewState,
  code: string | undefined,
): { preview: PreviewState; refetch: boolean } {
  if (code === "quote_changed") {
    return { preview: { status: "loading" }, refetch: true };
  }
  return { preview, refetch: false };
}

export type CheckoutChoice =
  | PaidPlan
  | "hours"
  /** The Free paywall's "AI hours for this match", beside one verified match. */
  | "ai-hours"
  | "upgrade"
  | "yearly"
  | "change";

export interface CheckoutSelection {
  choice: CheckoutChoice;
  period: PlanPeriod;
  /** Extra hours in the hours row, `EXTRA_HOURS_MIN`–`EXTRA_HOURS_MAX`. */
  hours: number;
}

/** What the primary button does. Null while there is nothing to pay for. */
export type CheckoutAction =
  | {
      kind: "plan";
      plan: PaidPlan;
      period: PlanPeriod;
      amountCents: number;
      /** A code typed and applied in the dialog, sent to checkout. */
      code?: string;
      /** Under the pay step's discount row: "Coach Rivera's code". */
      codeLabel?: string;
    }
  | {
      kind: "hours";
      hours: number;
      amountCents: number;
      /**
       * Set: this is one verified match of that many seconds, not extra hours
       * (checkout `kind: "match"`). `hours` is then the video's length.
       */
      matchSeconds?: number;
      /** With `matchSeconds`: the check alone, on top of plan hours. */
      matchOnPlanHours?: true;
      /**
       * Set: a person's check of this analysed match (checkout
       * `kind: "verify"`), not extra hours. The server prices it.
       */
      verifyMatchId?: string;
    }
  /** `period: "yearly"` is the switch to yearly; left out, Player → Player Pro. */
  | {
      kind: "upgrade";
      payTodayCents: number;
      /** The total on screen; left out when none could be stated. */
      totalCents?: number;
      /** The figure shown "plus tax", when there is no total. */
      beforeTaxCents?: number;
      period?: "yearly";
    }
  /** MOCK ONLY: a change at renewal. The dialog closes; nothing is called. */
  | { kind: "schedule"; change: ScheduledChange };

export interface CheckoutRowView {
  id: CheckoutChoice | "current";
  name: string;
  /** A grey `StatePill` beside the name ("Your plan"). */
  pill?: string;
  line: string;
  price: string;
  /** The full price, struck through beside `price` when a discount applies. */
  was?: string;
  then?: string;
  selectable: boolean;
  selected: boolean;
  /** A caption printed above the row ("Or pay for just this match"). */
  caption?: string;
  /** The hours in this row can be changed with the quick picks above it. */
  adjustable?: boolean;
  /** The figures are still being fetched: draw bars, not numbers. */
  pending?: boolean;
}

export interface ReceiptView {
  lines: { label: string; detail?: string; amount: string }[];
  due: string;
}

export interface CheckoutView {
  scene: CheckoutScene;
  band: {
    lead: string;
    figure: string;
    trail: string;
    body: string;
    offer: string;
    offerDetail: string;
  };
  /** Monthly / Yearly pills above the rows. */
  periodPills: boolean;
  radioLabel: string;
  rows: CheckoutRowView[];
  /** "Have a code?", its field, or the code's strip, under the rows. */
  code?: CodeStripView | null;
  /**
   * What a plan change comes to, between the rows and the aside: the full
   * price, the credit, the tax. `"pending"` while it is being priced.
   */
  receipt?: ReceiptView | "pending";
  aside: string | null;
  /** "See a sample report" closes the aside. */
  sampleLink: boolean;
  /** Why there is nothing to pay for (the upgrade could not be priced). */
  problem: string | null;
  /**
   * The aside ends with "Update card", which opens Stripe's portal: a
   * subscriber whose payment failed.
   */
  portalLink?: boolean;
  secondary: "Not now" | "Shorten the trim instead";
  primary: string;
  action: CheckoutAction | null;
  /** What the dialog says while the card on file is being charged. */
  working?: string;
}

function isPaid(plan: PersonalPlanId): plan is PaidPlan {
  return plan !== "free";
}

/** `0h`, `23m`, `3h 12m` — a balance, which reads "0h" at nothing, not "0m". */
export function hoursLeftLabel(seconds: number): string {
  return seconds <= 0 ? "0h" : formatHoursLong(seconds);
}

/**
 * `4h 12m` — everything the account can still spend this month: what is left
 * of the plan's hours plus unexpired extra hours. The one figure "N left this
 * month" means, on Settings › Plan's headline and in the dialog's header row
 * alike (the header pill adds the same two). A sentence that counts the
 * plan's hours alone (an upgrade's credit) says "plan hours".
 */
export function totalLeftLabel(
  planLeftSeconds: number,
  extraSeconds: number,
): string {
  return hoursLeftLabel(
    Math.max(0, planLeftSeconds) + Math.max(0, extraSeconds),
  );
}

/**
 * A duration inside an aside's sentence, which wraps as prose: `3h 12m` and
 * `15 days` keep their parts on one line (a no-break space). Only where an
 * aside is built; rows and every other caller keep the plain space.
 */
function unbroken(duration: string): string {
  return duration.replace(/ /g, "\u00A0");
}

export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** `26` → `26th`. */
export function ordinal(day: number): string {
  const tens = day % 100;
  if (tens >= 11 && tens <= 13) return `${day}th`;
  return `${day}${["th", "st", "nd", "rd"][day % 10] ?? "th"}`;
}

function clampHours(hours: number): number {
  if (!Number.isFinite(hours)) return EXTRA_HOURS_MIN;
  return Math.min(
    EXTRA_HOURS_MAX,
    Math.max(EXTRA_HOURS_MIN, Math.round(hours)),
  );
}

/** Whole extra hours that cover a shortfall, within what one purchase holds. */
export function extraHoursToCover(shortSeconds: number): number {
  return clampHours(Math.ceil(Math.max(0, shortSeconds) / 3600));
}

/** What of the account decides the scene: the plan, and how it is billed. */
type SceneAccount = Pick<CheckoutAccount, "plan"> &
  Partial<Pick<CheckoutAccount, "period" | "pastDue">>;

/** Which scene this account is shown for the mode the caller asked for. */
export function checkoutScene(
  mode: CheckoutMode,
  account: SceneAccount,
): CheckoutScene {
  if (mode.kind === "paywall") {
    return isPaid(account.plan) ? "paywall-subscriber" : "paywall-free";
  }
  if (mode.kind === "verify-match") return "verify-match";
  // Extra hours are sold to every account, at its own kind and price.
  if (mode.kind === "hours") return "hours";
  // A plan to change is a plan held: anyone else is choosing their first.
  if (account.plan === "free") return "choose";
  if (mode.kind === "change") return "change";
  if (mode.kind === "yearly") {
    // Only a monthly subscriber has a year to switch to.
    return account.period === "monthly" && hasYearly(account.plan)
      ? "pay-yearly"
      : "hours";
  }
  // Choosing or upgrading: by the plan the account is already on.
  if (account.plan === "player") return "upgrade";
  return "hours";
}

/** Whether the scene needs `/api/billing/upgrade/preview`. */
export function needsUpgradePreview(
  mode: CheckoutMode,
  account: SceneAccount,
): boolean {
  const scene = checkoutScene(mode, account);
  return (
    scene === "upgrade" ||
    scene === "pay-yearly" ||
    // No plan change is offered over a failed payment, so none is priced.
    (scene === "paywall-subscriber" &&
      account.plan === "player" &&
      !account.pastDue)
  );
}

/**
 * What `/api/billing/upgrade` and its preview are sent for the scene: the
 * switch to yearly names its period, the plan upgrade sends nothing.
 */
export function upgradeRequestFor(
  mode: CheckoutMode,
  account: SceneAccount,
): { period: "yearly" } | undefined {
  return checkoutScene(mode, account) === "pay-yearly"
    ? { period: "yearly" }
    : undefined;
}

/** Seconds the video is short of what the account holds. */
function shortfall(mode: CheckoutMode, account: CheckoutAccount): number {
  if (mode.kind !== "paywall") return 0;
  return Math.max(
    0,
    mode.neededSeconds - account.planLeftSeconds - account.extraSeconds,
  );
}

/** What is chosen when the dialog opens. */
/**
 * The selection after a row is picked. A monthly-only plan (Player Verified)
 * moves the Billing pill to Monthly, so the pill always names what is charged.
 */
export function chooseRow(
  current: CheckoutSelection,
  choice: CheckoutChoice,
): CheckoutSelection {
  const period =
    choice === "player" || choice === "player-pro"
      ? billedPeriod(choice, current.period)
      : current.period;
  return { ...current, choice, period };
}

/**
 * The selection after the Billing pill changes. Yearly while a monthly-only
 * plan is chosen picks the plan that has a year (Player).
 */
export function choosePeriod(
  current: CheckoutSelection,
  period: PlanPeriod,
): CheckoutSelection {
  const choice =
    current.choice === "player-pro" &&
    !hasYearly("player-pro") &&
    period === "yearly"
      ? "player"
      : current.choice;
  return { ...current, choice, period };
}

export function initialSelection(
  mode: CheckoutMode,
  account: CheckoutAccount,
): CheckoutSelection {
  const scene = checkoutScene(mode, account);
  const hours = extraHoursToCover(shortfall(mode, account));
  switch (scene) {
    case "choose": {
      const choice = (mode.kind === "choose" && mode.plan) || "player";
      const asked = (mode.kind === "choose" && mode.period) || "monthly";
      return { choice, period: billedPeriod(choice, asked), hours };
    }
    case "paywall-free":
      return { choice: "player", period: "monthly", hours };
    case "upgrade":
      return { choice: "upgrade", period: account.period ?? "monthly", hours };
    case "pay-yearly":
      return { choice: "yearly", period: "yearly", hours };
    case "change":
      return {
        choice: "change",
        period:
          mode.kind === "change"
            ? mode.change.to.period
            : (account.period ?? "monthly"),
        hours,
      };
    case "paywall-subscriber":
    case "verify-match":
    case "hours":
      return { choice: "hours", period: account.period ?? "monthly", hours };
  }
}

/** What a new subscription costs today, and what it costs after. */
export function planPricing(
  plan: PaidPlan,
  period: PlanPeriod,
  firstMonthEligible: boolean,
): { dueCents: number; wasCents: number | null; then: string } {
  // `firstMonthEligible`: a code's discount (`CODE_DISCOUNT_PERCENT` off for
  // `CODE_DISCOUNT_MONTHS` months, which on a yearly plan is its first year).
  const { monthly } = personalPlan(plan);
  if (billedPeriod(plan, period) === "yearly") {
    const year = planPrice(plan, "yearly") * 100;
    if (firstMonthEligible) {
      return {
        dueCents: codeDiscountedCents(year),
        wasCents: year,
        then: "first year",
      };
    }
    // Ten months' price: the struck figure is the twelve it replaces.
    return { dueCents: year, wasCents: monthly * 12 * 100, then: "a year" };
  }
  if (firstMonthEligible) {
    return {
      dueCents: codeDiscountedCents(monthly * 100),
      wasCents: monthly * 100,
      then: `a month for ${CODE_DISCOUNT_MONTHS} months`,
    };
  }
  return { dueCents: monthly * 100, wasCents: null, then: "a month" };
}

/**
 * `About 3 verified matches a month · 5 hours`. The dialog's rows are narrower
 * than Settings › Plan's, so the hours go without "of match video".
 */
function planLine(plan: PaidPlan): string {
  const hours = planHoursShort(plan);
  return hours ? `${planHeadline(plan)} · ${hours}` : planHeadline(plan);
}

function hoursName(hours: number): string {
  return plural(hours, "extra hour", "extra hours");
}

/**
 * `About 1 match · Last 12 months`: what the extra hours cover, from one
 * whole match up. One hour is the validity alone: "half a match" at one
 * hour's price would contradict the per-match price printed above it.
 */
function hoursCoverLine(hours: number): string {
  const about = matchesPhrase(hours * 3600, { fromWholeMatch: true });
  return about
    ? `${about.charAt(0).toUpperCase()}${about.slice(1)} · ${HOURS_LAST}`
    : HOURS_LAST;
}

/**
 * What one extra hour costs this account: its plan's rate (AI on Free and
 * Player, verified on Player Verified).
 */
function hourPrice(plan: PersonalPlanId): number {
  return personalPlan(plan).extraHour?.price ?? VERIFIED_HOUR_PRICE;
}
const HOURS_LAST = `Last ${EXTRA_HOUR_VALIDITY_MONTHS} months`;
const SALES_FINAL = "All sales final, except where required by law.";

function planRow(
  plan: PaidPlan,
  selection: CheckoutSelection,
  account: CheckoutAccount,
  period: PlanPeriod,
  line: string,
): { row: CheckoutRowView; dueCents: number } {
  const pricing = planPricing(plan, period, account.firstMonthEligible);
  return {
    dueCents: pricing.dueCents,
    row: {
      id: plan,
      name: personalPlan(plan).name,
      line,
      price: formatUsdCents(pricing.dueCents),
      ...(pricing.wasCents !== null
        ? { was: formatUsdCents(pricing.wasCents) }
        : {}),
      then: pricing.then,
      selectable: true,
      selected: selection.choice === plan,
    },
  };
}

/**
 * What the credit is "for": the share that set it. The hours are the plan's
 * own, not the header's total; the row has no room to say "of plan hours"
 * on one line (measured), so the aside under it does.
 */
function creditFor(preview: UpgradePreviewView): string {
  return preview.creditBasis === "days"
    ? `your ${plural(preview.daysLeft, "day", "days")} left`
    : `your ${hoursLeftLabel(preview.periodHoursLeftSeconds)}`;
}

function upgradeRow(
  preview: PreviewState,
  selected: boolean,
): CheckoutRowView | null {
  const pro = personalPlan("player-pro");
  if (preview.status === "failed" || preview.status === "idle") return null;
  if (preview.status === "loading") {
    return {
      id: "upgrade",
      name: pro.name,
      line: "Checking today's price",
      price: "",
      selectable: false,
      selected,
      pending: true,
    };
  }
  const quote = preview.preview;
  const total = exactTotalCents(quote);
  const exact = total !== null;
  const then = `then ${planPriceLabel("player-pro", quote.period)}`;
  return {
    id: "upgrade",
    name: pro.name,
    line:
      quote.creditCents > 0
        ? `${pro.hours ?? 0} fresh hours today · ${formatUsdCents(quote.creditCents)} credit${exact ? ` for ${creditFor(quote)}` : ""}`
        : `${pro.hours ?? 0} fresh hours today`,
    // "plus tax" goes under the figure, which has no room beside it; the line
    // gives up the credit's reason to it (measured).
    price: formatUsdCents(total ?? plusTaxCents(quote)),
    then: exact ? then : `plus tax, ${then}`,
    selectable: true,
    selected,
  };
}

/** `$105.00`: a receipt figure, which always carries its cents. */
export function receiptAmount(cents: number): string {
  const dollars = (Math.abs(Math.round(cents)) / 100).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${cents < 0 ? "−" : ""}$${dollars}`;
}

/**
 * What a plan change charges now: Stripe's total, or the quote "plus tax"
 * when Stripe did not say.
 */
function changeDue(
  quote: UpgradePreviewView,
  format: (cents: number) => string,
): string {
  const total = exactTotalCents(quote);
  return total !== null
    ? format(total)
    : `${format(plusTaxCents(quote))} plus tax`;
}

/** Stripe's total for the change, or null when it did not say. */
function exactTotalCents(quote: UpgradePreviewView): number | null {
  return typeof quote.totalCents === "number" ? quote.totalCents : null;
}

/** The figure stated "plus tax": Stripe's charge before it, or the quote. */
function plusTaxCents(quote: UpgradePreviewView): number {
  return quote.beforeTaxCents ?? quote.payTodayCents;
}

/** The amounts on screen, which the server checks before it charges. */
function quotedAmounts(quote: UpgradePreviewView): {
  payTodayCents: number;
  totalCents?: number;
  beforeTaxCents?: number;
} {
  const totalCents = exactTotalCents(quote);
  return {
    payTodayCents: quote.payTodayCents,
    ...(totalCents !== null
      ? { totalCents }
      : typeof quote.beforeTaxCents === "number"
        ? { beforeTaxCents: quote.beforeTaxCents }
        : {}),
  };
}

/**
 * How far Stripe's charge is from the receipt's own lines: a balance, a
 * discount or pending items on the account. 0 when there are none, or when
 * Stripe did not say.
 */
function otherAmountsCents(quote: UpgradePreviewView): number {
  const total = exactTotalCents(quote);
  return total !== null
    ? total - quote.payTodayCents - (quote.taxCents ?? 0)
    : plusTaxCents(quote) - quote.payTodayCents;
}

/**
 * The share of the old period that set the credit: "15 of 30 days left" or
 * "3h 31m of 5h left". It is the smaller of the two, so it is the one shown.
 */
function creditDetail(quote: UpgradePreviewView): string {
  const left =
    quote.creditBasis === "days"
      ? `${quote.daysLeft} of ${plural(quote.periodDays, "day", "days")} left`
      : `${hoursLeftLabel(quote.periodHoursLeftSeconds)} of ${formatHoursLong(quote.periodHoursSeconds)} left`;
  // A discount cut what was paid; otherwise it is the plan's own price.
  const of =
    quote.creditBaseCents < quote.oldPeriodPriceCents
      ? `the ${formatUsdCents(quote.creditBaseCents)} you paid`
      : `your ${formatUsdCents(quote.creditBaseCents)} ${(quote.fromPeriod ?? quote.period) === "yearly" ? "year" : "month"}`;
  return `${left}, of ${of}`;
}

/** The full price, the credit (at $0.00 too, with its reason), the tax. */
function changeReceipt(
  quote: UpgradePreviewView,
  label: string,
  fromName: string,
): ReceiptView {
  const withYear = quote.period === "yearly";
  const from = quote.startsOn ? utcDayLabel(quote.startsOn, withYear) : null;
  const to = utcDayLabel(quote.nextBillingDay, withYear);
  return {
    lines: [
      {
        label,
        ...(from && to ? { detail: `${from} to ${to}` } : {}),
        amount: receiptAmount(quote.newPeriodPriceCents),
      },
      {
        label: `${fromName} credit`,
        detail: creditDetail(quote),
        amount: receiptAmount(quote.creditCents > 0 ? -quote.creditCents : 0),
      },
      {
        label: "Tax",
        amount:
          exactTotalCents(quote) !== null && typeof quote.taxCents === "number"
            ? receiptAmount(quote.taxCents)
            : "Added where it applies",
      },
    ],
    due: changeDue(quote, receiptAmount),
  };
}

const CARD_BRANDS: Record<string, string> = {
  amex: "American Express",
  diners: "Diners Club",
  discover: "Discover",
  jcb: "JCB",
  mastercard: "Mastercard",
  unionpay: "UnionPay",
  visa: "Visa",
};

/** Which card, when the next bill is and what it is, and what stays. */
function changeAside(quote: UpgradePreviewView, extraSeconds: number): string {
  const card = quote.card
    ? `Charged to ${CARD_BRANDS[quote.card.brand] ?? "the card"} ending ${quote.card.last4}.`
    : "Charged to the card on file.";
  const yearly = quote.period === "yearly";
  const next = utcDayLabel(quote.nextBillingDay, yearly);
  // Tax unknown is tax possible.
  const price = `${formatUsdCents(quote.newPeriodPriceCents)}${quote.taxCents === 0 ? "" : " plus tax"}`;
  const other = otherAmountsCents(quote);
  const others =
    other === 0
      ? ""
      : ` Due today is ${formatUsdCents(Math.abs(other))} ${other < 0 ? "less" : "more"} for other amounts on your account.`;
  // A discount may carry on, so the next bill's amount is not ours to state.
  const bill = !next
    ? ""
    : other === 0
      ? ` Next bill: ${price} on ${next}${yearly ? "" : ", then monthly"}.`
      : ` Next bill on ${next}${yearly ? "" : ", then monthly"}.`;
  const extra =
    extraSeconds > 0
      ? ` Your ${unbroken(formatHoursLong(extraSeconds))} of extra hours stays.`
      : "";
  return `${card}${others}${bill}${extra}`;
}

/** "4h 12m", or "1h extra" once the plan's own hours are gone. */
function changeLeftLabel(account: CheckoutAccount): string {
  return account.planLeftSeconds <= 0 && account.extraSeconds > 0
    ? `${formatHoursLong(account.extraSeconds)} extra`
    : totalLeftLabel(account.planLeftSeconds, account.extraSeconds);
}

/** Nothing left of the old period's hours, so nothing comes back for it. */
function noHoursToCredit(preview: PreviewState): boolean {
  return (
    preview.status === "ready" &&
    preview.preview.creditCents === 0 &&
    preview.preview.periodHoursLeftSeconds <= 0
  );
}

/** What one verified match of `needed` seconds costs, said under the rows. */
function verifiedMatchAside(needed: number, onPlanHours = false): string {
  const short = needed < VERIFY_MIN_HOURS * 3600;
  // On top of plan hours the analysis is already paid for: the check alone.
  const rate = onPlanHours
    ? `${usd(VERIFY_HOUR_PRICE)} an hour of video, on top of your plan hours`
    : `${usd(VERIFIED_HOUR_PRICE)} an hour of video`;
  return `${rate}${
    short ? `, ${VERIFY_MIN_HOURS} hour minimum` : ""
  }. A person checks every point before it's marked Verified. ${SALES_FINAL}`;
}

function payLabel(amount: string, sendsAfterPay: boolean): string {
  return sendsAfterPay ? `Pay ${amount} and send` : `Continue to pay ${amount}`;
}

/**
 * What Stripe's `confirm` came to. An answer is taken at its word. A throw is
 * not a refusal: the charge may have been made and only its answer lost, so
 * it goes to the confirm poll (`unsure`). The exception is Stripe.js refusing
 * our own call (`IntegrationError`), which it does before anything is sent.
 */
export function afterStripeConfirm(
  outcome:
    | { result: { type: "success" | "error"; error?: { message?: string } } }
    | { thrown: unknown },
):
  { kind: "paid" } | { kind: "unsure" } | { kind: "refused"; message: string } {
  if ("thrown" in outcome) {
    return (outcome.thrown as { name?: string } | null)?.name ===
      "IntegrationError"
      ? { kind: "refused", message: PAYMENT_NOT_MADE }
      : { kind: "unsure" };
  }
  return outcome.result.type === "error"
    ? {
        kind: "refused",
        message: outcome.result.error?.message || PAYMENT_NOT_MADE,
      }
    : { kind: "paid" };
}

/** What the dialog closes on when the purchase is not on the account yet. */
export function pendingSentence(unsure: boolean): string {
  return unsure
    ? "We couldn't confirm your payment yet. If it went through, it will show on your account within a minute and a receipt will come by email."
    : "Your payment went through. It will show on your account within a minute, and a receipt is on its way to your email.";
}

/**
 * What to do with an answer from `/api/billing/confirm` that did not record
 * the purchase (`null`: no answer at all).
 *
 *   retry     the payment is still settling (`not_paid`), it is paid but not
 *             written yet (503), or nobody answered;
 *   refused   a second plan (`already_subscribed`): it is being refunded, so
 *             it never arrives — the server's sentence says so;
 *   pending   anything else. Money may have moved: never offer Pay again.
 */
export function afterConfirmRefusal(
  answer: { status: number; code?: string } | null,
): "retry" | "refused" | "pending" {
  if (!answer || answer.status === 503) return "retry";
  if (answer.status === 409 && answer.code === "not_paid") return "retry";
  if (answer.status === 409 && answer.code === "already_subscribed") {
    return "refused";
  }
  return "pending";
}

export function buildCheckoutView(input: {
  mode: CheckoutMode;
  account: CheckoutAccount;
  selection: CheckoutSelection;
  preview?: PreviewState;
  /** The wizard carries on once the hours land: "Pay $X and send". */
  sendsAfterPay?: boolean;
  /** The dialog sits over the trim step: closing it is shortening the trim. */
  canShortenTrim?: boolean;
  /** Where the person is with a typed code (board 2b). */
  codeEntry?: CodeEntry;
}): CheckoutView {
  const { mode, selection } = input;
  const codeEntry = input.codeEntry ?? CODE_CLOSED;
  // A coach's or creator's code gives the 30% too; never a second 30%.
  const account: CheckoutAccount = codeGivesFirstMonth(
    input.account.code,
    codeEntry,
  )
    ? { ...input.account, firstMonthEligible: true }
    : input.account;
  // A code's discount, as the band names it; the strip names the code.
  const offerLine = codeOffer();
  const discounted = account.firstMonthEligible;
  const preview: PreviewState = input.preview ?? { status: "idle" };
  const sendsAfterPay = input.sendsAfterPay === true;
  const scene = checkoutScene(mode, account);
  const hours = clampHours(selection.hours);
  const rate = hourPrice(account.plan);
  /** The price beside an extra-hours figure, where the row's line says the rest. */
  const hourRate = `${usd(rate)} an hour`;
  /** The buy-hours band's rate: the price, and about what a match costs. */
  const hourRateLine = extraHourRate(account.plan) ?? hourRate;
  const hoursCents = hours * rate * 100;
  const secondary =
    input.canShortenTrim && mode.kind === "paywall"
      ? "Shorten the trim instead"
      : "Not now";
  const current = isPaid(account.plan) ? personalPlan(account.plan) : null;
  const subscriberOffer = {
    offer: `${current?.name ?? "Free"} · ${totalLeftLabel(account.planLeftSeconds, account.extraSeconds)} left this month`,
    offerDetail: account.pastDue
      ? "Payment failed"
      : account.resetsOn
        ? `Hours reset ${account.resetsOn}`
        : "",
  };

  if (scene === "choose") {
    const chosen: PaidPlan =
      selection.choice === "player-pro" ? "player-pro" : "player";
    const plan = personalPlan(chosen);
    const rows = (["player", "player-pro"] as const).map((id) =>
      planRow(
        id,
        { ...selection, choice: chosen },
        account,
        selection.period,
        planLine(id),
      ),
    );
    const due = rows.find((entry) => entry.row.id === chosen)!.dueCents;
    const pricing = planPricing(
      chosen,
      selection.period,
      account.firstMonthEligible,
    );
    const code = typedCode(account.code, codeEntry);
    // A code discounts monthly and yearly alike: the row names it either way.
    const codeLabel = account.firstMonthEligible
      ? codeDiscountLabel(account.code, codeEntry)
      : null;
    // Continue waits while a code is checked: nobody pays the old price
    // while the new one loads (board 2b, 4).
    const waiting = codeChecking(codeEntry);
    return {
      scene,
      band: {
        lead: "Start",
        figure: plan.name,
        trail: ".",
        body: `${PERSONAL_PLAN_AUDIENCE} ${planHeadline(chosen)}, from ${plan.hours ?? 0} hours of match video.`,
        offer: discounted
          ? offerLine
          : !plan.yearly
            ? "Monthly only"
            : selection.period === "yearly"
              ? `${YEARLY_FREE_MONTHS} months free`
              : "Billed monthly",
        offerDetail:
          billedPeriod(chosen, selection.period) === "yearly"
            ? discounted
              ? `${formatUsdCents(due)} the first year, then ${planPriceLabel(chosen, "yearly")}`
              : planPriceLabel(chosen, "yearly")
            : discounted
              ? `${formatUsdCents(due)} a month for ${CODE_DISCOUNT_MONTHS} months, then ${usd(plan.monthly)}`
              : `${usd(plan.monthly)} a month`,
      },
      periodPills: true,
      radioLabel: "Plan",
      rows: rows.map((entry) => entry.row),
      code: codeStripView(account.code, codeEntry, selection.period),
      aside:
        "Cancel any time in Settings › Plan. Tax is added where it applies.",
      sampleLink: true,
      problem: null,
      secondary,
      primary: payLabel(formatUsdCents(due), false),
      action: waiting
        ? null
        : {
            kind: "plan",
            plan: chosen,
            // A monthly-only plan chosen under the Yearly pill bills monthly.
            period: billedPeriod(chosen, selection.period),
            amountCents: due,
            ...(code ? { code } : {}),
            ...(codeLabel ? { codeLabel } : {}),
          },
    };
  }

  if (scene === "hours") {
    return {
      scene,
      band: {
        lead: "Add",
        figure: "extra hours",
        trail: ".",
        body: current
          ? `${hourRateLine}. Extra hours last ${EXTRA_HOUR_VALIDITY_MONTHS} months and are used after your plan's hours.`
          : `${hourRateLine}, no plan needed. Extra hours last ${EXTRA_HOUR_VALIDITY_MONTHS} months.`,
        ...(current
          ? subscriberOffer
          : {
              offer: `Free · ${totalLeftLabel(account.planLeftSeconds, account.extraSeconds)} left`,
              offerDetail: hourRate,
            }),
      },
      periodPills: false,
      radioLabel: "Extra hours",
      rows: [
        {
          id: "hours",
          name: hoursName(hours),
          line: hoursCoverLine(hours),
          price: formatUsdCents(hoursCents),
          then: hourRate,
          selectable: true,
          selected: true,
          adjustable: true,
        },
      ],
      aside: SALES_FINAL,
      sampleLink: false,
      problem: null,
      secondary,
      primary: payLabel(formatUsdCents(hoursCents), false),
      action: { kind: "hours", hours, amountCents: hoursCents },
    };
  }

  if (scene === "verify-match" && mode.kind === "verify-match") {
    const needed = mode.neededSeconds;
    if ("matchId" in mode) {
      // An analysed match: the check alone, at the covered rate. Full price
      // here; a code's 10% on a first match shows at the payment step.
      const cents = verifiedMatchPriceCents(needed, false, true);
      const short = needed < VERIFY_MIN_HOURS * 3600;
      return {
        scene,
        band: {
          lead: "Verify",
          figure: "this match",
          trail: ".",
          body: "A person at Advantage checks every point, not just the flags, and marks the match Verified by Advantage.",
          offer: `${formatHoursLong(needed)} of video: ${formatUsdCents(cents)}`,
          offerDetail: `${usd(VERIFY_HOUR_PRICE)} an hour${short ? `, ${VERIFY_MIN_HOURS} hour minimum` : ""} · Paid once`,
        },
        periodPills: false,
        radioLabel: "Verify this match",
        rows: [
          {
            id: "hours",
            name: "Verify this match",
            line: `${formatHoursLong(needed)} of video · Checked by a person`,
            price: formatUsdCents(cents),
            then: "once",
            selectable: true,
            selected: true,
          },
        ],
        aside: `Their version replaces this match's points, including any fixes you have made. Checking is locked while it waits. ${SALES_FINAL}`,
        sampleLink: false,
        problem: null,
        secondary: "Not now",
        primary: payLabel(formatUsdCents(cents), false),
        action: {
          kind: "hours",
          hours: needed / 3600,
          amountCents: cents,
          verifyMatchId: mode.matchId,
        },
      };
    }
    // Full price, as the Free paywall shows it: a code's 10% is for the
    // account's first match only, which checkout knows and this view does
    // not, so the payment step shows Stripe's amount.
    const onPlanHours = mode.onPlanHours === true;
    const matchCents = verifiedMatchPriceCents(needed, false, onPlanHours);
    return {
      scene,
      band: {
        lead: "Verify",
        figure: "this match",
        trail: ".",
        body: "A person checks every point and marks the match Verified by Advantage.",
        offer: `${formatHoursLong(needed)} of video`,
        offerDetail: onPlanHours
          ? "On top of your plan hours"
          : "Paid once, no plan change",
      },
      periodPills: false,
      radioLabel: "Verified match",
      rows: [
        {
          id: "hours",
          name: "One verified match",
          line: `${formatHoursLong(needed)} of video · Checked by a person`,
          price: formatUsdCents(matchCents),
          then: "once",
          selectable: true,
          selected: true,
        },
      ],
      aside: verifiedMatchAside(needed, onPlanHours),
      sampleLink: false,
      problem: null,
      secondary: "Not now",
      primary: payLabel(formatUsdCents(matchCents), sendsAfterPay),
      action: {
        kind: "hours",
        hours: needed / 3600,
        amountCents: matchCents,
        matchSeconds: needed,
        ...(onPlanHours ? { matchOnPlanHours: true as const } : {}),
      },
    };
  }

  const needed = mode.kind === "paywall" ? mode.neededSeconds : 0;
  const neededBand = {
    lead: "This match needs",
    figure: formatHoursLong(needed),
    trail: ".",
  };
  const afterHours =
    account.planLeftSeconds + account.extraSeconds + hours * 3600;

  if (scene === "paywall-free") {
    const chosen: PaidPlan | "hours" | "ai-hours" =
      selection.choice === "hours" ||
      selection.choice === "ai-hours" ||
      selection.choice === "player-pro"
        ? selection.choice
        : "player";
    const picked = { ...selection, choice: chosen };
    const plans = (["player", "player-pro"] as const).map((id) =>
      planRow(id, picked, account, "monthly", planLine(id)),
    );
    const player = personalPlan("player");
    const playerPricing = planPricing(
      "player",
      "monthly",
      account.firstMonthEligible,
    );
    // The other way to pay at Send is one verified match, priced by this
    // video's length (`verifiedMatchCents`). Shown at full
    // price: a code takes 10% off only the account's FIRST match, which this
    // view cannot see, so checkout applies it and the payment step shows
    // Stripe's amount.
    const matchCents = verifiedMatchPriceCents(needed, false);
    const hoursRow: CheckoutRowView = {
      id: "hours",
      name: "One verified match",
      line: `${formatHoursLong(needed)} of video · Checked by a person · No plan`,
      price: formatUsdCents(matchCents),
      then: "once",
      selectable: true,
      selected: chosen === "hours",
    };

    // The cheapest way on: AI hours for this video, with no plan. Whole
    // hours, as extra hours are sold; what the video leaves over is kept.
    const aiHours = selection.hours;
    const aiCents = aiHours * hourPrice(account.plan) * 100;
    const aiRow: CheckoutRowView = {
      id: "ai-hours",
      name: `${aiHours} ${aiHours === 1 ? "hour" : "hours"} of AI analysis`,
      line: `Covers this match · You check the flagged points · No plan`,
      price: formatUsdCents(aiCents),
      then: "once",
      selectable: true,
      selected: chosen === "ai-hours",
      // Heads the two ways to pay for this match alone.
      caption: "Or pay for just this match",
    };

    let aside: string;
    let action: CheckoutAction;
    if (chosen === "ai-hours") {
      aside = `${usd(hourPrice(account.plan))} an hour. ${HOURS_LAST}; what this match doesn't use is kept. ${SALES_FINAL}`;
      action = { kind: "hours", hours: aiHours, amountCents: aiCents };
    } else if (chosen === "hours") {
      aside = verifiedMatchAside(needed);
      action = {
        kind: "hours",
        hours: needed / 3600,
        amountCents: matchCents,
        matchSeconds: needed,
      };
    } else {
      const plan = personalPlan(chosen);
      // A new plan's hours replace whatever the month held; extra hours stay.
      const after = planHoursSeconds(chosen) + account.extraSeconds;
      const covers =
        after >= needed
          ? `${plan.name} covers this match with ${unbroken(formatHoursLong(after - needed))} to spare.`
          : `${plan.name} covers ${unbroken(formatHoursLong(after))} of this match; shorten the trim to fit.`;
      aside = plan.yearly
        ? `${covers} Prefer yearly? ${usd(plan.yearly)}, ${YEARLY_FREE_MONTHS} months free.`
        : covers;
      action = {
        kind: "plan",
        plan: chosen,
        period: "monthly",
        amountCents: plans.find((entry) => entry.row.id === chosen)!.dueCents,
      };
    }

    return {
      scene,
      band: {
        ...neededBand,
        body: "Pick how to pay and it's analyzed right away. Your file and trim stay put while you pay.",
        offer:
          playerPricing.wasCents !== null
            ? offerLine
            : `Plans from ${usd(player.monthly)} a month`,
        offerDetail:
          playerPricing.wasCents !== null
            ? `${player.name} ${formatUsdCents(playerPricing.dueCents)} a month for ${CODE_DISCOUNT_MONTHS} months`
            : `Or one verified match, ${usd(VERIFIED_HOUR_PRICE)} an hour of video`,
      },
      periodPills: false,
      radioLabel: "How to pay",
      rows: [...plans.map((entry) => entry.row), aiRow, hoursRow],
      aside,
      sampleLink: chosen !== "hours",
      problem: null,
      secondary,
      primary: payLabel(formatUsdCents(action.amountCents), sendsAfterPay),
      action,
    };
  }

  if (scene === "paywall-subscriber") {
    // A failed payment: no plan change is offered; extra hours still work.
    const pastDue = account.pastDue === true;
    // Player Verified is monthly only: a yearly Player is not offered it here.
    const canUpgrade =
      account.plan === "player" && account.period !== "yearly" && !pastDue;
    const upgrade = canUpgrade
      ? upgradeRow(preview, selection.choice === "upgrade")
      : null;
    const upgrading =
      selection.choice === "upgrade" && upgrade?.selectable === true;
    const hoursRow: CheckoutRowView = {
      id: "hours",
      name: hoursName(hours),
      line:
        afterHours >= needed
          ? `Covers it, ${formatHoursLong(afterHours - needed)} to spare · ${HOURS_LAST}`
          : HOURS_LAST,
      price: formatUsdCents(hoursCents),
      then: hourRate,
      selectable: true,
      selected: !upgrading,
    };
    const rows = [hoursRow];
    if (upgrade) {
      rows.push({
        ...upgrade,
        name: `Move up to ${upgrade.name}`,
        selected: upgrading,
      });
    }
    const action: CheckoutAction =
      upgrading && preview.status === "ready"
        ? { kind: "upgrade", ...quotedAmounts(preview.preview) }
        : { kind: "hours", hours, amountCents: hoursCents };
    const due =
      upgrading && preview.status === "ready"
        ? changeDue(preview.preview, formatUsdCents)
        : formatUsdCents(hoursCents);
    return {
      scene,
      band: {
        ...neededBand,
        body: canUpgrade
          ? "Add hours or move up a plan and it's analyzed right away. Your file and trim stay put while you pay."
          : "Add hours and it's analyzed right away. Your file and trim stay put while you pay.",
        ...subscriberOffer,
      },
      periodPills: false,
      radioLabel: "How to pay",
      rows,
      aside: pastDue
        ? PAST_DUE_SENTENCE
        : account.resetsOn
          ? `Or keep it as a draft and send it when your hours reset on ${account.resetsOn}.`
          : "Or keep it as a draft and send it later.",
      sampleLink: false,
      ...(pastDue ? { portalLink: true } : {}),
      problem: null,
      secondary,
      primary: payLabel(due, sendsAfterPay),
      action,
    };
  }

  if (scene === "pay-yearly" && current) {
    return payYearlyView({ account, current, preview, secondary });
  }
  if (scene === "change" && current && mode.kind === "change") {
    return scheduledChangeView({
      account,
      current,
      change: mode.change,
      secondary,
    });
  }

  // Upgrade, from Settings › Plan: Player → Player Pro on the same period.
  const pro = personalPlan("player-pro");
  const player = personalPlan("player");
  const period =
    preview.status === "ready"
      ? preview.preview.period
      : (account.period ?? "monthly");
  const yearly = period === "yearly";
  const currentRow: CheckoutRowView = {
    id: "current",
    name: player.name,
    pill: "Your plan",
    line: planLine("player"),
    price: usd(planPrice("player", period)),
    then: yearly ? "a year" : "a month",
    selectable: false,
    selected: false,
  };
  const row: CheckoutRowView = {
    id: "upgrade",
    name: pro.name,
    line: planLine("player-pro"),
    price: usd(planPrice("player-pro", period)),
    then:
      billedPeriod("player-pro", period) === "yearly" ? "a year" : "a month",
    selectable: true,
    selected: true,
  };
  const fresh = `${pro.hours ?? 0} fresh hours${yearly ? `, then ${pro.hours ?? 0} more each month` : ""}`;

  return {
    scene,
    band: {
      lead: "Upgrade to",
      figure: pro.name,
      trail: ".",
      body: noHoursToCredit(preview)
        ? `You've used this ${yearly ? "year" : "month"}'s hours, so there's no credit. Starts today with ${fresh}.`
        : `Starts today with ${fresh}. What's left of ${player.name} comes off the price.`,
      offer: `You're on ${player.name} · ${changeLeftLabel(account)} left`,
      offerDetail: "",
    },
    periodPills: false,
    radioLabel: "Plan",
    rows: preview.status === "failed" ? [currentRow] : [row, currentRow],
    ...changeParts(preview, pro.name, player.name, account.extraSeconds),
    sampleLink: false,
    problem: preview.status === "failed" ? preview.message : null,
    secondary,
    primary:
      preview.status === "ready"
        ? `Pay ${changeDue(preview.preview, formatUsdCents)} and upgrade`
        : "Pay and upgrade",
    action:
      preview.status === "ready"
        ? { kind: "upgrade", ...quotedAmounts(preview.preview) }
        : null,
    working: `Upgrading you to ${pro.name}…`,
  };
}

/** The receipt and the small print under it, for either plan change. */
function changeParts(
  preview: PreviewState,
  label: string,
  fromName: string,
  extraSeconds: number,
): Pick<CheckoutView, "receipt" | "aside"> {
  if (preview.status === "failed") return { aside: null };
  if (preview.status !== "ready") return { receipt: "pending", aside: null };
  return {
    receipt: changeReceipt(preview.preview, label, fromName),
    aside: changeAside(preview.preview, extraSeconds),
  };
}

/* ---------- Pay yearly ---------- */

/**
 * `Feb 14`, or `Apr 29, 2028` with the year, UTC, from an ISO day or instant.
 * Null when unreadable.
 */
export function utcDayLabel(iso: string, withYear: boolean): string | null {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });
}

/**
 * Monthly → yearly on the same plan, from Settings › Plan. The card on file
 * is charged the yearly price less the credit for the unused month, exactly
 * as the upgrade is; the rows are the year and the month it replaces.
 */
function payYearlyView(input: {
  account: CheckoutAccount;
  current: ReturnType<typeof personalPlan>;
  preview: PreviewState;
  secondary: CheckoutView["secondary"];
}): CheckoutView {
  const { account, current, preview, secondary } = input;
  const hours = current.hours ?? 0;
  const name = `${current.name}, yearly`;

  const rows: CheckoutRowView[] = [];
  if (preview.status !== "failed") {
    rows.push({
      id: "yearly",
      name,
      line: planLine(current.id as PaidPlan),
      price: usd(planPrice(current.id, "yearly")),
      then: "a year",
      selectable: true,
      selected: true,
    });
  }
  rows.push({
    id: "current",
    name: `${current.name}, monthly`,
    pill: "Your plan",
    line: planLine(current.id as PaidPlan),
    price: usd(current.monthly),
    then: "a month",
    selectable: false,
    selected: false,
  });

  return {
    scene: "pay-yearly",
    band: {
      lead: "Switch to",
      figure: "yearly",
      trail: ".",
      body: noHoursToCredit(preview)
        ? `You've used this month's hours, so there's no credit. Starts today with ${hours} fresh hours, then ${hours} more each month.`
        : `12 months for the price of ${Math.round(planPrice(current.id, "yearly") / current.monthly)}. Starts today with ${hours} fresh hours, then ${hours} more each month.`,
      offer: `You're on ${current.name}, monthly · ${changeLeftLabel(account)} left`,
      offerDetail: "",
    },
    periodPills: false,
    radioLabel: "Billing",
    rows,
    ...changeParts(preview, name, current.name, account.extraSeconds),
    sampleLink: false,
    problem: preview.status === "failed" ? preview.message : null,
    secondary,
    primary:
      preview.status === "ready"
        ? `Pay ${changeDue(preview.preview, formatUsdCents)} and switch`
        : "Pay and switch",
    action:
      preview.status === "ready"
        ? {
            kind: "upgrade",
            ...quotedAmounts(preview.preview),
            period: "yearly",
          }
        : null,
    working: "Switching you to yearly…",
  };
}

/* ---------- A change at renewal (MOCK ONLY) ---------- */

/**
 * MOCK ONLY. A smaller plan, or yearly → monthly: both wait for the current
 * period to end and charge nothing today. Composed from the plan module and
 * the change's own data so the owner can see it on the real dialog; there is
 * no endpoint behind the button and no page that opens it.
 */
function scheduledChangeView(input: {
  account: CheckoutAccount;
  current: ReturnType<typeof personalPlan>;
  change: ScheduledChange;
  secondary: CheckoutView["secondary"];
}): CheckoutView {
  const { account, current, change, secondary } = input;
  const to = personalPlan(change.to.plan);
  const wasYearly = account.period === "yearly";
  // A year's renewal is far enough off to want its year.
  const on = utcDayLabel(change.effectiveOn, wasYearly) ?? "renewal";
  const toPrice = planPriceLabel(to.id, change.to.period);
  const periodOnly = change.to.plan === current.id;
  const currentHours = current.hours ?? 0;
  const offer = {
    offer: `${current.name} · ${totalLeftLabel(account.planLeftSeconds, account.extraSeconds)} left this month`,
    offerDetail: account.resetsOn ? `Hours reset ${account.resetsOn}` : "",
  };

  return {
    scene: "change",
    band: periodOnly
      ? {
          lead: "Pay",
          figure: change.to.period,
          trail: ".",
          body: `${to.name} at ${toPrice} from ${on}. Your hours stay ${to.hours ?? 0} a month.`,
          ...offer,
        }
      : {
          lead: "Move down to",
          figure: to.name,
          trail: ".",
          body: `${to.hours ?? 0} hours of match video a month, about ${to.matches} matches, from ${on}.`,
          ...offer,
        },
    periodPills: false,
    radioLabel: "Plan",
    rows: [
      {
        id: "change",
        name: periodOnly ? `${to.name}, ${change.to.period}` : to.name,
        line: periodOnly
          ? `${toPrice} from ${on}`
          : `${toPrice} from ${on} · ${to.hours ?? 0} hours a month`,
        price: formatUsdCents(0),
        then: "today",
        selectable: true,
        selected: true,
      },
      {
        id: "current",
        name: periodOnly
          ? `${current.name}, ${wasYearly ? "yearly" : "monthly"}`
          : current.name,
        pill: "Your plan",
        line: planLine(current.id as PaidPlan),
        price: usd(planPrice(current.id, wasYearly ? "yearly" : "monthly")),
        then: wasYearly ? "a year" : "a month",
        selectable: false,
        selected: false,
      },
    ],
    aside: periodOnly
      ? `Your ${wasYearly ? "year" : "month"} is paid through ${on}. Nothing is charged today.`
      : `You keep ${current.name} and its ${currentHours} hours until ${on}. Nothing is charged today.`,
    sampleLink: false,
    problem: null,
    secondary,
    primary: periodOnly ? `Switch on ${on}` : `Move to ${to.name} on ${on}`,
    action: { kind: "schedule", change },
  };
}

/* ---------- The upload wizard's file step and footer ---------- */

/**
 * The one-line grey note under the drop zone, when hours are the news:
 *
 *  - `no-hours`: a Free player with nothing to spend, told before they pick a
 *    video that a plan or hours comes before analysis;
 *  - `too-long`: a subscriber whose picked video is longer than what is left;
 *  - `past-due`: a subscriber whose last payment failed, so this month's plan
 *    hours are not there yet. Said whatever is left, before the other two.
 *
 * `remainingSeconds` is plan hours and extra hours together, undefined while
 * the reading loads — an unread number never puts a note on screen.
 */
export type FileStepHoursNote =
  | { kind: "none" }
  | { kind: "no-hours" }
  /** Free, first match unused: it is on us, up to `seconds` of video. */
  | { kind: "free-match"; seconds: number }
  /** Free, first match unused, but this video is longer than it covers. */
  | { kind: "free-match-too-long"; seconds: number }
  | { kind: "too-long"; leftSeconds: number }
  /** A subscriber whose last payment failed: this month's hours wait on it. */
  | { kind: "past-due" };

export function fileStepHoursNote(input: {
  /** Plans are on sale, the upload bills a personal workspace, and it is a video. */
  enabled: boolean;
  plan: PersonalPlanId;
  remainingSeconds: number | undefined;
  /** The picked video's length, when one is picked and measured. */
  videoSeconds?: number | null;
  /** `VideoAllowance.pastDue` for the billed workspace. */
  pastDue?: boolean;
  /**
   * The free first match still open to this account (`QuotaPeek
   * .freeMatchSeconds`): how long a video it covers by itself; 0 once used.
   */
  freeMatchSeconds?: number;
}): FileStepHoursNote {
  const { enabled, plan, remainingSeconds, videoSeconds } = input;
  if (!enabled || remainingSeconds === undefined) return { kind: "none" };
  if (!isPaid(plan)) {
    // The first match is free, and the step that would otherwise say "no
    // video hours" says so: Settings promises it with no card or plan.
    const free = input.freeMatchSeconds ?? 0;
    if (free > 0 && remainingSeconds <= 0) {
      return typeof videoSeconds === "number" && videoSeconds > free
        ? { kind: "free-match-too-long", seconds: free }
        : { kind: "free-match", seconds: free };
    }
    return remainingSeconds <= 0 ? { kind: "no-hours" } : { kind: "none" };
  }
  if (input.pastDue) return { kind: "past-due" };
  return typeof videoSeconds === "number" && videoSeconds > remainingSeconds
    ? { kind: "too-long", leftSeconds: remainingSeconds }
    : { kind: "none" };
}

/**
 * What follows the footer meter's figure, true for the allowance in force:
 * a plan's reset day, "Free plan" where there are no plan hours, and the
 * beta's own wording until plans begin. Null keeps the caller's default.
 */
export function meterSuffix(input: {
  /** `VideoAllowance.kind` for the billed workspace. */
  allowanceKind: string;
  resetsOn: string | null;
  /** `VideoAllowance.pastDue`: no reset day to name, only the failed payment. */
  pastDue?: boolean;
}): string | null {
  if (input.pastDue) return "payment failed";
  if (input.allowanceKind === "plan") {
    return input.resetsOn ? `resets ${input.resetsOn}` : "plan hours";
  }
  if (input.allowanceKind === "none") return "Free plan";
  return null;
}

/* ---------- A finished purchase ---------- */

/** What a finished purchase hands back to the page that opened the dialog. */
export type CheckoutResult =
  | {
      kind: "hours";
      hours: number;
      seconds: number;
      expiresAt: string;
      /** The purchase was one verified match, not extra hours. */
      verifiedMatch?: true;
    }
  /** An analysed match was sent to be verified by a person. */
  | { kind: "verify"; matchId: string }
  | { kind: "plan"; plan: PaidPlan; period: PlanPeriod }
  | { kind: "upgrade"; plan: PaidPlan; period: PlanPeriod }
  /** The same plan, now paid yearly. */
  | { kind: "yearly"; plan: PaidPlan; period: "yearly" };

/**
 * The one line a page shows after a purchase: what was added, in bold, then
 * what it means. A changed state, not a tick.
 */
export function purchaseNote(
  result: CheckoutResult,
  /**
   * "Jordan L.": the player whose invite this account signed up with, when
   * this is its first plan. Their hour joins the line (board 4). A coach's or
   * creator's code gives no hour, so it is null for those.
   */
  invitedBy: string | null = null,
): {
  lead: string;
  rest: string;
} {
  if (result.kind === "verify") {
    return {
      lead: "Sent to be verified.",
      rest: "A person at Advantage checks every point. The match reads Verified by Advantage when it's done, and a receipt is on its way to your email.",
    };
  }
  if (result.kind === "hours" && result.verifiedMatch) {
    return {
      lead: "Verified match paid.",
      rest: "A person checks every point once it's analyzed. A receipt is on its way to your email.",
    };
  }
  if (result.kind === "hours") {
    const until = new Date(result.expiresAt);
    // One hour is "it": "1 extra hour added. They last…" did not agree.
    const verb = result.hours === 1 ? "It lasts" : "They last";
    const day = until.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    });
    const lasts = Number.isNaN(until.getTime()) ? "" : `${verb} until ${day}. `;
    return {
      lead: `${hoursName(result.hours)} added.`,
      rest: `${lasts}A receipt is on its way to your email.`,
    };
  }
  const plan = personalPlan(result.plan);
  if (result.kind === "yearly") {
    return {
      lead: `${plan.name} is now paid yearly.`,
      rest: `Your ${plan.hours ?? 0} hours are ready. A receipt is on its way to your email.`,
    };
  }
  if (result.kind === "plan" && invitedBy) {
    return {
      lead: `You're on ${plan.name}.`,
      rest: `Thanks for joining with ${invitedBy}'s invite. Your ${plan.hours ?? 0} hours are ready, and a receipt is on its way to your email.`,
    };
  }
  return {
    lead:
      result.kind === "upgrade"
        ? `You're on ${plan.name}.`
        : `${plan.name} started.`,
    rest: `Your ${plan.hours ?? 0} hours are ready. A receipt is on its way to your email.`,
  };
}
