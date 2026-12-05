import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { AdminAffiliateDetail } from "@/lib/data/admin-affiliates-view";
import {
  isPayCut,
  planPayChange,
  updateAffiliatePay,
  validatePayInput,
} from "@/lib/services/affiliates/pay-terms";

import { createLoader } from "./fixtures/vm-modules";

/**
 * T9 of docs/plans/affiliate-program.md (board 5d): per-affiliate pay. A
 * raise applies at once; a cut waits 30 days in `pending_rate_change`; bad
 * input writes nothing; only an admin can save.
 */

type Row = Record<string, unknown>;

function fakeDb(rows: Row[]) {
  const writes: Row[] = [];
  const from = () => {
    const filters: Array<(row: Row) => boolean> = [];
    let patch: Row | null = null;
    const chain = {
      select: () => chain,
      update: (values: Row) => {
        patch = values;
        return chain;
      },
      eq: (column: string, value: unknown) => {
        filters.push((row) => row[column] === value);
        if (patch) {
          const p = patch;
          return Promise.resolve().then(() => {
            for (const row of rows.filter((r) => filters.every((f) => f(r)))) {
              Object.assign(row, p);
              writes.push({ ...p });
            }
            return { data: null, error: null };
          });
        }
        return chain;
      },
      maybeSingle: async () => ({
        data: rows.find((row) => filters.every((f) => f(row))) ?? null,
        error: null,
      }),
    };
    return chain;
  };
  return { admin: { from } as unknown as SupabaseClient, writes };
}

const NOW = new Date("2026-12-10T15:00:00.000Z");
const IN_30_DAYS = "2027-01-09T15:00:00.000Z";

const coach = (): Row => ({
  id: "aff-rivera",
  rate_bps: 1000,
  higher_rate_bps: 1500,
  higher_rate_threshold: 5,
  bounty_player_cents: null,
  bounty_player_pro_cents: null,
  pending_rate_change: null,
});
const creator = (): Row => ({
  id: "aff-okafor",
  rate_bps: null,
  higher_rate_bps: null,
  higher_rate_threshold: null,
  bounty_player_cents: 5000,
  bounty_player_pro_cents: 10000,
  pending_rate_change: null,
});
const COACH_FORM = {
  ratePercent: "10",
  higherRatePercent: "15",
  higherRateThreshold: "5",
};

async function save(row: Row, input: Record<string, string>, isAdmin = true) {
  const db = fakeDb([row]);
  const result = await updateAffiliatePay({
    admin: db.admin,
    isAdmin: async () => isAdmin,
    affiliateId: row.id as string,
    input,
    now: NOW,
  });
  return { result, row, writes: db.writes };
}

test("a non-admin caller is refused and nothing is read or written", async () => {
  let read = false;
  const result = await updateAffiliatePay({
    get admin(): SupabaseClient {
      read = true;
      throw new Error("must not be built");
    },
    isAdmin: async () => false,
    affiliateId: "aff-rivera",
    input: { ...COACH_FORM, ratePercent: "20" },
    now: NOW,
  });
  expect(result).toEqual({
    ok: false,
    reason: "not_admin",
    message: "Admins only.",
  });
  expect(read).toBe(false);

  // The action asks `requireAdmin()` itself, before the service role.
  const src = readFileSync(
    resolve(process.cwd(), "src/app/admin/affiliates/actions.ts"),
    "utf8",
  );
  expect(src).toContain('"use server"');
  expect(src).toContain("isAdmin: async () => (await requireAdmin()) !== null");
});

test("a raise applies at once and leaves nothing waiting", async () => {
  const { result, row } = await save(coach(), {
    ...COACH_FORM,
    ratePercent: "12",
    higherRateThreshold: "4",
  });
  expect(result).toEqual({ ok: true, pending: null });
  expect(row).toMatchObject({
    rate_bps: 1200,
    higher_rate_threshold: 4,
    pending_rate_change: null,
  });

  const fees = await save(creator(), {
    bountyPlayerDollars: "60",
    bountyPlayerProDollars: "100",
  });
  expect(fees.row).toMatchObject({ bounty_player_cents: 6000 });
});

