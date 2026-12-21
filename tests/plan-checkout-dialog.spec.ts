import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type {
  CheckoutAccount,
  CheckoutMode,
  PreviewState,
} from "@/lib/billing/checkout-view";
import { readFileSync } from "node:fs";
import { planHoursSeconds } from "@/lib/billing/plans";
import {
  PORTAL_TAB_BLOCKED,
  openBillingPortalTab,
} from "@/lib/billing/portal-client";
import { quoteUpgrade } from "@/lib/billing/upgrade";
import { createLoader } from "./fixtures/vm-modules";
import { TEXT_LINK_CLASS } from "@/lib/ui/text-action";

/**
 * `PlanCheckoutDialog` drawn offline, once per entry point. Radix portals
 * draw nothing in a static render, so its parts are swapped for plain
 * elements; the band, the rows, the aside and the footer are the real ones.
 * What the rows SAY is `plan-checkout-view.spec.ts`'s; this holds the
 * dialog to drawing them — the struck price, the pill, the one primary.
 */

const el = React.createElement;
const part =
  (tag: string, name: string) =>
  ({
    children,
    className,
    hidden,
    "aria-label": label,
  }: {
    children?: React.ReactNode;
    className?: string;
    hidden?: boolean;
    "aria-label"?: string;
  }) =>
    el(
      tag,
      { "data-part": name, className, hidden, "aria-label": label },
      children,
    );
const pass = ({ children }: { children?: React.ReactNode }) =>
  el(React.Fragment, null, children);

const stubs = {
  "@radix-ui/react-dialog": {
    Root: pass,
    Portal: pass,
    Overlay: () => null,
    Content: part("div", "content"),
    Title: part("h2", "title"),
    Description: part("p", "description"),
    Close: part("button", "close"),
  },
  "next/image": {
    __esModule: true,
    default: () => el("i", { "data-logo": "" }),
  },
  // Stripe's frame is fetched only once Pay is pressed.
  "next/dynamic": {
    __esModule: true,
    default: () => () => el("div", { "data-stripe": "" }),
  },
  "@/components/ui/live-dots": { LiveDots: () => null },
};

const { PlanCheckoutDialog, CheckoutProblemLine } = createLoader({
  stubs,
}).load("src/components/dashboard/billing/plan-checkout-dialog.tsx") as {
  CheckoutProblemLine: React.ComponentType<{
    message: string;
    portalUrl?: string | null;
  }>;
  PlanCheckoutDialog: React.ComponentType<{
    open: boolean;
    onOpenChange: (open: boolean) => void;
    mode: CheckoutMode;
    account: CheckoutAccount;
    onDone: () => void;
    onShortenTrim?: () => void;
    sendsAfterPay?: boolean;
    paymentPending?: boolean;
    preview?: PreviewState;
    refusal?: string;
  }>;
};

const noop = () => {};
const H = 3600;
const M = 60;

/** A Free account with no code: every price is the list price. */
const FREE: CheckoutAccount = {
  plan: "free",
  period: null,
  planLeftSeconds: 0,
  extraSeconds: 0,
  resetsOn: null,
  firstMonthEligible: false,
};
/** The same account with a saved code: 10% off for 12 months. */
const FREE_CODED: CheckoutAccount = {
  ...FREE,
  firstMonthEligible: true,
  code: {
    kind: "saved",
    code: "COACHRIVERA",
    ownerName: "Coach Rivera",
    affiliateType: "coach",
  },
};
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

function preview(planLeftSeconds: number): PreviewState {
  const quote = quoteUpgrade({
    from: "player",
    to: "player-pro",
    period: "monthly",
    periodStart: new Date("2027-04-14T00:00:00Z"),
    periodEnd: new Date("2027-05-14T00:00:00Z"),
    now: new Date("2027-04-29T00:00:00Z"),
    usedSeconds: planHoursSeconds("player") - planLeftSeconds,
  });
  return {
    status: "ready",
    preview: {
      ...quote,
      period: "monthly",
      taxCents: 0,
      totalCents: quote.payTodayCents,
    },
  };
}

