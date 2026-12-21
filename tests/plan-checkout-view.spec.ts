import { expect, test } from "@playwright/test";

import {
  EXTRA_HOURS_MAX,
  EXTRA_HOURS_MIN,
  afterConfirmRefusal,
  afterStripeConfirm,
  pendingSentence,
  afterUpgradeRefusal,
  buildCheckoutView,
  checkoutScene,
  extraHoursToCover,
  fileStepHoursNote,
  hoursLeftLabel,
  chooseRow,
  choosePeriod,
  initialSelection,
  meterSuffix,
  needsUpgradePreview,
  ordinal,
  planPricing,
  purchaseNote,
  totalLeftLabel,
  upgradeRequestFor,
  type CheckoutAccount,
  type CheckoutMode,
  type PreviewState,
  type ReceiptView,
  type ScheduledChange,
  type UpgradePreviewView,
} from "@/lib/billing/checkout-view";
import {
  CODE_CLOSED,
  afterCodeAnswer,
  blurCode,
  editCode,
  type CodeEntry,
} from "@/lib/billing/checkout-code-view";
import { buildPaymentSummary } from "@/lib/billing/payment-summary";
import { buildPlanPage } from "@/lib/billing/plan-page-view";
import { formatUsdCents, planHoursSeconds } from "@/lib/billing/plans";
import { quoteUpgrade } from "@/lib/billing/upgrade";
import {
  MAX_EXTRA_HOURS,
  MIN_EXTRA_HOURS,
} from "@/lib/services/billing/checkout";

/**
 * The one checkout dialog's words, per entry point: which rows it lists,
 * what each costs, what the button says and what pressing it does. The
 * dialog draws `buildCheckoutView()` and nothing else, so these are the
 * lines a player reads. Every figure traces to the plan module or to the
 * real `quoteUpgrade()` on fixed dates.
 */

const H = 3600;
const M = 60;

/**
 * A Free account the dialog discounts: it holds a code (10% off for 12
 * months), so `firstMonthEligible` is on. The beta offer that once did this
 * for every early account is gone; `FREE_PLAIN` is the account without one.
 */
const FREE: CheckoutAccount = {
  plan: "free",
  period: null,
  planLeftSeconds: 0,
  extraSeconds: 0,
  resetsOn: null,
  firstMonthEligible: true,
};
/** Free with no code: every figure is the list price. */
const FREE_PLAIN: CheckoutAccount = { ...FREE, firstMonthEligible: false };

const PLAYER: CheckoutAccount = {
  plan: "player",
  period: "monthly",
  planLeftSeconds: 3 * H + 12 * M,
  extraSeconds: 1 * H,
  resetsOn: "May 14",
  firstMonthEligible: false,
};

const PLAYER_SPENT: CheckoutAccount = {
  ...PLAYER,
  planLeftSeconds: 23 * M,
  extraSeconds: 0,
};

/** A Player month Apr 14 – May 14, read on Apr 29: 15 of 30 days left. */
function preview(planLeftSeconds: number): PreviewState {
  return {
    status: "ready",
    preview: {
      ...quoteUpgrade({
        from: "player",
        to: "player-pro",
        period: "monthly",
        periodStart: new Date("2027-04-14T00:00:00Z"),
        periodEnd: new Date("2027-05-14T00:00:00Z"),
        now: new Date("2027-04-29T00:00:00Z"),
        usedSeconds: planHoursSeconds("player") - planLeftSeconds,
      }),
      period: "monthly",
    },
  };
}

function view(
  mode: CheckoutMode,
  account: CheckoutAccount,
  extra: Partial<Parameters<typeof buildCheckoutView>[0]> = {},
) {
  return buildCheckoutView({
    mode,
    account,
    selection: initialSelection(mode, account),
    ...extra,
  });
}

/** Player plan hours left that set no credit: more of the 10 hours than of the 30 days. */
const LEFT = 6 * H + 24 * M;

const NEEDED = 1 * H + 52 * M;
const PAYWALL: CheckoutMode = { kind: "paywall", neededSeconds: NEEDED };

test.describe("money", () => {
  test("cents show only when there are any", () => {
    expect(formatUsdCents(28850)).toBe("$288.50");
    expect(formatUsdCents(22500)).toBe("$225");
    expect(formatUsdCents(49000)).toBe("$490");
    expect(formatUsdCents(1150)).toBe("$11.50");
    expect(formatUsdCents(5)).toBe("$0.05");
    expect(formatUsdCents(0)).toBe("$0");
    expect(formatUsdCents(123456789)).toBe("$1,234,567.89");
  });

  test("a figure that is not a number reads as nothing, never NaN", () => {
    expect(formatUsdCents(Number.NaN)).toBe("$0");
    expect(formatUsdCents(1999.6)).toBe("$20");
  });

  test("a code is 10% off for 12 months, monthly or yearly, for a first-time customer", () => {
    expect(planPricing("player", "monthly", true)).toEqual({
      dueCents: 4410,
      wasCents: 4900,
      then: "a month for 12 months",
    });
    expect(planPricing("player-pro", "monthly", true)).toEqual({
      dueCents: 26910,
      wasCents: 29900,
      then: "a month for 12 months",
    });
    expect(planPricing("player", "monthly", false)).toEqual({
      dueCents: 4900,
      wasCents: null,
      then: "a month",
    });
    // Yearly: 10% off the year's price, the year's price struck through.
    expect(planPricing("player", "yearly", true)).toEqual({
      dueCents: 44100,
      wasCents: 49000,
      then: "first year",
    });
    // Without a code it is ten months' price against the twelve it replaces.
    expect(planPricing("player", "yearly", false)).toEqual({
      dueCents: 49000,
      wasCents: 58800,
      then: "a year",
    });
    // Player Verified is monthly only: asked for yearly, it prices the month.
    expect(planPricing("player-pro", "yearly", false)).toEqual({
      dueCents: 29900,
      wasCents: null,
      then: "a month",
    });
    expect(planPricing("player-pro", "yearly", true)).toEqual({
      dueCents: 26910,
      wasCents: 29900,
      then: "a month for 12 months",
    });
  });
});

test.describe("which scene an account is shown", () => {
  test("the paywall splits on whether there is a plan", () => {
    expect(checkoutScene(PAYWALL, FREE)).toBe("paywall-free");
    expect(checkoutScene(PAYWALL, PLAYER)).toBe("paywall-subscriber");
    expect(checkoutScene(PAYWALL, { plan: "player-pro" })).toBe(
      "paywall-subscriber",
    );
  });

  test("choosing a plan while on one is the upgrade, and Player Verified has nothing above it", () => {
    expect(checkoutScene({ kind: "choose" }, FREE)).toBe("choose");
    expect(checkoutScene({ kind: "choose" }, PLAYER)).toBe("upgrade");
    expect(checkoutScene({ kind: "upgrade" }, FREE)).toBe("choose");
    expect(checkoutScene({ kind: "upgrade" }, { plan: "player-pro" })).toBe(
      "hours",
    );
    expect(checkoutScene({ kind: "hours" }, PLAYER)).toBe("hours");
    // Player Verified is monthly only: no year to switch to.
    expect(
      checkoutScene(
        { kind: "yearly" },
        { plan: "player-pro", period: "monthly" },
      ),
    ).toBe("hours");
  });

  test("only Player asks the server what an upgrade costs", () => {
    expect(needsUpgradePreview({ kind: "upgrade" }, PLAYER)).toBe(true);
    expect(needsUpgradePreview(PAYWALL, PLAYER)).toBe(true);
    expect(needsUpgradePreview(PAYWALL, { plan: "player-pro" })).toBe(false);
    expect(needsUpgradePreview(PAYWALL, FREE)).toBe(false);
    expect(needsUpgradePreview({ kind: "choose" }, FREE)).toBe(false);
    expect(needsUpgradePreview({ kind: "hours" }, PLAYER)).toBe(false);
  });
});

