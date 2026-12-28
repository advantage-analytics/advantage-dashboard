import { expect, test } from "@playwright/test";
import type Stripe from "stripe";

import { changeAtRenewalFor } from "@/lib/billing/plan-change";
import {
  buildPlanPage,
  type PlanPageInput,
} from "@/lib/billing/plan-page-view";
import {
  PLAN_CHANGE_SCHEDULE,
  pendingChangeOf,
  readChangeRequest,
  releaseOwnSchedule,
  setPlanChange,
} from "@/lib/services/billing/change";
import {
  fakeAdmin,
  fakeStripe,
  fakeSubscription,
  fakeUser,
} from "./fixtures/fake-billing";

/**
 * A move to a smaller plan, or from yearly to monthly, waits for renewal:
 * nothing is charged, and it is a Stripe subscription schedule that only
 * this code's own metadata marks as ours.
 */

const START = 1_800_000_000;
const END = START + 30 * 86_400;

test.describe("which moves wait for renewal", () => {
  test("Player Verified to Player, and yearly Player to monthly; nothing else", () => {
    expect(
      changeAtRenewalFor({ plan: "player-pro", period: "monthly" }),
    ).toEqual({ plan: "player", period: "monthly" });
    expect(changeAtRenewalFor({ plan: "player", period: "yearly" })).toEqual({
      plan: "player",
      period: "monthly",
    });
    expect(
      changeAtRenewalFor({ plan: "player", period: "monthly" }),
    ).toBeNull();
  });

  test("the body asks for a change, or to keep the plan", () => {
    expect(readChangeRequest({ keep: true })).toEqual({ keep: true });
    expect(readChangeRequest({ plan: "player", period: "monthly" })).toEqual({
      keep: false,
      to: { plan: "player", period: "monthly" },
    });
    for (const bad of [
      {},
      { keep: false },
      { plan: "free", period: "monthly" },
      { plan: "player", period: "weekly" },
    ]) {
      expect(readChangeRequest(bad)).toBeNull();
    }
  });
});

const schedule = (over: Record<string, unknown> = {}) =>
  ({
    id: "sub_sched_1",
    status: "active",
    metadata: {
      kind: PLAN_CHANGE_SCHEDULE,
      to_plan: "player",
      to_period: "monthly",
    },
    current_phase: { start_date: START, end_date: END },
    phases: [
      { start_date: START, end_date: END, items: [], discounts: [] },
      { start_date: END, end_date: END + 30 * 86_400, items: [] },
    ],
    ...over,
  }) as unknown as Stripe.SubscriptionSchedule;

test.describe("the change a schedule holds", () => {
  test("ours, with a phase still to come: where to, and when", () => {
    expect(pendingChangeOf(schedule())).toEqual({
      to: { plan: "player", period: "monthly" },
      on: new Date(END * 1000).toISOString(),
    });
  });

  test("not once its second phase has begun: that is just the plan now", () => {
    expect(
      pendingChangeOf(
        schedule({
          current_phase: { start_date: END, end_date: END + 30 * 86_400 },
        }),
      ),
    ).toBeNull();
  });

  test("never a Dashboard schedule, an id, a finished one or none", () => {
    expect(pendingChangeOf(schedule({ metadata: {} }))).toBeNull();
    expect(pendingChangeOf("sub_sched_1")).toBeNull();
    expect(pendingChangeOf(schedule({ status: "released" }))).toBeNull();
    expect(pendingChangeOf(null)).toBeNull();
  });
});

/** A Stripe that holds one subscription and records schedule calls. */
function world(over: {
  price?: string;
  schedule?: Stripe.SubscriptionSchedule | string | null;
  sub?: Record<string, unknown>;
  /** Stripe refuses the update that marks and shapes the schedule. */
  failUpdate?: boolean;
}) {
  const calls: [string, unknown][] = [];
  let held = over.schedule ?? null;
  const subscription = {
    ...fakeSubscription(over.price ? { price: over.price } : {}),
    ...(over.sub ?? {}),
  } as unknown as Stripe.Subscription;
  const base = fakeStripe({ subscriptions: [subscription] });
  const stripe = {
    ...base.stripe,
    subscriptions: {
      ...base.stripe.subscriptions,
      retrieve: async (id: string) => ({
        ...(await base.stripe.subscriptions.retrieve(id)),
        ...(over.sub ?? {}),
        schedule: held,
      }),
    },
    subscriptionSchedules: {
      create: async (params: unknown) => {
        calls.push(["create", params]);
        held = schedule({
          metadata: {},
          phases: [
            {
              start_date: START,
              end_date: END,
              items: [{ price: "price_now", quantity: 1 }],
              discounts: [{ discount: "di_1" }],
            },
          ],
        });
        return held;
      },
      update: async (id: string, params: Record<string, unknown>) => {
        calls.push(["update", params]);
        if (over.failUpdate) throw new Error("stripe said no");
        held = schedule({ metadata: params.metadata });
        return held;
      },
      release: async (id: string) => {
        calls.push(["release", id]);
        held = null;
        return {};
      },
      retrieve: async () => held,
    },
  } as unknown as Stripe;
  const store = fakeAdmin({
    users: [
      fakeUser({
        id: "u1",
        stripe_customer_id: subscription.customer as string,
        stripe_subscription_id: subscription.id,
      }),
    ],
  });
  return { stripe, admin: store.admin, calls, subscription };
}