test("a cut leaves the field as it is and waits 30 days", async () => {
  const { result, row } = await save(coach(), {
    ...COACH_FORM,
    higherRatePercent: "12",
  });
  const pending = { higher_rate_bps: 1200, starts_at: IN_30_DAYS };
  expect(result).toEqual({ ok: true, pending });
  expect(row).toMatchObject({
    higher_rate_bps: 1500,
    pending_rate_change: pending,
  });

  // A creator's fee too (decided 2026-12-03), and a higher threshold.
  const fees = await save(creator(), {
    bountyPlayerDollars: "40",
    bountyPlayerProDollars: "100",
  });
  expect(fees.row).toMatchObject({
    bounty_player_cents: 5000,
    pending_rate_change: { bounty_player_cents: 4000, starts_at: IN_30_DAYS },
  });
  const harder = await save(coach(), {
    ...COACH_FORM,
    higherRateThreshold: "6",
  });
  expect(harder.row).toMatchObject({
    higher_rate_threshold: 5,
    pending_rate_change: { higher_rate_threshold: 6 },
  });

  // A raise and a cut together: the raise now, the cut later.
  const mixed = await save(coach(), {
    ...COACH_FORM,
    ratePercent: "11",
    higherRatePercent: "14",
  });
  expect(mixed.row).toMatchObject({
    rate_bps: 1100,
    higher_rate_bps: 1500,
    pending_rate_change: { higher_rate_bps: 1400, starts_at: IN_30_DAYS },
  });

  // Saving the current pay again cancels a waiting cut.
  const waiting = { ...coach(), pending_rate_change: pending };
  const back = await save(waiting, COACH_FORM);
  expect(back.row).toMatchObject({
    pending_rate_change: null,
    higher_rate_bps: 1500,
  });
});

test("a waiting cut survives an edit to another field, on its own date", async () => {
  const EARLIER = "2026-12-20T15:00:00.000Z";
  const waiting = () => ({
    ...coach(),
    pending_rate_change: { rate_bps: 800, starts_at: EARLIER },
  });
  // The dialog opens with the waiting value in its field.
  const form = { ...COACH_FORM, ratePercent: "8" };

  // Unchanged: nothing written, the cut still waits.
  const same = await save(waiting(), form);
  expect(same.result).toEqual({
    ok: true,
    pending: { rate_bps: 800, starts_at: EARLIER },
  });
  expect(same.writes).toHaveLength(0);

  // A raise elsewhere applies now; the cut keeps its date.
  const raise = await save(waiting(), { ...form, higherRateThreshold: "4" });
  expect(raise.row).toMatchObject({
    rate_bps: 1000,
    higher_rate_threshold: 4,
    pending_rate_change: { rate_bps: 800, starts_at: EARLIER },
  });

  // A new cut starts the 30 days again for both.
  const another = await save(waiting(), { ...form, higherRatePercent: "12" });
  expect(another.row).toMatchObject({
    pending_rate_change: {
      rate_bps: 800,
      higher_rate_bps: 1200,
      starts_at: IN_30_DAYS,
    },
  });

  // A different cut on the same field replaces it.
  const deeper = await save(waiting(), { ...form, ratePercent: "7" });
  expect(deeper.row).toMatchObject({
    pending_rate_change: { rate_bps: 700, starts_at: IN_30_DAYS },
  });
});

