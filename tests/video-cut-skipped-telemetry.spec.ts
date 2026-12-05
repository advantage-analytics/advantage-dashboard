import { expect, test } from "@playwright/test";
import {
  reportTrimSkip,
  trimSkipProperties,
  type VideoCutSkippedEvent,
} from "@/lib/video/trim-telemetry";
import {
  describeDiscardedTrack,
  errorSignature,
  safeCodecId,
  safeErrorName,
  ShortWriteError,
  trimFailureCause,
} from "@/lib/video/trim-diagnostics";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  ALL_FORMATS,
  BufferSource,
  Conversion,
  Input,
  Mp4OutputFormat,
  NullTarget,
  Output,
} from "mediabunny";
import type { TrimSkipReason } from "@/lib/video/trim-plan";

/**
 * A match video that skips the in-browser cut goes up whole. The reason used
 * to reach only the uploader's console — Jerry Shi v JR (2026-11-25) went up
 * as a raw 5.3 GB file and took hours to explain. These pin that every skip
 * but `whole-clip` sends `video_cut_skipped` naming its reason.
 */

const CONTEXT = {
  surface: "wizard" as const,
  matchId: "11111111-1111-1111-1111-111111111111",
  jobId: "22222222-2222-2222-2222-222222222222",
  fileSizeBytes: 5.3 * 1024 * 1024 * 1024,
};

function capture() {
  const sent: { event: string; properties: VideoCutSkippedEvent }[] = [];
  return {
    sent,
    send: (event: string, properties: VideoCutSkippedEvent) => {
      sent.push({ event, properties });
    },
  };
}

const SKIPS: Exclude<TrimSkipReason, "whole-clip">[] = [
  "no-opfs",
  "no-quota",
  "unsupported",
  "no-encoder",
  "failed",
];

for (const reason of SKIPS) {
  test(`a "${reason}" skip emits video_cut_skipped with its reason`, () => {
    const { sent, send } = capture();
    reportTrimSkip({ reason }, CONTEXT, send);
    expect(sent).toEqual([
      {
        event: "video_cut_skipped",
        properties: {
          surface: "wizard",
          reason,
          failure_cause: null,
          error_name: null,
          error_signature: null,
          match_id: CONTEXT.matchId,
          job_id: CONTEXT.jobId,
          file_size_mb: 5427.2,
          discarded_tracks: [],
          discarded_summary: null,
        },
      },
    ]);
  });
}

test("a whole-clip window is the normal no-cut case and sends nothing", () => {
  const { sent, send } = capture();
  reportTrimSkip({ reason: "whole-clip" }, CONTEXT, send);
  expect(sent).toEqual([]);
  expect(trimSkipProperties({ reason: "whole-clip" }, CONTEXT)).toBeNull();
});

test("the tracks Mediabunny would drop travel with the event", () => {
  const properties = trimSkipProperties(
    {
      reason: "unsupported",
      discarded: [
        {
          type: "audio",
          codec: null,
          codec_id: "apac",
          reason: "unknown_source_codec",
        },
        {
          type: "video",
          codec: "hevc",
          codec_id: "hvc1",
          reason: "undecodable_source_codec",
        },
      ],
    },
    { ...CONTEXT, surface: "attachment", jobId: undefined },
  );
  expect(properties).toMatchObject({
    surface: "attachment",
    job_id: null,
    discarded_tracks: [
      {
        type: "audio",
        codec: null,
        codec_id: "apac",
        reason: "unknown_source_codec",
      },
      {
        type: "video",
        codec: "hevc",
        codec_id: "hvc1",
        reason: "undecodable_source_codec",
      },
    ],
    discarded_summary:
      "audio:apac:unknown_source_codec,video:hevc:undecodable_source_codec",
  });
});

test("a send that throws never stops the upload", () => {
  expect(() =>
    reportTrimSkip({ reason: "failed" }, CONTEXT, () => {
      throw new Error("posthog down");
    }),
  ).not.toThrow();
});

// Real bytes, so these hold what `getInternalCodecId` returns: a second audio
// track in a codec Mediabunny doesn't know. `apac` is that same file with the
// track's sample entry relabelled to the iPhone's.
for (const codecId of ["ima4", "apac"]) {
  test(`a track Mediabunny can't name is named by its container id (${codecId})`, async () => {
    const bytes = readFileSync(
      resolve(__dirname, "fixtures/match-video/extra-audio.mov"),
    );
    const relabelled = Buffer.from(
      bytes.toString("latin1").replaceAll("ima4", codecId),
      "latin1",
    );
    const conversion = await Conversion.init({
      input: new Input({
        source: new BufferSource(relabelled),
        formats: ALL_FORMATS,
      }),
      output: new Output({
        format: new Mp4OutputFormat({ fastStart: false }),
        target: new NullTarget(),
      }),
      tracks: "all",
      copy: { mode: "forced", shiftTolerance: 0, boundaryPolicy: "expand" },
      showWarnings: false,
    });
    expect(
      await Promise.all(conversion.discardedTracks.map(describeDiscardedTrack)),
    ).toEqual([
      {
        type: "audio",
        codec: null,
        codec_id: codecId,
        reason: "unknown_source_codec",
      },
    ]);
  });
}

