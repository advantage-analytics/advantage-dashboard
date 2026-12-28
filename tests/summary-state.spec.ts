import { expect, test } from "@playwright/test";

import { WRITING_MS, summaryStateOf } from "@/lib/data/summary-state";

/** What the summary card's foot says, from the mark a check leaves. */
const AT = "2026-12-26T12:00:00.000Z";
const at = Date.parse(AT);

test("a summary with no mark is current, and a new one has none", () => {
  expect(summaryStateOf(null)).toBe("current");
  expect(summaryStateOf({ summary: "You won." })).toBe("current");
});

test("behind the fixes, being written, and given up on", () => {
  expect(summaryStateOf({ outdated: { at: AT } }, at)).toBe("outdated");
  const writing = { outdated: { at: AT, writing: AT } };
  expect(summaryStateOf(writing, at + 1000)).toBe("writing");
  expect(summaryStateOf(writing, at + WRITING_MS + 1000)).toBe("outdated");
});
