import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { INTENT_DWELL_MS } from "@/components/dashboard/shared/intent-link";

/**
 * Home's Latest matches prefetch on intent, not on sight. With a plain
 * `<Link>` Next prefetched all six rows as Home appeared, and each prefetch
 * rendered that match page's layout on the server: 114 database requests a
 * Home load instead of 40. Read from source, because the list is a server
 * component and the prefetch lives in the browser.
 */

const read = (file: string) =>
  readFileSync(path.join(process.cwd(), file), "utf8");

test("Home's match rows are IntentLinks, never eager Links", () => {
  const list = read("src/components/dashboard/home-feed/latest-matches.tsx");
  expect(list).toMatch(
    /<IntentLink\s+key=\{match\.id\}\s+href=\{`\/dashboard\/matches\/\$\{match\.id\}`\}/,
  );
  expect(list).not.toMatch(
    /<Link\s+key=\{match\.id\}\s+href=\{`\/dashboard\/matches\/\$\{match\.id\}`\}/,
  );
});

test("IntentLink never prefetches on sight, and waits for the pointer to rest", () => {
  const link = read("src/components/dashboard/shared/intent-link.tsx");
  expect(link).toContain("prefetch={false}");
  expect(link).toContain("setTimeout(prefetch, INTENT_DWELL_MS)");
  expect(INTENT_DWELL_MS).toBeGreaterThanOrEqual(80);
  expect(INTENT_DWELL_MS).toBeLessThanOrEqual(200);
});