test("a codec id that isn't codec-shaped is dropped", () => {
  expect(safeCodecId("apac")).toBe("apac");
  expect(safeCodecId("A_AAC/MPEG4/LC")).toBe("A_AAC/MPEG4/LC");
  expect(safeCodecId(85)).toBe("85");
  expect(safeCodecId("raw ")).toBe("raw");
  expect(safeCodecId("    ")).toBeNull();
  expect(safeCodecId("My match.mov")).toBeNull();
  expect(safeCodecId("a".repeat(25))).toBeNull();
  expect(safeCodecId(new Uint8Array([1]))).toBeNull();
  expect(safeCodecId(null)).toBeNull();
});

test("a failure's cause comes from the error's type, never its message", () => {
  const named = (name: string) =>
    Object.assign(new Error("secret-file.mov"), { name });
  expect(trimFailureCause(new ShortWriteError(1, 2, 3))).toBe("short-write");
  expect(trimFailureCause(new DOMException("x", "QuotaExceededError"))).toBe(
    "storage-full",
  );
  expect(trimFailureCause(named("NotReadableError"))).toBe("storage-access");
  expect(trimFailureCause(named("EncodingError"))).toBe("codec-error");
  expect(trimFailureCause(named("InvalidStateError"))).toBe("other");
  expect(trimFailureCause(named("secret-file.mov"))).toBe("other");
  expect(trimFailureCause("secret-file.mov")).toBe("other");
});

test("the cause travels with a failed skip, and nothing off the allowlist does", () => {
  const track = {
    type: "audio",
    codec: null,
    codec_id: "apac",
    reason: "unknown_source_codec",
    name: "secret-file.mov",
  };
  const properties = trimSkipProperties(
    { reason: "failed", cause: "short-write", discarded: [track] },
    CONTEXT,
  );
  expect(properties?.failure_cause).toBe("short-write");
  expect(JSON.stringify(properties)).not.toContain("secret-file");
});

test("the worker sends a cause when the picked file can't be read", () => {
  // The worker runs only in a browser; this keeps the cause wired to the skip.
  const worker = readFileSync(
    resolve(__dirname, "../src/lib/video/trim.worker.ts"),
    "utf8",
  );
  expect(worker).toMatch(
    /computeDuration\(\);\s*\} catch \(error\) \{[^}]*reason: "unsupported",\s*cause: trimFailureCause\(error\)/,
  );
});

// Watson Dong v Sean Park (2026-12-04) logged `failed`/`other`: Mediabunny's
// errors are a plain `Error`, so the cause alone named nothing.
test("an error's message travels as words, without the file's name or numbers", () => {
  const fileName =
    "Save My Play Stream - Bates College Wallach Tennis Center.mp4";
  expect(
    errorSignature(
      "Timestamps cannot be smaller than the largest timestamp of the previous GOP (a GOP begins with a key packet and ends right before the next key packet). Got 94.17907427777754s, but largest timestamp is 94.17971872222188s.",
      fileName,
    ),
  ).toBe(
    "timestamps cannot be smaller than the largest timestamp of the previous gop a gop begins with a key",
  );
  const quoted = errorSignature(
    `Could not read /Users/someone/Downloads/${fileName} (error 42)`,
    fileName,
  );
  expect(quoted).toBe("could not read");
  for (const word of [
    "users",
    "someone",
    "downloads",
    "bates",
    "wallach",
    "mp",
  ]) {
    expect(quoted).not.toContain(word);
  }
  // A folder's name with spaces in it: no word of it survives, nor anything
  // after the path, since no character reliably ends one.
  const spaced = errorSignature(
    "Could not open /Volumes/Sean Park Tennis/match.mp4 (O'Neil's copy) twice",
    fileName,
  );
  expect(spaced).toBe("could not open");
  expect(
    errorSignature("Failed at C:\\Users\\Jo Ann Smith\\clip.mov", fileName),
  ).toBe("failed at");
  expect(
    errorSignature("Fetch failed for https://example.com/a b c", fileName),
  ).toBe("fetch failed for");
  expect(errorSignature("", fileName)).toBeNull();
  expect(errorSignature(undefined, fileName)).toBeNull();
  expect(errorSignature("12345 !!!", fileName)).toBeNull();
  expect(
    errorSignature("a ".repeat(200), fileName)?.length,
  ).toBeLessThanOrEqual(100);
});

test("only a name shaped like an error's travels", () => {
  expect(safeErrorName("Error")).toBe("Error");
  expect(safeErrorName("TypeError")).toBe("TypeError");
  expect(safeErrorName("QuotaExceededError")).toBe("QuotaExceededError");
  expect(safeErrorName("secret-file.mov")).toBeNull();
  expect(safeErrorName("My Match Error")).toBeNull();
  expect(safeErrorName(undefined)).toBeNull();
});

test("the error's name and signature travel with a failed skip", () => {
  const properties = trimSkipProperties(
    {
      reason: "failed",
      cause: "other",
      errorName: "Error",
      errorSignature: "timestamps cannot be smaller",
    },
    CONTEXT,
  );
  expect(properties).toMatchObject({
    failure_cause: "other",
    error_name: "Error",
    error_signature: "timestamps cannot be smaller",
  });
  expect(trimSkipProperties({ reason: "no-opfs" }, CONTEXT)).toMatchObject({
    error_name: null,
    error_signature: null,
  });
});
