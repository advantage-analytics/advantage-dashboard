import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import type Stripe from "stripe";

import {
  verifyOffer,
  verifySendLabel,
  type VerifyOfferInput,
} from "../src/components/dashboard/matches/new-match-wizard/verify-offer";
import {
  buildCheckoutView,
  initialSelection,
  type CheckoutAccount,
} from "../src/lib/billing/checkout-view";
import {
  fulfilHoursCheckout,
  parseCheckoutBody,
} from "../src/lib/services/billing/checkout";
import {
  CHECK_CREDIT_KIND,
  verifiedFitSeconds,
} from "../src/lib/services/splitstep/quota";
import { fakeAdmin, fakeUser } from "./fixtures/fake-billing";

/**
 * Verify at upload, "$30 an hour on top of plan hours": a Player whose plan
 * hours cover the video pays for the person's check alone, and the analysis
 * comes off the plan. Anyone else pays $35 an hour for the whole match.
 */

const H = 3600;

function input(over: Partial<VerifyOfferInput> = {}): VerifyOfferInput {
  return {
    workspaceKind: "personal",
    plan: "player",
    allowanceKind: "plan",
    windowed: true,
    admin: false,
    neededSeconds: 2 * H,
    verifiedCreditSeconds: 0,
    paidMatch: false,
    planLeftSeconds: 10 * H,
    checkSeconds: 0,
    chosen: true,
    ...over,
  };
}

test.describe("the verify switch", () => {
  test("a Player with plan hours to cover it pays $30 an hour, on top of them", () => {
    const offer = verifyOffer(input());
    expect(offer).toMatchObject({
      kind: "switch",
      on: true,
      payCents: 6000,
      onPlanHours: true,
      send: true,
    });
    expect(offer.kind === "switch" && offer.line).toContain(
      "$60 on top of 2h of your plan hours",
    );
    expect(verifySendLabel(offer)).toBe("Pay $60 and send");
  });

  test("short of plan hours, or on Free: the whole match at $35 an hour", () => {
    for (const over of [
      { planLeftSeconds: H },
      { plan: "free" as const, allowanceKind: "none" as const },
      { planLeftSeconds: undefined },
    ]) {
      const offer = verifyOffer(input(over));
      expect(offer).toMatchObject({ kind: "switch", payCents: 7000 });
      expect(offer.kind === "switch" && offer.onPlanHours).toBeUndefined();
    }
  });

  test("the check already paid for: nothing to pay, and it says what it uses", () => {
    const offer = verifyOffer(input({ checkSeconds: 2 * H }));
    expect(offer).toMatchObject({ kind: "switch", payCents: null, send: true });
    expect(offer.kind === "switch" && offer.line).toContain(
      "Paid for · Uses 2h of your plan hours",
    );
    // A check that is too short for this video is not this video's.
    expect(verifyOffer(input({ checkSeconds: H }))).toMatchObject({
      payCents: 6000,
    });
  });

  test("verified hours that cover it still come first, with nothing to pay", () => {
    const offer = verifyOffer(input({ verifiedCreditSeconds: 3 * H }));
    expect(offer).toMatchObject({ kind: "switch", payCents: null });
    expect(offer.kind === "switch" && offer.onPlanHours).toBeUndefined();
  });

  test("one hour minimum at the lower rate too", () => {
    expect(verifyOffer(input({ neededSeconds: 20 * 60 }))).toMatchObject({
      payCents: 3000,
    });
  });
});

test.describe("what a verified upload may be", () => {
  test("verified hours, or a check with plan hours: one way or the other, never both added", () => {
    const fit = (over: Partial<Parameters<typeof verifiedFitSeconds>[0]>) =>
      verifiedFitSeconds({
        plan: "player",
        verifiedSeconds: 0,
        planLeftSeconds: 10 * H,
        checkSeconds: 0,
        ...over,
      });
    expect(fit({})).toBe(0);
    expect(fit({ checkSeconds: 2 * H })).toBe(2 * H);
    // The shorter of the check and the hours left.
    expect(fit({ checkSeconds: 2 * H, planLeftSeconds: H })).toBe(H);
    expect(fit({ checkSeconds: 2 * H, verifiedSeconds: 3 * H })).toBe(3 * H);
    // Only a Player's hours are AI: nobody else's check rides on plan hours.
    expect(fit({ plan: "player-pro", checkSeconds: 2 * H })).toBe(0);
    expect(fit({ plan: "free", checkSeconds: 2 * H })).toBe(0);
  });
});

