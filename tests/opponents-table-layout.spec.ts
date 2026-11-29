import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  TEAM_OPPONENTS_COLUMNS,
  TEAM_OPPONENTS_GRID_TEMPLATE,
  TEAM_OPPONENTS_GRID_TEMPLATE_COMPACT,
  TEAM_OPPONENTS_MIN_WIDTH,
  TEAM_OPPONENTS_MIN_WIDTH_COMPACT,
} from "@/components/dashboard/opponents/opponents-table-layout";
import { opponentPlaysShort } from "@/components/dashboard/opponents/opponent-style";
import { PANEL_WIDTH } from "@/components/dashboard/sidebar/sidebar-state";
import {
  groupTeamOpponents,
  type TeamOpponent,
  type TeamOpponentMatchInput,
  type TeamOpponentProgram,
  type TeamOpponentRosterPlayer,
} from "@/lib/data/team-opponents";

import { createLoader } from "./fixtures/vm-modules";

/**
 * The team Opponents table "2a‴": tracks that fit a 1280 laptop, Plays as the
 * "R · 2H" shorthand, full school names that truncate, and a date-only "Last
 * played" column. Geometry is arithmetic on the shared template; the cells are
 * rendered offline from the real `team-opponents-table.tsx` with only
 * `next/link`, the tooltip, the crest and the Faced-by stack stubbed.
 */

/* ── Geometry ────────────────────────────────────────────────────────────── */

/** `OPPONENTS_PAGE_COLUMN`'s `xl:px-14` — xl starts at exactly 1280. */
const PAGE_COLUMN_PADDING = 56;
/** `OPPONENTS_CARD_PADDING`'s 24px sides. */
const CARD_INSET = 24;
/** `OPPONENTS_ROW_FRAME`'s `gap-x-4`. */
const COLUMN_GAP = 16;
/** The opponent drawer's width beside the table. */
const DRAWER_WIDTH = 340;

function contentWidth(viewport: number, drawer = 0) {
  return (
    viewport - PANEL_WIDTH - drawer - 2 * PAGE_COLUMN_PADDING - 2 * CARD_INSET
  );
}

/** Each track's minimum: a fixed px, or the floor of `minmax(Npx, …)`. */
function trackFloors(template: string): number[] {
  const tracks = template.match(/minmax\([^)]*\)|[^\s]+/g) ?? [];
  return tracks.map((track) => {
    const px = /^(?:minmax\()?(\d+)px/.exec(track);
    if (!px) throw new Error(`track without a px floor: ${track}`);
    return Number(px[1]);
  });
}

function rowFloor(template: string): number {
  const floors = trackFloors(template);
  return (
    floors.reduce((sum, width) => sum + width, 0) +
    (floors.length - 1) * COLUMN_GAP
  );
}

test.describe("the team tracks fit a 1280 laptop", () => {
  test("the card holds 888px inside at 1280 with the sidebar pinned", () => {
    expect(contentWidth(1280)).toBe(888);
  });

  test("six tracks and their gaps sum to no more than that", () => {
    expect(trackFloors(TEAM_OPPONENTS_GRID_TEMPLATE)).toHaveLength(6);
    expect(rowFloor(TEAM_OPPONENTS_GRID_TEMPLATE)).toBe(870);
    expect(rowFloor(TEAM_OPPONENTS_GRID_TEMPLATE)).toBeLessThanOrEqual(
      contentWidth(1280),
    );
  });

  test("beside the open drawer the compact tracks fit too", () => {
    expect(trackFloors(TEAM_OPPONENTS_GRID_TEMPLATE_COMPACT)).toHaveLength(6);
    expect(rowFloor(TEAM_OPPONENTS_GRID_TEMPLATE_COMPACT)).toBeLessThanOrEqual(
      contentWidth(1280, DRAWER_WIDTH),
    );
  });

  test("the scroll floor is the tracks' own sum, not a stale number", () => {
    expect(TEAM_OPPONENTS_MIN_WIDTH).toBe(
      `min-w-[${rowFloor(TEAM_OPPONENTS_GRID_TEMPLATE)}px]`,
    );
    expect(TEAM_OPPONENTS_MIN_WIDTH_COMPACT).toBe(
      `${TEAM_OPPONENTS_MIN_WIDTH} lg:min-w-[${rowFloor(
        TEAM_OPPONENTS_GRID_TEMPLATE_COMPACT,
      )}px]`,
    );
  });

  test("the last column is headed Last played", () => {
    expect(TEAM_OPPONENTS_COLUMNS).toEqual([
      "Opponent",
      "Program",
      "Faced by",
      "Plays",
      "Record",
      "Last played",
    ]);
  });
});

/* ── Plays shorthand ─────────────────────────────────────────────────────── */

test.describe("Plays shorthand", () => {
  test("hand initial and backhand as 1H / 2H, full words for the hover", () => {
    expect(opponentPlaysShort("right", "two-handed")).toEqual({
      label: "R · 2H",
      title: "Right-handed · Two-handed backhand",
    });
    expect(opponentPlaysShort("Left", "1-handed")).toEqual({
      label: "L · 1H",
      title: "Left-handed · One-handed backhand",
    });
  });

  test("either half alone is the whole cell; neither is null", () => {
    expect(opponentPlaysShort("left", null)?.label).toBe("L");
    expect(opponentPlaysShort(null, "one-handed")?.label).toBe("1H");
    expect(opponentPlaysShort("ambidextrous?", "")).toBeNull();
  });
});

/* ── The rendered rows ───────────────────────────────────────────────────── */

const passThrough = ({ children }: { children?: React.ReactNode }) =>
  React.createElement(React.Fragment, null, children);

