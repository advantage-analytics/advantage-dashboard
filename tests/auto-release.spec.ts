import { expect, test } from "@playwright/test";

import { decide, holdReasons } from "../scripts/release/decide.mjs";

const GREEN = {
  enabled: true,
  ahead: 3,
  released: false,
  verify: "success",
  cleared: false,
  reasons: [] as string[],
};
const action = (over: Partial<typeof GREEN> & { verify?: string | null }) =>
  decide({ ...GREEN, ...over }).action;

test("a green tip with nothing to confirm is released", () => {
  expect(action({})).toBe("release");
});

test("off, nothing new, or not green is left alone", () => {
  expect(action({ enabled: false })).toBe("skip");
  expect(action({ ahead: 0 })).toBe("skip");
  // Only merge commits apart: main already serves this tree.
  expect(action({ released: true })).toBe("skip");
  for (const verify of ["failure", "cancelled", "in_progress", "skipped"])
    expect(action({ verify })).toBe("skip");
  expect(decide({ ...GREEN, verify: null as unknown as string }).action).toBe(
    "skip",
  );
  // Taking the label off never releases a tip that is not green.
  expect(action({ verify: "failure", cleared: true })).toBe("skip");
});

test("a reason to hold waits until a person clears it", () => {
  const reasons = ["#1 carries the `hold` label."];
  expect(action({ reasons })).toBe("hold");
  expect(action({ reasons, cleared: true })).toBe("release");
  expect(action({ reasons, cleared: true, enabled: false })).toBe("skip");
});

test("money, the database and Edge Functions are confirmed by a person", () => {
  for (const file of [
    "supabase/migrations/20261129181001_season_points_batch.sql",
    "supabase/functions/generate-insights/index.ts",
    "src/app/api/billing/cancel/route.ts",
    "src/app/api/webhooks/stripe/route.ts",
    "src/app/api/credits/checkout/route.ts",
    "src/lib/services/billing/upgrade.ts",
    "src/lib/billing/checkout-view.ts",
    "src/lib/stripe/client.ts",
    "src/components/dashboard/billing/plan-checkout-dialog.tsx",
  ])
    expect(holdReasons({ files: [file], heldPrs: [] }), file).toHaveLength(1);
  expect(
    holdReasons({
      files: [
        "src/lib/services/labels/apply.ts",
        "tests/billing-upgrade.spec.ts",
        "docs/plans/2027-pricing.md",
      ],
      heldPrs: [],
    }),
  ).toEqual([]);
});

test("a held PR in the range holds the release, by number", () => {
  expect(holdReasons({ files: [], heldPrs: [880] })[0]).toContain("#880");
  expect(
    holdReasons({ files: ["src/lib/stripe/client.ts"], heldPrs: [1] }),
  ).toHaveLength(2);
});
