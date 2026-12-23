/**
 * Advantage Intelligence video requirements — boundary fixtures.
 *
 * These drive the validator's thresholds from constructed `VideoProbe` values
 * rather than real clips. That is not a shortcut: `VideoProbe` is a plain
 * interface, there is no ffmpeg on the build machines, and the repository holds
 * no video fixtures — a spec that had to decode a file could not run in CI.
 * What is therefore NOT covered here is `probeVideo()` itself reading a real
 * file; only the accept/reject decision made from what it reports.
 *
 * Every number asserted below is read from `splitstep/config.ts`, so a
 * renegotiated limit moves the test with the constant instead of leaving a
 * stale literal behind. The provider-documentation side of each boundary is
 * named in the test titles — see
 * work/upload-flow-refinements/01_brief/output/brief.md §"Also consulted".
 */

import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import {
  checkVideoFileBasics,
  effectiveFps,
  evaluateVideoProbe,
  formatProbeFps,
  UNREADABLE_VIDEO_MESSAGE,
  undecodableContainerWarning,
  validateSplitStepVideo,
} from "@/lib/services/upload/validators/splitstep-validator";
import { videoExtensionFor } from "@/lib/services/splitstep/object-keys";
import {
  ACCEPTED_VIDEO_EXTENSIONS,
  MAX_VIDEO_SIZE_BYTES,
  MIN_CONTAINER_AVERAGE_FPS,
  MIN_TRIM_DURATION_SECONDS,
  MIN_VIDEO_FPS,
  MIN_VIDEO_HEIGHT,
  MIN_VIDEO_WIDTH,
  PROVIDER_DISPLAY_NAME,
  RECOMMENDED_CONTAINER_AVERAGE_FPS,
  RECOMMENDED_VIDEO_FPS,
} from "@/lib/services/splitstep/config";
import type { VideoProbe } from "@/lib/video/probe";

/** A file that clears every check, so each test varies exactly one field. */
function probe(overrides: Partial<VideoProbe> = {}): VideoProbe {
  return {
    width: MIN_VIDEO_WIDTH,
    height: MIN_VIDEO_HEIGHT,
    durationSeconds: 45 * 60,
    fps: RECOMMENDED_VIDEO_FPS,
    mimeType: "video/mp4",
    sizeBytes: 3_000_000_000,
    ...overrides,
  };
}

test.describe("size boundary — the 'under 16,000,000,000 bytes' limit", () => {
  test("accepts the largest permitted file and refuses the first byte over", () => {
    expect(
      checkVideoFileBasics({ name: "m.mp4", size: MAX_VIDEO_SIZE_BYTES }),
    ).toBeNull();

    const over = checkVideoFileBasics({
      name: "m.mp4",
      size: MAX_VIDEO_SIZE_BYTES + 1,
    });
    expect(over?.success).toBe(false);
    expect(over?.error).toContain("16.0 GB");
  });

  test("a refusal names two different figures the user can act on", () => {
    // Regression: rendered in binary GB, a file just over the cap read "Video
    // is 7.5 GB. The maximum is 7.5 GB." (at the old 8 GB cap) — the same
    // number twice, and neither of them the "Under N GB" beside the drop zone.
    const result = checkVideoFileBasics({
      name: "m.mp4",
      size: 16_100_000_000,
    });
    expect(result?.error).toContain("This video is 16.1 GB");
    expect(result?.error).toContain("maximum is 16.0 GB");
  });
});

