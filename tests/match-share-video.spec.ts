import { expect, test } from "@playwright/test";

import { createLoader } from "./fixtures/vm-modules";

/**
 * The video behind a public link (`getSharedMatchVideo`), offline: a match
 * whose only file is its job's playback copy still plays, a copied match's
 * included, and a copy that is gone plays nothing. The stored rows are
 * filtered by the loader's own `.or()`, so a filter that stops asking for a
 * kind of file fails here.
 */

const MATCH_ID = "11111111-2222-4333-8444-555555555555";
const OTHER_MATCH_ID = "99999999-2222-4333-8444-555555555555";

type Row = Record<string, unknown>;

/** PostgREST's `a.not.is.null,b.not.is.null`, over in-memory rows. */
function matchesOr(row: Row, filter: string): boolean {
  return filter.split(",").some((clause) => {
    const [column, ...op] = clause.trim().split(".");
    if (op.join(".") !== "not.is.null") throw new Error(`clause: ${clause}`);
    return row[column] != null;
  });
}

function load(rows: Row[], stored: string[]) {
  let kept = rows;
  const query = {
    select: () => query,
    eq: (column: string, value: unknown) => {
      kept = kept.filter((row) => row[column] === value);
      return query;
    },
    or: (filter: string) => {
      kept = kept.filter((row) => matchesOr(row, filter));
      return query;
    },
    order: () => query,
    limit: () => query,
    returns: async () => ({ data: kept }),
  };
  return createLoader({
    stubs: {
      react: { cache: (fn: unknown) => fn },
      "@/lib/supabase/admin": {
        lazyAdminClient: () => ({ from: () => query }),
      },
      "@/lib/supabase/server": { createClient: async () => ({}) },
      "@/lib/services/match-video/access": {},
      "@/lib/services/splitstep/video-url/azure-sas": {
        resolveAzureStorageConfig: () => ({ ok: true }),
      },
      "@/lib/services/video-storage/stores": {
        storedObjectExists: async (key: string, store: string) =>
          stored.includes(`${store}:${key}`),
        mintStoredPlayback: ({
          key,
          store,
        }: {
          key: string;
          store: string;
        }) => ({
          playbackUrl: `https://${store}.example.com/${key}`,
          expiresAt: new Date(0),
        }),
      },
    },
  }).load("src/lib/data/match-video-server.ts") as {
    getSharedMatchVideo: (
      id: string,
    ) => Promise<{ url: string; source: string } | null>;
  };
}

const job = (playbackKey: string): Row => ({
  match_id: MATCH_ID,
  video_object_key: null,
  trimmed_object_key: null,
  start_time_seconds: 0,
  playback_object_key: playbackKey,
  playback_status: "ready",
  playback_store: "r2",
});

for (const [name, owner] of [
  ["its own", MATCH_ID],
  ["another match's", OTHER_MATCH_ID],
]) {
  test(`a match whose only video is ${name} playback copy plays it`, async () => {
    const key = `playback/user/${owner}/original.mp4`;
    const { getSharedMatchVideo } = load([job(key)], [`r2:${key}`]);
    const video = await getSharedMatchVideo(MATCH_ID);
    expect(video).toMatchObject({
      url: `https://r2.example.com/${key}`,
      source: "playback",
      startTimeSeconds: 0,
    });
  });
}

test("a playback copy that is no longer stored plays nothing", async () => {
  const key = `playback/user/${MATCH_ID}/original.mp4`;
  const { getSharedMatchVideo } = load([job(key)], []);
  expect(await getSharedMatchVideo(MATCH_ID)).toBeNull();
});
