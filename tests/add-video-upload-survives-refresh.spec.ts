import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

/**
 * Two faults that together stalled re-uploads on 2026-12-03 (Cj v Caleb,
 * jobs c4f13717 and 50049fe8).
 *
 * 1. `/dashboard/matches/new?match=` server-redirected a match with a live job
 *    to its match page. The wizard refreshes that page 300 ms after it saves,
 *    by when the match carries the job it just created, so the redirect moved
 *    the uploading tab off the screen that shows the cut. The live-job case is
 *    now a `closedHref` the flow reads once, as a closed scouting refill is.
 * 2. The trim heartbeat was a bare `void builder`. A Supabase query builder is
 *    lazy, so it never sent, and a cut past fifteen minutes was reaped as a
 *    closed tab mid-cut.
 */
const source = (path: string) => readFileSync(resolve(path), "utf8");

test.describe("add video to an existing match", () => {
  test("a live job closes the wizard by prop, never by a server redirect", () => {
    const target = source("src/lib/data/add-video-server.ts");
    expect(target).toMatch(
      /analysis\.status !== "failed"\)\s*\{\s*return \{ kind: "closed", href: matchHref \};/,
    );

    const page = source("src/app/dashboard/matches/new/page.tsx");
    expect(page).toMatch(
      /target\.kind === "closed"\)\s*\{\s*return <UploadMatchFlow closedHref=\{target\.href\} \/>;/,
    );
  });

  test("the flow reads its closed link only when it opens", () => {
    const flow = source(
      "src/components/dashboard/matches/new-match-wizard/UploadMatchFlow.tsx",
    );
    expect(flow).toMatch(
      /const \[closedAtOpen\] = useState\(closedHref \?\? null\);/,
    );
  });
});

test.describe("trim heartbeat", () => {
  test("is sent, not just built", () => {
    const submit = source("src/lib/services/splitstep/submit-match-video.ts");
    const start = submit.indexOf("const heartbeat = window.setInterval(");
    expect(start).toBeGreaterThan(-1);
    const body = submit.slice(start, submit.indexOf("}, 60_000);", start));
    expect(body).toContain("upload_progress_percent: 0");
    expect(body).toMatch(/\.then\(/);
  });
});

test.describe("a closed visit", () => {
  const flow = () =>
    source(
      "src/components/dashboard/matches/new-match-wizard/UploadMatchFlow.tsx",
    );

  test("sends no upload_started: nothing was started", () => {
    const src = flow();
    const effect = src.slice(
      src.indexOf("useLayoutEffect(() => {"),
      src.indexOf("}, [runId, initialProvider, closedAtOpen]);"),
    );
    expect(effect).toContain("if (closedAtOpen) return;");
    expect(effect.indexOf("if (closedAtOpen) return;")).toBeLessThan(
      effect.indexOf("trackUploadStarted("),
    );
  });

  test("draws the match page's own loading frame, announced, never an empty page", () => {
    const src = flow();
    expect(src).not.toContain("if (closedAtOpen) return null;");
    expect(src).toMatch(
      /if \(closedAtOpen\) \{\s*return \(\s*<PendingFrame\s+label="match"/,
    );
    // The same frame as the match route group's loading.tsx.
    const loading = source("src/app/dashboard/matches/(detail)/loading.tsx");
    expect(loading).toContain('<PendingFrame label="match"');
    expect(loading).toContain('className="h-[calc(100dvh-var(--header-h))]"');
    expect(src).toContain('className="h-[calc(100dvh-var(--header-h))]"');
  });
});
