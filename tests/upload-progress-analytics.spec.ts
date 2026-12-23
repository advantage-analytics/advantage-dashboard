import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { createLoader } from "./fixtures/vm-modules";

/**
 * `upload_progress` and how far a failed transfer got (2026-12-22): a 4.1 GB
 * upload was cancelled after 31 minutes and its only events were
 * `match_created` and `upload_failed step=after_create "Upload cancelled"`,
 * so a stall could not be told from a slow transfer the person gave up on.
 * The transfer now marks 25/50/75% once each, and `upload_failed` carries
 * the percent reached and the seconds since the transfer started.
 *
 * The real `upload-analytics.ts` through the vm loader, with posthog-js
 * recording each capture. No DOM, no network.
 */

type Capture = { event: string; properties: Record<string, unknown> };

const MB = 1024 * 1024;

function load() {
  const captures: Capture[] = [];
  const posthog = {
    capture: (event: string, properties: Record<string, unknown>) =>
      captures.push({ event, properties }),
  };
  const loader = createLoader({
    stubs: {
      "posthog-js": { __esModule: true, default: posthog },
      "@/lib/posthog-client": { isPostHogConfigured: true },
    },
  });
  const mod = loader.load(
    "src/components/dashboard/matches/new-match-wizard/upload-analytics.ts",
  ) as {
    trackTransferStarted: (matchId: string) => void;
    trackUploadProgress: (
      matchId: string,
      progress: {
        stage: "preparing" | "uploading";
        pct: number;
        bytesUploaded: number;
        bytesTotal: number;
      },
    ) => void;
    trackUploadFailed: (step: string, error: unknown, matchId?: string) => void;
    trackVideoRejected: (
      step: string,
      reason: null,
      error: unknown,
      file: { size: number; type: string },
    ) => void;
  };
  return { mod, captures };
}

const total = 4000 * MB;
const at = (pct: number, stage: "preparing" | "uploading" = "uploading") => ({
  stage,
  pct,
  bytesUploaded: Math.round((total * pct) / 100),
  bytesTotal: total,
});

test("each milestone is sent once, with sizes in MB and no file name", () => {
  const { mod, captures } = load();
  mod.trackTransferStarted("m1");
  for (const pct of [0.1, 10, 24.9, 25, 25.3, 49, 61.2, 62, 74.9, 80, 99]) {
    mod.trackUploadProgress("m1", at(pct));
  }
  const sent = captures.filter((c) => c.event === "upload_progress");
  expect(sent.map((c) => c.properties.milestone)).toEqual([25, 50, 75]);
  expect(sent[1].properties).toMatchObject({
    milestone: 50,
    percent_uploaded: 61,
    file_size_mb: 4000,
    bytes_uploaded_mb: 2448,
  });
  expect(typeof sent[1].properties.elapsed_sec).toBe("number");
  expect(Object.keys(sent[0].properties).sort()).toEqual([
    "bytes_uploaded_mb",
    "elapsed_sec",
    "file_size_mb",
    "milestone",
    "percent_uploaded",
  ]);
});

test("a jump past several milestones sends each one", () => {
  const { mod, captures } = load();
  mod.trackTransferStarted("m1");
  mod.trackUploadProgress("m1", at(80));
  expect(
    captures
      .filter((c) => c.event === "upload_progress")
      .map((c) => c.properties.milestone),
  ).toEqual([25, 50, 75]);
});

test("the in-browser cut's own percent is not the transfer's", () => {
  const { mod, captures } = load();
  mod.trackTransferStarted("m1");
  mod.trackUploadProgress("m1", at(90, "preparing"));
  expect(captures).toEqual([]);
});

test("progress for a match with no transfer sends nothing", () => {
  const { mod, captures } = load();
  mod.trackUploadProgress("other", at(60));
  expect(captures).toEqual([]);
});

test("a cancel mid-transfer says how far it got and how long it ran", () => {
  const { mod, captures } = load();
  mod.trackTransferStarted("m1");
  mod.trackUploadProgress("m1", at(37.8));
  // The window event hands over the sentence, not an Error.
  mod.trackUploadFailed("after_create", "Upload cancelled", "m1");
  const failed = captures.find((c) => c.event === "upload_failed");
  expect(failed?.properties).toMatchObject({
    step: "after_create",
    error_message: "Upload cancelled",
    percent_uploaded: 37,
  });
  expect(typeof failed?.properties.upload_elapsed_sec).toBe("number");
});

test("a failure before any transfer sends nulls, not zeroes", () => {
  const { mod, captures } = load();
  mod.trackUploadFailed("after_create", new Error("no row"), "m2");
  mod.trackVideoRejected("video_validation", null, new Error("bad"), {
    size: 10 * MB,
    type: "video/mp4",
  });
  const failed = captures.filter((c) => c.event === "upload_failed");
  expect(failed).toHaveLength(2);
  for (const f of failed) {
    expect(f.properties.percent_uploaded).toBeNull();
    expect(f.properties.upload_elapsed_sec).toBeNull();
  }
});

test("the flow hands every transfer progress event to the helper", () => {
  const flow = readFileSync(
    path.join(
      process.cwd(),
      "src/components/dashboard/matches/new-match-wizard/UploadMatchFlow.tsx",
    ),
    "utf8",
  );
  expect(flow).toMatch(
    /event\.kind === "progress"\)\s*trackUploadProgress\(event\.matchId, event\.progress\);/,
  );
});