function LinkStub({
  href,
  prefetch,
  children,
  ...rest
}: {
  href: string;
  prefetch?: boolean;
  children?: React.ReactNode;
  onClick?: unknown;
}) {
  delete (rest as { onClick?: unknown }).onClick;
  return React.createElement(
    "a",
    { href, "data-prefetch": String(prefetch), ...rest },
    children,
  );
}

const table = createLoader({
  stubs: {
    "next/link": { __esModule: true, default: LinkStub },
    "@/components/ui/tooltip": {
      Tooltip: passThrough,
      TooltipContent: passThrough,
      TooltipProvider: passThrough,
      TooltipTrigger: passThrough,
    },
    "@/components/dashboard/settings/teams/program-crest": {
      ProgramCrest: () => React.createElement("span", { "data-crest": "" }),
    },
    // The DS tooltip, read back as the label it would show on hover.
    "@/components/dashboard/shared/chrome-tooltip": {
      ChromeTooltip: ({
        label,
        children,
      }: {
        label: string;
        children?: React.ReactNode;
      }) => React.createElement("span", { "data-tooltip": label }, children),
    },
    "./faced-by-stack": {
      FacedByStack: () => React.createElement("span", { "data-faced": "" }),
    },
  },
}).load("src/components/dashboard/opponents/team-opponents-table.tsx") as {
  TeamOpponentsTable: React.ComponentType<{
    opponents: readonly TeamOpponent[];
    selectedKey: string | null;
    onToggle: (key: string, viaKeyboard: boolean) => void;
  }>;
};

const ROSTER: TeamOpponentRosterPlayer[] = [
  { playerId: "p-ada", userId: null, name: "Ada Okafor", photoUrl: null },
];

const LONG_SCHOOL: TeamOpponentProgram = {
  id: "prog-long",
  schoolName: "University of North Carolina at Chapel Hill",
  shortCode: "UNC",
  crestUrl: null,
  conference: "ACC",
  division: "D1",
};

let nextId = 0;
function match(
  overrides: Partial<TeamOpponentMatchInput> = {},
): TeamOpponentMatchInput {
  nextId += 1;
  return {
    id: `m${nextId}`,
    date: "2026-09-01",
    player1_id: "p-ada",
    player1_name: "Ada Okafor",
    player2_name: "Ana Castillo",
    created_by: "coach",
    opponent_player_id: null,
    opponent_hand: null,
    opponent_backhand: null,
    score: { player1: [6, 6], player2: [3, 4] },
    values: null,
    opponent_program: null,
    opponent_school: null,
    ...overrides,
  };
}

function render(opponents: readonly TeamOpponent[]): string {
  return renderToStaticMarkup(
    React.createElement(table.TeamOpponentsTable, {
      opponents,
      selectedKey: null,
      onToggle: () => {},
    }),
  );
}

test.describe("the team table's rows", () => {
  const { opponents } = groupTeamOpponents(
    [
      match({
        id: "castillo-new",
        date: "2026-09-12T00:00:00+00:00",
        opponent_hand: "right",
        opponent_backhand: "two-handed",
        opponent_program: LONG_SCHOOL,
      }),
      match({ id: "castillo-old", date: "2025-04-03" }),
      match({
        id: "reyes",
        player2_name: "Dana Reyes",
        date: "2025-03-08",
        opponent_school: "Pacific Northwest Community College of the Arts",
        score: { player1: [2, 3], player2: [6, 6] },
      }),
    ],
    ROSTER,
    "2026–27",
  );
  const html = render(opponents);

  test("Plays draws the shorthand, with the full words on hover", () => {
    expect(html).toContain(
      '<span data-tooltip="Right-handed · Two-handed backhand"><span class="tabular min-w-0 truncate',
    );
    expect(html).toContain('<span aria-hidden="true">R · 2H</span>');
    expect(html).not.toContain("Right · Two-handed");
    // No native title anywhere in the row (the repo's lint bans it).
    expect(html).not.toContain(" title=");
  });

  test("a school is its full name, truncating, with the name on hover", () => {
    for (const name of [
      "University of North Carolina at Chapel Hill",
      "Pacific Northwest Community College of the Arts",
    ]) {
      expect(html).toContain(
        `<span data-tooltip="${name}"><span class="min-w-0 flex-1 truncate text-[12px] text-[var(--ink-600)]">${name}</span></span>`,
      );
    }
  });

  test("Last played is a date on every row, with no result mark or score", () => {
    expect(opponents).toHaveLength(2);
    // Each Last played link's whole text: the screen-reader lead, then the
    // date and nothing else. Read as calendar days, so a midnight-UTC
    // timestamp never prints the day before; a day from an earlier year than
    // today's carries its year.
    const cells = [
      ...html.matchAll(/<a href="([^"]+)"[^>]*>(.*?)<\/a>/g),
    ].filter(([, , inner]) => inner.includes("Open last match:"));
    const texts = cells.map(([, href, inner]) => [
      href,
      inner.replace(/<[^>]+>/g, ""),
    ]);
    expect(texts).toHaveLength(2);
    expect(texts[0][0]).toBe("/dashboard/matches/castillo-new");
    expect(texts[0][1]).toMatch(/^Open last match:Sep 12(, 2026)?$/);
    expect(texts[1]).toEqual([
      "/dashboard/matches/reyes",
      "Open last match:Mar 8, 2025",
    ]);
  });

  test("the form strip keeps its empty ticks", () => {
    // Reyes has one meeting: one bar and four ghost ticks make the five.
    const row = html.slice(html.indexOf("Dana Reyes"));
    const ghosts = row.match(
      /<span aria-hidden="true" class="flex h-7 w-\[5\.5px\][^"]*">/g,
    );
    expect(ghosts).toHaveLength(4);
  });
});