test.describe("Choose a plan", () => {
  test("opens on Player, monthly, with a code's 10% off for 12 months", () => {
    const v = view({ kind: "choose" }, FREE);
    expect(v.scene).toBe("choose");
    expect(v.band).toMatchObject({
      lead: "Start",
      figure: "Player",
      trail: ".",
      offer: "10% off for 12 months",
      offerDetail: "$44.10 a month for 12 months, then $49",
    });
    expect(v.band.body).toBe(
      "For players and parents. About 5 matches a month, from 10 hours of match video.",
    );
    expect(v.periodPills).toBe(true);
    expect(
      v.rows.map((r) => [r.id, r.name, r.line, r.was, r.price, r.then]),
    ).toEqual([
      [
        "player",
        "Player",
        "About 5 matches a month · 10 hours",
        "$49",
        "$44.10",
        "a month for 12 months",
      ],
      [
        "player-pro",
        "Player Verified",
        "About 5 verified matches a month · 10 hours",
        "$299",
        "$269.10",
        "a month for 12 months",
      ],
    ]);
    expect(v.rows.map((r) => r.selected)).toEqual([true, false]);
    expect(v.secondary).toBe("Not now");
    expect(v.primary).toBe("Continue to pay $44.10");
    expect(v.action).toEqual({
      kind: "plan",
      plan: "player",
      period: "monthly",
      amountCents: 4410,
    });
    expect(v.sampleLink).toBe(true);
  });

  test("with no code nothing is discounted and the beta offer is not named", () => {
    const v = view({ kind: "choose" }, FREE_PLAIN);
    expect(v.band.offer).toBe("Billed monthly");
    expect(v.band.offerDetail).toBe("$49 a month");
    expect(JSON.stringify(v)).not.toMatch(/beta|March 31|30%/i);
    expect(v.primary).toBe("Continue to pay $49");
  });

  test("arriving with ?plan=player&period=yearly opens on that plan, a code taking 10% off the year", () => {
    const v = view({ kind: "choose", plan: "player", period: "yearly" }, FREE);
    expect(v.band.figure).toBe("Player");
    expect(v.band.offer).toBe("10% off for 12 months");
    expect(v.band.offerDetail).toBe("$441 the first year, then $490 a year");
    expect(v.rows.map((r) => [r.was, r.price, r.then, r.selected])).toEqual([
      ["$490", "$441", "first year", true],
      // Player Verified has no yearly price: its row stays on the month.
      ["$299", "$269.10", "a month for 12 months", false],
    ]);
    expect(v.primary).toBe("Continue to pay $441");
    expect(v.action).toEqual({
      kind: "plan",
      plan: "player",
      period: "yearly",
      amountCents: 44100,
    });
  });

  test("arriving with ?plan=player&period=yearly and no code: ten months' price, 2 months free", () => {
    const v = view(
      { kind: "choose", plan: "player", period: "yearly" },
      FREE_PLAIN,
    );
    expect(v.band.offer).toBe("2 months free");
    expect(v.band.offerDetail).toBe("$490 a year");
    expect(v.rows.map((r) => [r.was, r.price, r.then, r.selected])).toEqual([
      ["$588", "$490", "a year", true],
      [undefined, "$299", "a month", false],
    ]);
    expect(v.primary).toBe("Continue to pay $490");
    expect(v.action).toEqual({
      kind: "plan",
      plan: "player",
      period: "yearly",
      amountCents: 49000,
    });
  });

  test("arriving with ?plan=player-pro&period=yearly: Player Verified is monthly only", () => {
    const v = view(
      { kind: "choose", plan: "player-pro", period: "yearly" },
      { ...FREE, firstMonthEligible: false },
    );
    expect(v.band.figure).toBe("Player Verified");
    expect(v.band.offer).toBe("Monthly only");
    expect(v.band.offerDetail).toBe("$299 a month");
    expect(v.primary).toBe("Continue to pay $299");
    expect(v.action).toMatchObject({
      kind: "plan",
      plan: "player-pro",
      amountCents: 29900,
    });
  });

  test("a monthly-only plan chosen under the Yearly pill is charged, and named, as monthly", () => {
    const v = view(
      { kind: "choose", plan: "player-pro", period: "yearly" },
      { ...FREE, firstMonthEligible: false },
    );
    expect(v.action).toMatchObject({ kind: "plan", period: "monthly" });
  });

  test("a returning subscriber is shown the full price, with nothing struck through", () => {
    const v = view({ kind: "choose" }, { ...FREE, firstMonthEligible: false });
    expect(v.band.offer).toBe("Billed monthly");
    expect(v.band.offerDetail).toBe("$49 a month");
    expect(v.rows.map((r) => [r.was, r.price, r.then])).toEqual([
      [undefined, "$49", "a month"],
      [undefined, "$299", "a month"],
    ]);
    expect(v.primary).toBe("Continue to pay $49");
  });
});

test.describe("Upload paywall, a Free player", () => {
  test("lists both plans, then one verified match priced by this video", () => {
    const v = view(PAYWALL, FREE, {
      sendsAfterPay: true,
      canShortenTrim: true,
    });
    expect(v.scene).toBe("paywall-free");
    expect(v.band).toMatchObject({
      lead: "This match needs",
      figure: "1h 52m",
      trail: ".",
      offer: "10% off for 12 months",
      offerDetail: "Player $44.10 a month for 12 months",
    });
    expect(v.periodPills).toBe(false);
    // 1h 52m at $35 an hour. The match shows its full
    // price: a code takes 10% off only a FIRST match, which checkout decides.
    expect(
      v.rows.map((r) => [r.id, r.name, r.price, r.was, r.caption]),
    ).toEqual([
      ["player", "Player", "$44.10", "$49", undefined],
      ["player-pro", "Player Verified", "$269.10", "$299", undefined],
      [
        "ai-hours",
        "2 hours of AI analysis",
        "$10",
        undefined,
        "Or pay for just this match",
      ],
      ["hours", "One verified match", "$65.33", undefined, undefined],
    ]);
    expect(v.rows[0].line).toBe("About 5 matches a month · 10 hours");
    expect(v.rows[3].line).toBe(
      "1h 52m of video · Checked by a person · No plan",
    );
    expect(v.aside).toBe(
      "Player covers this match with 8h\u00A008m to spare. Prefer yearly? $490, 2 months free.",
    );
    expect(v.secondary).toBe("Shorten the trim instead");
    expect(v.primary).toBe("Pay $44.10 and send");
    expect(v.action).toEqual({
      kind: "plan",
      plan: "player",
      period: "monthly",
      amountCents: 4410,
    });
  });

  test("with no code: list prices, and the match by the hour", () => {
    const v = view(PAYWALL, FREE_PLAIN, { sendsAfterPay: true });
    expect(v.band).toMatchObject({
      offer: "Plans from $49 a month",
      offerDetail: "Or one verified match, $35 an hour of video",
    });
    expect(v.rows.map((r) => [r.id, r.name, r.price, r.was, r.then])).toEqual([
      ["player", "Player", "$49", undefined, "a month"],
      ["player-pro", "Player Verified", "$299", undefined, "a month"],
      ["ai-hours", "2 hours of AI analysis", "$10", undefined, "once"],
      ["hours", "One verified match", "$65.33", undefined, "once"],
    ]);
    expect(v.primary).toBe("Pay $49 and send");
  });

  test("the Free paywall row reads One verified match, $87.50 for a 2h 30m video", () => {
    const long: CheckoutMode = {
      kind: "paywall",
      neededSeconds: 2 * H + 30 * M,
    };
    const v = view(long, FREE_PLAIN);
    const row = v.rows.find((r) => r.id === "hours");
    expect(row).toMatchObject({
      id: "hours",
      name: "One verified match",
      line: "2h 30m of video · Checked by a person · No plan",
      price: "$87.50",
    });
    expect(row).not.toHaveProperty("was");
    // With a code: still the full price here; checkout takes 10% off a first
    // match and the payment step shows Stripe's amount.
    const coded = view(long, FREE).rows.find((r) => r.id === "hours");
    expect(coded).toMatchObject({ price: "$87.50" });
    expect(coded).not.toHaveProperty("was");
  });

  test("paying for just this match buys one verified match of this video's length", () => {
    const selection = {
      ...initialSelection(PAYWALL, FREE_PLAIN),
      choice: "hours" as const,
    };
    const v = view(PAYWALL, FREE_PLAIN, { selection, sendsAfterPay: true });
    expect(v.rows.map((r) => r.selected)).toEqual([false, false, false, true]);
    expect(v.aside).toBe(
      "$35 an hour of video. A person checks every point before it's marked Verified. All sales final, except where required by law.",
    );
    expect(v.primary).toBe("Pay $65.33 and send");
    expect(v.action).toEqual({
      kind: "hours",
      hours: NEEDED / 3600,
      amountCents: 6533,
      matchSeconds: NEEDED,
    });
    expect(v.sampleLink).toBe(false);
    // Not over the trim step (a refusal at Save): no "and send", no trim link.
    const atSave = view(PAYWALL, FREE_PLAIN, { selection });
    expect(atSave.primary).toBe("Continue to pay $65.33");
    expect(atSave.secondary).toBe("Not now");
  });

  test("a longer video adds $35 an hour past the two included; the view shows the full price", () => {
    const long: CheckoutMode = {
      kind: "paywall",
      neededSeconds: 2 * H + 30 * M,
    };
    const selection = {
      ...initialSelection(long, FREE),
      choice: "hours" as const,
    };
    const v = view(long, FREE, { selection, sendsAfterPay: true });
    expect(v.aside).toContain("$35 an hour of video.");
    expect(v.primary).toBe("Pay $87.50 and send");
    expect(v.action).toEqual({
      kind: "hours",
      hours: 2.5,
      amountCents: 8750,
      matchSeconds: 9000,
    });
    const plain = view(long, FREE_PLAIN, {
      selection: { ...selection, choice: "hours" as const },
    });
    expect(plain.action).toMatchObject({
      amountCents: 8750,
      matchSeconds: 9000,
    });
  });

  test("AI hours for just this match: whole hours at $5, the cheapest way on", () => {
    const selection = {
      ...initialSelection(PAYWALL, FREE_PLAIN),
      choice: "ai-hours" as const,
    };
    const v = view(PAYWALL, FREE_PLAIN, { selection, sendsAfterPay: true });
    expect(v.rows.map((r) => r.selected)).toEqual([false, false, true, false]);
    expect(v.rows[2].line).toBe(
      "Covers this match · You check the flagged points · No plan",
    );
    expect(v.aside).toBe(
      "$5 an hour. Last 12 months; what this match doesn't use is kept. All sales final, except where required by law.",
    );
    expect(v.primary).toBe("Pay $10 and send");
    expect(v.action).toEqual({ kind: "hours", hours: 2, amountCents: 1000 });
  });

  test("hours already held do not shrink the match: it is priced by the whole video", () => {
    const account = { ...FREE_PLAIN, extraSeconds: 1 * H };
    const v = view(PAYWALL, account);
    expect(v.rows[3].name).toBe("One verified match");
    expect(v.rows[3].price).toBe("$65.33");
  });

  test("a plan that does not cover the match says so instead of promising it", () => {
    const long: CheckoutMode = { kind: "paywall", neededSeconds: 12 * H };
    const v = view(long, FREE);
    expect(v.aside).toContain(
      "Player covers 10h of this match; shorten the trim to fit.",
    );
  });
});

