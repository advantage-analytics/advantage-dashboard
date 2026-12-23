/**
 * A slow metadata read is not an unreadable video.
 *
 * Replay 01a29ca2 (2026-12-22): a staff account uploading several matches at
 * once had a good 2.4 GB recording refused with "We couldn't open this video.
 * It may be damaged…" because `loadedmetadata` took longer than a flat 15 s,
 * and a 644 MB file refused the same way opened on the next pick. The probe
 * now waits longer for a larger file, tries once more on a fresh element, and
 * a timeout that survives both is refused as `read_timeout` with a sentence
 * that does not blame the file.
 *
 * There is no `<video>` in Node, so these drive `probeVideo` against a stub
 * element whose `loadedmetadata` arrives (or never does) on cue.
 */

import { expect, test } from "@playwright/test";

import {
  SLOW_VIDEO_READ_MESSAGE,
  UNREADABLE_VIDEO_MESSAGE,
  validateSplitStepVideo,
} from "@/lib/services/upload/validators/splitstep-validator";
import {
  metadataTimeoutMs,
  probeVideo,
  VideoProbeTimeoutError,
} from "@/lib/video/probe";

type Attempt = "hangs" | "loads";

/**
 * Install a `document` whose `<video>` elements answer in the given order:
 * "loads" fires `loadedmetadata` as a 1920×1080, 60-second clip; "hangs"
 * never answers. Returns how many elements were opened, and a restore.
 */
function stubVideoElements(attempts: Attempt[]) {
  const g = globalThis as { document?: unknown };
  const before = g.document;
  let opened = 0;

  g.document = {
    createElement: () => {
      const behaviour = attempts[opened] ?? "hangs";
      opened += 1;
      const target = new EventTarget();
      const video = Object.assign(target, {
        preload: "",
        muted: false,
        playsInline: false,
        videoWidth: 0,
        videoHeight: 0,
        duration: Number.NaN,
        // A type this browser says it plays, so a refusal is not deferred.
        canPlayType: () => "probably",
        play: () => Promise.reject(new Error("no playback in tests")),
        pause: () => {},
        load: () => {},
        removeAttribute: () => {},
      });
      let src = "";
      Object.defineProperty(video, "src", {
        get: () => src,
        set: (value: string) => {
          src = value;
          if (value && behaviour === "loads") {
            setTimeout(() => {
              video.videoWidth = 1920;
              video.videoHeight = 1080;
              video.duration = 60;
              target.dispatchEvent(new Event("loadedmetadata"));
            }, 5);
          }
        },
      });
      return video;
    },
  };

  return {
    opened: () => opened,
    restore: () => {
      g.document = before;
    },
  };
}

function videoFile(): File {
  return new File([new Uint8Array(16)], "match.mp4", { type: "video/mp4" });
}

test.describe("how long the probe waits", () => {
  test("a small file keeps the old 15 s, a large one gets longer", () => {
    expect(metadataTimeoutMs(50_000_000)).toBeGreaterThanOrEqual(15_000);
    expect(metadataTimeoutMs(50_000_000)).toBeLessThan(16_000);
    // The 2.4 GB file refused in replay 01a29ca2.
    expect(metadataTimeoutMs(2_454_570_000)).toBeGreaterThan(35_000);
  });

  test("never waits more than a minute on one attempt", () => {
    expect(metadataTimeoutMs(16_000_000_000)).toBe(60_000);
  });
});

test.describe("a metadata read that times out once", () => {
  test("is tried again on a fresh element and succeeds", async () => {
    const stub = stubVideoElements(["hangs", "loads"]);
    try {
      const probe = await probeVideo(videoFile(), { metadataTimeoutMs: 30 });
      expect(probe.width).toBe(1920);
      expect(probe.height).toBe(1080);
      expect(probe.durationSeconds).toBe(60);
      expect(stub.opened()).toBe(2);
    } finally {
      stub.restore();
    }
  });

  test("that times out twice throws a timeout, not a decode error", async () => {
    const stub = stubVideoElements(["hangs", "hangs"]);
    try {
      const error = await probeVideo(videoFile(), {
        metadataTimeoutMs: 30,
      }).catch((err: unknown) => err);
      expect(error).toBeInstanceOf(VideoProbeTimeoutError);
      expect(stub.opened()).toBe(2);
    } finally {
      stub.restore();
    }
  });
});

test.describe("an element that throws while being wired", () => {
  test("leaves no timer behind that throws later", async () => {
    // The shape upload-video-requirements' .mov test stubs: no listeners. The
    // probe throws at once, and its timer still fires; a timer that cleaned up
    // there threw into whichever test ran next (CI, 2026-12-22).
    const g = globalThis as { document?: unknown };
    const before = g.document;
    g.document = { createElement: () => ({ canPlayType: () => "" }) };
    try {
      const error = await probeVideo(videoFile(), {
        metadataTimeoutMs: 10,
      }).catch((err: unknown) => err);
      expect(error).toBeInstanceOf(TypeError);
    } finally {
      g.document = before;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
});

test.describe("the wizard's refusal for a read that timed out", () => {
  test("is read_timeout with a sentence that does not blame the file", async () => {
    // The validator uses the real size-scaled wait, so collapse every timer
    // to zero: both attempts then time out at once against a stub that hangs.
    const stub = stubVideoElements(["hangs", "hangs"]);
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = ((fn: () => void) =>
      realSetTimeout(fn, 0)) as typeof setTimeout;
    try {
      const result = await validateSplitStepVideo(videoFile());
      expect(result.success).toBe(false);
      expect(result.reason).toBe("read_timeout");
      expect(result.error).toBe(SLOW_VIDEO_READ_MESSAGE);
      expect(result.error).not.toBe(UNREADABLE_VIDEO_MESSAGE);
      expect(result.error).not.toMatch(/damaged|download it again/i);
      // upload_failed still gets the real failure.
      expect(result.cause).toContain("Timed out reading video metadata");
    } finally {
      globalThis.setTimeout = realSetTimeout;
      stub.restore();
    }
  });
});
