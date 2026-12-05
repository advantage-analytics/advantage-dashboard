import { expect, test } from "@playwright/test";

import { pollConfirm, type ConfirmAnswer } from "@/lib/billing/confirm-poll";

/**
 * What the dialog may do after a checkout, from the server's answers alone:
 * Pay again only on a session Stripe has open and unpaid, and only when
 * Stripe's own answer was lost.
 */

const notPaid = (status?: string, paymentStatus?: string): ConfirmAnswer => ({
  ok: false,
  status: 409,
  body: {
    error: "not yet",
    code: "not_paid",
    ...(status ? { detail: { status, paymentStatus } } : {}),
  },
});
const DOWN: ConfirmAnswer = {
  ok: false,
  status: 503,
  body: { code: "checkout_unavailable" },
};
const PAID: ConfirmAnswer = {
  ok: true,
  status: 200,
  body: { kind: "plan", plan: "player", period: "yearly" },
};
const UNPAID = notPaid("open", "unpaid");

/** Answers in order, the last one repeating. */
async function poll(answers: ConfirmAnswer[], unsure = true, attempts = 6) {
  let asked = 0;
  let waited = 0;
  const outcome = await pollConfirm({
    ask: async () => answers[Math.min(asked++, answers.length - 1)],
    wait: async () => {
      waited += 1;
    },
    attempts,
    unsure,
  });
  return { outcome, asked, waited };
}

test("open and unpaid to the end: the same session may be paid", async () => {
  const { outcome, asked, waited } = await poll([UNPAID]);
  expect(outcome.kind).toBe("unpaid");
  expect([asked, waited]).toEqual([6, 5]);
});

test("expired unpaid: that session is over, and was never charged", async () => {
  expect((await poll([notPaid("expired", "unpaid")])).outcome.kind).toBe(
    "expired",
  );
});

test("anything else may have moved money: pending", async () => {
  for (const last of [
    null,
    DOWN,
    // Complete: paid, or being paid.
    notPaid("complete", "unpaid"),
    notPaid("complete", "paid"),
    notPaid("open", "paid"),
    notPaid("open", "no_payment_required"),
    // Nothing said about the session.
    notPaid(),
    { ok: false, status: 409, body: { code: "not_paid", detail: "unpaid" } },
    // The session's state on an answer that is not `not_paid`.
    {
      ok: false,
      status: 503,
      body: { code: "x", detail: { status: "open", paymentStatus: "unpaid" } },
    },
    { ok: false, status: 404, body: { code: "not_found" } },
    { ok: true, status: 200, body: { kind: "something" } },
  ] as ConfirmAnswer[]) {
    expect((await poll([last])).outcome, JSON.stringify(last)).toEqual({
      kind: "pending",
    });
  }
  // Unpaid once is not enough: the last word decides.
  expect((await poll([UNPAID, UNPAID, DOWN])).outcome.kind).toBe("pending");
  expect((await poll([DOWN, null, UNPAID])).outcome.kind).toBe("unpaid");
});

test("Stripe said paid: nothing here takes that back", async () => {
  expect((await poll([UNPAID], false)).outcome.kind).toBe("pending");
  expect((await poll([notPaid("expired", "unpaid")], false)).outcome.kind).toBe(
    "pending",
  );
});

test("paid: recorded, however late, and whatever the form thought", async () => {
  for (const unsure of [true, false]) {
    expect((await poll([UNPAID, DOWN, null, PAID], unsure)).outcome).toEqual({
      kind: "done",
      result: { kind: "plan", plan: "player", period: "yearly" },
    });
  }
  expect(
    (
      await poll([
        {
          ok: true,
          status: 200,
          body: { kind: "hours", hours: 2, seconds: 7200, expiresAt: "x" },
        },
      ])
    ).outcome,
  ).toEqual({
    kind: "done",
    result: { kind: "hours", hours: 2, seconds: 7200, expiresAt: "x" },
  });
});

test("a plan session: open, expired, and paid", async () => {
  // Stripe has no subscription on the first two; the server says so by state.
  expect((await poll([notPaid("open", "unpaid")])).outcome.kind).toBe("unpaid");
  expect((await poll([notPaid("expired", "unpaid")])).outcome.kind).toBe(
    "expired",
  );
  expect((await poll([PAID])).outcome).toEqual({
    kind: "done",
    result: { kind: "plan", plan: "player", period: "yearly" },
  });
});

test("a second plan is being refunded: its own sentence, at once", async () => {
  const { outcome, asked } = await poll([
    {
      ok: false,
      status: 409,
      body: { code: "already_subscribed", error: "Refunded." },
    },
  ]);
  expect(outcome).toEqual({ kind: "refused", message: "Refunded." });
  expect(asked).toBe(1);
});