function draw(
  mode: CheckoutMode,
  account: CheckoutAccount,
  extra: {
    preview?: PreviewState;
    refusal?: string;
    wizard?: boolean;
    paymentPending?: boolean;
  } = {},
): string {
  return renderToStaticMarkup(
    el(PlanCheckoutDialog, {
      open: true,
      onOpenChange: noop,
      mode,
      account,
      onDone: noop,
      preview: extra.preview,
      refusal: extra.refusal,
      sendsAfterPay: extra.wizard,
      onShortenTrim: extra.wizard ? noop : undefined,
      paymentPending: extra.paymentPending,
    }),
  )
    .replace(/<!-- -->/g, "")
    .replace(/&#x27;/g, "'");
}

/** The text of every element matching a tag, in order. */
function texts(html: string, pattern: RegExp): string[] {
  return [...html.matchAll(pattern)].map((match) =>
    match[1].replace(/<[^>]+>/g, "").trim(),
  );
}
const radios = (html: string) =>
  texts(html, /<button[^>]*role="radio"[^>]*>(.*?)<\/button>/g);
const primary = (html: string) =>
  texts(
    html,
    /<button(?![^>]*role="radio")[^>]*type="button"[^>]*>(.*?)<\/button>/g,
  );
const NEEDED: CheckoutMode = { kind: "paywall", neededSeconds: 1 * H + 52 * M };

test("Choose a plan: the band, the pills, both plans at the list price", () => {
  const html = draw({ kind: "choose" }, FREE);
  expect(texts(html, /<h2[^>]*>(.*?)<\/h2>/g)).toEqual(["Start Player."]);
  // The figure carries full white and never wraps; the words step back.
  expect(html).toContain(
    '<span class="whitespace-nowrap text-white tabular-nums">Player</span>',
  );
  // The beta offer is gone, and nothing is discounted without a code.
  expect(html).not.toContain("Beta offer");
  expect(html).not.toContain("% off");
  expect(html).toContain("$49 a month");
  expect(radios(html)).toEqual([
    "Monthly",
    "Yearly · 2 months free",
    "PlayerAbout 5 matches a month · 10 hours$49a month",
    "Player VerifiedAbout 5 verified matches a month · 10 hours$299a month",
  ]);
  expect(texts(html, /<s [^>]*>(.*?)<\/s>/g)).toEqual([]);
  expect(html).toContain("Not now");
  expect(primary(html)).toEqual(["Continue to pay $49"]);
  expect(html).toContain("See a sample report");
});

test("Choose a plan, with a code: the full price struck through, 10% off for 12 months", () => {
  const html = draw({ kind: "choose" }, FREE_CODED);
  expect(html).toContain("10% off for 12 months");
  expect(html).toContain("$44.10 a month for 12 months, then $49");
  expect(radios(html)).toEqual([
    "Monthly",
    "Yearly · 2 months free",
    "PlayerAbout 5 matches a month · 10 hours$49$44.10a month for 12 months",
    "Player VerifiedAbout 5 verified matches a month · 10 hours$299$269.10a month for 12 months",
  ]);
  expect(texts(html, /<s [^>]*>(.*?)<\/s>/g)).toEqual(["$49", "$299"]);
  expect(primary(html)).toEqual(["Continue to pay $44.10"]);
});

test("Upload paywall, Free: the two plans, then AI hours or one verified match for just this video", () => {
  const html = draw(NEEDED, FREE, { wizard: true });
  expect(texts(html, /<h2[^>]*>(.*?)<\/h2>/g)).toEqual([
    "This match needs 1h 52m.",
  ]);
  expect(radios(html)).toEqual([
    "PlayerAbout 5 matches a month · 10 hours$49a month",
    "Player VerifiedAbout 5 verified matches a month · 10 hours$299a month",
    "2 hours of AI analysisCovers this match · You check the flagged points · No plan$10once",
    "One verified match1h 52m of video · Checked by a person · No plan$65.33once",
  ]);
  expect(html.indexOf("Or pay for just this match")).toBeGreaterThan(
    html.indexOf("Player Verified"),
  );
  expect(html.indexOf("Or pay for just this match")).toBeLessThan(
    html.indexOf("of AI analysis"),
  );
  expect(html.indexOf("of AI analysis")).toBeLessThan(
    html.indexOf("One verified match"),
  );
  // No billing pills here: the paywall sells the month.
  expect(html).not.toContain("Yearly · 2 months free");
  expect(primary(html)).toEqual([
    "Shorten the trim instead",
    "Pay $49 and send",
  ]);
});

test("Upload paywall, Free with a code: the plans discounted, the match at its full price", () => {
  const html = draw(NEEDED, FREE_CODED, { wizard: true });
  expect(radios(html)).toEqual([
    "PlayerAbout 5 matches a month · 10 hours$49$44.10a month for 12 months",
    "Player VerifiedAbout 5 verified matches a month · 10 hours$299$269.10a month for 12 months",
    "2 hours of AI analysisCovers this match · You check the flagged points · No plan$10once",
    "One verified match1h 52m of video · Checked by a person · No plan$65.33once",
  ]);
  expect(texts(html, /<s [^>]*>(.*?)<\/s>/g)).toEqual(["$49", "$299"]);
  expect(primary(html)).toEqual([
    "Shorten the trim instead",
    "Pay $44.10 and send",
  ]);
});

test("Upload paywall, a subscriber: extra hours, the upgrade, and the draft aside", () => {
  const html = draw(NEEDED, PLAYER_SPENT, {
    wizard: true,
    preview: preview(23 * M),
  });
  expect(html).toContain("Player · 23m left this month");
  expect(html).toContain("Hours reset May 14");
  expect(radios(html)).toEqual([
    "2 extra hoursCovers it, 31m to spare · Last 12 months$10$5 an hour",
    "Move up to Player Verified10 fresh hours today · $1.88 credit for your 23m$297.12then $299 a month",
  ]);
  expect(html).toContain(
    "Or keep it as a draft and send it when your hours reset on May 14.",
  );
  expect(primary(html)).toEqual([
    "Shorten the trim instead",
    "Pay $10 and send",
  ]);
  // No first-month offer is made to someone already subscribed.
  expect(html).not.toContain("Beta offer");
  expect(html).not.toContain("off your first month");
});

test("Upgrade: Player Verified chosen, the current plan beneath it and not selectable", () => {
  // 6h24m of the 10 hours left (64%) is more than the 15 of 30 days left, so
  // the days set the credit, as they did at 3h12m of 5h on the old Player.
  const left = 6 * H + 24 * M;
  const html = draw(
    { kind: "upgrade" },
    { ...PLAYER, planLeftSeconds: left },
    { preview: preview(left) },
  );
  expect(texts(html, /<h2[^>]*>(.*?)<\/h2>/g)).toEqual([
    "Upgrade to Player Verified.",
  ]);
  // One radio: the plan being bought. The plan held is a row, not a choice.
  expect(radios(html)).toEqual([
    "Player VerifiedAbout 5 verified matches a month · 10 hours$299a month",
  ]);
  expect(html).toContain('aria-checked="true"');
  expect(html).toMatch(/Player<span[^>]*>Your plan<\/span>/);
  // The receipt: the full price, the credit, the tax, what is due.
  expect(html).toMatch(
    /Player Verified<\/span><span[^>]*>\$299\.00.*Player credit.*15 of 30 days left, of your \$49 month.*−\$24\.50.*Tax.*Due today<\/span><span>\$274\.50/,
  );
  expect(html).toContain("Next bill: $299 on May 29, then monthly.");
  expect(html).not.toContain("Yearly");
  expect(primary(html)).toEqual(["Pay $274.50 and upgrade"]);
});

test("Upgrade: bars while the price loads, and the refusal sentence when it cannot be priced", () => {
  const loading = draw({ kind: "upgrade" }, PLAYER, {
    preview: { status: "loading" },
  });
  expect(loading).toContain('role="status"');
  expect(loading).toContain("animate-pulse");
  expect(loading).not.toContain("Due today");
  expect(loading).toMatch(/<button[^>]*disabled=""[^>]*>Pay and upgrade</);

  const refused = draw({ kind: "upgrade" }, PLAYER, {
    preview: {
      status: "failed",
      message: "Update your card before upgrading.",
    },
  });
  expect(refused).toMatch(
    /<p role="alert"[^>]*>Update your card before upgrading\.<\/p>/,
  );
  expect(refused).toMatch(/<button[^>]*disabled=""[^>]*>Pay and upgrade</);
});

test("Upgrade: a refused charge keeps the quote, the amount and the button, and adds the sentence", () => {
  const left = 6 * H + 24 * M;
  const html = draw(
    { kind: "upgrade" },
    { ...PLAYER, planLeftSeconds: left },
    {
      preview: preview(left),
      refusal: "Update your card before upgrading.",
    },
  );
  expect(radios(html).join(" ")).toContain("Player Verified");
  expect(primary(html)).toEqual(["Pay $274.50 and upgrade"]);
  expect(html).toContain("$274.50");
  expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Pay \$274\.50/);
  expect(html).toMatch(
    /<p role="alert"[^>]*>Update your card before upgrading\.<\/p>/,
  );
});

