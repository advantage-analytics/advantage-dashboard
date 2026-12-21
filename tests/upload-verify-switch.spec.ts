/**
 * The upload's verify switch (pricing 2027, PR 4, option E): who is offered
 * it, what it costs, what Send says and sends, and the checkout scene that
 * takes the payment. Pure — `verify-offer.ts` and `buildCheckoutView`.
 */
import { expect, test } from "@playwright/test";

import {
  verifyOffer,
  verifySendLabel,
  type VerifyOfferInput,
} from "../src/components/dashboard/matches/new-match-wizard/verify-offer";
import {
  buildCheckoutView,
  checkoutScene,
  initialSelection,
  type CheckoutAccount,
} from "../src/lib/billing/checkout-view";
import { verifiedRefusalMessage } from "../src/lib/services/splitstep/quota";

const H = 3600;
const M = 60;

function input(over: Partial<VerifyOfferInput> = {}): VerifyOfferInput {
  return {
    workspaceKind: "personal",
    plan: "player",
    allowanceKind: "plan",
    windowed: true,
    admin: false,
    neededSeconds: H + 52 * M,
    verifiedCreditSeconds: 0,
    paidMatch: false,
    chosen: null,
    ...over,
  };
}

test.describe("verifyOffer: Player Verified", () => {
  const pv = (over: Partial<VerifyOfferInput> = {}) =>
    input({ plan: "player-pro", planSeconds: 10 * H, ...over });

  test("with verified hours for the video, it is on and locked", () => {
    expect(verifyOffer(pv())).toMatchObject({ kind: "locked", send: true });
    // AI hours held as well change nothing while verified hours cover it.
    expect(verifyOffer(pv({ aiCreditSeconds: 5 * H }))).toMatchObject({
      kind: "locked",
    });
  });

  test("out of verified hours with no AI hours: still locked, and Send asks for hours", () => {
    expect(verifyOffer(pv({ planSeconds: 20 * M }))).toMatchObject({
      kind: "locked",
      send: true,
    });
  });

  test("out of verified hours with AI hours that cover it: unlocked, off, sending unverified", () => {
    const offer = verifyOffer(
      pv({ planSeconds: 20 * M, aiCreditSeconds: 3 * H }),
    );
    expect(offer).toMatchObject({
      kind: "switch",
      on: false,
      send: false,
      payCents: null,
    });
    expect(offer.kind === "switch" && offer.line).toBe(
      "Out of verified hours for this one · Sends on 1h 52m of your 3h AI hours, not verified",
    );
  });

  test("turned on, it needs the verified hours: nothing is priced as a match", () => {
    const offer = verifyOffer(
      pv({ planSeconds: 20 * M, aiCreditSeconds: 3 * H, chosen: true }),
    );
    expect(offer).toMatchObject({
      kind: "switch",
      on: true,
      send: true,
      payCents: null,
      short: true,
    });
  });

  test("AI hours too few for the video keep it locked", () => {
    expect(
      verifyOffer(pv({ planSeconds: 20 * M, aiCreditSeconds: 1 * H })),
    ).toMatchObject({ kind: "locked" });
  });

  test("while the hours are unread it stays locked", () => {
    expect(
      verifyOffer(
        input({
          plan: "player-pro",
          aiCreditSeconds: 3 * H,
          planSeconds: undefined,
        }),
      ),
    ).toMatchObject({ kind: "locked" });
  });
});

