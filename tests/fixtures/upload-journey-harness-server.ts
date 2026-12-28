import { resolve } from "node:path";

import { startStyledHarness } from "./viz-styled-harness-server";

/**
 * Serves `upload-journey-harness.tsx`: the real upload wizard in a bundle,
 * with every module that holds a server action answered in the page by
 * `upload-journey-actions-mock.ts`. A spec routes the network itself.
 */
export function startUploadJourneyHarness() {
  return startStyledHarness("tests/fixtures/upload-journey-harness.tsx", {
    alias: Object.fromEntries(
      [
        "@/lib/wizard/actions",
        "@/lib/wizard/duplicate-match",
        "@/lib/workspace/actions",
        "@/lib/schedule/actions",
        "@/components/dashboard/team/roster-actions",
        "@/app/admin/uploads/new/target-actions",
        // Imported by a relative path as well, which only a file path matches.
        resolve("src/components/dashboard/team/roster-actions.ts"),
      ].map((module) => [
        module.startsWith("@/") ? `${module}$` : module,
        resolve("tests/fixtures/upload-journey-actions-mock.ts"),
      ]),
    ),
  });
}