test.describe("over the limit — shrunk in the tab when it can be", () => {
  const big = { sizeBytes: 23_000_000_000, videoCodec: "avc" };

  test("the upload wizard leaves an oversize file to the probe", () => {
    expect(
      checkVideoFileBasics(
        { name: "m.mp4", size: 23_000_000_000 },
        { allowOversize: true },
      ),
    ).toBeNull();
  });

  test("a browser that can re-encode accepts it, and says it will compress", () => {
    const result = evaluateVideoProbe(probe({ ...big, canConvert: true }));
    expect(result.success).toBe(true);
    // A notice, not a warning: the requirement rows stay green.
    expect(result.warnings).toBeUndefined();
    const said = result.notices?.join(" ") ?? "";
    expect(said).toContain("This video is 23.0 GB, over the 16 GB limit");
    expect(said).toContain("Keep the tab open");
  });

  test("one that can't, or can't read it, refuses with the fix", () => {
    for (const canConvert of [false, null, undefined]) {
      const result = evaluateVideoProbe(probe({ ...big, canConvert }));
      expect(result.success).toBe(false);
      expect(result.error).toContain("over the 16 GB limit");
      expect(result.error).toContain("under the limit and add it again");
    }
    expect(
      evaluateVideoProbe(probe({ ...big, canConvert: false })).error,
    ).toContain("can't compress this video");
  });

  test("one grey notice however much there is to say", () => {
    // A phone's 4K HEVC, a few frames short of 30: the average joins the
    // frame rate's row, and only what this tab will do is a grey bar.
    for (const size of [{}, big]) {
      const result = evaluateVideoProbe(
        probe({
          ...size,
          videoCodec: "hevc",
          fps: 30,
          averageFps: 29.94,
          canConvert: true,
        }),
      );
      expect(result.notices).toHaveLength(1);
      expect(result.notices?.[0]).toContain("Keep the tab open");
      expect(result.notes?.[0]).toContain("29.94 fps");
    }
  });

  test("an oversize HEVC file is told once, not twice", () => {
    const result = evaluateVideoProbe(
      probe({ ...big, videoCodec: "hevc", canConvert: true }),
    );
    expect(result.warnings).toBeUndefined();
    expect(result.notices).toHaveLength(1);
  });
});

test.describe("container", () => {
  test("accepts every documented container, case-insensitively", () => {
    for (const ext of ACCEPTED_VIDEO_EXTENSIONS) {
      expect(
        checkVideoFileBasics({ name: `match${ext}`, size: 10 }),
      ).toBeNull();
      expect(
        checkVideoFileBasics({ name: `MATCH${ext.toUpperCase()}`, size: 10 }),
      ).toBeNull();
    }
  });

  test("MOV is accepted — the MP4 preference is not enforced as a rule", () => {
    expect(checkVideoFileBasics({ name: "match.mov", size: 10 })).toBeNull();
  });

  test("an unbuildable container is refused before any decode, and says what to send", () => {
    const result = checkVideoFileBasics({ name: "match.txt", size: 10 });
    expect(result?.success).toBe(false);
    for (const ext of ACCEPTED_VIDEO_EXTENSIONS) {
      expect(result?.error).toContain(ext);
    }
  });
});

test.describe("widened container allowlist — vendor accepts 'any container ffmpeg can decode'", () => {
  // The vendor's guide (https://splitstep.ai/api-docs.html) accepts any
  // container ffmpeg can decode, with MP4 (H.264) merely preferred. That set
  // is not enumerable, so ACCEPTED_VIDEO_EXTENSIONS is a practical allowlist
  // of containers a camera or phone actually produces — widened here past
  // mp4/mov to cover common phone and camera exports.
  const expectedWidenedSet = [".mp4", ".mov", ".m4v", ".avi", ".mkv", ".webm"];

  test("the allowlist covers exactly the practical camera/phone containers", () => {
    expect([...ACCEPTED_VIDEO_EXTENSIONS].sort()).toEqual(
      [...expectedWidenedSet].sort(),
    );
  });

  for (const ext of [".m4v", ".avi", ".mkv", ".webm"]) {
    test(`${ext} clears the pick-time validator and builds a storage key`, () => {
      const fileName = `match${ext}`;

      // Accepted at the pick-time gate...
      expect(checkVideoFileBasics({ name: fileName, size: 10 })).toBeNull();

      // ...and videoExtensionFor() — which the upload-url route relies on to
      // build the blob key — agrees rather than throwing. These two must
      // move together: widening one without the other is exactly the
      // pick-time-accept/upload-time-400 failure this fix removes.
      expect(videoExtensionFor(fileName)).toBe(ext);
    });
  }

  test("an unknown extension still throws from videoExtensionFor(), not just the validator", () => {
    expect(() => videoExtensionFor("match.txt")).toThrow(
      /Unsupported video container/,
    );
  });

  test("a renamed unknown extension (.txt) is still refused at pick time", () => {
    // "Anything ffmpeg can decode" is not enumerable — a genuinely
    // unrecognised container still fails fast, before any bytes move.
    const result = checkVideoFileBasics({ name: "notes.txt", size: 10 });
    expect(result?.success).toBe(false);
  });
});

