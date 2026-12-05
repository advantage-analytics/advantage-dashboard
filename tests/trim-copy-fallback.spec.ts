import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

import { reportTrimFallback } from "@/lib/video/trim-telemetry";

/**
 * When the browser's re-encode gives up part-way, the window is cut by copying
 * instead of the whole recording going up (2026-12-03: Safari failed a
 * 2048×1536 HEVC camera file with `codec-error` four times; each upload was
 * the full 66 minutes). `video-trim-plan.spec.ts` pins `copyOnly`'s decisions;
 * this pins the retry's wiring and its event.
 */
const source = (path: string) => readFileSync(resolve(path), "utf8");

test("the fallback is reported with its cause, ids and size, and nothing else", () => {
  const sent: unknown[] = [];
  reportTrimFallback(
    "codec-error",
    {
      surface: "wizard",
      matchId: "m1",
      jobId: "j1",
      fileSizeBytes: 58_000_000,
    },
    (event, properties) => sent.push({ event, properties }),
  );
  expect(sent).toEqual([
    {
      event: "video_cut_fell_back",
      properties: {
        surface: "wizard",
        failure_cause: "codec-error",
        match_id: "m1",
        job_id: "j1",
        file_size_mb: expect.any(Number),
      },
    },
  ]);
});

test("a send that throws never reaches the upload", () => {
  expect(() =>
    reportTrimFallback(
      "codec-error",
      { surface: "wizard", matchId: null, fileSizeBytes: 1 },
      () => {
        throw new Error("analytics down");
      },
    ),
  ).not.toThrow();
});

test("the retry runs only after a re-encode that started and failed, and copies", () => {
  const trim = source("src/lib/video/trim.ts");
  expect(trim).toContain(
    '!prepared.trimmed && prepared.reason === "failed" && transcoding',
  );
  expect(trim).toContain("copyOnly: true");
  // A copy that also fails keeps the original failure, which is reported as
  // the skip it is.
  expect(trim).toContain(
    "prepared = copied.trimmed ? { ...copied, fellBackFrom: failure } : prepared;",
  );
  const worker = source("src/lib/video/trim.worker.ts");
  expect(worker).toContain("copyOnly: msg.copyOnly,");
});

test("the upload reports a fallback cut", () => {
  const submit = source("src/lib/services/splitstep/submit-match-video.ts");
  expect(submit).toContain("if (prepared.fellBackFrom) {");
  expect(submit).toContain("reportTrimFallback(prepared.fellBackFrom, {");
});

test("a fallback copy over the limit is not sent back to the re-encode that just failed", () => {
  const trim = source("src/lib/video/trim.ts");
  const block = trim.slice(
    trim.indexOf('prepared.mode === "remux" &&'),
    trim.indexOf("forceReencode: true,"),
  );
  expect(block).toContain("!prepared.fellBackFrom &&");
});