test.describe("Upload paywall, a subscriber out of hours", () => {
  test("offers extra hours first, then the upgrade at the server's price", () => {
    const v = view(PAYWALL, PLAYER_SPENT, {
      preview: priced(preview(23 * M)),
      sendsAfterPay: true,
      canShortenTrim: true,
    });
    expect(v.scene).toBe("paywall-subscriber");
    expect(v.band.offer).toBe("Player · 23m left this month");
    expect(v.band.offerDetail).toBe("Hours reset May 14");
    expect(
      v.rows.map((r) => [r.id, r.name, r.line, r.price, r.then, r.selected]),
    ).toEqual([
      [
        "hours",
        "2 extra hours",
        "Covers it, 31m to spare · Last 12 months",
        "$10",
        "$5 an hour",
        true,
      ],
      [
        "upgrade",
        "Move up to Player Verified",
        "10 fresh hours today · $1.88 credit for your 23m",
        "$297.12",
        "then $299 a month",
        false,
      ],
    ]);
    expect(v.aside).toBe(
      "Or keep it as a draft and send it when your hours reset on May 14.",
    );
    expect(v.primary).toBe("Pay $10 and send");
    expect(v.action).toEqual({ kind: "hours", hours: 2, amountCents: 1000 });
  });

  test("choosing the upgrade charges the previewed figure", () => {
    const selection = {
      ...initialSelection(PAYWALL, PLAYER_SPENT),
      choice: "upgrade" as const,
    };
    const v = view(PAYWALL, PLAYER_SPENT, {
      selection,
      preview: priced(preview(23 * M)),
      sendsAfterPay: true,
    });
    expect(v.rows.map((r) => r.selected)).toEqual([false, true]);
    expect(v.primary).toBe("Pay $297.12 and send");
    expect(v.action).toEqual({
      kind: "upgrade",
      payTodayCents: 29712,
      totalCents: 29712,
    });
  });

  test("while the price loads the upgrade cannot be chosen, and a refusal drops the row", () => {
    const selection = {
      ...initialSelection(PAYWALL, PLAYER_SPENT),
      choice: "upgrade" as const,
    };
    const loading = view(PAYWALL, PLAYER_SPENT, {
      selection,
      preview: { status: "loading" },
    });
    expect(loading.rows[1]).toMatchObject({
      id: "upgrade",
      pending: true,
      selectable: false,
    });
    // Nothing is charged for a price nobody has seen.
    expect(loading.action).toEqual({
      kind: "hours",
      hours: 2,
      amountCents: 1000,
    });

    const failed = view(PAYWALL, PLAYER_SPENT, {
      preview: {
        status: "failed",
        message: "Update your card before upgrading.",
      },
    });
    expect(failed.rows.map((r) => r.id)).toEqual(["hours"]);
  });

  test("Player Verified has no plan to move up to", () => {
    const v = view(PAYWALL, { ...PLAYER_SPENT, plan: "player-pro" });
    expect(v.rows.map((r) => r.id)).toEqual(["hours"]);
    expect(v.band.offer).toBe("Player Verified · 23m left this month");
    expect(v.band.body).not.toContain("move up");
  });
});

/** What `/api/billing/upgrade/preview` adds to the quote. */
function priced(
  state: PreviewState,
  over: Partial<UpgradePreviewView> = {},
): PreviewState {
  if (state.status !== "ready") throw new Error("preview not ready");
  const taxCents = over.taxCents ?? 0;
  return {
    status: "ready",
    preview: {
      ...state.preview,
      startsOn: "2027-04-29",
      taxCents,
      totalCents: state.preview.payTodayCents + taxCents,
      card: { brand: "visa", last4: "4242" },
      ...over,
    },
  };
}

function receiptOf(v: ReturnType<typeof buildCheckoutView>): ReceiptView {
  if (!v.receipt || v.receipt === "pending") throw new Error("no receipt");
  return v.receipt;
}