test("Extra hours: quick picks and one row, never a plan", () => {
  const html = draw({ kind: "hours" }, PLAYER);
  expect(texts(html, /<h2[^>]*>(.*?)<\/h2>/g)).toEqual(["Add extra hours."]);
  expect(radios(html)).toEqual(["1h", "2h", "5h", "10h"]);
  expect(html).toContain("1 extra hour");
  expect(primary(html)).toEqual(["Continue to pay $5"]);
});

test("a payment that has not shown up offers no way to pay again", () => {
  const html = draw({ kind: "choose" }, FREE, { paymentPending: true });
  expect(html).toContain("Your payment went through.");
  expect(radios(html)).toEqual([]);
  expect(html).not.toContain("Continue to pay");
});

test("Pay yearly: the year chosen with its credit, the month beside it with the grey pill, no checkout form", () => {
  // 6h24m of 10 hours left: the 15 of 30 days left set the credit.
  const left = 6 * H + 24 * M;
  const html = draw(
    { kind: "yearly" },
    { ...PLAYER, planLeftSeconds: left },
    {
      preview: {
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
            usedSeconds: planHoursSeconds("player") - left,
          }),
          period: "yearly",
          fromPeriod: "monthly",
          taxCents: 0,
          totalCents: 46550,
        },
      },
    },
  );
  expect(texts(html, /<h2[^>]*>(.*?)<\/h2>/g)).toEqual(["Switch to yearly."]);
  // One selectable row; the current plan is not a choice.
  expect(radios(html)).toEqual([
    "Player, yearlyAbout 5 matches a month · 10 hours$490a year",
  ]);
  expect(html).toContain("Player, monthly");
  expect(html).toContain("Your plan");
  expect(html).toContain("Next bill: $490 on Apr 29, 2028.");
  expect(html).toContain("−$24.50");
  expect(primary(html)).toEqual(["Pay $465.50 and switch"]);
  expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Pay \$465\.50/);
  // The card on file is charged: Stripe's frame is never drawn.
  expect(html).not.toContain("data-stripe");
  // No monthly / yearly pills: there is one thing to do here.
  expect(html).not.toContain("Yearly · 2 months free");
});

