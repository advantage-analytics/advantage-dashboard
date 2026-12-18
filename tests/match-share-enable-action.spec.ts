import { expect, test } from "@playwright/test";

import { createLoader } from "./fixtures/vm-modules";

/**
 * `enableMatchShare` offline, over a recorded client: what a new link is
 * asked to carry, and what the caller hears when the video does not go on.
 * The permission itself is the database's (`can_share_match_video`, covered
 * live by `match-share-links-rls.spec.ts`).
 */

const MATCH_ID = "11111111-2222-4333-8444-555555555555";
const VIEWER_ID = "99999999-2222-4333-8444-555555555555";

function setup({
  insertError = null,
  videoError = null,
  existing = null,
  kept = { statistics: false, visualizations: false },
}: {
  insertError?: { code: string } | null;
  videoError?: { code: string } | null;
  existing?: Record<string, unknown> | null;
  kept?: { statistics: boolean; visualizations: boolean };
} = {}) {
  const inserts: unknown[] = [];
  const rpcs: unknown[] = [];
  const supabase = {
    from: () => ({
      insert: async (row: unknown) => {
        inserts.push(row);
        return { error: insertError };
      },
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: existing }) }),
      }),
    }),
    rpc: async (name: string, args: unknown) => {
      rpcs.push({ name, args });
      return { error: videoError };
    },
  };
  const { enableMatchShare } = createLoader({
    stubs: {
      "next/cache": { revalidatePath: () => {} },
      "@/lib/data/action-context": {
        requireWorkspaceContext: async () => ({
          supabase,
          viewerId: VIEWER_ID,
        }),
      },
      "@/lib/data/match-share-server": {
        matchShareUrl: (token: string, origin: string) =>
          `${origin}/m/${token}`,
        linkKeptFor: async () => kept,
      },
      // The address the sharer is on, which the link is built on.
      "@/lib/request-origin": {
        requestOrigin: async () => "https://app.example.com",
      },
      "@/lib/services/programs/tokens": { generateToken: () => "tok" },
    },
  }).load("src/app/dashboard/matches/(detail)/[matchId]/share-actions.ts") as {
    enableMatchShare: (
      id: string,
      options?: { includeVideo?: boolean },
    ) => Promise<Record<string, unknown>>;
  };
  return { enableMatchShare, inserts, rpcs };
}

const VIDEO_ON = {
  name: "set_match_share_video",
  args: { p_match_id: MATCH_ID, p_include: true },
};

test("a new link carries visualizations and video", async () => {
  const { enableMatchShare, inserts, rpcs } = setup();
  const result = await enableMatchShare(MATCH_ID, { includeVideo: true });
  // The video is never part of the insert: the policy refuses that row, and
  // only the function records who authorised it (`video_shared_by`).
  expect(inserts).toEqual([
    {
      match_id: MATCH_ID,
      token: "tok",
      created_by: VIEWER_ID,
      include_visualizations: true,
    },
  ]);
  expect(rpcs).toEqual([VIDEO_ON]);
  expect(result).toEqual({
    ok: true,
    url: "https://app.example.com/m/tok",
    includesVisualizations: true,
    includesVideo: true,
    kept: { statistics: false, visualizations: false },
  });
});

test("a new link that cannot carry a view says so at once, off and kept", async () => {
  // A player's link on a team that keeps both views from players: the
  // popover must lock them now, not on the page's next render.
  const kept = { statistics: true, visualizations: true };
  const { enableMatchShare } = setup({ kept });
  expect(await enableMatchShare(MATCH_ID)).toMatchObject({
    ok: true,
    includesVisualizations: false,
    includesStatistics: false,
    kept,
  });
});

test("a sharer who may not share the video gets a link without it, never asked for", async () => {
  const { enableMatchShare, rpcs } = setup();
  const result = await enableMatchShare(MATCH_ID, { includeVideo: false });
  expect(rpcs).toEqual([]);
  expect(result.includesVideo).toBe(false);
  expect(result).not.toHaveProperty("videoLeftOff");
});

for (const [code, reason] of [
  ["42501", "forbidden"],
  ["57014", "failed"],
]) {
  test(`a video refused with ${code} leaves the link on and reports ${reason}`, async () => {
    const { enableMatchShare } = setup({ videoError: { code } });
    const result = await enableMatchShare(MATCH_ID, { includeVideo: true });
    expect(result).toEqual({
      ok: true,
      url: "https://app.example.com/m/tok",
      includesVisualizations: true,
      includesVideo: false,
      kept: { statistics: false, visualizations: false },
      videoLeftOff: reason,
    });
  });
}

test("a link that is already on comes back as it is, video untouched", async () => {
  const { enableMatchShare, rpcs } = setup({
    insertError: { code: "23505" },
    existing: {
      token: "old",
      include_visualizations: false,
      include_video: false,
    },
  });
  const result = await enableMatchShare(MATCH_ID, { includeVideo: true });
  expect(rpcs).toEqual([]);
  expect(result).toEqual({
    ok: true,
    url: "https://app.example.com/m/old",
    includesVisualizations: false,
    includesVideo: false,
  });
});