test.describe("Upgrade", () => {
  test("shows the full price, the credit and what set it", () => {
    const ready = preview(LEFT);
    const v = view({ kind: "upgrade" }, PLAYER, { preview: priced(ready) });
    expect(v.scene).toBe("upgrade");
    expect(v.band).toEqual({
      lead: "Upgrade to",
      figure: "Player Verified",
      trail: ".",
      body: "Starts today with 10 fresh hours. What's left of Player comes off the price.",
      offer: "You're on Player · 4h 12m left",
      offerDetail: "",
    });
    expect(v.periodPills).toBe(false);
    expect(
      v.rows.map((r) => [r.id, r.name, r.pill, r.line, r.price, r.then]),
    ).toEqual([
      [
        "upgrade",
        "Player Verified",
        undefined,
        "About 5 verified matches a month · 10 hours",
        "$299",
        "a month",
      ],
      [
        "current",
        "Player",
        "Your plan",
        "About 5 matches a month · 10 hours",
        "$49",
        "a month",
      ],
    ]);
    expect(v.rows.map((r) => [r.selectable, r.selected])).toEqual([
      [true, true],
      [false, false],
    ]);
    expect(v.receipt).toEqual({
      lines: [
        {
          label: "Player Verified",
          detail: "Apr 29 to May 29",
          amount: "$299.00",
        },
        {
          label: "Player credit",
          detail: "15 of 30 days left, of your $49 month",
          amount: "−$24.50",
        },
        { label: "Tax", amount: "$0.00" },
      ],
      due: "$274.50",
    });
    expect(v.aside).toBe(
      "Charged to Visa ending 4242. Next bill: $299 on May 29, then monthly. Your 1h of extra hours stays.",
    );
    expect(v.secondary).toBe("Not now");
    expect(v.primary).toBe("Pay $274.50 and upgrade");
    expect(v.action).toEqual({
      kind: "upgrade",
      payTodayCents: 27450,
      totalCents: 27450,
    });
  });

  test("when the hours are the smaller share, the credit is for the hours", () => {
    const v = view({ kind: "upgrade" }, PLAYER_SPENT, {
      preview: priced(preview(23 * M)),
    });
    expect(receiptOf(v).lines[1]).toEqual({
      label: "Player credit",
      detail: "23m of 10h left, of your $49 month",
      amount: "−$1.88",
    });
    expect(receiptOf(v).due).toBe("$297.12");
    // No extra hours held: the sentence does not mention any.
    expect(v.aside).not.toContain("extra hours");
    expect(v.primary).toBe("Pay $297.12 and upgrade");
  });

  test("a part hour reads as minutes, and the credit counts its seconds", () => {
    // 7.04 hours: 25,344 of 36,000 seconds of a $34.30 month.
    const v = view({ kind: "upgrade" }, PLAYER, {
      preview: {
        status: "ready",
        preview: {
          ...quoteUpgrade({
            from: "player",
            to: "player-pro",
            period: "monthly",
            periodStart: new Date("2027-04-14T00:00:00Z"),
            periodEnd: new Date("2027-05-14T00:00:00Z"),
            now: new Date("2027-04-14T00:05:00Z"),
            usedSeconds: planHoursSeconds("player") - 25344,
            paidForPeriodCents: 3430,
          }),
          period: "monthly",
        },
      },
    });
    expect(receiptOf(v).lines[1]).toMatchObject({
      detail: "7h 02m of 10h left, of the $34.30 you paid",
      amount: "−$24.15",
    });
  });

  test("the tax is in the total and on the button; unknown, it is named without a figure", () => {
    const ready = preview(LEFT);
    const taxed = view({ kind: "upgrade" }, PLAYER, {
      preview: priced(ready, { taxCents: 2475 }),
    });
    expect(receiptOf(taxed).lines[2]).toEqual({
      label: "Tax",
      amount: "$24.75",
    });
    expect(receiptOf(taxed).due).toBe("$299.25");
    expect(taxed.primary).toBe("Pay $299.25 and upgrade");
    expect(taxed.aside).toContain("Next bill: $299 plus tax on May 29");
    // Both figures go back: the server checks the quote and Stripe's total.
    expect(taxed.action).toEqual({
      kind: "upgrade",
      payTodayCents: 27450,
      totalCents: 29925,
    });

    const unknown = view({ kind: "upgrade" }, PLAYER, { preview: ready });
    expect(receiptOf(unknown).lines[2]).toEqual({
      label: "Tax",
      amount: "Added where it applies",
    });
    // No exact total is stated, and none is sent back to be held to.
    expect(receiptOf(unknown).due).toBe("$274.50 plus tax");
    expect(unknown.primary).toBe("Pay $274.50 plus tax and upgrade");
    expect(unknown.aside).toContain("Next bill: $299 plus tax on May 29");
    expect(unknown.action).toEqual({ kind: "upgrade", payTodayCents: 27450 });
    // Stripe's charge before tax is what "plus tax" is said of, and checked.
    const before = view({ kind: "upgrade" }, PLAYER, {
      preview: priced(ready, {
        taxCents: null,
        totalCents: null,
        beforeTaxCents: 29950,
      }),
    });
    expect(receiptOf(before).due).toBe("$299.50 plus tax");
    expect(before.primary).toBe("Pay $299.50 plus tax and upgrade");
    expect(before.aside).toContain("Due today is $25 more for other amounts");
    expect(before.action).toEqual({
      kind: "upgrade",
      payTodayCents: 27450,
      beforeTaxCents: 29950,
    });
    // Tax read and the total not: still no figure that looks final.
    const half = view({ kind: "upgrade" }, PLAYER, {
      preview: priced(ready, { taxCents: 2475, totalCents: null }),
    });
    expect(receiptOf(half).due).toBe("$274.50 plus tax");
    expect(receiptOf(half).lines[2].amount).toBe("Added where it applies");
    // Nor a period or a card Stripe did not give.
    expect(receiptOf(unknown).lines[0]).not.toHaveProperty("detail");
    expect(unknown.aside).toContain("Charged to the card on file.");
    expect(
      view({ kind: "upgrade" }, PLAYER, {
        preview: priced(ready, { card: { brand: "unknown", last4: "0005" } }),
      }).aside,
    ).toContain("Charged to the card ending 0005.");
  });

  test("other amounts on the account: the total is Stripe's, and why it is not the lines", () => {
    const at = (totalCents: number) =>
      view({ kind: "upgrade" }, PLAYER, {
        preview: priced(preview(LEFT), {
          taxCents: 120,
          totalCents,
        }),
      });
    const less = at(23920);
    expect(receiptOf(less).due).toBe("$239.20");
    expect(less.primary).toBe("Pay $239.20 and upgrade");
    // A discount may carry on: the next bill's date, not an amount.
    expect(less.aside).toBe(
      "Charged to Visa ending 4242. Due today is $36.50 less for other amounts on your account. Next bill on May 29, then monthly. Your 1h of extra hours stays.",
    );
    expect(at(30070).aside).toContain("Due today is $25 more for other");
    expect(at(27570).aside).not.toContain("other amounts");
  });

  test("no hours left: no credit, said on the line and up front", () => {
    const v = view(
      { kind: "upgrade" },
      { ...PLAYER_SPENT, planLeftSeconds: 0 },
      { preview: priced(preview(0)) },
    );
    expect(v.band.body).toBe(
      "You've used this month's hours, so there's no credit. Starts today with 10 fresh hours.",
    );
    expect(receiptOf(v).lines[1]).toEqual({
      label: "Player credit",
      detail: "0h of 10h left, of your $49 month",
      amount: "$0.00",
    });
    expect(v.primary).toBe("Pay $299 and upgrade");
  });

  // Player Verified is monthly only; the yearly upgrade path is rebuilt with the Stripe stage.
  test.skip("a year to a year: the year's price, its dates and its hours", () => {
    const quote = quoteUpgrade({
      from: "player",
      to: "player-pro",
      period: "yearly",
      periodStart: new Date("2027-04-14T00:00:00Z"),
      periodEnd: new Date("2028-04-14T00:00:00Z"),
      now: new Date("2027-04-29T00:00:00Z"),
      usedSeconds: planHoursSeconds("player") - 12672,
    });
    const v = view(
      { kind: "upgrade" },
      { ...PLAYER, period: "yearly" },
      {
        preview: {
          status: "ready",
          preview: {
            ...quote,
            period: "yearly",
            fromPeriod: "yearly",
            startsOn: "2027-04-29",
            taxCents: 0,
            totalCents: quote.payTodayCents,
          },
        },
      },
    );
    expect(v.rows[0]).toMatchObject({ price: "$3,300", then: "a year" });
    expect(v.band.body).toContain("10 fresh hours, then 10 more each month.");
    expect(receiptOf(v).lines[0].detail).toBe("Apr 29, 2027 to Apr 29, 2028");
    expect(receiptOf(v).lines[1].detail).toMatch(/, of your \$490 year$/);
    expect(v.aside).toContain("Next bill: $3,300 on Apr 29, 2028.");
  });

  test("there is nothing to press until the price is known", () => {
    const loading = view({ kind: "upgrade" }, PLAYER, {
      preview: { status: "loading" },
    });
    expect(loading.action).toBeNull();
    expect(loading.primary).toBe("Pay and upgrade");
    // The plan's own price is known already; only the receipt waits.
    expect(loading.rows[0]).toMatchObject({ id: "upgrade", price: "$299" });
    expect(loading.receipt).toBe("pending");

    const refused = view({ kind: "upgrade" }, PLAYER, {
      preview: {
        status: "failed",
        message: "Update your card before upgrading.",
      },
    });
    expect(refused.action).toBeNull();
    expect(refused.problem).toBe("Update your card before upgrading.");
    expect(refused.rows.map((r) => r.id)).toEqual(["current"]);
    expect(refused.receipt).toBeUndefined();
  });

  test("five minutes after subscribing: the 30 days printed are the 30 days credited", () => {
    // A discounted $34.30 first month, upgraded at once. Counted to the second
    // the credit came out a cent short of what was paid, under a line reading
    // "30 days left".
    const fresh: PreviewState = {
      status: "ready",
      preview: {
        ...quoteUpgrade({
          from: "player",
          to: "player-pro",
          period: "monthly",
          periodStart: new Date("2027-04-14T00:00:00Z"),
          periodEnd: new Date("2027-05-14T00:00:00Z"),
          now: new Date("2027-04-14T00:05:00Z"),
          usedSeconds: 0,
          paidForPeriodCents: 3430,
        }),
        period: "monthly",
      },
    };
    const v = view(
      { kind: "upgrade" },
      { ...PLAYER, planLeftSeconds: 10 * H },
      { preview: priced(fresh) },
    );
    expect(receiptOf(v).lines[1]).toEqual({
      label: "Player credit",
      detail: "30 of 30 days left, of the $34.30 you paid",
      amount: "−$34.30",
    });
    expect(receiptOf(v).due).toBe("$264.70");
    expect(v.primary).toBe("Pay $264.70 and upgrade");
    expect(v.action).toEqual({
      kind: "upgrade",
      payTodayCents: 26470,
      totalCents: 26470,
    });
  });

  test("the paywall's upgrade shows and charges the same total, tax included", () => {
    const v = view(PAYWALL, PLAYER_SPENT, {
      preview: priced(preview(23 * M), { taxCents: 2475 }),
      selection: { choice: "upgrade", period: "monthly", hours: 2 },
    });
    expect(v.rows.find((r) => r.id === "upgrade")?.price).toBe("$321.87");
    expect(v.primary).toContain("$321.87");
    expect(v.action).toEqual({
      kind: "upgrade",
      payTodayCents: 29712,
      totalCents: 32187,
    });
  });

  test("the paywall's upgrade with the tax unknown says so on the row and the button", () => {
    const at = (sendsAfterPay: boolean) =>
      view(PAYWALL, PLAYER_SPENT, {
        preview: preview(23 * M),
        selection: { choice: "upgrade", period: "monthly", hours: 2 },
        sendsAfterPay,
      });
    const v = at(true);
    expect(v.rows.find((r) => r.id === "upgrade")).toMatchObject({
      line: "10 fresh hours today · $1.88 credit",
      price: "$297.12",
      then: "plus tax, then $299 a month",
    });
    expect(v.primary).toBe("Pay $297.12 plus tax and send");
    expect(v.action).toEqual({ kind: "upgrade", payTodayCents: 29712 });
    expect(at(false).primary).toBe("Continue to pay $297.12 plus tax");
  });
});

test.describe("A refused upgrade", () => {
  const ready = {
    status: "ready" as const,
    preview: {
      ...quoteUpgrade({
        from: "player",
        to: "player-pro",
        period: "monthly",
        periodStart: new Date("2027-04-14T00:00:00Z"),
        periodEnd: new Date("2027-05-14T00:00:00Z"),
        now: new Date("2027-04-29T00:00:00Z"),
        usedSeconds: planHoursSeconds("player") - LEFT,
      }),
      period: "monthly" as const,
      taxCents: 0,
      totalCents: 27450,
    },
  };

  test("payment_failed keeps the quote: same row, same amount, same action", () => {
    const next = afterUpgradeRefusal(ready, "payment_failed");
    expect(next).toEqual({ preview: ready, refetch: false });
    const before = view({ kind: "upgrade" }, PLAYER, { preview: ready });
    const after = view({ kind: "upgrade" }, PLAYER, { preview: next.preview });
    expect(after).toEqual(before);
    expect(after.rows.map((r) => r.id)).toEqual(["upgrade", "current"]);
    expect(after.primary).toBe("Pay $274.50 and upgrade");
    expect(after.action).toEqual({
      kind: "upgrade",
      payTodayCents: 27450,
      totalCents: 27450,
    });
  });

  test("quote_changed asks for the price again, and the new numbers replace the old", () => {
    const next = afterUpgradeRefusal(ready, "quote_changed");
    expect(next).toEqual({ preview: { status: "loading" }, refetch: true });
    expect(
      view({ kind: "upgrade" }, PLAYER, { preview: next.preview }).action,
    ).toBeNull();

    const moved: PreviewState = {
      status: "ready",
      preview: { ...ready.preview, payTodayCents: 30000, totalCents: 30000 },
    };
    const v = view({ kind: "upgrade" }, PLAYER, { preview: moved });
    expect(v.primary).toBe("Pay $300 and upgrade");
    expect(v.action).toEqual({
      kind: "upgrade",
      payTodayCents: 30000,
      totalCents: 30000,
    });
  });
});

