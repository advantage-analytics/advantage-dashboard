import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  createMatchReads,
  FRESH_MS,
  matchKey,
  WARM_AT_ONCE,
  WARM_MOST,
} from "@/components/label/match-reads";
import type { LabelMatchResult } from "@/lib/data/label-match-server";
import { createLoader, marker } from "./fixtures/vm-modules";

/**
 * The boards read matches before a card is pressed (`match-reads.ts`), over a
 * GET that keeps the loader's two gates, and the console's skeleton draws what
 * the link lands on.
 */

const match = (id: string, version = "") => ({ sessionId: id, version });
const good = (id: string) =>
  ({ ok: true, match: { sessionId: id } }) as unknown as LabelMatchResult;

/** Reads that answer only when told to. */
function held() {
  const asked: { id: string; answer: (r: LabelMatchResult) => void }[] = [];
  let clock = 0;
  const reads = createMatchReads(
    (id) => new Promise((answer) => asked.push({ id, answer })),
    () => clock,
  );
  return { asked, reads, tick: (ms: number) => (clock += ms) };
}
const settle = () => new Promise((done) => setTimeout(done, 0));

test("a press joins the read already running, and a good one is kept", async () => {
  const { asked, reads, tick } = held();
  reads.warm([match("a")]);
  const pressed = reads.read(match("a"));
  expect(asked).toHaveLength(1);
  asked[0].answer(good("a"));
  expect(await pressed).toEqual(good("a"));
  expect(reads.peek(match("a"))).toEqual(good("a"));
  expect(reads.fresh(match("a"))).toBe(true);
  tick(FRESH_MS);
  // Still shown, but asked for again.
  expect(reads.fresh(match("a"))).toBe(false);
  expect(reads.peek(match("a"))).toEqual(good("a"));
});

test("a failed read is not kept", async () => {
  const { asked, reads } = held();
  const read = reads.read(match("a"));
  asked[0].answer({ error: "no" });
  await read;
  expect(reads.peek(match("a"))).toBeNull();
});

test("a read asked again after a save beats the one it overtook", async () => {
  const { asked, reads } = held();
  const first = reads.read(match("a"));
  const second = reads.read(match("a"), true);
  asked[1].answer(good("new"));
  await second;
  asked[0].answer(good("old"));
  await first;
  expect(reads.peek(match("a"))).toEqual(good("new"));
});

test("a match published or sent back since is read anew", async () => {
  const row = { sessionId: "a", publishedAt: null, sentBack: null };
  const before = matchKey(row)!;
  const after = matchKey({ ...row, publishedAt: "2026-10-12T18:00:00Z" })!;
  const { asked, reads } = held();
  const read = reads.read(before);
  asked[0].answer(good("a"));
  await read;
  expect(reads.peek(after)).toBeNull();
  expect(matchKey({ ...row, sessionId: null })).toBeNull();
});

test("warming runs a few at a time, and only so many", async () => {
  const { asked, reads } = held();
  reads.warm(Array.from({ length: 30 }, (_, i) => match(`m${i}`)));
  expect(asked).toHaveLength(WARM_AT_ONCE);
  for (let i = 0; i < asked.length; i += 1) {
    asked[i].answer(good(asked[i].id));
    await settle();
  }
  expect(asked).toHaveLength(WARM_MOST);
});

test("leaving the board drops what is still waiting", async () => {
  const { asked, reads } = held();
  reads.warm([match("a"), match("b"), match("c")]);
  reads.warm([]);
  asked[0].answer(good("a"));
  await settle();
  expect(asked).toHaveLength(WARM_AT_ONCE);
});

test("the route reads as a labeller unless asked for an admin's view", async () => {
  const seen: unknown[][] = [];
  let answer: LabelMatchResult = good("s");
  const { GET } = createLoader({
    globals: { URL },
    stubs: {
      "next/server": {
        NextResponse: {
          json: (b: unknown, i: ResponseInit) => Response.json(b, i),
        },
      },
      "@/lib/data/label-match-server": {
        readLabelMatch: async (...args: unknown[]) => {
          seen.push(args);
          return answer;
        },
      },
    },
  }).load("src/app/api/label-matches/[sessionId]/route.ts") as {
    GET: (r: Request, c: object) => Promise<Response>;
  };
  const get = (query: string) =>
    GET(new Request(`http://x/api/label-matches/s${query}`), {
      params: Promise.resolve({ sessionId: "s" }),
    });
  const ok = await get("?as=admin");
  expect(ok.status).toBe(200);
  expect(ok.headers.get("cache-control")).toContain("no-store");
  await get("");
  await get("?as=owner");
  expect(seen).toEqual([
    ["s", "admin"],
    ["s", "labeller"],
    ["s", "labeller"],
  ]);
  answer = { error: "This match could not be read." };
  const refused = await get("?as=admin");
  expect(refused.status).toBe(404);
  expect(await refused.json()).toEqual({
    error: "This match could not be read.",
    code: "match_unreadable",
  });
});

test("the admin console's skeleton draws the points or the overview, by its link", () => {
  const draw = (query: string) => {
    const { default: Loading } = createLoader({
      stubs: {
        "next/navigation": {
          useSearchParams: () => new URLSearchParams(query),
        },
        "@/components/admin/labels/label-dashboard": {
          LabelSessionPageSkeleton: marker("Overview"),
        },
      },
    }).load("src/app/admin/labels/[sessionId]/loading.tsx") as {
      default: React.ComponentType;
    };
    return renderToStaticMarkup(React.createElement(Loading));
  };
  for (const query of ["view=label", "point=p-4"]) {
    expect(draw(query)).toContain("data-label-session-loading");
    expect(draw(query)).not.toContain("Overview");
  }
  expect(draw("")).toContain("Overview");
});
