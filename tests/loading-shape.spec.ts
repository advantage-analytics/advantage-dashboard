import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { dateAt } from "./fixtures/fixed-clock";
import { createLoader } from "./fixtures/vm-modules";

/**
 * What the release check of 2026-12-28 still saw move as a page landed, each
 * held by the skeleton it belongs to. Offline: static markup, no pixels.
 */

let pathname = "/dashboard/ask";
let active: Record<string, unknown> = {};
let viewer: Record<string, unknown> = {};
let recalled: Record<string, unknown> = {};
/** Plans begin January 1, 2027, and Settings draws differently from then. */
let today = "2027-01-15T12:00:00Z";

const PERSONAL = { kind: "personal", id: "p", name: "Ana", role: "owner" };
const COACH = { kind: "team", id: "t", name: "Team", role: "coach" };
const PLAYER = { ...COACH, role: "player", myPlayerId: "me" };

const loader = createLoader({
  globals: { Date: dateAt(() => today) },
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
      isTally: (value: unknown) => Number.isInteger(value),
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
  today = "2027-01-15T12:00:00Z";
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
  expect(free).toContain("Copy your link");
  expect(free).toContain("Upload a match");
  // Free buys hours too, and has no subscription to manage.
  expect(free).toContain("Extra hours");
  expect(free).not.toContain("Manage billing");
  // Before plans began, Free had the beta's hours card and none of these.
  today = "2026-12-15T12:00:00Z";
  const beta = draw(FILE, "SettingsPlanPending");
  expect(beta).toContain("Credit history");
  expect(beta).not.toContain("Copy your link");
  expect(beta).not.toContain("Extra hours");
  // And Usage had a card for each team, with the lines it last drew.
  active = COACH;
  expect(draw(FILE, "SettingsUsagePending")).not.toContain("No analysis hours");
  recalled = { "settings:program-usage": { lines: 0, scouting: false } };
  expect(draw(FILE, "SettingsUsagePending")).toContain("No analysis hours");
  // From January a team's hours are on its own page instead.
  today = "2027-01-15T12:00:00Z";
  expect(draw(FILE, "SettingsUsagePending")).not.toContain("Shared hours");
});

test("the header names the list and holds the name while a player loads", () => {
  const trail = (from: string) =>
    draw(
      "src/components/dashboard/loading/profile-trail-pending.tsx",
      "ProfileTrailPending",
      { from },
    );
  expect(trail("roster")).toContain(
    '<a href="/dashboard/team/roster">Roster</a>',
  );
  expect(trail("opponents")).toContain(
    '<a href="/dashboard/opponents">Opponents</a>',
  );
  expect(count(trail("roster"), "data-pending-bar")).toBe(2);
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
      feet: [
        { bar: true, hand: 0 },
        { bar: false, hand: 16.5 },
      ],
    },
  };
  const wall = draw(FILE, "VisualizationsPanePending");
  expect(count(wall, card)).toBe(2);
  expect(wall).toContain("width:82px");
  // Approaches with no landing drew no split bar, so none is held for it.
  expect(count(wall, "h-1.5 rounded-[3px]")).toBe(1);
  expect(wall).toContain("height:16.5px");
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

test("an opponent's page loads as what it will be", () => {
  const FILE = "src/app/dashboard/opponents/[playerId]/loading.tsx";
  pathname = "/dashboard/opponents/o-1";
  const own = draw(FILE, "default");
  expect(own).not.toContain("Lineup");
  expect(own).not.toContain(">Opponents<");
  expect(own).toContain("Plays");

  active = COACH;
  const team = draw(FILE, "default");
  expect(team).toContain("Lineup");
  expect(team).toContain(">Opponents<");

  // What the page itself last drew outranks both.
  recalled = { "profile-frame": { block: 171.5, actions: 1, foot: false } };
  const seen = draw(FILE, "default");
  expect(seen).toContain("height:171.5px");
  expect(count(seen, "size-8 rounded")).toBe(count(team, "size-8 rounded") - 1);
  expect(count(seen, "h-9 rounded")).toBe(0);
});

test("a team's activity log is held open", () => {
  const html = draw(
    "src/components/admin/team-page-skeleton.tsx",
    "TeamPageSkeleton",
  );
  expect(html).toContain("Activity log");
  recalled = { "admin-blocks": { activity: 212 } };
  expect(
    draw("src/components/admin/team-page-skeleton.tsx", "TeamPageSkeleton"),
  ).toContain("height:212px");
});

test("the pay report loads with the notes it last had", () => {
  const FILE = "src/components/admin/labels-practice/pay-report-table.tsx";
  expect(draw(FILE, "PayReportPageSkeleton")).not.toContain("Greyed sessions");
  recalled = {
    "admin-table:label-pay": { rows: 2, counts: { waiting: 1, untracked: 0 } },
  };
  const html = draw(FILE, "PayReportPageSkeleton");
  expect(html).toContain("Greyed sessions");
  expect(html).not.toContain("no active time was recorded");
  expect(count(html, 'type="date"')).toBe(2);
});

test("a profile with nothing analyzed loads as it lands", () => {
  const FILE = "src/app/dashboard/opponents/[playerId]/loading.tsx";
  pathname = "/dashboard/opponents/o-1";
  active = COACH;
  const first = draw(FILE, "default");
  expect(first).toContain('aria-label="Loading match picker"');
  expect(first).not.toContain("<style>");

  recalled = {
    "profile-picker": false,
    "profile-frame": { block: 150, actions: 2, foot: true, school: false },
    "season-cards": { width: 796, insight: 113, columns: [[746, 226], [231]] },
  };
  const seen = draw(FILE, "default");
  expect(seen).not.toContain('aria-label="Loading match picker"');
  // The school's line is the one 96px bar the rail's block draws.
  expect(count(first, "h-2.5 w-24")).toBe(count(seen, "h-2.5 w-24") + 1);
  // Each box at its own height, at the width it was measured at alone.
  expect(seen).toContain(
    "@container (min-width:795px) and (max-width:797px){[data-season-pending]>:nth-child(1){height:113px;flex:none;",
  );
  expect(seen).toContain(
    "[data-season-pending]>:nth-child(2)>:nth-child(2)>:nth-child(1){height:231px;flex:none;",
  );
});

test("an admin's match loads with the rail and title it last had", () => {
  const FILE = "src/components/admin/matches/admin-report-skeleton.tsx";
  const props = { view: "statistics" };
  const first = draw(FILE, "AdminMatchReportPending", props);
  expect(first).toContain(">Video<");
  expect(count(first, "h-3 w-20")).toBe(1);

  recalled = {
    "admin-report": {
      video: false,
      label: false,
      facts: [{ kind: "status", width: 61 }],
    },
  };
  const seen = draw(FILE, "AdminMatchReportPending", props);
  expect(seen).not.toContain(">Video<");
  expect(seen).toContain(">Visualizations<");
  expect(count(seen, "h-3 w-20")).toBe(0);
  expect(seen).toContain("width:61px");
});
