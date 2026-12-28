import { existsSync, readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

/**
 * `/admin/labels/[sessionId]`: the way to the match's report and the way back.
 * Read off the page's source, since the page is an async Server Component the
 * offline harness does not render.
 */

const source = readFileSync(
  "src/app/admin/labels/[sessionId]/page.tsx",
  "utf8",
);

test("the ⋯ links the session's own player report", () => {
  expect(source).toContain(
    "href: `/admin/matches/${encodeURIComponent(session.matchId)}`",
  );
  expect(source).toContain('label: "Player report"');
});

test("leaving the points goes to the Labels board; no page sits underneath", () => {
  expect(source).toContain(
    'exit={{ href: "/admin/labels", label: "Back to Labels" }}',
  );
  expect(existsSync("src/components/admin/labels/label-dashboard.tsx")).toBe(
    false,
  );
});