test.describe("Extra hours", () => {
  test("one row, priced by the hour, with the plan's balance in the band", () => {
    const v = view({ kind: "hours" }, PLAYER);
    expect(v.scene).toBe("hours");
    expect(v.band).toMatchObject({
      lead: "Add",
      figure: "extra hours",
      offer: "Player · 4h 12m left this month",
      offerDetail: "Hours reset May 14",
    });
    expect(v.rows).toHaveLength(1);
    expect(v.rows[0]).toMatchObject({
      id: "hours",
      name: "1 extra hour",
      price: "$5",
      then: "$5 an hour",
      adjustable: true,
    });
    expect(v.primary).toBe("Continue to pay $5");
    expect(v.aside).toBe("All sales final, except where required by law.");
  });

  test("a Free account can buy extra hours too, at the AI rate", () => {
    expect(checkoutScene({ kind: "hours" }, FREE)).toBe("hours");
    expect(checkoutScene({ kind: "hours" }, PLAYER)).toBe("hours");
  });

  test("the count is what is charged, inside what one purchase holds", () => {
    const pick = (hours: number) =>
      view(
        { kind: "hours" },
        { ...PLAYER, planLeftSeconds: 0 },
        {
          selection: { choice: "hours", period: "monthly", hours },
        },
      );
    expect(pick(5).rows[0].name).toBe("5 extra hours");
    // A match is about 1.8 hours. A count is printed from one whole match
    // up. Player's hours are AI, $5 each.
    expect([1, 2, 5, 10].map((hours) => pick(hours).rows[0].line)).toEqual([
      "Last 12 months",
      "About 1 match · Last 12 months",
      "About 3 matches · Last 12 months",
      "About 6 matches · Last 12 months",
    ]);
    expect(pick(5).action).toEqual({
      kind: "hours",
      hours: 5,
      amountCents: 2500,
    });
    expect(pick(0).action).toMatchObject({ hours: EXTRA_HOURS_MIN });
    expect(pick(400).action).toMatchObject({ hours: EXTRA_HOURS_MAX });
    expect(pick(Number.NaN).action).toMatchObject({ hours: EXTRA_HOURS_MIN });
  });

  test("the bounds are the server's", () => {
    expect(EXTRA_HOURS_MIN).toBe(MIN_EXTRA_HOURS);
    expect(EXTRA_HOURS_MAX).toBe(MAX_EXTRA_HOURS);
    expect(extraHoursToCover(0)).toBe(1);
    expect(extraHoursToCover(1)).toBe(1);
    expect(extraHoursToCover(3600)).toBe(1);
    expect(extraHoursToCover(3601)).toBe(2);
    expect(extraHoursToCover(1000 * H)).toBe(EXTRA_HOURS_MAX);
  });
});

test.describe("small words", () => {
  test("a balance reads 0h at nothing", () => {
    expect(hoursLeftLabel(0)).toBe("0h");
    expect(hoursLeftLabel(-5)).toBe("0h");
    expect(hoursLeftLabel(23 * M)).toBe("23m");
    expect(hoursLeftLabel(4 * H + 12 * M)).toBe("4h 12m");
  });

  test("'left this month' is one figure: plan hours and extra hours together", () => {
    expect(totalLeftLabel(3 * H + 12 * M, 1 * H)).toBe("4h 12m");
    expect(totalLeftLabel(0, 0)).toBe("0h");
    expect(totalLeftLabel(-5, 30 * M)).toBe("30m");

    // What Settings › Plan's headline says for the same account.
    const page = buildPlanPage({
      plan: "player",
      billing: {
        plan: "player",
        periodStart: "2027-04-14T00:00:00Z",
        period: "monthly",
        status: "active",
        periodEnd: "2027-05-14T00:00:00Z",
        everSubscribed: true,
        accountCreatedAt: "2026-06-01T12:00:00Z",
      },
      allowanceKind: "plan",
      capSeconds: planHoursSeconds("player"),
      planLeftSeconds: PLAYER.planLeftSeconds,
      extraSeconds: PLAYER.extraSeconds,
      nextExtraExpiresAt: null,
      resetsOn: "May 14",
      freeEnds: "Dec 31, 2026",
    }).hours;
    expect(page).toMatchObject({ figure: "4h 12m", unit: "left this month" });

    // Every scene a subscriber holding extra hours can open says the same.
    // A plan change says it without "this month": the hours restart today.
    const yearly: PreviewState = { status: "loading" };
    const change: ScheduledChange = {
      to: { plan: "player", period: "monthly" },
      effectiveOn: "2028-01-14",
    };
    expect(
      [
        view({ kind: "upgrade" }, PLAYER, { preview: preview(3 * H + 12 * M) }),
        view({ kind: "choose" }, PLAYER, { preview: { status: "loading" } }),
        view({ kind: "yearly" }, PLAYER, { preview: yearly }),
      ].map((v) => v.band.offer),
    ).toEqual([
      "You're on Player · 4h 12m left",
      "You're on Player · 4h 12m left",
      "You're on Player, monthly · 4h 12m left",
    ]);
    expect(
      view(
        { kind: "upgrade" },
        { ...PLAYER, planLeftSeconds: 0 },
        { preview: preview(0) },
      ).band.offer,
    ).toBe("You're on Player · 1h extra left");
    const offers = [
      view({ kind: "hours" }, PLAYER),
      view({ kind: "paywall", neededSeconds: 6 * H }, PLAYER),
      view({ kind: "change", change }, { ...PLAYER, period: "yearly" }),
    ].map((v) => v.band.offer);
    expect(offers).toEqual(
      offers.map(() => `Player · ${page.figure} ${page.unit}`),
    );
  });

  test("ordinals", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 30, 31].map(ordinal)).toEqual([
      "1st",
      "2nd",
      "3rd",
      "4th",
      "11th",
      "12th",
      "13th",
      "21st",
      "22nd",
      "23rd",
      "30th",
      "31st",
    ]);
  });

  test("the line a page shows after a purchase", () => {
    expect(
      purchaseNote({
        kind: "hours",
        hours: 2,
        seconds: 7200,
        expiresAt: "2028-01-05T10:00:00Z",
      }),
    ).toEqual({
      lead: "2 extra hours added.",
      rest: "They last until Jan 5, 2028. A receipt is on its way to your email.",
    });
    // One hour is "it": "1 extra hour added. They last…" did not agree.
    expect(
      purchaseNote({
        kind: "hours",
        hours: 1,
        seconds: 3600,
        expiresAt: "2027-11-28T10:00:00Z",
      }),
    ).toEqual({
      lead: "1 extra hour added.",
      rest: "It lasts until Nov 28, 2027. A receipt is on its way to your email.",
    });
    expect(
      purchaseNote({ kind: "plan", plan: "player", period: "monthly" }),
    ).toEqual({
      lead: "Player started.",
      rest: "Your 10 hours are ready. A receipt is on its way to your email.",
    });
    expect(
      purchaseNote({ kind: "upgrade", plan: "player-pro", period: "monthly" }),
    ).toEqual({
      lead: "You're on Player Verified.",
      rest: "Your 10 hours are ready. A receipt is on its way to your email.",
    });
  });
});

