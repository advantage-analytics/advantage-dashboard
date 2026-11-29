import { expect, test } from "@playwright/test";

import { decide, holdMarker, holdReasons } from "../scripts/release/decide.mjs";

const GREEN = {
  enabled: true,
  ahead: 3,
  released: false,
  verify: "success",
  cleared: false,
  byHand: false,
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

test("money, the database, serving and the release itself are confirmed by a person", () => {
  for (const file of [
    "supabase/migrations/20261129181001_season_points_batch.sql",
    "supabase/functions/generate-insights/index.ts",
    "src/app/api/billing/cancel/route.ts",
    "src/app/api/webhooks/stripe/route.ts",
    "src/app/api/credits/confirm/route.ts",
    "src/app/dashboard/settings/plan/page.tsx",
    "src/lib/services/billing/upgrade.ts",
    "src/lib/services/credits/packs.ts",
    "src/lib/billing/checkout-view.ts",
    "src/lib/stripe/client.ts",
    "src/components/dashboard/billing/plan-checkout-dialog.tsx",
    "src/proxy.ts",
    "vercel.json",
    "scripts/release/decide.mjs",
  ])
    expect(holdReasons({ files: [file], heldPrs: [] }), file).toMatchObject({
      reasons: [expect.stringContaining(file)],
      byHand: false,
    });
  expect(
    holdReasons({
      files: [
        "src/lib/services/labels/apply.ts",
        "tests/billing-upgrade.spec.ts",
        "docs/plans/2027-pricing.md",
      ],
      heldPrs: [],
    }),
  ).toEqual({ reasons: [], byHand: false });
});

test("a workflow change is merged by hand, confirmed or not", () => {
  const { reasons, byHand } = holdReasons({
    files: [".github/workflows/ci.yml"],
    heldPrs: [],
  });
  expect(byHand).toBe(true);
  expect(action({ reasons, byHand, cleared: true })).toBe("hold");
});

test("a held PR, or anything that could not be read, holds the release", () => {
  expect(holdReasons({ files: [], heldPrs: [880] }).reasons[0]).toContain(
    "#880",
  );
  expect(
    holdReasons({ files: [], heldPrs: [1], unknown: ["Too large."] }).reasons,
  ).toHaveLength(2);
});

test("a hold comment is tied to its commit and its reasons", () => {
  const marker = holdMarker("abc", ["one", "two"]);
  expect(holdMarker("abc", ["two", "one"])).toBe(marker);
  expect(holdMarker("abd", ["one", "two"])).not.toBe(marker);
  expect(holdMarker("abc", ["one", "two", "three"])).not.toBe(marker);
});
