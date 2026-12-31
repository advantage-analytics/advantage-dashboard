import { defineConfig } from "@playwright/test";

import { failureTrace } from "./tests/fixtures/failure-trace";
import { LIVE_DB_PROJECT, LIVE_DB_SPECS } from "./tests/fixtures/live-db-specs";

const liveSpecGlobs = LIVE_DB_SPECS.map((file) => `**/${file}`);

/**
 * `tests/database/` holds `node:test` files (`npm run test:database`). They
 * match Playwright's default pattern, and a `node:test` file runs as soon as it
 * is imported, so collecting them ran the whole PGlite suite inside the runner
 * process, where its failures were printed and then ignored.
 */
const NODE_TEST_FILES = "**/tests/database/**";

/**
 * The offline specs, cut by first letter into slices of similar length.
 *
 * A worker keeps every spec it has loaded (modules, VM contexts) until it
 * exits, and Playwright only replaces a worker when the project changes. As one
 * project the suite grew each of CI's four workers to 1.4 GB live and 3.3 GB of
 * heap on a 16 GB runner. Slices make the workers restart.
 * The last slice takes whatever the others do not, so no spec can fall out.
 */
const OFFLINE_SLICES = ["a", "b-k", "l", "m-r", "s"].map(
  (letters) =>
    new RegExp(`/[${letters}][^/]*\\.(spec|test)\\.[cm]?[jt]sx?$`, "i"),
);

/**
 * Playwright is this repo's only test runner. Most specs here are pure logic
 * tests over library code and never open a browser, so no `use.browserName`
 * or webServer is configured — adding one would make every run depend on
 * browser binaries that these tests do not need.
 *
 * Two kinds of project. `live-db` holds the specs that create auth users on a
 * live Supabase project and runs them one file at a time on one worker, so
 * their auth calls stay under the per-IP rate limits; the `offline-*` slices
 * are everything else, one worker per file and files side by side. `globalSetup` takes a
 * machine-wide lock before a run that may write, so two worktrees' live runs
 * queue instead of stacking — see `tests/fixtures/live-db-lock.ts`.
 */
export default defineConfig({
  testDir: "./tests",
  // One worker per file. Spreading a file's tests out made every worker load
  // it again, and rebuild its page in a browser spec: 2,600 loads for 833
  // files, and 39% of the suite's CPU time.
  fullyParallel: false,
  // Live specs share one Supabase project and Auth IP bucket. The CPU-based
  // default overlaps their already-concurrent fixture logins and database
  // writes, causing statement timeouts and exhausted auth retries. Run one
  // suite at a time; explicit race tests still issue concurrent operations.
  // CI has no Supabase keys, so its live specs skip and the `live-db`
  // project's own `workers: 1` is all they would need anyway; there the
  // offline suite gets every core instead of running 8000 tests serially.
  workers: process.env.CI ? "100%" : 1,
  reporter: process.env.CI
    ? [["dot"], ["./tests/fixtures/stall-reporter.ts"]]
    : "list",
  // CI only: a stalled run ends here and `stall-reporter` names the tests in
  // flight, while the 45-minute job still has time to keep its log. A green
  // run takes 16–29 min, depending on the runner (2026-12-28).
  globalTimeout: process.env.CI ? 35 * 60_000 : 0,
  // A failed test in CI keeps a trace, which ci.yml uploads. Read
  // `failure-trace.ts` before changing when: the upload is public.
  use: { trace: failureTrace(process.env) },
  globalSetup: "./tests/fixtures/live-db-lock.ts",
  projects: [
    {
      name: LIVE_DB_PROJECT,
      testMatch: liveSpecGlobs,
      workers: 1,
      fullyParallel: false,
    },
    ...OFFLINE_SLICES.map((testMatch, i) => ({
      name: `offline-${i + 1}`,
      testMatch: [testMatch],
      testIgnore: [...liveSpecGlobs, NODE_TEST_FILES],
    })),
    {
      name: `offline-${OFFLINE_SLICES.length + 1}`,
      testIgnore: [...liveSpecGlobs, NODE_TEST_FILES, ...OFFLINE_SLICES],
    },
  ],
});
