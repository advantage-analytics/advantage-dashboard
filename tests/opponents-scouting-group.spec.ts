import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  applyOpponentCut,
  describeOpponentFilters,
  isScoutingFilmEmpty,
  NO_OPPONENT_FILTERS,
  OPPONENT_SOURCE_OPTIONS,
  RESTING_OPPONENT_CUT,
  type OpponentCut,
  type OpponentSourceFilter,
} from "@/components/dashboard/opponents/opponents-views";
import type { TeamOpponent } from "@/lib/data/team-opponents";

import { opponentRowLink } from "@/components/dashboard/opponents/opponents-table-layout";
import {
  opponentRowHref,
  scoutedProfileHref,
} from "@/components/dashboard/opponents/scouted-profile-href";
import { createLoader } from "./fixtures/vm-modules";

/**
 * The scouting half of the team Opponents table (design frames 2a‴ and 2c):
 * scouting-only players grouped last under "Scouted, not yet faced · N", the
 * binoculars after their name and a dash for Faced by, the Source facet's
 * cut, and the Scouting empty state.
 *
 * The table and the empty state render offline from the real files; only
 * `next/link`, `next/navigation` and the Radix tooltip are stubbed.
 */

const passThrough = ({ children }: { children?: React.ReactNode }) =>
  React.createElement(React.Fragment, null, children);

function LinkStub({
  href,
  children,
  ...rest
}: {
  href: string;
  prefetch?: boolean;
  children?: React.ReactNode;
  onClick?: unknown;
}) {
  delete (rest as { onClick?: unknown }).onClick;
  delete (rest as { prefetch?: unknown }).prefetch;
  return React.createElement("a", { href, ...rest }, children);
}

const loader = createLoader({
  stubs: {
    "next/link": { __esModule: true, default: LinkStub },
    "next/navigation": {
      useRouter: () => ({ push() {}, replace() {}, prefetch() {} }),
      usePathname: () => "/dashboard/opponents",
      useSearchParams: () => new URLSearchParams(),
    },
    "@/components/ui/tooltip": {
      Tooltip: passThrough,
      TooltipContent: passThrough,
      TooltipProvider: passThrough,
      TooltipTrigger: passThrough,
    },
  },
});

const { TeamOpponentsTable } = loader.load(
  "src/components/dashboard/opponents/team-opponents-table.tsx",
) as {
  TeamOpponentsTable: React.ComponentType<{
    opponents: readonly TeamOpponent[];
    selectedKey: string | null;
    onToggle: (key: string, viaKeyboard: boolean) => void;
    onOpen: (href: string, newTab: boolean) => void;
    empty?: React.ReactNode;
  }>;
};

const { ScoutingEmptyBody } = loader.load(
  "src/components/dashboard/opponents/team-opponents-page-content.tsx",
) as { ScoutingEmptyBody: React.ComponentType };

function opponent(
  name: string,
  date: string,
  scoutingOnly: boolean,
): TeamOpponent {
  return {
    key: name.toLowerCase().replace(/\s+/g, "-"),
    opponentPlayerId: null,
    name,
    hand: "right",
    backhand: "two-handed",
    played: scoutingOnly ? 0 : 1,
    analyzed: 0,
    wins: scoutingOnly ? 0 : 1,
    losses: 0,
    playedThisSeason: scoutingOnly ? 0 : 1,
    form: scoutingOnly ? [] : ["win"],
    lastMatch: {
      id: `m-${name}`,
      date,
      won: scoutingOnly ? null : true,
      sets: [],
    },
    measures: [],
    program: null,
    school: null,
    unattached: false,
    recent: [],
    matchIds: scoutingOnly ? [] : [`m-${name}`],
    editableMatchIds: [],
    facedBy: scoutingOnly
      ? []
      : [{ playerId: "p1", name: "Avery Zane", avatarUrl: null }],
    scoutingOnly,
    scoutingMatchIds: scoutingOnly ? [`m-${name}`] : [],
    scoutingSeats: scoutingOnly ? { [`m-${name}`]: 1 } : {},
    scoutedPlayerId: null,
  } as unknown as TeamOpponent;
}

// The newest row is scouting film: the sort alone would put it first.
const LISTED: TeamOpponent[] = [
  opponent("Jake Sterling", "2026-11-21", true),
  opponent("Riley Park", "2026-11-01", false),
  opponent("Alejandro Lopes", "2026-11-20", true),
  opponent("Sam Ortiz", "2026-10-18", false),
];