test.describe("resolution boundary — the guide's 1080p minimum", () => {
  test("accepts exactly 1080p and refuses one pixel short on either axis", () => {
    expect(evaluateVideoProbe(probe()).success).toBe(true);

    for (const short of [
      { width: MIN_VIDEO_WIDTH - 1 },
      { height: MIN_VIDEO_HEIGHT - 1 },
    ]) {
      const result = evaluateVideoProbe(probe(short));
      expect(result.success).toBe(false);
      expect(result.error).toContain("1080p");
      // The refusal carries the probe, so the UI can show what was measured.
      expect(result.details?.video).toBeTruthy();
    }
  });

  test("a 720p clip is refused by the name people know it by, with the fix", () => {
    const result = evaluateVideoProbe(probe({ width: 1280, height: 720 }));
    expect(result.reason).toBe("resolution");
    expect(result.error?.startsWith("This video is 720p. ")).toBe(true);
    expect(result.error).toContain("download the original file, not a stream");
    expect(result.error).not.toMatch(
      /splitstep|swingvision|computer vision|playsight|cizr/i,
    );
  });

  test("an odd size quotes its dimensions against the full 1920×1080", () => {
    // 1080 tall but too narrow: "We need 1080p" would read as a pass.
    for (const [width, height] of [
      [MIN_VIDEO_WIDTH - 1, MIN_VIDEO_HEIGHT],
      [1440, 1080],
    ]) {
      const result = evaluateVideoProbe(probe({ width, height }));
      expect(result.reason).toBe("resolution");
      expect(result.error).toContain(`This video is ${width}×${height}.`);
      expect(result.error).toContain(
        `We need ${MIN_VIDEO_WIDTH}×${MIN_VIDEO_HEIGHT} or higher.`,
      );
      expect(result.error).not.toContain("We need 1080p");
    }
  });
});

