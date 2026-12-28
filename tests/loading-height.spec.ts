import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createLoader } from "./fixtures/vm-modules";

/**
 * What the release check of 2026-12-28 saw move as four pages landed: the
 * plan card on both Homes, the matches being labelled on Admin › Labels, and
 * the roster's "Not in the lineup" divider. Offline: static markup, no pixels.
 */

let active: Record<string, unknown> = {};
const loader = createLoader({
  stubs: {
    "@/components/dashboard/workspace-provider": {
      useWorkspace: () => ({ active }),
    },
    "@/components/ui/live-dots": { LiveDots: () => null },
  },
});

const PERSONAL = { kind: "personal", id: "p", name: "Ana", role: "owner" };
const TEAM = {
  kind: "team",
  id: "t",
  name: "Team",
  role: "coach",
  uploadPolicy: "staff",
  myPlayerId: null,
};

/** An element's tags and classes, without its words. */
const shape = (html: string) => html.replace(/>[^<]*/g, ">");

test("the plan card's place is held by the card's own words", () => {
  const { PilotPending } = loader.load(
    "src/components/dashboard/home-feed/pilot-pending.tsx",
  ) as { PilotPending: React.ComponentType };
  const { PilotCardWords } = loader.load(
    "src/components/dashboard/home-feed/pilot-card.tsx",
  ) as { PilotCardWords: React.ComponentType<Record<string, unknown>> };
  const { allowanceFor } = loader.load(
    "src/lib/services/splitstep/allowance.ts",
  ) as {
    allowanceFor: (workspace: unknown) => { capSeconds: number };
  };
  const { plansApplyTo } = loader.load("src/lib/billing/plan-copy.ts") as {
    plansApplyTo: (workspace: unknown) => boolean;
  };
  for (const workspace of [PERSONAL, TEAM]) {
    active = workspace;
    const html = renderToStaticMarkup(React.createElement(PilotPending));
    expect(html).toContain('aria-label="Loading pilot"');
    expect(html).toContain("@container invisible");
    // The figure or the headline, and the facts under the rule.
    expect(html).toMatch(/text-\[(56|28)px\]/);
    expect(html).toContain("border-t border-white/25");
    if (plansApplyTo(workspace)) continue;
    const card = renderToStaticMarkup(
      React.createElement(PilotCardWords, {
        eyebrow: "Ana · Beta",
        usedSeconds: 7200,
        capSeconds: allowanceFor(workspace).capSeconds,
        analyzed: 4,
      }),
    );
    expect(shape(html)).toContain(shape(card));
  }
});

test("a loading Home draws the page's own action cards", () => {
  const { HomeStartCards } = loader.load(
    "src/components/dashboard/home-feed/pilot-pending.tsx",
  ) as { HomeStartCards: React.ComponentType };
  const titles = (workspace: Record<string, unknown>) => {
    active = workspace;
    return [
      ...renderToStaticMarkup(React.createElement(HomeStartCards)).matchAll(
        /<b [^>]*>([^<]+)<\/b>/g,
      ),
    ].map((m) => m[1]);
  };
  expect(titles(PERSONAL)).toEqual([
    "New match",
    "Join your team",
    "Ask about your game",
  ]);
  expect(titles(TEAM)).toEqual([
    "New match",
    "Invite players",
    "Ask about the team",
  ]);
  expect(titles({ ...TEAM, role: "player", myPlayerId: "me" })).toEqual([
    "Your profile",
    "Ask about your game",
    "Team matches",
  ]);
});

test("a roster never seen here loads under the divider every new one has", () => {
  const { DEFAULT_ROSTER_SHAPE } = loader.load(
    "src/components/dashboard/team/roster-shape-memory.tsx",
  ) as { DEFAULT_ROSTER_SHAPE: { ranked: number; benched: number } };
  expect(DEFAULT_ROSTER_SHAPE.ranked).toBe(0);
  expect(DEFAULT_ROSTER_SHAPE.benched).toBeGreaterThan(0);
});
