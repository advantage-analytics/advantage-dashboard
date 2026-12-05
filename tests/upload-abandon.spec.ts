import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

import {
  ABANDONED_UPLOAD_MESSAGE,
  abandonUploadPath,
  pageIsClosing,
} from "@/lib/services/splitstep/abandon-upload";

/**
 * Closing the tab that is uploading fails its job at once, instead of leaving
 * it "uploading" until the paused threshold (2026-12-03, Cj v Caleb: the tab
 * doing the work closed and the page said "uploading" for twenty minutes).
 */
const source = (path: string) => readFileSync(resolve(path), "utf8");

const ROUTE = "src/app/api/splitstep/jobs/[jobId]/abandon/route.ts";
const SUBMIT = "src/lib/services/splitstep/submit-match-video.ts";

test("a page leaving for the back/forward cache is not a closed tab", () => {
  expect(pageIsClosing({ persisted: false })).toBe(true);
  expect(pageIsClosing({ persisted: true })).toBe(false);
});

test("the path names the job, encoded", () => {
  expect(abandonUploadPath("00000000-0000-4000-8000-000000000001")).toBe(
    "/api/splitstep/jobs/00000000-0000-4000-8000-000000000001/abandon",
  );
  expect(abandonUploadPath("a/b")).toBe("/api/splitstep/jobs/a%2Fb/abandon");
});

test("the request outlives the page", () => {
  const helper = source("src/lib/services/splitstep/abandon-upload.ts");
  expect(helper).toContain("keepalive: true");
  expect(ABANDONED_UPLOAD_MESSAGE).toMatch(/Upload the video again\.$/);
});

test("the route writes as the user, onto their own job, and only while it is still uploading", () => {
  const route = source(ROUTE);
  expect(route).toContain("checkSameOrigin(request, [siteUrl()])");
  expect(route).toContain('from "@/lib/supabase/server"');
  expect(route).not.toMatch(/createAdminClient|lazyAdminClient/);
  expect(route).toContain('.eq("created_by", user.id)');
  // Never over a job that got past uploading: it has its video.
  expect(route).toContain('.in("status", ["pending", "uploading"])');
});

test("the upload adds the close signal with its unload guard and removes it in both places the guard comes off", () => {
  const submit = source(SUBMIT);
  expect(submit).toContain(
    'window.addEventListener("pagehide", handlePageHide);',
  );
  expect(
    submit.split('window.removeEventListener("pagehide", handlePageHide);')
      .length - 1,
  ).toBe(2);
  expect(
    submit.split(
      'window.removeEventListener("beforeunload", handleBeforeUnload);',
    ).length - 1,
  ).toBe(2);
});