const cutWith = (source: OpponentSourceFilter | null): OpponentCut => ({
  ...RESTING_OPPONENT_CUT,
  filters: { ...NO_OPPONENT_FILTERS, source },
});

const render = (opponents: readonly TeamOpponent[], empty?: React.ReactNode) =>
  renderToStaticMarkup(
    React.createElement(TeamOpponentsTable, {
      opponents,
      selectedKey: null,
      onToggle: () => {},
      onOpen: () => {},
      empty,
    }),
  );

/** Each row's name, in document order, by the row id the table stamps. */
const rowOrder = (html: string) =>
  [...html.matchAll(/id="opponent-row-([^"]+)"/g)].map((m) => m[1]);

/** The HTML of one row, from its id to the next row (or the end). */
function rowHtml(html: string, key: string): string {
  const start = html.indexOf(`id="opponent-row-${key}"`);
  const next = html.indexOf('id="opponent-row-', start + 1);
  return html.slice(start, next === -1 ? undefined : next);
}

test.describe("where a row goes", () => {
  const withId = (o: TeamOpponent, id: string | null): TeamOpponent => ({
    ...o,
    scoutedPlayerId: id,
  });
  const filmOnly = withId(opponent("Jake Sterling", "2026-11-21", true), "sp1");
  const both = withId(opponent("Riley Park", "2026-11-01", false), "sp2");
  const nameOnly = opponent("Kim", "2026-11-20", true);

  test("a player seen only on film opens their scouting profile, row and name", () => {
    const row = rowHtml(render([filmOnly]), filmOnly.key);
    expect(row).toContain('data-row-href="/dashboard/opponents/sp1"');
    expect(row).toContain('href="/dashboard/opponents/sp1"');
    expect(row).not.toContain("/dashboard/matches?");
  });

  test("a player also faced, or saved by name only, keeps the drawer", () => {
    for (const o of [both, nameOnly]) {
      const row = rowHtml(render([o]), o.key);
      expect(row).not.toContain("data-row-href");
      expect(row).not.toContain("/dashboard/opponents/");
      expect(opponentRowHref(o)).toBeNull();
    }
    // The faced one's drawer links instead.
    expect(scoutedProfileHref(both)).toBe("/dashboard/opponents/sp2");
    expect(scoutedProfileHref(nameOnly)).toBeNull();
  });

  test("a click goes there, with a modifier in a new tab, and Enter or Space on the row itself", () => {
    const opened: [string, boolean][] = [];
    const control = opponentRowLink("/x", (href, newTab) =>
      opened.push([href, newTab]),
    );
    control.onClick({ metaKey: false, ctrlKey: false } as never);
    control.onClick({ metaKey: true, ctrlKey: false } as never);
    const row = {};
    const key = (k: string, target: object) =>
      control.onKeyDown({
        key: k,
        target,
        currentTarget: row,
        metaKey: false,
        ctrlKey: false,
        preventDefault: () => {},
      } as never);
    key("Enter", row);
    key(" ", row);
    key("Enter", {}); // from the link inside: it travels by itself
    key("a", row);
    expect(opened).toEqual([
      ["/x", false],
      ["/x", true],
      ["/x", false],
      ["/x", false],
    ]);
  });

  test("the drawer's ↑/↓ never lands on a row that opens a page", () => {
    const page = readFileSync(
      "src/components/dashboard/opponents/team-opponents-page-content.tsx",
      "utf8",
    ).replace(/\s+/g, " ");
    expect(page).toContain(
      "visibleOpponents.filter((o) => !opponentRowHref(o)).map((o) => o.key)",
    );
  });
});