test.describe("frame-rate boundary", () => {
  test("29.97 is accepted, whether or not it arrived already rounded", () => {
    // The guide's specification accepts 29.97; its error table describes
    // rejection below 29.9. The contradiction is left to the vendor — what is
    // settled is that 29.97 itself passes, at both layers.
    for (const fps of [29.97, 30]) {
      expect(evaluateVideoProbe(probe({ fps })).success).toBe(true);
    }
  });

  test("a rate genuinely under the floor is fatal and quotes the file's own rate", () => {
    const result = evaluateVideoProbe(probe({ fps: 24 }));
    expect(result.success).toBe(false);
    expect(result.reason).toBe("frame_rate");
    expect(result.error).toContain("24 fps");
    expect(result.error).toContain(`${MIN_VIDEO_FPS} fps`);
    // Re-exporting a stream can't add frames: the fix is the original.
    expect(result.error).toContain("ask for the original recording");
  });

  test("meeting the floor but not the preference is a note, not a warning", () => {
    // A fact about a file that passes. As a warning it turned nearly every
    // 30 fps upload yellow in the wizard; `notes` is drawn grey.
    const result = evaluateVideoProbe(probe({ fps: MIN_VIDEO_FPS }));
    expect(result.success).toBe(true);
    expect(result.warnings).toBeUndefined();
    expect(result.notes).toHaveLength(1);
    expect(result.notes?.[0]).toContain(`${RECOMMENDED_VIDEO_FPS} fps`);
  });

  test("the preferred rate passes with nothing to say", () => {
    expect(evaluateVideoProbe(probe()).warnings).toBeUndefined();
  });

  test("a whole-track average under 29.5 is refused, naming the average", () => {
    // A variable-rate MP4 that opens at 30 to the sample but averages well
    // under the floor over the whole track.
    const input = probe({ fps: 30, averageFps: 29.2 });
    const result = evaluateVideoProbe(input);
    expect(result.success).toBe(false);
    const error = result.error ?? "";
    expect(error).toContain("29.2 fps");
    // Lead-first: the strip sets the first sentence as the lead.
    expect(error.startsWith("Frame rate too low. ")).toBe(true);
    expect(result.reason).toBe("frame_rate_variable");
    expect(error).toContain(`${MIN_CONTAINER_AVERAGE_FPS} fps`);
    expect(error).toContain("constant 30 fps");
    expect(error).not.toMatch(/splitstep|swingvision/i);
    expect(formatProbeFps(input)).toBe("29.2 fps");
  });

  test("the three tiers: refused under 29.5, a note on the row up to 29.97, silent from 29.97", () => {
    // The constants are the spec; the literals are here so a silent change
    // to either one fails this test.
    expect(MIN_CONTAINER_AVERAGE_FPS).toBe(29.5);
    expect(RECOMMENDED_CONTAINER_AVERAGE_FPS).toBe(29.97);

    // 30000/1001 is 29.97003; the reader rounds to two decimals, so genuine
    // NTSC reads 29.97 and passes with nothing to say about its average.
    const ntsc = evaluateVideoProbe(probe({ fps: 30, averageFps: 29.97 }));
    expect(ntsc.success).toBe(true);
    expect(ntsc.warnings?.join(" ") ?? "").not.toContain("averages");

    // Jobs 45ff4bd7 (29.94) and b74a1e04 (29.95) live here, as do the four
    // phone recordings measured 2026-09-29 (29.74–29.94): accepted with one
    // note that names the average and says why it isn't 30 — no
    // warning, which would turn the requirement row yellow, and no second fps
    // line on top of it.
    for (const averageFps of [29.96, 29.95, 29.94, 29.8, 29.74, 29.5]) {
      const input = probe({ fps: 30, averageFps });
      const result = evaluateVideoProbe(input);
      expect(result.success, `${averageFps}`).toBe(true);
      expect(result.warnings, `${averageFps}`).toBeUndefined();
      expect(result.notes, `${averageFps}`).toEqual([
        `Averages ${averageFps} fps. Dropping a few frames is normal for phone recordings.`,
      ]);
      expect(result.notices, `${averageFps}`).toBeUndefined();
      expect(formatProbeFps(input)).toBe(`${averageFps} fps`);
    }

    expect(
      evaluateVideoProbe(probe({ fps: 30, averageFps: 29.49 })).success,
    ).toBe(false);
  });

  test("constant-rate footage and an unknown average are never refused on the average", () => {
    const cases: Array<[Partial<VideoProbe>, string]> = [
      [{ fps: 30, averageFps: 29.97 }, "30 fps"],
      [{ fps: 30, averageFps: 30 }, "30 fps"],
      [{ fps: 60, averageFps: 59.94 }, "60 fps"],
      [{ fps: 30, averageFps: null }, "30 fps"],
      [{ fps: 30 }, "30 fps"],
    ];
    for (const [overrides, shown] of cases) {
      const input = probe(overrides);
      const result = evaluateVideoProbe(input);
      expect(result.success).toBe(true);
      expect(result.error).toBeUndefined();
      expect(formatProbeFps(input)).toBe(shown);
    }
  });

  test("a low average is refused whatever the sample read", () => {
    expect(evaluateVideoProbe(probe({ fps: 24, averageFps: 24 })).success).toBe(
      false,
    );
    expect(evaluateVideoProbe(probe({ fps: 30, averageFps: 24 })).success).toBe(
      false,
    );
  });

  test("a known average overrides a low sample", () => {
    // Emon_RohanMurali_Harvard.mp4, 2026-09-29: whole-track average 29.94,
    // but the 20-frame sample at the start of the file read 29.2 (one dropped
    // frame) and the wizard refused it. Twenty frames are not a frame rate;
    // the container index covers every frame and decides.
    const p = probe({ fps: 29.2, averageFps: 29.94 });
    const result = evaluateVideoProbe(p);
    expect(result.success).toBe(true);
    expect(result.error).toBeUndefined();
    expect(result.warnings).toBeUndefined();
    expect(result.notes?.[0]).toContain("29.94 fps");
    expect(formatProbeFps(p)).toBe("29.94 fps");
    expect(effectiveFps(p)).toBe(30);

    // A constant-rate file the browser merely stuttered on: nothing to say.
    const steady = probe({ fps: 29.2, averageFps: 30 });
    expect(evaluateVideoProbe(steady).success).toBe(true);
    expect(evaluateVideoProbe(steady).warnings?.join(" ") ?? "").not.toContain(
      "29.2",
    );
    expect(formatProbeFps(steady)).toBe("30 fps");
  });

  test("with no average, the sample still refuses under the floor", () => {
    // Another container, or the read timed out: the sample is all there is.
    const result = evaluateVideoProbe(probe({ fps: 29.2, averageFps: null }));
    expect(result.success).toBe(false);
    expect(result.error).toContain("29.2 fps");
    expect(result.error).toContain(`${MIN_VIDEO_FPS} fps`);
  });

  // Browsers without requestVideoFrameCallback (Firefox) report no sampled
  // rate, but the container read still works — so the average stands in.
  test("with no sampled rate, a sub-29.5 average is still refused", () => {
    const p = probe({ fps: null, averageFps: 29.2 });
    const result = evaluateVideoProbe(p);

    expect(result.success).toBe(false);
    expect(result.error).toContain("29.2 fps");
    expect(result.error).toContain("constant 30 fps");
    expect(formatProbeFps(p)).toBe("29.2 fps");
  });

  test("with no sampled rate, an average in the 29.5–29.97 band is accepted with the one note", () => {
    const p = probe({ fps: null, averageFps: 29.94 });
    const result = evaluateVideoProbe(p);

    expect(result.success).toBe(true);
    expect(result.warnings).toBeUndefined();
    expect(result.notes).toHaveLength(1);
    expect(result.notes?.[0]).toContain("29.94 fps");
    expect(formatProbeFps(p)).toBe("29.94 fps");
  });

  test("a known average under the floor refuses even when the sample reads 30", () => {
    // A variable-rate MP4 that opens at 30 but averages 24 — the vendor
    // rejects it, so the verdict must not depend on whether the browser
    // could sample.
    const result = evaluateVideoProbe(probe({ fps: 30, averageFps: 24 }));

    expect(result.success).toBe(false);
    expect(result.error).toContain("24 fps");
  });

  test("with no sampled rate, an average under the floor is refused", () => {
    const result = evaluateVideoProbe(probe({ fps: null, averageFps: 24 }));

    expect(result.success).toBe(false);
    expect(result.error).toContain("24 fps");
  });

  test("a steady 25 fps recording is accepted with one warning", () => {
    // Event streams are 25 fps with no better original. The vendor completes
    // most and refuses some as "video is 25.00 fps", so the warning says both
    // that it may be rejected and that the hours come back.
    const cases: Array<Partial<VideoProbe>> = [
      { fps: 25, averageFps: 25 },
      { fps: null, averageFps: 25 },
      // Not MP4/MOV: the sample is all there is.
      { fps: 25, averageFps: null },
      // The browser dropped a frame of the 20 it sampled; the file did not.
      { fps: 23.8, averageFps: 25 },
    ];
    for (const overrides of cases) {
      const input = probe(overrides);
      const result = evaluateVideoProbe(input);
      const label = JSON.stringify(overrides);
      expect(result.success, label).toBe(true);
      expect(result.warnings, label).toEqual([
        `Recorded at 25 fps. ${PROVIDER_DISPLAY_NAME} may still reject it after it uploads. If it does, your hours come back.`,
      ]);
      expect(result.notes, label).toBeUndefined();
      expect(result.notices, label).toBeUndefined();
      expect(formatProbeFps(input), label).toBe("25 fps");
    }
  });

  test("a 25 fps recording that averages just under 25 is refused with a fix that works", () => {
    // The vendor's gate is 25.0, so 24.99 would upload only to be rejected.
    const result = evaluateVideoProbe(probe({ fps: 25, averageFps: 24.99 }));
    expect(result.success).toBe(false);
    expect(result.reason).toBe("frame_rate");
    expect(result.error).toContain("averages 24.99 fps");
    expect(result.error).toContain("constant 25 fps");
  });

  test("a steady 25 fps recording still has to be 1080p", () => {
    const result = evaluateVideoProbe(
      probe({ fps: 25, averageFps: 25, width: 1280, height: 720 }),
    );
    expect(result.success).toBe(false);
    expect(result.reason).toBe("resolution");
  });

  test("a constant 24 fps file is refused as recorded too low, not as variable", () => {
    // "Export at a constant 30 fps" only duplicates frames, so a steady rate
    // gets the first check's reason and fix.
    const cases: Array<[Partial<VideoProbe>, string]> = [
      [{ fps: 24, averageFps: 24 }, "24 fps"],
      [{ fps: 23.976, averageFps: 23.98 }, "24 fps"],
      [{ fps: null, averageFps: 24 }, "24 fps"],
    ];
    for (const [overrides, shown] of cases) {
      const result = evaluateVideoProbe(probe(overrides));
      const label = JSON.stringify(overrides);
      expect(result.success, label).toBe(false);
      expect(result.reason, label).toBe("frame_rate");
      expect(result.error, label).toContain(`This video is ${shown}.`);
      expect(result.error, label).toContain("ask for the original recording");
      expect(result.error, label).not.toContain("constant 30 fps");
    }
  });

  test("a variable-rate file under the floor keeps the export-at-constant-30 fix", () => {
    const cases: Array<Partial<VideoProbe>> = [
      { fps: 30, averageFps: 25 },
      { fps: 30, averageFps: 24 },
      { fps: 25, averageFps: 27.3 },
      { fps: null, averageFps: 27.3 },
    ];
    for (const overrides of cases) {
      const result = evaluateVideoProbe(probe(overrides));
      const label = JSON.stringify(overrides);
      expect(result.success, label).toBe(false);
      expect(result.reason, label).toBe("frame_rate_variable");
      expect(result.error, label).toContain("constant 30 fps");
    }
  });

  test("with no sampled rate, a constant 29.97 average passes and reads as 30", () => {
    const p = probe({ fps: null, averageFps: 29.97 });
    const result = evaluateVideoProbe(p);

    expect(result.success).toBe(true);
    expect(result.warnings?.join(" ") ?? "").not.toContain("can't measure");
    expect(formatProbeFps(p)).toBe("30 fps");
  });
});