test("Pay yearly: bars while the price loads, and nothing to press", () => {
  const html = draw({ kind: "yearly" }, PLAYER, {
    preview: { status: "loading" },
  });
  expect(html).toContain('role="status"');
  expect(html).not.toContain("Due today");
  expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Pay and switch</);
});

test("Upload paywall, a failed payment: extra hours only, and Update card in the aside", () => {
  const html = draw(
    NEEDED,
    { ...PLAYER_SPENT, planLeftSeconds: 0, resetsOn: null, pastDue: true },
    { wizard: true },
  );
  expect(radios(html)).toHaveLength(1);
  expect(radios(html)[0]).toContain("2 extra hours");
  expect(html).not.toContain("Move up to");
  expect(html).toContain(
    "Your last payment failed. Update your card to get this month's hours.",
  );
  expect(html).toMatch(
    /<button[^>]*type="button"[^>]*>Update card<svg[^>]*>.*?<\/svg><\/button>/,
  );
  expect(html).toContain("Payment failed");
  expect(html).toContain("Pay $10 and send");
});

test("MOCK, move down to Player: the smaller plan chosen, the current one with the pill, a live button", () => {
  const html = draw(
    {
      kind: "change",
      change: {
        to: { plan: "player", period: "monthly" },
        effectiveOn: "2027-02-14",
      },
    },
    {
      plan: "player-pro",
      period: "monthly",
      planLeftSeconds: 7 * H + 40 * M,
      extraSeconds: 0,
      resetsOn: "Feb 14",
      firstMonthEligible: false,
    },
  );
  expect(texts(html, /<h2[^>]*>(.*?)<\/h2>/g)).toEqual([
    "Move down to Player.",
  ]);
  expect(radios(html)).toEqual([
    "Player$49 a month from Feb 14 · 10 hours a month$0today",
  ]);
  expect(html).toContain("Player Verified");
  expect(html).toContain("Your plan");
  expect(html).toContain(
    "You keep Player Verified and its 10 hours until Feb 14. Nothing is charged today.",
  );
  expect(html).toContain("Not now");
  expect(html).toContain("Move to Player on Feb 14");
  expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Move to Player/);
  expect(html).not.toContain("data-stripe");
});

