import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

import { expect, test } from "@playwright/test";

import {
  analysedWindowSeconds,
  choosePlaybackFile,
} from "@/lib/data/match-video-choice";
import {
  resolveMatchVideo,
  type MatchVideo,
  type MatchVideoDeps,
} from "@/lib/data/match-video-server";
import type { VisibleMatchRow } from "@/lib/services/match-video/access";

/**
 * The film room used to play only the vendor's re-encode, which arrived with
 * no audio track, and seek in it by subtracting the trim start. Our own upload
 * is now preferred, and it sits on the analysis clock, so its offset is 0.
 * Getting the offset wrong puts every seek 15 seconds off with nothing looking
 * broken.
 */

const exists =
  (...present: string[]) =>
  async (name: string) =>
    present.includes(name);

test("prefers our own upload, with no offset", async () => {
  const choice = await choosePlaybackFile(
    [
      {
        video_object_key: "videos/u/m/original.mp4",
        trimmed_object_key: "trimmed/u/m/j.mp4",
        start_time_seconds: 15.136,
      },
    ],
    exists("videos/u/m/original.mp4", "trimmed/u/m/j.mp4"),
  );
  expect(choice).toEqual({
    blobName: "videos/u/m/original.mp4",
    store: "azure",
    startTimeSeconds: 0,
    source: "upload",
  });
});

test("falls back to the vendor copy, offset by the trim start, when our file is gone", async () => {
  const choice = await choosePlaybackFile(
    [
      {
        video_object_key: "videos/u/m/original.mp4",
        trimmed_object_key: "trimmed/u/m/j.mp4",
        start_time_seconds: "15.136",
      },
    ],
    exists("trimmed/u/m/j.mp4"),
  );
  expect(choice).toEqual({
    blobName: "trimmed/u/m/j.mp4",
    store: "azure",
    startTimeSeconds: 15.136,
    source: "vendor-copy",
  });
});

test("a vendor copy whose blob was deleted is never handed out (copies retired 2026-11-12)", async () => {
  const job = {
    video_object_key: "videos/u/m/original.mp4",
    trimmed_object_key: "trimmed/u/m/j.mp4",
    start_time_seconds: "15.136",
  };
  const asked: string[] = [];
  const choice = await choosePlaybackFile([job], async (name) => {
    asked.push(name);
    return false; // the upload is gone and the trimmed blob was deleted
  });
  expect(choice).toBeNull();
  expect(asked).toEqual(["videos/u/m/original.mp4", "trimmed/u/m/j.mp4"]);

  // After the deletion script nulls the column, the step is simply skipped.
  asked.length = 0;
  expect(
    await choosePlaybackFile(
      [{ ...job, trimmed_object_key: null }],
      async (name) => {
        asked.push(name);
        return false;
      },
    ),
  ).toBeNull();
  expect(asked).toEqual(["videos/u/m/original.mp4"]);
});

test("the newest job wins, and a job with nothing playable is skipped", async () => {
  const choice = await choosePlaybackFile(
    [
      {
        video_object_key: null,
        trimmed_object_key: null,
        start_time_seconds: 0,
      },
      {
        video_object_key: "videos/u/m/newer.mp4",
        trimmed_object_key: null,
        start_time_seconds: 0,
      },
      {
        video_object_key: "videos/u/m/older.mp4",
        trimmed_object_key: null,
        start_time_seconds: 0,
      },
    ],
    exists("videos/u/m/newer.mp4", "videos/u/m/older.mp4"),
  );
  expect(choice?.blobName).toBe("videos/u/m/newer.mp4");
});

test("no files at all is no video", async () => {
  expect(await choosePlaybackFile([], exists())).toBeNull();
  expect(
    await choosePlaybackFile(
      [
        {
          video_object_key: "gone.mp4",
          trimmed_object_key: null,
          start_time_seconds: 0,
        },
      ],
      exists(),
    ),
  ).toBeNull();
});

test.describe('prefer "vendor-copy" (the labelling console)', () => {
  const job = {
    video_object_key: "videos/u/m/original.mp4",
    trimmed_object_key: "trimmed/u/m/j.mp4",
    start_time_seconds: "15.136",
  };

  test("plays the vendor copy, offset by the trim start, when both exist", async () => {
    const choice = await choosePlaybackFile(
      [job],
      exists("videos/u/m/original.mp4", "trimmed/u/m/j.mp4"),
      "vendor-copy",
    );
    expect(choice).toEqual({
      blobName: "trimmed/u/m/j.mp4",
      store: "azure",
      startTimeSeconds: 15.136,
      source: "vendor-copy",
    });
  });

  test("falls back to our upload, with no offset, when the copy's blob is missing", async () => {
    const choice = await choosePlaybackFile(
      [job],
      exists("videos/u/m/original.mp4"),
      "vendor-copy",
    );
    expect(choice).toEqual({
      blobName: "videos/u/m/original.mp4",
      store: "azure",
      startTimeSeconds: 0,
      source: "upload",
    });
  });

  test("falls back to our upload when the job never got a copy", async () => {
    const choice = await choosePlaybackFile(
      [{ ...job, trimmed_object_key: null }],
      exists("videos/u/m/original.mp4"),
      "vendor-copy",
    );
    expect(choice?.source).toBe("upload");
  });

  test("neither file stored is no video", async () => {
    expect(await choosePlaybackFile([job], exists(), "vendor-copy")).toBeNull();
  });
});