test.describe("the checkout", () => {
  const account = {
    plan: "player",
    period: "monthly",
    planLeftSeconds: 10 * H,
    extraSeconds: 0,
    resetsOn: "Feb 14",
  } as unknown as CheckoutAccount;

  test("the dialog shows $30 an hour, and says it is on top of plan hours", () => {
    const mode = {
      kind: "verify-match",
      neededSeconds: 2 * H,
      onPlanHours: true,
    } as const;
    const view = buildCheckoutView({
      mode,
      account,
      selection: initialSelection(mode, account),
      sendsAfterPay: true,
    });
    expect(view.rows[0].price).toBe("$60");
    expect(view.aside).toContain(
      "$30 an hour of video, on top of your plan hours",
    );
    expect(view.primary).toBe("Pay $60 and send");
    expect(view.action).toMatchObject({
      kind: "hours",
      matchSeconds: 2 * H,
      matchOnPlanHours: true,
    });
  });

  test("without it the same dialog is the whole match at $35 an hour", () => {
    const mode = { kind: "verify-match", neededSeconds: 2 * H } as const;
    const view = buildCheckoutView({
      mode,
      account,
      selection: initialSelection(mode, account),
      sendsAfterPay: true,
    });
    expect(view.rows[0].price).toBe("$70");
    expect(view.action).not.toHaveProperty("matchOnPlanHours");
  });

  test("the request carries the ask; only `true` is one", () => {
    expect(
      parseCheckoutBody({ kind: "match", seconds: 2 * H, onPlanHours: true }),
    ).toEqual({ kind: "match", seconds: 2 * H, onPlanHours: true });
    for (const flag of [false, "true", 1, undefined]) {
      expect(
        parseCheckoutBody({ kind: "match", seconds: 2 * H, onPlanHours: flag }),
      ).toEqual({ kind: "match", seconds: 2 * H });
    }
  });

  test("paid, it is recorded as a check, never as hours", async () => {
    const db = fakeAdmin({ users: [fakeUser({ id: "u1" })] });
    const session = (over: Record<string, unknown>) =>
      ({
        id: "cs_test_check0000000",
        mode: "payment",
        payment_status: "paid",
        created: Date.UTC(2027, 1, 10) / 1000,
        payment_intent: "pi_check",
        amount_total: 6000,
        currency: "usd",
        metadata: {
          kind: "match",
          seconds: String(2 * H),
          user_id: "u1",
          on_plan_hours: "1",
        },
        ...over,
      }) as unknown as Stripe.Checkout.Session;
    const out = await fulfilHoursCheckout({
      admin: db.admin,
      session: session({}),
      eventId: "evt_1",
    });
    expect(out.ok && out.created).toBe(true);
    expect(db.tables.video_credits[0]).toMatchObject({
      kind: CHECK_CREDIT_KIND,
      pack: "match",
      seconds: 2 * H,
      remaining_seconds: 2 * H,
      amount_cents: 6000,
    });
    // The same purchase without the mark is a verified match's own hours.
    await fulfilHoursCheckout({
      admin: db.admin,
      session: session({
        id: "cs_test_full00000000",
        payment_intent: "pi_full",
        metadata: { kind: "match", seconds: String(2 * H), user_id: "u1" },
      }),
      eventId: "evt_2",
    });
    expect(db.tables.video_credits[1]).toMatchObject({ kind: "verified" });
  });
});

test.describe("the migration", () => {
  const dir = resolve(process.cwd(), "supabase/migrations");
  const file = readdirSync(dir).find((name) =>
    name.endsWith("_verify_check_credit.sql"),
  );
  const sql = file ? readFileSync(resolve(dir, file), "utf8") : "";

  test("a check is its own kind of credit", () => {
    expect(file).toBeTruthy();
    expect(sql).toMatch(
      /check \(kind = any \(array\['ai'::text, 'verified'::text, 'check'::text\]\)\)/,
    );
  });

  test("the reservation uses one only for a Player whose hours cover the whole video", () => {
    expect(sql).toMatch(/and v_plan = 'player'/);
    expect(sql).toMatch(
      /and greatest\(0, p_cap_seconds - v_used\) >= p_seconds/,
    );
    expect(sql).toMatch(
      /and vc\.kind = 'check'\s+and vc\.remaining_seconds >= p_seconds/,
    );
    // Spent with a spend row, so a failed analysis gives it back.
    expect(sql).toMatch(
      /values \(v_check_id, p_user_id, p_job_id, p_seconds, p_seconds\)/,
    );
  });

  test("reconciling to the real length never refunds a check", () => {
    const reconcile = sql.slice(
      sql.indexOf("function public.reconcile_processing_quota"),
    );
    expect(reconcile.match(/and vc\.kind <> 'check'/g)).toHaveLength(2);
  });

  test("hours are never summed across kinds: both functions select by kind", () => {
    const reserve = sql.slice(
      sql.indexOf("function public.reserve_plan_personal_quota"),
      sql.indexOf("function public.reconcile_processing_quota"),
    );
    // The balance and the spend loop both read `kind = v_kind`.
    expect(
      reserve.match(/and vc\.kind = v_kind/g)?.length,
    ).toBeGreaterThanOrEqual(3);
  });
});