test.describe("verifyOffer", () => {
  test("Player: a switch, off by default, priced as one match", () => {
    const offer = verifyOffer(input());
    expect(offer).toMatchObject({ kind: "switch", on: false, send: false });
    if (offer.kind !== "switch") throw new Error("switch expected");
    expect(offer.payCents).toBeNull();
    expect(offer.line).toContain("$69 for this match");
    expect(verifySendLabel(offer)).toBeNull();
  });

  test("on, with no verified hours: pay at Send", () => {
    const offer = verifyOffer(input({ chosen: true }));
    expect(offer).toMatchObject({ kind: "switch", on: true, send: true });
    if (offer.kind !== "switch") throw new Error("switch expected");
    expect(offer.payCents).toBe(6900);
    expect(offer.line).toContain("Verification pending");
    expect(verifySendLabel(offer)).toBe("Pay $69 and send");
  });

  test("past two hours the match is priced by its length", () => {
    const offer = verifyOffer(input({ chosen: true, neededSeconds: 2.5 * H }));
    expect(verifySendLabel(offer)).toBe("Pay $86.50 and send");
  });

  test("on, with verified hours that cover it: nothing to pay", () => {
    const offer = verifyOffer(
      input({ chosen: true, verifiedCreditSeconds: 2 * H }),
    );
    expect(offer).toMatchObject({ kind: "switch", on: true, payCents: null });
    if (offer.kind !== "switch") throw new Error("switch expected");
    expect(offer.line).toBe(
      "Uses 1h 52m of your 2h verified hours · Nothing to pay",
    );
    expect(verifySendLabel(offer)).toBeNull();
  });

  test("an unused paid match turns the switch on until the player says no", () => {
    const paid = input({ paidMatch: true, verifiedCreditSeconds: 2 * H });
    expect(verifyOffer(paid)).toMatchObject({ on: true, send: true });
    expect(verifyOffer({ ...paid, chosen: false })).toMatchObject({
      on: false,
      send: false,
    });
  });

  test("Free gets the same switch", () => {
    expect(
      verifyOffer(input({ plan: "free", allowanceKind: "none" })),
    ).toMatchObject({ kind: "switch", on: false });
  });

  test("Player Verified: on and locked, sending yes", () => {
    expect(verifyOffer(input({ plan: "player-pro" }))).toMatchObject({
      kind: "locked",
      send: true,
    });
  });

  test("a team on a season or pilot: on and locked, sending nothing", () => {
    for (const allowanceKind of ["season", "pilot"] as const) {
      expect(
        verifyOffer(input({ workspaceKind: "team", allowanceKind })),
      ).toMatchObject({ kind: "locked", send: null });
    }
    expect(
      verifyOffer(input({ workspaceKind: "team", allowanceKind: "unlimited" })),
    ).toEqual({ kind: "none" });
  });

  test("no card on scouting film, which nobody has queued for a check", () => {
    expect(
      verifyOffer(
        input({
          workspaceKind: "team",
          allowanceKind: "season",
          scouting: true,
        }),
      ),
    ).toEqual({ kind: "none" });
  });

  test("no card before plans, in the admin console, or on an admin's hours", () => {
    expect(verifyOffer(input({ windowed: false }))).toEqual({ kind: "none" });
    expect(verifyOffer(input({ admin: true }))).toEqual({ kind: "none" });
    expect(verifyOffer(input({ allowanceKind: "unlimited" }))).toEqual({
      kind: "none",
    });
  });
});

test.describe("the verify-match checkout scene", () => {
  const account: CheckoutAccount = {
    plan: "player",
    period: "monthly",
    planLeftSeconds: 4 * H,
    extraSeconds: 0,
    resetsOn: "Feb 1",
    firstMonthEligible: false,
  } as CheckoutAccount;
  const mode = { kind: "verify-match", neededSeconds: 2.5 * H } as const;

  test("one row, the match's price, paid then sent", () => {
    expect(checkoutScene(mode, account)).toBe("verify-match");
    const view = buildCheckoutView({
      mode,
      account,
      selection: initialSelection(mode, account),
      sendsAfterPay: true,
    });
    expect(view.rows).toHaveLength(1);
    expect(view.rows[0].name).toBe("One verified match");
    expect(view.rows[0].price).toBe("$86.50");
    expect(view.primary).toBe("Pay $86.50 and send");
    expect(view.action).toEqual({
      kind: "hours",
      hours: 2.5,
      amountCents: 8650,
      matchSeconds: 2.5 * H,
    });
  });
});

test("the server's refusal for a verified match nobody paid for", () => {
  expect(verifiedRefusalMessage(H + 52 * M)).toBe(
    "Verifying this match needs 1h 52m of verified hours. Pay for this match, or turn verification off to send it with AI analysis.",
  );
});