test.describe("unknown metadata stays distinct from a known violation", () => {
  test("an unmeasurable frame rate warns, does not refuse, and does not read as a pass", () => {
    const result = evaluateVideoProbe(probe({ fps: null }));

    expect(result.success).toBe(true);
    expect(result.error).toBeUndefined();

    const warning = result.warnings?.[0] ?? "";
    expect(warning).toContain("couldn't be read");
    expect(warning).toContain(`${MIN_VIDEO_FPS} fps`);
    // Names who refuses the file if the guess is wrong — otherwise silence on
    // an unchecked requirement reads as permission.
    expect(warning).toContain(PROVIDER_DISPLAY_NAME);
    expect(warning).not.toContain("SplitStep");
  });

  test("an unknown duration is not treated as a too-short clip", () => {
    // `probeVideo` reports 0 for a duration the browser would not give (a
    // stream-ish MP4 with no usable header). Zero is "unknown", not "0s".
    expect(evaluateVideoProbe(probe({ durationSeconds: 0 })).success).toBe(
      true,
    );
  });

  test("unknown frame rate does not suppress a violation the file does show", () => {
    const result = evaluateVideoProbe(
      probe({ fps: null, width: 640, height: 360 }),
    );
    expect(result.success).toBe(false);
    expect(result.error).toContain("1080p");
  });
});

