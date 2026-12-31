/**
 * The upload's verify switch (pricing 2027, PR 4, option E): who is offered
 * it, what it costs, what Send says and sends, and the checkout scene that
 * takes the payment. Pure — `verify-offer.ts` and `buildCheckoutView`.
 */
import { expect, test } from "@playwright/test";

import {
  VERIFY_LOCKED_TITLE,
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
    input({ plan: "player-pro", ...over });

  test("every match is verified: on and locked, whatever hours are held", () => {
    for (const offer of [
      verifyOffer(pv()),
      verifyOffer(pv({ verifiedCreditSeconds: 0 })),
      verifyOffer(pv({ neededSeconds: 30 * H })),
      // The player's own answer cannot turn it off.
      verifyOffer(pv({ chosen: false })),
    ]) {
      expect(offer).toMatchObject({ kind: "locked", send: true });
    }
  });
});

test.describe("verifyOffer", () => {
  test("Player: a switch, off by default, priced as one match", () => {
    const offer = verifyOffer(input());
    expect(offer).toMatchObject({ kind: "switch", on: false, send: false });
    if (offer.kind !== "switch") throw new Error("switch expected");
    expect(offer.payCents).toBeNull();
    expect(offer.line).toContain("$65.33 for this match");
    expect(verifySendLabel(offer)).toBeNull();
  });

  test("on, with no verified hours: pay at Send", () => {
    const offer = verifyOffer(input({ chosen: true }));
    expect(offer).toMatchObject({ kind: "switch", on: true, send: true });
    if (offer.kind !== "switch") throw new Error("switch expected");
    expect(offer.payCents).toBe(6533);
    expect(offer.line).toContain("Verification pending");
    expect(verifySendLabel(offer)).toBe("Pay $65.33 and send");
  });

  test("the match is priced by its length", () => {
    const offer = verifyOffer(input({ chosen: true, neededSeconds: 2.5 * H }));
    expect(verifySendLabel(offer)).toBe("Pay $87.50 and send");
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

  test("scouting film on a season or pilot: the team's locked card", () => {
    const played = verifyOffer(
      input({ workspaceKind: "team", allowanceKind: "season" }),
    );
    for (const allowanceKind of ["season", "pilot"] as const) {
      const offer = verifyOffer(
        input({ workspaceKind: "team", allowanceKind, scouting: true }),
      );
      // Analysts verify a team's film like its other matches: the same card.
      expect(offer).toEqual(played);
      expect(offer).toEqual({
        kind: "locked",
        title: VERIFY_LOCKED_TITLE,
        line: "Every team match is Verified by Advantage · Uses 1h 52m of season hours",
        send: null,
      });
    }
  });

  test("no card on scouting film anywhere else", () => {
    const film = (over: Partial<VerifyOfferInput> = {}) =>
      verifyOffer(
        input({
          workspaceKind: "team",
          allowanceKind: "season",
          scouting: true,
          ...over,
        }),
      );
    // A personal workspace, whatever the plan or the answer.
    for (const over of [
      { workspaceKind: "personal", allowanceKind: "plan" },
      { workspaceKind: "personal", allowanceKind: "none", plan: "free" },
      { workspaceKind: "personal", allowanceKind: "plan", plan: "player-pro" },
      { workspaceKind: "personal", allowanceKind: "plan", chosen: true },
      // A team on any other allowance, before plans, or an admin's upload.
      { allowanceKind: "unlimited" },
      { windowed: false },
      { admin: true },
    ] as Partial<VerifyOfferInput>[]) {
      expect(film(over), JSON.stringify(over)).toEqual({ kind: "none" });
    }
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
    expect(view.rows[0].price).toBe("$87.50");
    expect(view.primary).toBe("Pay $87.50 and send");
    expect(view.action).toEqual({
      kind: "hours",
      hours: 2.5,
      amountCents: 8750,
      matchSeconds: 2.5 * H,
    });
  });
});

test("the server's refusal for a verified match nobody paid for", () => {
  expect(verifiedRefusalMessage(H + 52 * M)).toBe(
    "Verifying this match needs 1h 52m of verified hours. Pay for this match, or turn verification off to send it with AI analysis.",
  );
});