test.describe("the upload wizard's file step", () => {
  const base = { enabled: true, plan: "free" as const };

  test("a Free player with no hours is told before picking a video", () => {
    expect(fileStepHoursNote({ ...base, remainingSeconds: 0 })).toEqual({
      kind: "no-hours",
    });
    // With or without a video picked.
    expect(
      fileStepHoursNote({ ...base, remainingSeconds: 0, videoSeconds: 6720 }),
    ).toEqual({ kind: "no-hours" });
  });

  test("a Free player whose first match is unused is told it is free", () => {
    const free = { ...base, remainingSeconds: 0, freeMatchSeconds: 7200 };
    expect(fileStepHoursNote(free)).toEqual({
      kind: "free-match",
      seconds: 7200,
    });
    // A video the free match covers says the same.
    expect(fileStepHoursNote({ ...free, videoSeconds: 6720 })).toEqual({
      kind: "free-match",
      seconds: 7200,
    });
    // One longer than it covers is told to trim, or to choose a plan.
    expect(fileStepHoursNote({ ...free, videoSeconds: 9000 })).toEqual({
      kind: "free-match-too-long",
      seconds: 7200,
    });
    // Used: back to the plain "no video hours".
    expect(fileStepHoursNote({ ...free, freeMatchSeconds: 0 })).toEqual({
      kind: "no-hours",
    });
  });

  test("a Free player holding extra hours is told nothing", () => {
    expect(fileStepHoursNote({ ...base, remainingSeconds: 3600 })).toEqual({
      kind: "none",
    });
  });

  test("a subscriber is told only when the picked video is longer than what is left", () => {
    const player = { enabled: true, plan: "player" as const };
    expect(
      fileStepHoursNote({
        ...player,
        remainingSeconds: 23 * M,
        videoSeconds: 6720,
      }),
    ).toEqual({ kind: "too-long", leftSeconds: 23 * M });
    // Exactly what is left fits.
    expect(
      fileStepHoursNote({
        ...player,
        remainingSeconds: 6720,
        videoSeconds: 6720,
      }),
    ).toEqual({ kind: "none" });
    // No video yet, even at nothing left: the meter already says it.
    expect(fileStepHoursNote({ ...player, remainingSeconds: 0 })).toEqual({
      kind: "none",
    });
    expect(
      fileStepHoursNote({ ...player, remainingSeconds: 0, videoSeconds: null }),
    ).toEqual({ kind: "none" });
  });

  test("never before plans are on sale, on an import, or on an unread balance", () => {
    expect(
      fileStepHoursNote({ enabled: false, plan: "free", remainingSeconds: 0 }),
    ).toEqual({ kind: "none" });
    expect(fileStepHoursNote({ ...base, remainingSeconds: undefined })).toEqual(
      { kind: "none" },
    );
  });

  test("the footer meter's suffix is true of the allowance in force", () => {
    expect(meterSuffix({ allowanceKind: "plan", resetsOn: "Feb 14" })).toBe(
      "resets Feb 14",
    );
    expect(meterSuffix({ allowanceKind: "none", resetsOn: null })).toBe(
      "Free plan",
    );
    // The beta's hours, an admin's own allowance: the wording they had.
    for (const kind of ["beta", "override", "unlimited", "pilot", "season"]) {
      expect(
        meterSuffix({ allowanceKind: kind, resetsOn: "Jan 1" }),
      ).toBeNull();
    }
  });
});

/* ---------- Pay yearly ---------- */

/** Player monthly → yearly on Apr 29: the same 15 of 30 days left. */
function yearlyPreview(
  planLeftSeconds: number,
  over: Partial<Parameters<typeof quoteUpgrade>[0]> = {},
): PreviewState {
  return {
    status: "ready",
    preview: {
      ...quoteUpgrade({
        from: "player",
        to: "player",
        period: "monthly",
        toPeriod: "yearly",
        periodStart: new Date("2027-04-14T00:00:00Z"),
        periodEnd: new Date("2027-05-14T00:00:00Z"),
        now: new Date("2027-04-29T00:00:00Z"),
        usedSeconds: planHoursSeconds("player") - planLeftSeconds,
        ...over,
      }),
      period: "yearly",
      fromPeriod: "monthly",
    },
  };
}

test.describe("Pay yearly", () => {
  const YEARLY: CheckoutMode = { kind: "yearly" };

  test("only a monthly subscriber has a year to switch to", () => {
    expect(checkoutScene(YEARLY, PLAYER)).toBe("pay-yearly");
    // Player Verified is monthly only: no year to switch to.
    expect(checkoutScene(YEARLY, { ...PLAYER, plan: "player-pro" })).toBe(
      "hours",
    );
    expect(checkoutScene(YEARLY, { ...PLAYER, period: "yearly" })).toBe(
      "hours",
    );
    expect(checkoutScene(YEARLY, FREE)).toBe("choose");
    // It is priced by the same preview, asked for the year.
    expect(needsUpgradePreview(YEARLY, PLAYER)).toBe(true);
    expect(upgradeRequestFor(YEARLY, PLAYER)).toEqual({ period: "yearly" });
    // The plan upgrade still sends nothing.
    expect(upgradeRequestFor({ kind: "upgrade" }, PLAYER)).toBeUndefined();
    expect(upgradeRequestFor(PAYWALL, PLAYER)).toBeUndefined();
  });

  test("the year at its full price, the credit in the receipt, the month beneath it", () => {
    const v = view(YEARLY, PLAYER, {
      preview: priced(yearlyPreview(LEFT)),
    });
    expect(v.scene).toBe("pay-yearly");
    expect(v.band).toEqual({
      lead: "Switch to",
      figure: "yearly",
      trail: ".",
      body: "12 months for the price of 10. Starts today with 10 fresh hours, then 10 more each month.",
      offer: "You're on Player, monthly · 4h 12m left",
      offerDetail: "",
    });
    expect(v.periodPills).toBe(false);
    expect(v.rows).toEqual([
      {
        id: "yearly",
        name: "Player, yearly",
        line: "About 5 matches a month · 10 hours",
        price: "$490",
        then: "a year",
        selectable: true,
        selected: true,
      },
      {
        id: "current",
        name: "Player, monthly",
        pill: "Your plan",
        line: "About 5 matches a month · 10 hours",
        price: "$49",
        then: "a month",
        selectable: false,
        selected: false,
      },
    ]);
    expect(v.receipt).toEqual({
      lines: [
        {
          label: "Player, yearly",
          detail: "Apr 29, 2027 to Apr 29, 2028",
          amount: "$490.00",
        },
        {
          label: "Player credit",
          detail: "15 of 30 days left, of your $49 month",
          amount: "−$24.50",
        },
        { label: "Tax", amount: "$0.00" },
      ],
      due: "$465.50",
    });
    expect(v.aside).toBe(
      "Charged to Visa ending 4242. Next bill: $490 on Apr 29, 2028. Your 1h of extra hours stays.",
    );
    expect(v.primary).toBe("Pay $465.50 and switch");
    expect(v.secondary).toBe("Not now");
    // Charged to the card on file, like the upgrade: never a checkout form.
    expect(v.action).toEqual({
      kind: "upgrade",
      payTodayCents: 46550,
      totalCents: 46550,
      period: "yearly",
    });
    expect(v.working).toBe("Switching you to yearly…");
    expect(v.sampleLink).toBe(false);
  });

  test("the hours set the credit when they are the smaller share", () => {
    const v = view(YEARLY, PLAYER_SPENT, {
      preview: priced(yearlyPreview(23 * M)),
    });
    expect(receiptOf(v).lines[1]).toMatchObject({
      detail: "23m of 10h left, of your $49 month",
      amount: "−$1.88",
    });
    expect(receiptOf(v).due).toBe("$488.12");
    expect(v.primary).toBe("Pay $488.12 and switch");
  });

  test("a discounted first month says what was paid", () => {
    const v = view(YEARLY, PLAYER, {
      preview: priced(yearlyPreview(LEFT, { paidForPeriodCents: 3430 })),
    });
    expect(receiptOf(v).lines[1]).toMatchObject({
      detail: "15 of 30 days left, of the $34.30 you paid",
      amount: "−$17.15",
    });
    expect(receiptOf(v).due).toBe("$472.85");
  });

  test("nothing left to credit: the full year, and why", () => {
    const v = view(
      YEARLY,
      { ...PLAYER_SPENT, planLeftSeconds: 0 },
      {
        preview: priced(yearlyPreview(0)),
      },
    );
    expect(v.band.body).toBe(
      "You've used this month's hours, so there's no credit. Starts today with 10 fresh hours, then 10 more each month.",
    );
    expect(receiptOf(v).lines[1]).toMatchObject({
      detail: "0h of 10h left, of your $49 month",
      amount: "$0.00",
    });
    expect(v.primary).toBe("Pay $490 and switch");
    expect(v.action).toMatchObject({ payTodayCents: 49000 });
  });

  // Player Verified is monthly only; the yearly upgrade path is rebuilt with the Stripe stage.
  test.skip("Player Verified switches to its own year", () => {
    const pro: CheckoutAccount = { ...PLAYER, plan: "player-pro" };
    const v = view(YEARLY, pro, {
      preview: priced(
        yearlyPreview(0, {
          from: "player-pro",
          to: "player-pro",
          usedSeconds: 0,
        }),
      ),
    });
    expect(v.rows.map((row) => [row.name, row.price, row.then])).toEqual([
      ["Player Verified, yearly", "$3,300", "a year"],
      ["Player Verified, monthly", "$299", "a month"],
    ]);
    expect(receiptOf(v).lines[1].label).toBe("Player Verified credit");
    expect(receiptOf(v).due).toBe("$3,150.00");
    expect(v.aside).toContain("Next bill: $3,300 on Apr 29, 2028.");
  });

  test("while the price loads there is nothing to pay; when it cannot be priced, why", () => {
    const loading = view(YEARLY, PLAYER, { preview: { status: "loading" } });
    expect(loading.rows[0]).toMatchObject({
      id: "yearly",
      name: "Player, yearly",
      price: "$490",
    });
    expect(loading.receipt).toBe("pending");
    expect(loading.rows[1].id).toBe("current");
    expect(loading.action).toBeNull();
    expect(loading.primary).toBe("Pay and switch");

    const failed = view(YEARLY, PLAYER, {
      preview: {
        status: "failed",
        message: "Paying yearly isn't available yet. Try again later.",
      },
    });
    expect(failed.rows.map((row) => row.id)).toEqual(["current"]);
    expect(failed.receipt).toBeUndefined();
    expect(failed.problem).toBe(
      "Paying yearly isn't available yet. Try again later.",
    );
    expect(failed.action).toBeNull();
  });

  test("what the page says once it is done", () => {
    expect(
      purchaseNote({ kind: "yearly", plan: "player", period: "yearly" }),
    ).toEqual({
      lead: "Player is now paid yearly.",
      rest: "Your 10 hours are ready. A receipt is on its way to your email.",
    });
  });
});