const user = { id: "u1", email: "u1@example.com" };

test.describe("scheduling it", () => {
  test("signed out, or with no plan: refused, nothing asked of Stripe", async () => {
    const w = world({});
    const out = await setPlanChange({
      stripe: w.stripe,
      admin: w.admin,
      user: null,
      request: { keep: true },
    });
    expect(out.ok).toBe(false);
    expect(w.calls).toEqual([]);
  });

  test("a schedule that is not ours refuses both directions", async () => {
    for (const request of [
      { keep: true } as const,
      { keep: false, to: { plan: "player", period: "monthly" } } as const,
    ]) {
      const w = world({ schedule: schedule({ metadata: {} }) });
      const out = await setPlanChange({
        stripe: w.stripe,
        admin: w.admin,
        user,
        request,
      });
      expect(!out.ok && out.error.code).toBe("has_schedule");
      expect(w.calls).toEqual([]);
    }
  });

  test("keep releases our schedule; with none waiting it changes nothing", async () => {
    const w = world({ schedule: schedule() });
    const out = await setPlanChange({
      stripe: w.stripe,
      admin: w.admin,
      user,
      request: { keep: true },
    });
    expect(out).toEqual({ ok: true, value: { change: null } });
    expect(w.calls).toEqual([["release", "sub_sched_1"]]);

    const none = world({});
    await setPlanChange({
      stripe: none.stripe,
      admin: none.admin,
      user,
      request: { keep: true },
    });
    expect(none.calls).toEqual([]);
  });

  test("Player Verified moves to Player when the period ends, discounts kept", async () => {
    const w = world({ price: "price_pro_m" });
    const out = await setPlanChange({
      stripe: w.stripe,
      admin: w.admin,
      user,
      request: { keep: false, to: { plan: "player", period: "monthly" } },
    });
    expect(out).toEqual({
      ok: true,
      value: {
        change: {
          to: { plan: "player", period: "monthly" },
          on: new Date(END * 1000).toISOString(),
        },
      },
    });
    expect(w.calls.map(([name]) => name)).toEqual(["create", "update"]);
    expect(w.calls[0][1]).toEqual({ from_subscription: w.subscription.id });
    expect(w.calls[1][1]).toMatchObject({
      end_behavior: "release",
      proration_behavior: "none",
      metadata: {
        kind: PLAN_CHANGE_SCHEDULE,
        to_plan: "player",
        to_period: "monthly",
      },
      phases: [
        {
          // The period already paid for, exactly as it stands.
          items: [{ price: "price_now", quantity: 1 }],
          start_date: START,
          end_date: END,
          discounts: [{ discount: "di_1" }],
        },
        {
          items: [{ price: "price_player_m", quantity: 1 }],
          iterations: 1,
          discounts: [{ discount: "di_1" }],
        },
      ],
    });
  });

  test("a schedule made and then refused is released, never left unmarked", async () => {
    const made = world({ price: "price_pro_m", failUpdate: true });
    const out = await setPlanChange({
      stripe: made.stripe,
      admin: made.admin,
      user,
      request: { keep: false, to: { plan: "player", period: "monthly" } },
    });
    expect(out.ok).toBe(false);
    expect(made.calls.map(([name]) => name)).toEqual([
      "create",
      "update",
      "release",
    ]);
    // One of ours that was already waiting is not thrown away by a failure.
    const waiting = world({
      price: "price_player_y",
      failUpdate: true,
      schedule: schedule({
        metadata: {
          kind: PLAN_CHANGE_SCHEDULE,
          to_plan: "player-pro",
          to_period: "monthly",
        },
      }),
    });
    await setPlanChange({
      stripe: waiting.stripe,
      admin: waiting.admin,
      user,
      request: { keep: false, to: { plan: "player", period: "monthly" } },
    });
    expect(waiting.calls.map(([name]) => name)).not.toContain("release");
  });

  test("a move the plan does not offer is refused before anything is made", async () => {
    // Player, monthly: nothing smaller but Free.
    const w = world({});
    const out = await setPlanChange({
      stripe: w.stripe,
      admin: w.admin,
      user,
      request: { keep: false, to: { plan: "player", period: "monthly" } },
    });
    expect(!out.ok && out.error.code).toBe("not_a_change");
    expect(w.calls).toEqual([]);
  });

  test("a plan set to end is kept first", async () => {
    const w = world({ sub: { cancel_at_period_end: true } });
    const out = await setPlanChange({
      stripe: w.stripe,
      admin: w.admin,
      user,
      request: { keep: false, to: { plan: "player", period: "monthly" } },
    });
    expect(!out.ok && out.error.code).toBe("plan_ending");
    expect(w.calls).toEqual([]);
  });
});

