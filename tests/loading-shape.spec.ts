import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createLoader } from "./fixtures/vm-modules";

/**
 * What the release check of 2026-12-28 still saw move as a page landed, each
 * held by the skeleton it belongs to. Offline: static markup, no pixels.
 */

let pathname = "/dashboard/ask";
let active: Record<string, unknown> = {};
let viewer: Record<string, unknown> = {};
let recalled: Record<string, unknown> = {};

const PERSONAL = { kind: "personal", id: "p", name: "Ana", role: "owner" };
const COACH = { kind: "team", id: "t", name: "Team", role: "coach" };
const PLAYER = { ...COACH, role: "player", myPlayerId: "me" };

const loader = createLoader({
  stubs: {
    "@/components/dashboard/workspace-provider": {
      useWorkspace: () => ({ active, available: [active], viewer }),
    },
    "next/navigation": {
      usePathname: () => pathname,
      useParams: () => ({ playerId: pathname.split("/").at(-1) }),
      useSearchParams: () => new URLSearchParams(),
    },
    "next/link": {
      __esModule: true,
      default: ({
        href,
        children,
      }: React.PropsWithChildren<{ href: string }>) =>
        React.createElement("a", { href }, children),
    },
    "@/components/dashboard/loading/shape-memory": {
      isCount: (value: unknown) => Number.isInteger(value),
      rememberShape: () => {},
      recallShape: () => undefined,
      useRememberShape: () => {},
      useRecalledShape: (surface: string) => recalled[surface],
    },
  },
});

function draw(file: string, name: string, props: Record<string, unknown> = {}) {
  const component = (
    loader.load(file) as Record<string, React.ComponentType<typeof props>>
  )[name];
  return renderToStaticMarkup(React.createElement(component, props));
}

const count = (html: string, part: string | RegExp) =>
  html.split(part).length - 1;

test.beforeEach(() => {
  recalled = {};
  viewer = { id: "u", plan: "free" };
  active = PERSONAL;
});

test("a loading list holds its heading's link, unless it had none", () => {
  const FILE = "src/components/dashboard/home-feed/list-pending.tsx";
  const props = { title: "Your numbers", kind: "numbers", rows: 3 };
  expect(draw(FILE, "ListPending", props)).toContain("data-pending-link");
  expect(draw(FILE, "ListPending", { ...props, link: false })).not.toContain(
    "data-pending-link",
  );
});

test("Ask holds the rail and the suggestions it last had", () => {
  const FILE = "src/components/dashboard/ask/ask-pending.tsx";
  pathname = "/dashboard/ask";
  // Never opened: the filter field, and the personal page's link in words.
  const first = draw(FILE, "AskPending");
  expect(count(first, "h-9")).toBe(6);
  expect(first).toContain("Send a match video");

  recalled = {
    "ask:rail:team": { groups: [1, 2], foot: "lines" },
    "ask:starters:team": [120, 200],
  };
  pathname = "/dashboard/team/ask";
  active = COACH;
  const team = draw(FILE, "AskPending");
  expect(count(team, "h-9")).toBe(3);
  expect(count(team, "eyebrow-sm")).toBe(2);
  expect(team).toContain("width:120px");
  expect(team).toContain("width:200px");
  expect(team).not.toContain("Send a match video");
});

test("the rail's rows are counted under the headings it draws", () => {
  const { askGroupSizes } = loader.load(
    "src/components/dashboard/ask/ask-earlier.ts",
  ) as {
    askGroupSizes: (
      rows: { pinnedAt: string | null; updatedAt: string }[],
      timeZone?: string,
    ) => number[];
  };
  const row = (updatedAt: string, pinnedAt: string | null = null) => ({
    updatedAt,
    pinnedAt,
  });
  expect(
    askGroupSizes(
      [
        row("2026-10-02T12:00:00Z", "2026-10-03T12:00:00Z"),
        row("2026-10-09T12:00:00Z"),
        row("2026-10-08T12:00:00Z"),
        row("2026-09-08T12:00:00Z"),
      ],
      "UTC",
    ),
  ).toEqual([1, 2, 1]);
});

test("a team's first Opponents visit holds the program pill open", () => {
  const { useRecalledOpponentsShape } = loader.load(
    "src/components/dashboard/opponents/opponents-shape-memory.ts",
  ) as {
    useRecalledOpponentsShape: (
      scope: string,
      id: string,
    ) => { programPicker: boolean; pager: boolean };
  };
  const read = (scope: string) => {
    let shape: { programPicker: boolean; pager: boolean } | undefined;
    const Probe = () => {
      shape = useRecalledOpponentsShape(scope, "t");
      return null;
    };
    renderToStaticMarkup(React.createElement(Probe));
    return shape;
  };
  expect(read("team")).toMatchObject({ programPicker: true, pager: false });
  expect(read("personal")).toMatchObject({ programPicker: false });
});