/* ---------- MOCK ONLY: a change at renewal ---------- */

test.describe("MOCK: a change at renewal", () => {
  const PRO: CheckoutAccount = {
    plan: "player-pro",
    period: "monthly",
    planLeftSeconds: 7 * H + 40 * M,
    extraSeconds: 0,
    resetsOn: "Feb 14",
    firstMonthEligible: false,
  };
  const DOWN: ScheduledChange = {
    to: { plan: "player", period: "monthly" },
    effectiveOn: "2027-02-14",
  };
  const YEAR: CheckoutAccount = {
    ...PLAYER,
    period: "yearly",
    resetsOn: "Feb 14",
  };
  const MONTHLY: ScheduledChange = {
    to: { plan: "player", period: "monthly" },
    effectiveOn: "2028-01-14",
  };

  test("move down to Player: nothing today, Player Verified until the renewal", () => {
    const mode: CheckoutMode = { kind: "change", change: DOWN };
    const v = view(mode, PRO);
    expect(v.scene).toBe("change");
    expect(v.band).toMatchObject({
      lead: "Move down to",
      figure: "Player",
      trail: ".",
    });
    expect(v.rows).toEqual([
      {
        id: "change",
        name: "Player",
        line: "$49 a month from Feb 14 · 10 hours a month",
        price: "$0",
        then: "today",
        selectable: true,
        selected: true,
      },
      {
        id: "current",
        name: "Player Verified",
        pill: "Your plan",
        line: "About 5 verified matches a month · 10 hours",
        price: "$299",
        then: "a month",
        selectable: false,
        selected: false,
      },
    ]);
    expect(v.aside).toBe(
      "You keep Player Verified and its 10 hours until Feb 14. Nothing is charged today.",
    );
    expect([v.secondary, v.primary]).toEqual([
      "Not now",
      "Move to Player on Feb 14",
    ]);
    // Data only: the dialog closes on it and calls nothing.
    expect(v.action).toEqual({ kind: "schedule", change: DOWN });
    // Nothing is priced, so nothing is fetched.
    expect(needsUpgradePreview(mode, PRO)).toBe(false);
    expect(upgradeRequestFor(mode, PRO)).toBeUndefined();
  });

  test("yearly → monthly: at the year's renewal, with its year", () => {
    const v = view({ kind: "change", change: MONTHLY }, YEAR);
    expect(v.band).toMatchObject({
      lead: "Pay",
      figure: "monthly",
      trail: ".",
    });
    expect(v.rows.map((row) => [row.name, row.line, row.price])).toEqual([
      ["Player, monthly", "$49 a month from Jan 14, 2028", "$0"],
      ["Player, yearly", "About 5 matches a month · 10 hours", "$490"],
    ]);
    expect(v.rows[1].pill).toBe("Your plan");
    expect(v.aside).toBe(
      "Your year is paid through Jan 14, 2028. Nothing is charged today.",
    );
    expect(v.primary).toBe("Switch on Jan 14, 2028");
  });

  test("no real mode reaches it: every other way in is one of the six scenes", () => {
    const modes: CheckoutMode[] = [
      { kind: "choose" },
      { kind: "hours" },
      PAYWALL,
      { kind: "upgrade" },
      { kind: "yearly" },
    ];
    for (const mode of modes) {
      for (const account of [FREE, PLAYER, PRO, YEAR]) {
        expect(checkoutScene(mode, account)).not.toBe("change");
        expect(view(mode, account).action?.kind).not.toBe("schedule");
      }
    }
    // A Free account has no plan to change.
    expect(checkoutScene({ kind: "change", change: DOWN }, FREE)).toBe(
      "choose",
    );
  });
});

test.describe("an answer from confirm that recorded nothing", () => {
  test("only a payment still settling, a 503 or no answer is asked again", () => {
    expect(afterConfirmRefusal(null)).toBe("retry");
    expect(afterConfirmRefusal({ status: 409, code: "not_paid" })).toBe(
      "retry",
    );
    expect(
      afterConfirmRefusal({ status: 503, code: "checkout_unavailable" }),
    ).toBe("retry");
  });

  test("a second plan is never on its way: its own sentence, at once", () => {
    expect(
      afterConfirmRefusal({ status: 409, code: "already_subscribed" }),
    ).toBe("refused");
  });

  test("anything else may have moved money: on its way, never Pay again", () => {
    for (const answer of [
      { status: 409 },
      { status: 404, code: "not_found" },
      { status: 500 },
      { status: 502, code: "checkout_unavailable" },
      // A 200 with a body nobody understands.
      { status: 200 },
    ]) {
      expect(afterConfirmRefusal(answer)).toBe("pending");
    }
  });
});

test.describe("what Stripe's own confirm came to", () => {
  test("an answer is taken at its word", () => {
    expect(afterStripeConfirm({ result: { type: "success" } })).toEqual({
      kind: "paid",
    });
    expect(
      afterStripeConfirm({
        result: {
          type: "error",
          error: { message: "Your card was declined." },
        },
      }),
    ).toEqual({ kind: "refused", message: "Your card was declined." });
    expect(afterStripeConfirm({ result: { type: "error" } })).toEqual({
      kind: "refused",
      message: "The payment couldn't be made. Try again in a moment.",
    });
  });

  test("a throw may have charged: the confirm poll decides, never a failure", () => {
    for (const thrown of [new Error("socket hang up"), undefined, "lost"]) {
      expect(afterStripeConfirm({ thrown })).toEqual({ kind: "unsure" });
    }
    // Stripe.js refuses a wrong call before it sends anything.
    expect(
      afterStripeConfirm({
        thrown: Object.assign(new Error("bad call"), {
          name: "IntegrationError",
        }),
      }).kind,
    ).toBe("refused");
  });

  test("the poll ends without an answer: only a known payment is called one", () => {
    expect(pendingSentence(false)).toContain("Your payment went through.");
    expect(pendingSentence(true)).not.toContain("Your payment went through");
    expect(pendingSentence(true)).toContain("If it went through");
  });
});

// ---------------------------------------------------------------------------
// Board 2b: a code typed at checkout (T4 of docs/plans/affiliate-program.md)
// ---------------------------------------------------------------------------

