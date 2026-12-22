/**
 * Settings › Plan's Video hours card, layout D (`buildVideoHours()`), and the
 * free first match tile's hold on the page's one primary button.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

import {
  buildVideoHours,
  lotLabel,
  type HoursLot,
  type VideoHoursInput,
} from "../src/lib/billing/video-hours-view";
import { buildPlanPage } from "../src/lib/billing/plan-page-view";

const H = 3600;
const M = 60;

function lot(over: Partial<HoursLot>): HoursLot {
  return {
    kind: "ai",
    seconds: H,
    expiresAt: "2028-03-02T00:00:00Z",
    source: "purchase",
    pack: null,
    referralKey: null,
    ...over,
  };
}

function input(over: Partial<VideoHoursInput> = {}): VideoHoursInput {
  return {
    plan: "player",
    allowanceKind: "plan",
    capSeconds: 10 * H,
    planLeftSeconds: 3 * H + 12 * M,
    resetNote: "Resets May 14",
    pastDue: false,
    lots: [],
    ...over,
  };
}

const friendHours = lot({
  kind: "verified",
  seconds: 2 * H,
  source: "grant",
  expiresAt: "2028-01-09T00:00:00Z",
  referralKey: "ref:u-sam:inviter",
  friendName: "Sam Okafor",
});

test.describe("layout D", () => {
  test("Player: AI hours lead, extra hours on the line, verified hours quiet", () => {
    const view = buildVideoHours(input({ lots: [lot({}), friendHours] }))!;
    expect(view.lead).toMatchObject({
      verified: false,
      total: "4h 12m",
      unit: "AI hours left",
      note: "Resets May 14",
      line: "3h 12m of 10h this month · 1h extra, until Mar 2, 2028",
      meterOf: 11 * H,
    });
    expect(view.other).toEqual({
      verified: true,
      total: "2h verified",
      sources: [
        {
          left: "2h",
          label: "From Sam Okafor's subscription",
          until: "Until Jan 9, 2028",
        },
      ],
      note: "Used when Verify is on",
    });
  });

  test("Player with no verified hours is told how to get a match checked", () => {
    expect(buildVideoHours(input())!.other).toEqual({
      empty:
        "No verified hours. Turn on Verify at upload to have a person check a match, $35 an hour of video.",
    });
  });

  test("Player Verified flips it: verified leads, AI extra hours are the quiet row", () => {
    const view = buildVideoHours(
      input({
        plan: "player-pro",
        planLeftSeconds: 6 * H + 30 * M,
        lots: [friendHours, lot({ kind: "ai" })],
      }),
    )!;
    expect(view.lead).toMatchObject({
      verified: true,
      total: "8h 30m",
      unit: "verified hours left",
      line: "6h 30m of 10h this month · 2h from Sam Okafor's subscription, until Jan 9, 2028",
    });
    expect(view.other).toMatchObject({
      verified: false,
      total: "1h AI hours",
      note: "Not used on Player Verified",
      sources: [{ label: "Extra hours kept from Player" }],
    });
  });

  test("Player Verified with no AI hours shows no quiet row", () => {
    expect(buildVideoHours(input({ plan: "player-pro" }))!.other).toBeNull();
  });

  test("several verified lots list one line each, soonest first", () => {
    const view = buildVideoHours(
      input({
        lots: [
          friendHours,
          lot({
            kind: "verified",
            seconds: 3 * H,
            expiresAt: "2027-11-30T00:00:00Z",
          }),
        ],
      }),
    )!;
    if (!view.other || "empty" in view.other)
      throw new Error("sources expected");
    expect(view.other.total).toBe("5h verified");
    expect(view.other.sources.map((source) => source.label)).toEqual([
      "Kept from Player Verified",
      "From Sam Okafor's subscription",
    ]);
  });

  test("never summed into one figure: the lead total is its own kind only", () => {
    const view = buildVideoHours(input({ lots: [friendHours] }))!;
    expect(view.lead.total).toBe("3h 12m");
  });

  test("the one-figure card stays for Free, the beta, a failed payment and an admin", () => {
    expect(
      buildVideoHours(input({ plan: "free", allowanceKind: "none" })),
    ).toBeNull();
    expect(buildVideoHours(input({ allowanceKind: "beta" }))).toBeNull();
    expect(buildVideoHours(input({ pastDue: true }))).toBeNull();
    expect(buildVideoHours(input({ capSeconds: 1e12 }))).toBeNull();
  });
});

test("each lot says where it came from", () => {
  expect(lotLabel(lot({}), "player")).toBe("Extra hours");
  expect(lotLabel(lot({ pack: "match", kind: "verified" }), "player")).toBe(
    "Verified match",
  );
  expect(
    lotLabel(
      lot({ referralKey: "ref:u-x:inviter", source: "grant" }),
      "player",
    ),
  ).toBe("From a friend's subscription");
  expect(
    lotLabel(
      lot({ referralKey: "ref:u-x:invitee", source: "grant" }),
      "player",
    ),
  ).toBe("From an invite");
  expect(lotLabel(lot({ source: "grant" }), "player")).toBe(
    "Added by Advantage",
  );
});

test("the free match's Upload is the page's one primary: Choose a plan steps down", () => {
  const page = (freeMatchOpen: boolean) =>
    buildPlanPage({
      plan: "free",
      billing: { period: null, status: null } as never,
      allowanceKind: "none",
      capSeconds: 0,
      planLeftSeconds: 0,
      extraSeconds: 0,
      nextExtraExpiresAt: null,
      resetsOn: null,
      freeEnds: "Dec 31, 2026",
      freeMatchOpen,
    }).rows.find((row) => row.id === "plan")!.action;
  expect(page(true)).toMatchObject({ label: "Choose a plan", tone: "outline" });
  expect(page(false)).toMatchObject({ tone: "primary" });
});

test.describe("the free match tile's guards", () => {
  const read = (path: string) => readFileSync(resolve(path), "utf8");

  test("offered in the personal workspace only, read past the creator policy", () => {
    const page = read("src/app/dashboard/settings/plan/page.tsx");
    expect(page).toMatch(
      /context\.active\.kind === "personal" &&\s*plan === "free"[\s\S]{0,120}readFreeMatchOpen\(/,
    );
    expect(page).toMatch(
      /async function readFreeMatchOpen[\s\S]{0,200}createAdminClient\(\)/,
    );
  });

  test("never hides hours the account holds: the hours card stays under it", () => {
    const settings = read(
      "src/components/dashboard/settings/plan-settings.tsx",
    );
    expect(settings).toContain("{freeMatchTile && <FirstMatchTile />}");
    expect(settings).toContain("freeMatchTile && !input.lots?.length ? null");
  });

  test("Home's strip promises nothing only some accounts get", () => {
    const strip = read(
      "src/components/dashboard/home-feed/plans-notice-strip.tsx",
    );
    expect(strip).toContain(
      "From January 1, analyzing a match needs a plan, extra hours or a verified match.",
    );
    expect(strip).not.toMatch(/on us/);
  });
});
