import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

/**
 * Production builds must not merge modules into one scope: it reordered
 * Mediabunny's circular imports and the library failed to load, hanging every
 * video upload on the live site (2026-12-05). The failure only shows in the
 * deployed build, so no spec here can reproduce it; this holds the setting,
 * and `/design/video-cut` on a Vercel preview is the real check.
 */
test("production builds keep scope hoisting off", () => {
  const config = readFileSync(resolve("next.config.ts"), "utf8");
  expect(config).toContain("turbopackScopeHoisting: false,");
});

test("the self-check page that proves a build's video code loads is still there", () => {
  const page = readFileSync(
    resolve("src/app/design/video-cut/video-cut-check.tsx"),
    "utf8",
  );
  expect(page).toContain('import("@/lib/video/container-frame-rate")');
  expect(page).toContain("prepareVideoForUpload(file, {");
});

test("the self-check is served by a production build on its own address only", () => {
  // A staged production build has to be checkable before it is promoted,
  // and the live domain must not serve the page.
  const page = readFileSync(
    resolve("src/app/design/video-cut/page.tsx"),
    "utf8",
  );
  expect(page).toContain('if (process.env.VERCEL_ENV === "production") {');
  expect(page).toContain("if (!isDeploymentHost(host)) notFound();");
  expect(page).toContain('host.split(":")[0].endsWith(".vercel.app")');
});