test.describe("the playback copy", () => {
  const job = {
    video_object_key: "videos/u/m/original.mp4",
    trimmed_object_key: "trimmed/u/m/j.mp4",
    start_time_seconds: "15.136",
    playback_object_key: "playback/u/m/original.mp4",
    playback_status: "ready",
  };
  const all = exists(
    "videos/u/m/original.mp4",
    "trimmed/u/m/j.mp4",
    "playback/u/m/original.mp4",
  );

  test("a ready copy wins for every player, with no offset", async () => {
    for (const prefer of ["upload", "vendor-copy"] as const) {
      expect(await choosePlaybackFile([job], all, prefer)).toEqual({
        blobName: "playback/u/m/original.mp4",
        store: "azure",
        startTimeSeconds: 0,
        source: "playback",
      });
    }
  });

  test("a copy still processing, failed or missing plays what it did before", async () => {
    for (const playback_status of ["processing", "failed", null]) {
      const choice = await choosePlaybackFile(
        [{ ...job, playback_status }],
        all,
        "vendor-copy",
      );
      expect(choice?.source).toBe("vendor-copy");
    }
    const gone = await choosePlaybackFile(
      [job],
      exists("videos/u/m/original.mp4"),
    );
    expect(gone?.source).toBe("upload");
  });

  // Cj v Summer: resubmitted twice, the copy only on the first job.
  test("a resubmission plays the copy an older job made of the same upload", async () => {
    const resubmitted = {
      ...job,
      playback_object_key: null,
      playback_status: null,
    };
    expect(
      await choosePlaybackFile([resubmitted, resubmitted, job], all),
    ).toEqual({
      blobName: "playback/u/m/original.mp4",
      store: "azure",
      startTimeSeconds: 0,
      source: "playback",
    });
  });

  test("a copy in R2 is checked and signed in R2; the others stay in Azure", async () => {
    const asked: string[] = [];
    const inR2 = { ...job, playback_store: "r2" };
    const choice = await choosePlaybackFile([inR2], async (name, store) => {
      asked.push(`${store}:${name}`);
      return store === "r2" && name === "playback/u/m/original.mp4";
    });
    expect(choice).toEqual({
      blobName: "playback/u/m/original.mp4",
      store: "r2",
      startTimeSeconds: 0,
      source: "playback",
    });
    expect(asked).toEqual(["r2:playback/u/m/original.mp4"]);

    // Not in R2 after all (a backfill not yet run, R2 down): the upload plays.
    const fallback = await choosePlaybackFile([inR2], async (name, store) => {
      asked.push(`${store}:${name}`);
      return store === "azure" && name === "videos/u/m/original.mp4";
    });
    expect(fallback).toMatchObject({ store: "azure", source: "upload" });
  });

  test("a borrowed copy keeps the store of the job that made it", async () => {
    const resubmitted = {
      ...job,
      playback_object_key: null,
      playback_status: null,
      playback_store: null,
    };
    const choice = await choosePlaybackFile(
      [resubmitted, { ...job, playback_store: "r2" }],
      async (name, store) => store === "r2" && name.startsWith("playback/"),
    );
    expect(choice).toMatchObject({
      blobName: "playback/u/m/original.mp4",
      store: "r2",
    });
  });

  test("a copy of a different upload is never borrowed", async () => {
    const reuploaded = {
      ...job,
      video_object_key: "videos/u/m/second.mp4",
      playback_object_key: null,
      playback_status: null,
    };
    expect(
      await choosePlaybackFile(
        [reuploaded, job],
        exists("videos/u/m/second.mp4", "playback/u/m/original.mp4"),
      ),
    ).toEqual({
      blobName: "videos/u/m/second.mp4",
      store: "azure",
      startTimeSeconds: 0,
      source: "upload",
    });
  });
});

test.describe("analysedWindowSeconds", () => {
  test("is the job's window in whole seconds (Revelli vs Stepanov)", () => {
    expect(
      analysedWindowSeconds([
        {
          start_time_seconds: "15.136251479237528",
          end_time_seconds: "5196.342780873547",
        },
      ]),
    ).toBe(5181);
  });

  test("the newest job with a real window answers", () => {
    expect(
      analysedWindowSeconds([
        { start_time_seconds: 10, end_time_seconds: 10 },
        { start_time_seconds: 0, end_time_seconds: 3600 },
        { start_time_seconds: 0, end_time_seconds: 60 },
      ]),
    ).toBe(3600);
  });

  test("no job, or no readable window, is no duration", () => {
    expect(analysedWindowSeconds([])).toBeNull();
    expect(
      analysedWindowSeconds([
        { start_time_seconds: null, end_time_seconds: null },
        { start_time_seconds: "abc", end_time_seconds: 90 },
      ]),
    ).toBeNull();
  });
});

