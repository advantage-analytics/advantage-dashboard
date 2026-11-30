import { expect, test } from "@playwright/test";

import { releaseBlock, withBlock } from "../scripts/release/body.mjs";

const TIP = "bb69c8ff9d9ae3890ffeebeb6159dc9348915c86";
const block = (files: string[] = [], notes: string[] = []) =>
  releaseBlock({
    prs: [{ number: 879, title: "fix(labels): keep landings flagged" }],
    files,
    tip: TIP,
    notes,
  });

test("it lists what is waiting and the commit that passed", () => {
  const text = block(["src/lib/services/labels/apply.ts"]);
  expect(text).toContain("**1 PR waiting**");
  expect(text).toContain("- fix(labels): keep landings flagged (#879)");
  expect(text).toContain("- nothing flagged");
  expect(text).toContain("bb69c8ff9");
});

test("what a person looks at first is named", () => {
  for (const [file, say] of [
    [
      "supabase/migrations/20261129181001_season_points_batch.sql",
      "migrations",
    ],
    ["supabase/functions/generate-insights/index.ts", "Edge Functions"],
    ["src/app/api/billing/cancel/route.ts", "billing"],
    ["src/app/api/webhooks/stripe/route.ts", "billing"],
    ["src/lib/billing/checkout-view.ts", "billing"],
    ["src/lib/services/billing/upgrade.ts", "billing"],
    ["src/components/dashboard/billing/plan-checkout-dialog.tsx", "billing"],
    ["src/app/api/webhooks/splitstep/route.ts", "cron jobs and webhooks"],
    ["src/proxy.ts", "how the site is served"],
    [".github/workflows/ci.yml", "GitHub workflows"],
  ]) {
    const text = block([file]);
    expect(text, file).toContain(`- ${say}`);
    expect(text, file).not.toContain("nothing flagged");
  }
  expect(block(["tests/billing-upgrade.spec.ts"])).toContain("nothing flagged");
  expect(block([], ["`main` has changes of its own"])).toContain(
    "- `main` has changes of its own",
  );
});

test("only its own block changes: a gate's verdict survives", () => {
  const first = withBlock("", block());
  const noted = `${first}\n\n## /pr-check full: ready`;
  const next = withBlock(noted, block(["src/proxy.ts"]));
  expect(next).toContain("## /pr-check full: ready");
  expect(next).toContain("how the site is served");
  expect(next).not.toContain("nothing flagged");
  // A second update of the same facts changes nothing.
  expect(withBlock(next, block(["src/proxy.ts"]))).toBe(next);
  // A PR somebody opened by hand keeps its text, under the block.
  expect(withBlock("Opened by hand.", block())).toMatch(/Opened by hand\.$/);
  expect(withBlock(null, block())).toBe(block());
});

test("a title cannot mention anybody or end the block", () => {
  for (const title of [
    "x <!-- release:end --> @someone\ny",
    "x <!<!---- release:end ---->>",
  ]) {
    const text = releaseBlock({
      prs: [{ number: 1, title }],
      files: [],
      tip: TIP,
    });
    expect(text.match(/<!-- release:end -->/g), title).toHaveLength(1);
    expect(text).not.toContain("@someone");
    expect(withBlock(text, block()), title).toBe(block());
  }
});