test.describe("the scouted group", () => {
  test("scouting-only rows sort last, whatever the sort", () => {
    for (const sort of ["last-played", "name", "most-played"] as const) {
      const { visible } = applyOpponentCut(LISTED, {
        ...RESTING_OPPONENT_CUT,
        sort,
      });
      const flags = visible.map((o) => o.scoutingOnly);
      expect(flags).toEqual([false, false, true, true]);
    }
  });

  test("they render below a divider whose count is the rows under it", () => {
    const { visible } = applyOpponentCut(LISTED, RESTING_OPPONENT_CUT);
    const html = render(visible);
    const dividers = html.match(/data-scouted-divider/g) ?? [];
    expect(dividers).toHaveLength(1);
    expect(html).toContain("Scouted, not yet faced · 2");
    expect(html).toMatch(/data-scouted-divider[^>]*><span class="eyebrow-sm">/);

    const divider = html.indexOf("data-scouted-divider");
    const keys = rowOrder(html);
    expect(keys).toEqual([
      "riley-park",
      "sam-ortiz",
      "jake-sterling",
      "alejandro-lopes",
    ]);
    // Every row after the divider is scouting-only; none before it is.
    const after = keys.filter(
      (key) => html.indexOf(`id="opponent-row-${key}"`) > divider,
    );
    expect(after).toEqual(["jake-sterling", "alejandro-lopes"]);
  });

  test("with no scouting-only rows there is no divider", () => {
    const html = render(LISTED.filter((o) => !o.scoutingOnly));
    expect(html).not.toContain("data-scouted-divider");
    expect(html).not.toContain("Scouted, not yet faced");
  });

  test("a scouted name carries the binoculars and Faced by is a dash", () => {
    const html = render(applyOpponentCut(LISTED, RESTING_OPPONENT_CUT).visible);

    const scouted = rowHtml(html, "jake-sterling");
    expect(scouted).toContain("lucide-binoculars");
    expect(scouted).toContain("data-scouted-mark");
    expect(scouted).toContain("Not yet faced");
    expect(scouted).toContain("—");
    expect(scouted).not.toContain("Avery");

    const faced = rowHtml(html, "riley-park");
    expect(faced).not.toContain("lucide-binoculars");
    expect(faced).not.toContain("Not yet faced");
  });
});

test.describe("the Source facet", () => {
  test("offers Any, Faced and Scouting", () => {
    expect(OPPONENT_SOURCE_OPTIONS.map((o) => o.label)).toEqual([
      "Any",
      "Faced",
      "Scouting",
    ]);
  });

  test("Scouting leaves only scouting rows, and the table draws only them", () => {
    const { visible, inView } = applyOpponentCut(LISTED, cutWith("scouting"));
    expect(visible.map((o) => o.name)).toEqual([
      "Jake Sterling",
      "Alejandro Lopes",
    ]);
    expect(inView).toBe(4);
    const html = render(visible);
    expect(rowOrder(html)).toEqual(["jake-sterling", "alejandro-lopes"]);
    expect(html).toContain("Scouted, not yet faced · 2");
  });

  test("Faced leaves only faced rows, with no divider", () => {
    const { visible } = applyOpponentCut(LISTED, cutWith("faced"));
    expect(visible.every((o) => !o.scoutingOnly)).toBe(true);
    expect(render(visible)).not.toContain("data-scouted-divider");
  });

  test("the strip names the cut as the frame does", () => {
    expect(
      describeOpponentFilters({ ...NO_OPPONENT_FILTERS, source: "scouting" }),
    ).toBe("Scouting only");
  });
});

test.describe("the Scouting empty state", () => {
  const faced = LISTED.filter((o) => !o.scoutingOnly);

  test("is chosen only for Scouting with no scouting film at all", () => {
    expect(isScoutingFilmEmpty(faced, { source: "scouting" })).toBe(true);
    expect(isScoutingFilmEmpty(faced, { source: null })).toBe(false);
    expect(isScoutingFilmEmpty(faced, { source: "faced" })).toBe(false);
    // Film exists but the cut hid it: the generic empty sentence, not this.
    expect(isScoutingFilmEmpty(LISTED, { source: "scouting" })).toBe(false);
    // Film of somebody the roster has also met is film all the same.
    expect(
      isScoutingFilmEmpty(
        [{ scoutingOnly: false, scoutingMatchIds: ["film-1"] }],
        { source: "scouting" },
      ),
    ).toBe(false);
  });

  test("renders under the column headers with the upload link", () => {
    const { visible } = applyOpponentCut(faced, cutWith("scouting"));
    expect(visible).toHaveLength(0);
    const html = render(visible, React.createElement(ScoutingEmptyBody));

    expect(html).toContain("Opponent");
    expect(html).toContain('role="status"');
    expect(html).toContain("lucide-binoculars");
    expect(html).toContain("No scouting film yet");
    expect(html).toContain("two players you&#x27;ll face");
    expect(html).toMatch(
      /<a href="\/dashboard\/matches\/new\?subject=scouting"[^>]*>Upload scouting film<\/a>/,
    );
    expect(html).not.toContain("opponent-row-");
  });
});