/* -------------------------------------------------------------------------
 * The loader — in what order it may ask
 * ---------------------------------------------------------------------- */

/**
 * `resolveMatchVideo` answers with the Advantage Intelligence job selection
 * above. Two claims are worth more than the rest:
 *
 *   1. VISIBILITY BEFORE PRIVILEGE. The `matches` read through the caller's
 *      own client happens before the service-role job read and before
 *      anything is signed — proved by the call log, not by reading the code.
 *   2. NOTHING IS WRITTEN. Playing a video rewrites no row.
 */

const MATCH_ID = randomUUID();

const VISIBLE: Record<string, VisibleMatchRow> = {
  [MATCH_ID]: {
    id: MATCH_ID,
    created_by: randomUUID(),
    program_id: null,
    source_provider: "splitstep",
  },
};

const PROVIDER_VIDEO: MatchVideo = {
  url: "https://blob.example/videos/u/m/original.mp4?sig=x",
  expiresAt: "2026-01-01T00:30:00.000Z",
  startTimeSeconds: 0,
  source: "upload",
  attachment: null,
};

interface Scenario {
  userId?: string | null;
  matchError?: string | null;
}

function harness(scenario: Scenario = {}) {
  const calls: string[] = [];
  const deps: MatchVideoDeps = {
    async currentUserId() {
      calls.push("currentUserId");
      return scenario.userId === undefined ? randomUUID() : scenario.userId;
    },
    async loadVisibleMatch(matchId) {
      calls.push("loadVisibleMatch");
      if (scenario.matchError) {
        return { match: null, error: scenario.matchError };
      }
      return { match: VISIBLE[matchId] ?? null, error: null };
    },
    async loadProviderVideo() {
      calls.push("loadProviderVideo");
      return PROVIDER_VIDEO;
    },
  };
  return { deps, calls };
}

test("visibility is asked BEFORE the privileged read", async () => {
  const { deps, calls } = harness();
  const video = await resolveMatchVideo(MATCH_ID, deps);

  expect(video).toEqual(PROVIDER_VIDEO);
  expect(calls).toEqual([
    "currentUserId",
    "loadVisibleMatch",
    "loadProviderVideo",
  ]);
});

test("a caller who cannot see the match reaches no privileged seam at all", async () => {
  // Invisible or absent — RLS gives the same answer, and so does this.
  const invisible = harness();
  expect(await resolveMatchVideo(randomUUID(), invisible.deps)).toBeNull();
  expect(invisible.calls).toEqual(["currentUserId", "loadVisibleMatch"]);

  // Signed out: refused before the id is even looked up.
  const anonymous = harness({ userId: null });
  expect(await resolveMatchVideo(MATCH_ID, anonymous.deps)).toBeNull();
  expect(anonymous.calls).toEqual(["currentUserId"]);

  // A malformed id cannot name a row, so it is refused before any read.
  const malformed = harness();
  expect(await resolveMatchVideo("not-a-uuid", malformed.deps)).toBeNull();
  expect(malformed.calls).toEqual(["currentUserId"]);

  // A failed `matches` read is not a licence either.
  const unreadable = harness({ matchError: "connection reset" });
  expect(await resolveMatchVideo(MATCH_ID, unreadable.deps)).toBeNull();
  expect(unreadable.calls).toEqual(["currentUserId", "loadVisibleMatch"]);
});

test("the job's offset reaches MatchVideo untouched", async () => {
  // The vendor re-encode case, end to end through the loader: the job's trim
  // start is the film clock's zero and the loader must not round, clamp or
  // zero it on the way out.
  const { deps } = harness();
  deps.loadProviderVideo = async () => ({
    url: "https://blob.example/trimmed/u/m/j.mp4?sig=z",
    expiresAt: "2026-01-01T00:30:00.000Z",
    startTimeSeconds: 15.136,
    source: "vendor-copy",
    attachment: null,
  });
  const video = await resolveMatchVideo(MATCH_ID, deps);
  expect(video?.startTimeSeconds).toBe(15.136);
  expect(video?.source).toBe("vendor-copy");
});

test("the loader writes nothing", async () => {
  const source = readFileSync("src/lib/data/match-video-server.ts", "utf8");
  const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");

  for (const write of [
    ".insert(",
    ".upsert(",
    ".update(",
    ".delete(",
    ".rpc(",
  ]) {
    expect(code, `${write} has no business in a playback loader`).not.toContain(
      write,
    );
  }
  // The only table it names, and it is read.
  expect(code).toContain('.from("processing_jobs")');
  expect(code).not.toContain('.from("match_video_attachments")');
  expect(code).not.toContain('.from("points")');
  expect(code).not.toContain('.from("shots")');
  expect(code).not.toContain('.from("matches")');
});
