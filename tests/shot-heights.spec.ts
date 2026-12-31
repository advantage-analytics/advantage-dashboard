import { expect, test } from "@playwright/test";

import type {
  BallPathSample,
  BallPathStroke,
} from "@/lib/services/splitstep/derivation/ball-paths";
import { measureShotHeights } from "@/lib/services/splitstep/derivation/shot-heights";
import {
  clearShotHeights,
  storeShotHeights,
} from "@/lib/services/splitstep/shot-heights-store";

/** Struck at 10 s from one baseline, bouncing 1 s later deep in the far court. */
const stroke = (over: Partial<BallPathStroke> = {}): BallPathStroke => ({
  contactTime: 10,
  bounceTime: 11,
  path: [
    [10, 0, 0, 1],
    [10.4, 0, 7.885, 5],
    [10.8, 0, 15.885, 3],
    [11, 0, 20, 0],
    [11.4, 0, 24, 9],
  ],
  ...over,
});
const measure = (...strokes: BallPathStroke[]) =>
  measureShotHeights({ version: 1, strokes });

test("the peak is taken before the bounce, and the net height between samples", () => {
  expect(measure(stroke())).toEqual({
    newBallModel: true,
    // Halfway between 5 m and 3 m at the net; the 9 m after the bounce is the
    // next ball's rise, not this one's.
    heights: [
      {
        contact_time: 10,
        peak_height_m: 5,
        net_height_m: 4,
        landed_over: true,
      },
    ],
  });
});

test("a ball hit from the far end is measured the same way", () => {
  const path = stroke().path.map(([t, x, y, z]): BallPathSample => [
    t,
    x,
    23.77 - y,
    z,
  ]);
  expect(measure(stroke({ path })).heights).toEqual(measure(stroke()).heights);
});

test("a ball that never crosses has no net height and did not land over", () => {
  const [ball] = measure(
    stroke({
      path: [
        [10, 0, 0, 1],
        [10.4, 0, 6, 1.5],
        [11, 0, 11, 0],
      ],
    }),
  ).heights;
  expect(ball).toMatchObject({ net_height_m: null, landed_over: false });
});

test("a bounce just past the net is not proof the ball cleared it", () => {
  const [ball] = measure(
    stroke({
      path: [
        [10, 0, 0, 1],
        [10.4, 0, 6, 1.5],
        [11, 0, 13, 0],
      ],
    }),
  ).heights;
  expect(ball.landed_over).toBe(false);
});

test("flights that stop at the bounce are the older ball model", () => {
  const old = stroke({ path: stroke().path.slice(0, 4) });
  expect(measure(old, old, stroke()).newBallModel).toBe(false);
  expect(measure(old, stroke(), stroke()).newBallModel).toBe(true);
  expect(measure().newBallModel).toBe(false);
});

test("a flight of one or two samples is not measured", () => {
  expect(measure(stroke({ path: stroke().path.slice(0, 2) })).heights).toEqual(
    [],
  );
});

test("a flight the vendor gave no heights for is not measured as a low ball", () => {
  const path = stroke().path.map(([t, x, y]): BallPathSample => [t, x, y, 0]);
  expect(measure(stroke({ path })).heights).toEqual([]);
});

function fakeClient(opts: { body?: string; rpcError?: string }) {
  const rpc: unknown[] = [];
  const query = {
    select: () => query,
    eq: () => query,
    order: () => query,
    limit: () => query,
    maybeSingle: async () => ({
      data: { id: "job-1", created_by: "user-1", results_object_key: null },
      error: null,
    }),
  };
  const supabase = {
    from: () => query,
    storage: {
      from: () => ({
        download: async () =>
          opts.body === undefined
            ? { data: null, error: { originalError: { status: 404 } } }
            : { data: new Blob([opts.body]), error: null },
      }),
    },
    rpc: async (name: string, args: unknown) => {
      rpc.push([name, args]);
      return opts.rpcError
        ? { data: null, error: { message: opts.rpcError } }
        : { data: true, error: null };
    },
  } as unknown as Parameters<typeof storeShotHeights>[0]["supabase"];
  return { supabase, rpc };
}

const BODY = JSON.stringify({ version: 1, strokes: [stroke()] });

test("a stored file is measured and sent to the database once", async () => {
  const { supabase, rpc } = fakeClient({ body: BODY });
  expect(await storeShotHeights({ supabase, matchId: "m-1" })).toEqual({
    status: "stored",
    balls: 1,
    newBallModel: true,
    trusted: true,
  });
  expect(rpc).toEqual([
    [
      "replace_shot_heights",
      {
        p_match_id: "m-1",
        p_new_ball_model: true,
        p_heights: measure(stroke()).heights,
      },
    ],
  ]);
});

test("a dry run and a match with no file write nothing", async () => {
  const dry = fakeClient({ body: BODY });
  expect(
    await storeShotHeights({
      supabase: dry.supabase,
      matchId: "m-1",
      dryRun: true,
    }),
  ).toMatchObject({ status: "measured", trusted: null });
  const none = fakeClient({});
  expect(
    await storeShotHeights({ supabase: none.supabase, matchId: "m-1" }),
  ).toEqual({ status: "skipped", reason: "no_file" });
  expect([...dry.rpc, ...none.rpc]).toEqual([]);
});

test("clearing leaves the match with no heights, and an untrusted file", async () => {
  const { supabase, rpc } = fakeClient({});
  expect(
    (await clearShotHeights({ supabase, matchId: "m-1", jobId: "job-1" }))
      .status,
  ).toBe("stored");
  expect(rpc).toEqual([
    [
      "replace_shot_heights",
      { p_match_id: "m-1", p_new_ball_model: false, p_heights: [] },
    ],
  ]);
});

test("a late delivery for an older job clears nothing", async () => {
  const { supabase, rpc } = fakeClient({});
  expect(
    await clearShotHeights({ supabase, matchId: "m-1", jobId: "job-0" }),
  ).toEqual({ status: "skipped", reason: "newer_job" });
  expect(rpc).toEqual([]);
});

test("a bad file and a refused write come back as values", async () => {
  for (const opts of [{ body: "{" }, { body: BODY, rpcError: "nope" }]) {
    const { supabase } = fakeClient(opts);
    expect((await storeShotHeights({ supabase, matchId: "m-1" })).status).toBe(
      "failed",
    );
  }
});
