import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

/**
 * T16 of docs/plans/affiliate-program.md: the test list of step 10, closed.
 * Each case lives in the spec of the task that built it; this file maps them
 * and fails if a mapped test is renamed or removed.
 *
 * | Step 10 case                         | Spec file                              | Test title                                                                          |
 * |--------------------------------------|----------------------------------------|-------------------------------------------------------------------------------------|
 * | Attribution from a link              | tests/referral-attribution.spec.ts     | a page request with ?ref= gets a 90-day cookie and no redirect                      |
 * |                                      | tests/referral-attribution.spec.ts     | a known code, any case, is saved through the service role                           |
 * | Self-referral dropped                | tests/referral-attribution.spec.ts     | the affiliate's own account writes nothing and raises nothing                       |
 * |                                      | tests/referral-attribution.spec.ts     | the affiliate's email writes nothing and raises nothing                             |
 * | Commission on a paid invoice         | tests/affiliate-commissions.spec.ts    | invoice.paid writes one row by invoice id, at the rate on the invoice date, before tax |
 * | No duplicate on replay               | tests/affiliate-commissions.spec.ts    | each event twice: same rows, same values                                            |
 * | Void on refund                       | tests/affiliate-commissions.spec.ts    | charge.refunded voids the invoice's commission, with its reason                     |
 * |                                      | tests/affiliate-commissions.spec.ts    | charge.dispute.created voids it too                                                 |
 * | 12-month cutoff                      | tests/affiliate-commissions.spec.ts    | the 12th month earns; the 13th, 12 months after the first payment, does not         |
 * | 15% tier                             | tests/affiliate-commissions.spec.ts    | the higher rate from the threshold of paying referrals, not one below               |
 * | Creator fee on the 2nd invoice       | tests/affiliate-commissions.spec.ts    | on the second paid invoice only, by plan                                            |
 * | Bonus hours once                     | tests/affiliate-invite-hours.spec.ts   | the first paid invoice gives the inviter 2 verified hours, keyed by the friend; the friend gets none            |
 * |                                      | tests/affiliate-invite-hours.spec.ts   | a replay of the first invoice grants nothing more and still answers 200             |
 * |                                      | tests/affiliate-invite-hours.spec.ts   | the second paid invoice grants nothing                                              |
 * | One 30% max with beta + code         | T3 (`later`: waits on the pricing branch) | —                                                                                |
 * | Rate change after 30 days            | tests/affiliate-commissions.spec.ts    | a lowered rate is not used on day 29 and is used from day 30                        |
 * |                                      | tests/admin-affiliate-pay.spec.ts      | a cut leaves the field as it is and waits 30 days                                   |
 * |                                      | tests/affiliate-approvals.spec.ts      | a rate change whose day has come is applied and cleared; a future one waits         |
 */

/**
 * The table, as data. A title built from a template in its spec (the
 * self-referral cases) is checked by its two literal halves.
 */
const MAP: Array<{ caseName: string; file: string; title: string[] }> = [
  {
    caseName: "attribution from a link",
    file: "tests/referral-attribution.spec.ts",
    title: ["a page request with ?ref= gets a 90-day cookie and no redirect"],
  },
  {
    caseName: "attribution from a link",
    file: "tests/referral-attribution.spec.ts",
    title: ["a known code, any case, is saved through the service role"],
  },
  {
    caseName: "self-referral dropped",
    file: "tests/referral-attribution.spec.ts",
    title: [
      `"the affiliate's own account"`,
      "writes nothing and raises nothing",
    ],
  },
  {
    caseName: "self-referral dropped",
    file: "tests/referral-attribution.spec.ts",
    title: [`"the affiliate's email"`, "writes nothing and raises nothing"],
  },
  {
    caseName: "commission on a paid invoice",
    file: "tests/affiliate-commissions.spec.ts",
    title: [
      "invoice.paid writes one row by invoice id, at the rate on the invoice date, before tax",
    ],
  },
  {
    caseName: "no duplicate on replay",
    file: "tests/affiliate-commissions.spec.ts",
    title: ["each event twice: same rows, same values"],
  },
  {
    caseName: "void on refund",
    file: "tests/affiliate-commissions.spec.ts",
    title: ["charge.refunded voids the invoice's commission, with its reason"],
  },
  {
    caseName: "void on refund",
    file: "tests/affiliate-commissions.spec.ts",
    title: ["charge.dispute.created voids it too"],
  },
  {
    caseName: "12-month cutoff",
    file: "tests/affiliate-commissions.spec.ts",
    title: [
      "the 12th month earns; the 13th, 12 months after the first payment, does not",
    ],
  },
  {
    caseName: "15% tier",
    file: "tests/affiliate-commissions.spec.ts",
    title: [
      "the higher rate from the threshold of paying referrals, not one below",
    ],
  },
  {
    caseName: "creator fee on the 2nd invoice",
    file: "tests/affiliate-commissions.spec.ts",
    title: ["on the second paid invoice only, by plan"],
  },
  {
    caseName: "bonus hours once",
    file: "tests/affiliate-invite-hours.spec.ts",
    title: [
      "the first paid invoice gives the inviter 2 verified hours, keyed by the friend; the friend gets none",
    ],
  },
  {
    caseName: "bonus hours once",
    file: "tests/affiliate-invite-hours.spec.ts",
    title: [
      "a replay of the first invoice grants nothing more and still answers 200",
    ],
  },
  {
    caseName: "bonus hours once",
    file: "tests/affiliate-invite-hours.spec.ts",
    title: ["the second paid invoice grants nothing"],
  },
  {
    caseName: "rate change after 30 days",
    file: "tests/affiliate-commissions.spec.ts",
    title: ["a lowered rate is not used on day 29 and is used from day 30"],
  },
  {
    caseName: "rate change after 30 days",
    file: "tests/admin-affiliate-pay.spec.ts",
    title: ["a cut leaves the field as it is and waits 30 days"],
  },
  {
    caseName: "rate change after 30 days",
    file: "tests/affiliate-approvals.spec.ts",
    title: [
      "a rate change whose day has come is applied and cleared; a future one waits",
    ],
  },
];

/** Step 10's cases; "one 30% max with beta + code" is T3's, parked. */
const STEP_10 = [
  "attribution from a link",
  "self-referral dropped",
  "commission on a paid invoice",
  "no duplicate on replay",
  "void on refund",
  "12-month cutoff",
  "15% tier",
  "creator fee on the 2nd invoice",
  "bonus hours once",
  "rate change after 30 days",
];

/** Prettier may wrap a long title onto its own line: compare unwrapped. */
const flat = (source: string) => source.replace(/\s+/g, " ");

test("every case in step 10 maps to a test that exists", () => {
  for (const caseName of STEP_10) {
    expect(
      MAP.some((entry) => entry.caseName === caseName),
      caseName,
    ).toBe(true);
  }
  for (const entry of MAP) {
    const path = resolve(process.cwd(), entry.file);
    expect(existsSync(path), entry.file).toBe(true);
    const source = flat(readFileSync(path, "utf8"));
    for (const part of entry.title) {
      expect(source, `${entry.caseName}: ${part}`).toContain(flat(part));
    }
  }
});

test("the comment table names the same tests as the map", () => {
  const self = flat(
    readFileSync(
      resolve(process.cwd(), "tests/affiliate-program.spec.ts"),
      "utf8",
    ),
  );
  for (const entry of MAP) {
    const title = entry.title
      .map((part) => part.replace(/^"|"$/g, ""))
      .join(" ");
    expect(self, title).toContain(`| ${title}`);
  }
  expect(self).toContain("| One 30% max with beta + code | T3");
});