test("MOCK, yearly → monthly: Pay monthly, switching at the year's renewal", () => {
  const html = draw(
    {
      kind: "change",
      change: {
        to: { plan: "player", period: "monthly" },
        effectiveOn: "2028-01-14",
      },
    },
    { ...PLAYER, period: "yearly", resetsOn: "Feb 14" },
  );
  expect(texts(html, /<h2[^>]*>(.*?)<\/h2>/g)).toEqual(["Pay monthly."]);
  expect(radios(html)).toEqual([
    "Player, monthly$49 a month from Jan 14, 2028$0today",
  ]);
  expect(html).toContain(
    "Your year is paid through Jan 14, 2028. Nothing is charged today.",
  );
  expect(html).toContain("Switch on Jan 14, 2028");
});

test.describe("Update card when the browser will not open a tab", () => {
  const URL = "https://billing.stripe.com/p/session/test_123";
  const granted = async () => ({ ok: true as const, url: URL });

  function fakeTab() {
    const tab = {
      opener: {} as unknown,
      closed: false,
      replaced: [] as string[],
      openerWhenPointed: undefined as unknown,
      close() {
        tab.closed = true;
      },
      location: {
        replace(url: string) {
          tab.openerWhenPointed = tab.opener;
          tab.replaced.push(url);
        },
      },
    };
    return tab;
  }

  test("a blocked pop-up hands back the address instead of trying a second one", async () => {
    let opens = 0;
    const answer = await openBillingPortalTab(() => {
      opens++;
      return null;
    }, granted);
    expect(answer).toEqual({ kind: "blocked", url: URL });
    expect(opens).toBe(1);
  });

  test("the tab that opens is cut off from this page before it is pointed at the portal", async () => {
    const tab = fakeTab();
    const answer = await openBillingPortalTab(() => tab, granted);
    expect(answer).toEqual({ kind: "opened" });
    expect(tab.replaced).toEqual([URL]);
    expect(tab.openerWhenPointed).toBeNull();
  });

  test("a tab closed while the address was on its way counts as blocked", async () => {
    const tab = fakeTab();
    const answer = await openBillingPortalTab(
      () => tab,
      async () => {
        tab.close();
        return granted();
      },
    );
    expect(answer).toEqual({ kind: "blocked", url: URL });
    expect(tab.replaced).toEqual([]);
  });

  test("a portal that cannot be had closes the blank tab and says why", async () => {
    const tab = fakeTab();
    const answer = await openBillingPortalTab(
      () => tab,
      async () => ({ ok: false, message: "Billing couldn't open." }),
    );
    expect(answer).toEqual({
      kind: "failed",
      message: "Billing couldn't open.",
    });
    expect(tab.closed).toBe(true);
  });

  test("the error line carries the sentence and the address as a real link", () => {
    const html = renderToStaticMarkup(
      el(CheckoutProblemLine, { message: PORTAL_TAB_BLOCKED, portalUrl: URL }),
    ).replace(/&#x27;/g, "'");
    expect(html).toMatch(/^<p role="alert"[^>]*>.*<\/p>$/);
    expect(html).toContain("Billing couldn't open in a new tab.");
    const link = html.match(/<a [^>]*>(.*?)<\/a>/)!;
    expect(link[1]).toMatch(/^Open billing<svg/);
    expect(link[0]).toContain(`href="${URL}"`);
    expect(link[0]).toContain('target="_blank"');
    expect(link[0]).toContain('rel="noopener noreferrer"');
    // The quiet link "Update card" is drawn with, in the line it stood in.
    expect(link[0]).toContain(`class="${TEXT_LINK_CLASS}"`);
  });

  test("any other problem is the sentence alone", () => {
    const html = renderToStaticMarkup(
      el(CheckoutProblemLine, {
        message: "Update your card before upgrading.",
      }),
    );
    expect(html).not.toContain("<a ");
    expect(draw(NEEDED, PLAYER_SPENT, { refusal: "No." })).not.toContain(
      "Open billing",
    );
  });

  test("the dialog draws the link only beside the blocked sentence, in the error line's own slot", () => {
    const source = readFileSync(
      "src/components/dashboard/billing/plan-checkout-dialog.tsx",
      "utf8",
    );
    expect(source).toContain(
      "portalUrl={problem === PORTAL_TAB_BLOCKED ? portalUrl : null}",
    );
    expect(source).toMatch(
      /if \(answer\.kind === "blocked"\) \{\s*setPortalUrl\(answer\.url\);\s*setProblem\(PORTAL_TAB_BLOCKED\);/,
    );
    // One open, inside the click: no second `window.open` after an await.
    expect(source).not.toContain("window.open(");
  });
});

test.describe("the code strip (board 2b)", () => {
  test("an account that may add a code sees Have a code?, under the rows", () => {
    const html = draw(
      { kind: "choose" },
      { ...FREE, firstMonthEligible: false, code: { kind: "entry" } },
    );
    expect(html).toContain(">Have a code?</button>");
    expect(html.indexOf("Have a code?")).toBeGreaterThan(
      html.indexOf("Player Verified"),
    );
  });

  test("a saved code shows as its strip, without Remove", () => {
    const html = draw(
      { kind: "choose" },
      {
        ...FREE,
        firstMonthEligible: false,
        code: {
          kind: "saved",
          code: "COACHRIVERA",
          ownerName: "Coach Rivera",
          affiliateType: "coach",
        },
      },
    );
    expect(html).toContain("COACHRIVERA");
    expect(html).toContain("· 10% off your plan for 12 months");
    expect(html).not.toContain("Remove");
    expect(html).not.toContain("Have a code?");
  });

  test("anyone else sees nothing about codes", () => {
    for (const account of [FREE, PLAYER]) {
      const html = draw({ kind: "choose" }, account);
      expect(html).not.toContain("Have a code?");
    }
  });
});