test.describe("a portrait recording", () => {
  test("is told to turn the camera, not to record at 1080p again", () => {
    const result = evaluateVideoProbe(probe({ width: 1080, height: 1920 }));
    expect(result.reason).toBe("resolution");
    expect(
      result.error?.startsWith("This video is 1080×1920, filmed upright. "),
    ).toBe(true);
    expect(result.error).toContain("Turn the camera sideways");
    // It already recorded at 1080p: the stream clause would mislead here.
    expect(result.error).not.toContain("stream");
  });
});

test.describe("an unreadable file", () => {
  test("shows one plain sentence but keeps the probe's error for analytics", async () => {
    // Outside a browser the probe cannot open anything and the decode
    // deferral answers "no", so a labelled MP4 reaches the refusal.
    const file = new File([new Uint8Array(16)], "match.mp4", {
      type: "video/mp4",
    });
    const result = await validateSplitStepVideo(file);
    expect(result.success).toBe(false);
    expect(result.reason).toBe("unreadable");
    expect(result.error).toBe(UNREADABLE_VIDEO_MESSAGE);
    // What upload_failed reports: the real failure, not the fixed sentence.
    expect(result.cause).toBeTruthy();
    expect(result.cause).not.toBe(UNREADABLE_VIDEO_MESSAGE);
    expect(result.cause).not.toMatch(/\[object /);
  });

  test("the wizard's own read failure says the same sentence", () => {
    // The hook can't import the validator (its harness allowlists
    // dependencies, and it is written against provider kind), so it carries
    // a copy. This keeps the copy honest.
    const hook = readFileSync(
      "src/components/dashboard/matches/new-match-wizard/useUploadMatchWizard.ts",
      "utf8",
    );
    expect(hook).toContain(JSON.stringify(UNREADABLE_VIDEO_MESSAGE));
  });
});

test.describe("duration boundary", () => {
  test("accepts the shortest permitted clip and refuses one second under", () => {
    expect(
      evaluateVideoProbe(probe({ durationSeconds: MIN_TRIM_DURATION_SECONDS }))
        .success,
    ).toBe(true);

    const short = evaluateVideoProbe(
      probe({ durationSeconds: MIN_TRIM_DURATION_SECONDS - 1 }),
    );
    expect(short.success).toBe(false);
    expect(short.reason).toBe("too_short");
    expect(short.error).toContain(
      `${MIN_TRIM_DURATION_SECONDS - 1} seconds long`,
    );
    expect(short.error).toContain("download the full recording");
  });
});

test.describe("a file not every browser can play is converted, never refused", () => {
  test("1080p H.264, or a codec we could not read, says nothing", () => {
    expect(
      evaluateVideoProbe(probe({ videoCodec: "avc" })).warnings,
    ).toBeUndefined();
    expect(evaluateVideoProbe(probe()).warnings).toBeUndefined();
  });

  test("a phone's 4K HEVC is accepted, and the conversion is a grey notice", () => {
    const result = evaluateVideoProbe(
      probe({
        width: 3840,
        height: 2160,
        videoCodec: "hevc",
        canConvert: true,
      }),
    );
    expect(result.success).toBe(true);
    // Not a warning: a warning turns the requirement row yellow, and a good
    // HEVC file was removed over it (replay 01a25709, 2026-12-08).
    expect(result.warnings).toBeUndefined();
    expect(result.notices).toHaveLength(1);
    expect(result.notices?.[0]).toMatch(
      /^This video will be converted to 1080p H\.264/,
    );
    expect(result.notices?.[0]).toContain("Keep the tab open");
    expect(result.notices?.[0]).not.toContain("isn't H.264");
  });

  test("her file: 1080p at a constant 30 fps in HEVC passes with no warning", () => {
    const result = evaluateVideoProbe(
      probe({
        fps: 30,
        averageFps: 30,
        videoCodec: "hvc1",
        canConvert: true,
      }),
    );
    expect(result.success).toBe(true);
    expect(result.warnings).toBeUndefined();
    expect(result.notices).toHaveLength(1);
  });

  test("a browser that can't convert names each reason on its own", () => {
    expect(
      evaluateVideoProbe(probe({ videoCodec: "hevc", canConvert: false }))
        .warnings?.[0],
    ).toMatch(/^This video isn't H\.264, and/);
    expect(
      evaluateVideoProbe(
        probe({
          width: 3840,
          height: 2160,
          videoCodec: "avc",
          canConvert: false,
        }),
      ).warnings?.[0],
    ).toMatch(/^This video is above 1080p, and/);
  });

  test("a container this browser can't preview leads with 'You can continue'", async () => {
    const warning = undecodableContainerWarning(".mov");
    expect(warning).toMatch(
      /^You can continue\. This browser can't preview \.mov files/,
    );
    // Unchecked, so it must still say what the probe would have refused.
    expect(warning).toContain("recorded sideways at 1080p and 30 fps or more");
    expect(warning).not.toContain("reject");
    // The validator returns exactly this sentence as its one warning.
    const g = globalThis as { document?: unknown };
    const before = g.document;
    g.document = { createElement: () => ({ canPlayType: () => "" }) };
    try {
      const file = new File([new Uint8Array(16)], "match.mov", {
        type: "video/quicktime",
      });
      const result = await validateSplitStepVideo(file);
      expect(result.success).toBe(true);
      expect(result.warnings).toEqual([warning]);
    } finally {
      g.document = before;
    }
  });

  test("the conversion notice promises no save step", () => {
    // The admin resume-upload screen shows it for a match saved long ago.
    const notice = evaluateVideoProbe(
      probe({ videoCodec: "hevc", canConvert: true }),
    ).notices?.[0];
    expect(notice).toContain("before it uploads");
    expect(notice).not.toContain("when the match is saved");
  });

  test("a container we could not read is promised nothing", () => {
    // The worker reads the same container: unread here means unread there,
    // and the file would go up as shot.
    expect(
      evaluateVideoProbe(probe({ width: 3840, height: 2160 })).warnings,
    ).toBeUndefined();
  });

  test("a browser that cannot convert still uploads, and says what that costs", () => {
    const result = evaluateVideoProbe(
      probe({ videoCodec: "hevc", canConvert: false }),
    );
    expect(result.success).toBe(true);
    expect(result.warnings?.[0]).toContain("this browser can't convert it");
    expect(result.warnings?.[0]).toContain("export it as 1080p H.264");
    expect(result.warnings?.[0]).not.toContain("will be converted");
  });
});