test.describe("giving way to a cancellation or an upgrade", () => {
  test("our schedule is released; a Dashboard one is left and said to be foreign", async () => {
    const ours = world({ schedule: schedule() });
    const sub = await ours.stripe.subscriptions.retrieve(ours.subscription.id);
    expect(await releaseOwnSchedule(ours.stripe, sub)).toBe("released");
    expect(ours.calls).toEqual([["release", "sub_sched_1"]]);

    const theirs = world({ schedule: schedule({ metadata: {} }) });
    const other = await theirs.stripe.subscriptions.retrieve(
      theirs.subscription.id,
    );
    expect(await releaseOwnSchedule(theirs.stripe, other)).toBe("foreign");
    expect(theirs.calls).toEqual([]);

    const none = world({});
    const plain = await none.stripe.subscriptions.retrieve(
      none.subscription.id,
    );
    expect(await releaseOwnSchedule(none.stripe, plain)).toBe("none");
  });
});

test.describe("the Plan page", () => {
  const base = (over: Partial<PlanPageInput>): PlanPageInput =>
    ({
      plan: "player-pro",
      billing: {
        period: "monthly",
        periodEnd: "2027-02-14T08:00:00Z",
        status: "active",
        everSubscribed: true,
      },
      renewal: { kind: "renews" },
      allowanceKind: "plan",
      capSeconds: 36_000,
      planLeftSeconds: 36_000,
      extraSeconds: 0,
      nextExtraExpiresAt: null,
      resetsOn: "Feb 14",
      ...over,
    }) as PlanPageInput;
  const planRow = (input: PlanPageInput) =>
    buildPlanPage(input).rows.find((row) => row.id === "plan")!;

  test("Player Verified is offered a quiet Change plan, to Player at renewal", () => {
    const row = planRow(base({}));
    expect(row.action).toEqual({
      kind: "quiet",
      label: "Change plan",
      mode: {
        kind: "change",
        change: {
          to: { plan: "player", period: "monthly" },
          effectiveOn: "2027-02-14",
        },
      },
    });
  });

  test("not while Stripe has not said the plan renews, nor over an upgrade", () => {
    expect(
      planRow(base({ renewal: { kind: "unknown" } })).action,
    ).toBeUndefined();
    const player = planRow(
      base({
        plan: "player",
        billing: {
          period: "monthly",
          periodEnd: "2027-02-14T08:00:00Z",
          status: "active",
          everSubscribed: true,
        } as PlanPageInput["billing"],
      }),
    );
    expect(player.action).toMatchObject({ kind: "dialog" });
  });

  test("a change waiting says where and when, offers Keep, and hides Cancel", () => {
    const view = buildPlanPage(
      base({
        renewal: {
          kind: "renews",
          change: {
            to: { plan: "player", period: "monthly" },
            effectiveOn: "2027-02-14",
          },
        },
      }),
    );
    const row = view.rows.find((r) => r.id === "plan")!;
    expect(row.description).toBe("Moves to Player on Feb 14");
    expect(row.action).toEqual({
      kind: "keep-change",
      label: "Keep Player Verified",
    });
    expect(view.rows.some((r) => r.id === "cancel")).toBe(false);
    // The renewal price would be the plan it is leaving: not said.
    expect(view.rows.find((r) => r.id === "billing")?.description).not.toMatch(
      /Renews/,
    );
  });
});