test.describe("Have a code? (board 2b)", () => {
  /** No discount without a code. */
  const NEW: CheckoutAccount = {
    ...FREE,
    firstMonthEligible: false,
    code: { kind: "entry" },
  };
  const CHOOSE: CheckoutMode = { kind: "choose" };
  const RIVERA: Parameters<typeof afterCodeAnswer>[1] = {
    ok: true,
    affiliateType: "coach",
    ownerName: "Coach Rivera",
    firstMonthGranted: true,
  };
  const typed = (value: string): CodeEntry =>
    editCode({ kind: "open", value: "", checking: false, error: null }, value);
  const applied = (answer = RIVERA, value = "coachrivera"): CodeEntry =>
    afterCodeAnswer({ ...typed(value), checking: true } as CodeEntry, answer);
  const rows = (v: ReturnType<typeof view>) =>
    v.rows.map((r) => [r.id, r.was ?? null, r.price, r.then]);
  const LIST = [
    ["player", null, "$49", "a month"],
    ["player-pro", null, "$299", "a month"],
  ];

  test("shown only to an account with no code that never paid", () => {
    // Neither: the link.
    expect(view(CHOOSE, NEW).code).toEqual({
      kind: "link",
      label: "Have a code?",
    });
    // Has paid (the loader gives nothing): no entry at all.
    expect(view(CHOOSE, { ...NEW, code: null }).code).toBeNull();
    expect(view(CHOOSE, { ...NEW, code: undefined }).code).toBeNull();
    // Has a code: its strip, never the link, and not removable.
    const saved = view(CHOOSE, {
      ...NEW,
      code: {
        kind: "saved",
        code: "CoachRivera",
        ownerName: "Coach Rivera",
        affiliateType: "coach",
      },
    });
    expect(saved.code).toEqual({
      kind: "strip",
      name: "COACHRIVERA",
      detail: "10% off your plan for 12 months",
      removable: false,
    });
    expect(saved.band.offerDetail).toBe(
      "$44.10 a month for 12 months, then $49",
    );
    expect(saved.action).toMatchObject({ amountCents: 4410 });
    // A saved code is on file: nothing is sent with checkout.
    expect(saved.action).not.toHaveProperty("code");
  });

  test("1 · Closed: the link, list price", () => {
    const v = view(CHOOSE, NEW, { codeEntry: CODE_CLOSED });
    expect(v.code).toEqual({ kind: "link", label: "Have a code?" });
    expect(rows(v)).toEqual(LIST);
    expect(v.primary).toBe("Continue to pay $49");
  });

  test("2 · Open: an empty field, Apply grey; blurring it closes it", () => {
    const open = typed("");
    const v = view(CHOOSE, NEW, { codeEntry: open });
    expect(v.code).toEqual({
      kind: "field",
      label: "Code",
      placeholder: "From a coach or a friend",
      value: "",
      apply: "Apply",
      applyDisabled: true,
      error: null,
    });
    expect(blurCode(open)).toEqual(CODE_CLOSED);
    expect(blurCode(typed("X"))).toEqual(typed("X"));
  });

  test("3 · Typed: upper-case as typed, Apply on", () => {
    const v = view(CHOOSE, NEW, { codeEntry: typed("coachrivera") });
    expect(v.code).toMatchObject({
      kind: "field",
      value: "COACHRIVERA",
      apply: "Apply",
      applyDisabled: false,
    });
    expect(v.primary).toBe("Continue to pay $49");
  });

  test("4 · Checking: Continue waits, the price stays", () => {
    const v = view(CHOOSE, NEW, {
      codeEntry: {
        kind: "open",
        value: "coachrivera",
        checking: true,
        error: null,
      },
    });
    expect(v.code).toMatchObject({ apply: "Checking", applyDisabled: true });
    expect(v.action).toBeNull();
    expect(rows(v)).toEqual(LIST);
  });

  test("5 · A code applied: 10% off for 12 months, from the server's word", () => {
    const v = view(CHOOSE, NEW, { codeEntry: applied() });
    expect(v.code).toEqual({
      kind: "strip",
      name: "Coach Rivera's code",
      detail: "10% off your plan for 12 months",
      removable: true,
    });
    expect(rows(v)).toEqual([
      ["player", "$49", "$44.10", "a month for 12 months"],
      ["player-pro", "$299", "$269.10", "a month for 12 months"],
    ]);
    expect(v.band).toMatchObject({
      offer: "10% off for 12 months",
      offerDetail: "$44.10 a month for 12 months, then $49",
    });
    expect(v.primary).toBe("Continue to pay $44.10");
    expect(v.action).toEqual({
      kind: "plan",
      plan: "player",
      period: "monthly",
      amountCents: 4410,
      code: "coachrivera",
      codeLabel: "Coach Rivera's code",
    });
    // The server said no discount (say, paid elsewhere since): nothing changes.
    const refused = view(CHOOSE, NEW, {
      codeEntry: applied({ ...RIVERA, firstMonthGranted: false }),
    });
    expect(rows(refused)).toEqual(LIST);
    // Remove goes back to 1.
    expect(view(CHOOSE, NEW, { codeEntry: CODE_CLOSED }).code).toMatchObject({
      kind: "link",
    });
  });

  test("6 · A code applied, Yearly picked: 10% off the first year", () => {
    const v = buildCheckoutView({
      mode: CHOOSE,
      account: NEW,
      selection: { choice: "player", period: "yearly", hours: 1 },
      codeEntry: applied(),
    });
    expect(v.code).toMatchObject({
      name: "Coach Rivera's code",
      detail: "10% off your first year",
      removable: true,
    });
    expect(v.rows[0]).toMatchObject({
      was: "$490",
      price: "$441",
      then: "first year",
    });
    expect(v.primary).toBe("Continue to pay $441");
    expect(v.action).toMatchObject({
      code: "coachrivera",
      amountCents: 44100,
    });
  });

  test("6b · A code applied, Yearly picked: the pay step's discount row names the code's owner, as monthly does", () => {
    const v = buildCheckoutView({
      mode: CHOOSE,
      account: NEW,
      selection: { choice: "player", period: "yearly", hours: 1 },
      codeEntry: applied(),
    });
    expect(v.action).toMatchObject({ codeLabel: "Coach Rivera's code" });
    const summary = buildPaymentSummary({
      action: v.action as Extract<typeof v.action, { kind: "plan" }>,
      firstMonth: true,
      totals: null,
    });
    expect(summary.lines[1]).toEqual({
      label: "10% off for 12 months",
      detail: "Coach Rivera's code",
      amount: "−$49.00",
    });
  });

  test("7 · A player's invite code applied: the same 10% for 12 months", () => {
    const v = view(CHOOSE, NEW, {
      codeEntry: applied(
        {
          ok: true,
          affiliateType: "player",
          ownerName: "Jordan L.",
          firstMonthGranted: true,
        },
        "jordan-k4r2",
      ),
    });
    expect(v.code).toEqual({
      kind: "strip",
      name: "Jordan L.'s invite",
      detail: "10% off your plan for 12 months",
      removable: true,
    });
    expect(rows(v)).toEqual([
      ["player", "$49", "$44.10", "a month for 12 months"],
      ["player-pro", "$299", "$269.10", "a month for 12 months"],
    ]);
    expect(v.primary).toBe("Continue to pay $44.10");
    expect(v.action).toMatchObject({
      code: "jordan-k4r2",
      amountCents: 4410,
      codeLabel: "Jordan L.'s invite",
    });
  });

  test("8 · Code we don't know: its message, list price, and editing clears the red", () => {
    const message =
      "We don't know that code. Check the spelling, or leave it blank.";
    const refused = afterCodeAnswer(
      { ...typed("COACHRIVRA"), checking: true } as CodeEntry,
      { ok: false, message },
    );
    const v = view(CHOOSE, NEW, { codeEntry: refused });
    expect(v.code).toMatchObject({
      kind: "field",
      value: "COACHRIVRA",
      apply: "Apply",
      error: message,
    });
    expect(rows(v)).toEqual(LIST);
    // Paying at list price is never blocked.
    expect(v.action).toMatchObject({ amountCents: 4900 });
    expect(v.action).not.toHaveProperty("code");
    expect(
      view(CHOOSE, NEW, { codeEntry: editCode(refused, "COACHRIVER") }).code,
    ).toMatchObject({ error: null });
    // Ended and rate-limited read their own words, price unchanged.
    for (const words of [
      "That code has ended.",
      "Too many tries. Try again later.",
    ]) {
      const other = view(CHOOSE, NEW, {
        codeEntry: afterCodeAnswer(
          { ...typed("X1"), checking: true } as CodeEntry,
          { ok: false, message: words },
        ),
      });
      expect(other.code).toMatchObject({ error: words });
      expect(rows(other)).toEqual(LIST);
    }
  });

  test("9 · Their own code: its message, list price", () => {
    const message =
      "That's your own code. Share it from Settings › Plan instead.";
    const v = view(CHOOSE, NEW, {
      codeEntry: afterCodeAnswer(
        { ...typed("AVA-L7Q3"), checking: true } as CodeEntry,
        { ok: false, message },
      ),
    });
    expect(v.code).toMatchObject({ value: "AVA-L7Q3", error: message });
    expect(rows(v)).toEqual(LIST);
  });

  test("10 · Pay step, after Continue: today's discount row, with the code's owner", () => {
    const v = view(CHOOSE, NEW, { codeEntry: applied() });
    const action = v.action as Extract<typeof v.action, { kind: "plan" }>;
    // The checkout answer's own `firstMonthDiscount` decides the figures.
    const summary = buildPaymentSummary({
      action,
      firstMonth: true,
      totals: null,
    });
    expect(summary.amount).toBe("$44.10");
    expect(summary.after).toBe("A month for 12 months, then $49 a month");
    expect(summary.lines).toEqual([
      {
        label: "Player",
        detail: "10 hours of match video a month",
        amount: "$49.00",
      },
      {
        label: "10% off for 12 months",
        detail: "Coach Rivera's code",
        amount: "−$4.90",
      },
    ]);
    expect(summary.due).toBe("$44.10");
    expect(summary.back).toBe("Change plan");
    // Checkout said no discount after all: its word, not the dialog's.
    const declined = buildPaymentSummary({
      action,
      firstMonth: false,
      totals: null,
    });
    expect(declined.due).toBe("$49.00");
    expect(declined.lines).toHaveLength(1);
  });

  test("an account already shown a discount, with a code, still gets exactly one 10%", () => {
    const v = view(
      CHOOSE,
      { ...NEW, firstMonthEligible: true },
      {
        codeEntry: applied(),
      },
    );
    expect(v.rows[0]).toMatchObject({ was: "$49", price: "$44.10" });
  });
});

test.describe("the Billing pill names what is charged", () => {
  const base = {
    choice: "player" as const,
    period: "yearly" as const,
    hours: 2,
  };

  test("picking Player Verified under Yearly moves the pill to Monthly", () => {
    expect(chooseRow(base, "player-pro")).toEqual({
      choice: "player-pro",
      period: "monthly",
      hours: 2,
    });
    // Player keeps its year.
    expect(chooseRow(base, "player")).toEqual(base);
  });

  test("Yearly while Player Verified is chosen picks Player", () => {
    expect(
      choosePeriod(
        { ...base, choice: "player-pro", period: "monthly" },
        "yearly",
      ),
    ).toEqual({ choice: "player", period: "yearly", hours: 2 });
    expect(
      choosePeriod(
        { ...base, choice: "player-pro", period: "monthly" },
        "monthly",
      ),
    ).toEqual({ choice: "player-pro", period: "monthly", hours: 2 });
  });

  test("a ?plan=player-pro&period=yearly link opens on Monthly", () => {
    const selection = initialSelection(
      { kind: "choose", plan: "player-pro", period: "yearly" },
      FREE,
    );
    expect(selection.choice).toBe("player-pro");
    expect(selection.period).toBe("monthly");
  });
});