test("out-of-range input is a field error and writes nothing", async () => {
  for (const [input, field] of [
    [{ ...COACH_FORM, ratePercent: "-1" }, "ratePercent"],
    [{ ...COACH_FORM, ratePercent: "100.5" }, "ratePercent"],
    [{ ...COACH_FORM, higherRatePercent: "abc" }, "higherRatePercent"],
    [{ ...COACH_FORM, higherRateThreshold: "0" }, "higherRateThreshold"],
    [{ ...COACH_FORM, higherRateThreshold: "2.5" }, "higherRateThreshold"],
    [{ bountyPlayerDollars: "-5" }, "bountyPlayerDollars"],
    [{ bountyPlayerProDollars: "1.234" }, "bountyPlayerProDollars"],
  ] as const) {
    const { result, writes } = await save(coach(), input);
    expect(result.ok, JSON.stringify(input)).toBe(false);
    expect(result).toMatchObject({ reason: "invalid" });
    expect(
      (result as { errors: Record<string, string> }).errors[field],
    ).toBeTruthy();
    expect(writes).toHaveLength(0);
  }
  expect(validatePayInput({ ratePercent: "100" })).toMatchObject({ ok: true });
  expect(validatePayInput({ ratePercent: "0" })).toMatchObject({ ok: true });
});

test("what counts as a cut", () => {
  expect(isPayCut("rate_bps", 1000, 900)).toBe(true);
  expect(isPayCut("rate_bps", 1000, null)).toBe(true);
  expect(isPayCut("rate_bps", null, 500)).toBe(false);
  expect(isPayCut("higher_rate_threshold", 5, 6)).toBe(true);
  expect(isPayCut("higher_rate_threshold", 5, null)).toBe(true);
  expect(isPayCut("higher_rate_threshold", 5, 4)).toBe(false);
  expect(
    planPayChange(
      {
        rate_bps: 1000,
        higher_rate_bps: null,
        higher_rate_threshold: null,
        bounty_player_cents: null,
        bounty_player_pro_cents: null,
      },
      {
        rate_bps: 1000,
        higher_rate_bps: null,
        higher_rate_threshold: null,
        bounty_player_cents: null,
        bounty_player_pro_cents: null,
      },
      NOW,
    ),
  ).toEqual({ now: {}, pending: null, changed: false });
});

test("after a cut, the detail page shows the scheduled change and its date", () => {
  const passthrough = (tag: string) =>
    function Stub(props: Record<string, unknown>) {
      const { children } = props;
      return React.createElement(tag, {}, children as React.ReactNode);
    };
  const loader = createLoader({
    stubs: {
      "next/link": { __esModule: true, default: passthrough("a") },
      "next/navigation": { useRouter: () => ({ refresh() {} }) },
      "@/app/admin/affiliates/actions": {},
    },
  });
  const { AffiliateDetail } = loader.load(
    "src/components/admin/affiliates/affiliate-detail.tsx",
  ) as {
    AffiliateDetail: React.ComponentType<{
      affiliate: AdminAffiliateDetail;
      now: string;
      showAll: boolean;
    }>;
  };
  const affiliate: AdminAffiliateDetail = {
    id: "aff-rivera",
    name: "Daniel Rivera",
    type: "coach",
    organization: "Rivera Tennis Academy",
    code: "COACHRIVERA",
    active: true,
    createdAt: "2026-12-01T00:00:00.000Z",
    rate: "15%",
    paying: 7,
    earnedCents: 0,
    email: null,
    link: "app.example.com/sign-up?ref=COACHRIVERA",
    payoutsReady: false,
    signedUp: 9,
    nextPayoutCents: 0,
    paidToDateCents: 0,
    firstPaidAt: null,
    commissions: [],
    commissionCount: 0,
    pay: {
      type: "coach",
      rate_bps: 1000,
      higher_rate_bps: 1500,
      higher_rate_threshold: 5,
      bounty_player_cents: null,
      bounty_player_pro_cents: null,
    },
    pending: { higher_rate_bps: 1200, starts_at: IN_30_DAYS },
  };
  const words = renderToStaticMarkup(
    React.createElement(AffiliateDetail, {
      affiliate,
      now: NOW.toISOString(),
      showAll: false,
    }),
  )
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
  expect(words).toContain("Edit pay");
  expect(words).toContain("Rate 15% 12% from Jan 9");
});