test("a player's page holds ⋯ only for who will see it", () => {
  const FILE = "src/components/dashboard/loading/player-profile-pending.tsx";
  pathname = "/dashboard/team/roster/me";
  const buttons = () =>
    count(
      draw(FILE, "PlayerProfileSkeleton"),
      "size-8 rounded-[var(--radius-b",
    );
  active = COACH;
  expect(buttons()).toBe(2);
  active = PLAYER;
  expect(buttons()).toBe(2);
  active = { ...PLAYER, myPlayerId: "someone-else" };
  expect(buttons()).toBe(1);
});

test("a season's skeleton draws the rows the season last had", () => {
  const FILE = "src/components/dashboard/loading/player-profile-pending.tsx";
  const first = draw(FILE, "ProfileStatisticsPanePending");
  recalled = { "season-statistics": { split: true, net: [true, true] } };
  const split = draw(FILE, "ProfileStatisticsPanePending");
  expect(split.length).toBeGreaterThan(first.length);
  // Nobody at the net: one sentence, not two second bars.
  recalled = { "season-statistics": { split: true, net: [false, false] } };
  const still = draw(FILE, "ProfileStatisticsPanePending");
  expect(count(split, "h-1.5 rounded") - count(still, "h-1.5 rounded")).toBe(2);
});

test("Settings › Plan and Usage draw only what the account will get", () => {
  const FILE = "src/components/dashboard/loading/settings-pending.tsx";
  viewer = { id: "u", plan: "player" };
  active = { ...PERSONAL, plan: "player", unlimitedVideo: false };
  expect(draw(FILE, "SettingsPlanPending")).toContain("Extra hours");
  expect(draw(FILE, "SettingsPlanPending")).toContain("Copy your link");
  recalled = { "settings:plan": { gift: true, hours: "none" } };
  viewer = { id: "u", plan: "free" };
  active = PERSONAL;
  const free = draw(FILE, "SettingsPlanPending");
  if (free.includes("Copy your link")) {
    expect(free).toContain("Upload a match");
    expect(free).not.toContain("Extra hours");
  }
  active = COACH;
  expect(draw(FILE, "SettingsUsagePending")).not.toContain("No analysis hours");
  recalled = { "settings:program-usage": { lines: 0, scouting: false } };
  expect(draw(FILE, "SettingsUsagePending")).toContain("No analysis hours");
});

test("the header says Roster and holds the name while a player loads", () => {
  const html = draw(
    "src/components/dashboard/loading/profile-trail-pending.tsx",
    "ProfileTrailPending",
  );
  expect(html).toContain('<a href="/dashboard/team/roster">Roster</a>');
  expect(count(html, "data-pending-bar")).toBe(2);
});

test("a Visualizations wall draws the cards it last had", () => {
  const FILE = "src/components/dashboard/loading/match-report-pending.tsx";
  const card = "rounded-[var(--radius-card)] border";
  expect(count(draw(FILE, "VisualizationsPanePending"), card)).toBe(4);
  recalled = {
    "viz-wall": {
      chips: [65, 60, 50, 82],
      legend: [44],
      cards: [[30, 40], [50]],
      notes: [
        [0, 0],
        [16.5, 0],
      ],
    },
  };
  const wall = draw(FILE, "VisualizationsPanePending");
  expect(count(wall, card)).toBe(2);
  expect(wall).toContain("width:82px");
  // Two chips are the two players: no Default | Saved, so no rule after it.
  recalled = { "viz-wall": { chips: [50, 82], legend: [44], cards: [[30]] } };
  expect(count(draw(FILE, "VisualizationsPanePending"), "h-4 w-px")).toBe(0);
});

test("an admin table draws the rows it last had, to a limit", () => {
  const FILE = "src/components/admin/conference-teams-section.tsx";
  const height = () => draw(FILE, "ConferenceTeamsSectionSkeleton").length;
  const table = (rows: number) => ({
    "admin-table:conference:undefined": { rows, counts: {} },
  });
  const first = height();
  recalled = table(4);
  expect(height()).toBe(first);
  recalled = table(9);
  expect(height()).toBeGreaterThan(first);
  const forty = ((recalled = table(40)), height());
  recalled = table(400);
  expect(height()).toBe(forty);
});

test("a team's Details and People hold the height they last had", () => {
  recalled = { "admin-blocks": { details: 138, people: 270 } };
  expect(
    draw(
      "src/components/admin/admin-details-card.tsx",
      "AdminDetailsCardSkeleton",
    ),
  ).toContain("min-height:138px");
  expect(
    draw(
      "src/components/admin/admin-people-card.tsx",
      "AdminPeopleListSkeleton",
    ),
  ).toContain("height:270px");
});
