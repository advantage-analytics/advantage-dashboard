import { expect, test } from "@playwright/test";

import {
  LABEL_NEWS,
  LABEL_NEWS_AT,
  LABEL_TOUR_STEPS,
  labelFirstRun,
} from "@/lib/labels/first-run";
import { LABEL_SHORTCUT_GROUPS } from "@/components/admin/labels/label-shortcuts";

const nobody = { tourDoneAt: null, newsSeenAt: null, workedBefore: false };
const after = "2027-01-02T00:00:00Z";

test("a first login gets the tour until it is finished or skipped", () => {
  expect(labelFirstRun(nobody)).toBe("tour");
  expect(labelFirstRun({ ...nobody, tourDoneAt: after })).toBeNull();
});

test("someone who worked before the news gets the news once, never the tour", () => {
  const known = { ...nobody, workedBefore: true };
  expect(labelFirstRun(known)).toBe("news");
  expect(labelFirstRun({ ...known, newsSeenAt: after })).toBeNull();
  // Closed an older list: this one is still new to them.
  expect(
    labelFirstRun({
      ...known,
      newsSeenAt: new Date(Date.parse(LABEL_NEWS_AT) - 1).toISOString(),
    }),
  ).toBe("news");
});

test("every key named is one the console reads", () => {
  const read = new Set(
    LABEL_SHORTCUT_GROUPS.flatMap((group) =>
      group.items.map((s) => s.keys.join("").replace("enter", "↵")),
    ),
  );
  const named = [
    ...LABEL_TOUR_STEPS,
    ...LABEL_NEWS.flatMap((group) => group.items),
  ].flatMap((item) => (item.keys ?? []).map((hint) => hint.keys));
  expect(named.length).toBeGreaterThan(0);
  // Shift is held while the court is clicked: listed with the click.
  for (const keys of named)
    expect(read.has(keys) || read.has(`${keys}click`), keys).toBe(true);
});
