import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import * as film from "@/components/dashboard/opponents/opponent-scouting-film";
import {
  SCOUTING_FILM_COLUMNS,
  SCOUTING_FILM_ERROR,
  scoutingFilmRows,
  type ScoutingFilmDbRow,
  type ScoutingFilmState,
} from "@/components/dashboard/opponents/opponent-scouting-film";
import type { TeamOpponent } from "@/lib/data/team-opponents";

import { createLoader, marker } from "./fixtures/vm-modules";

/**
 * The team opponent drawer's "Scouting film" group (plan step E3): drawn
 * directly under the head-to-head for an opponent with film, absent for one
 * without, and never a change to the head-to-head's own figures.
 *
 * The drawer renders offline from the real files (`fixtures/vm-modules`);
 * only the frame, the router, the workspace and the browser client are
 * stubbed. On a server render the group's read has not run, so the drawer
 * shows the group's skeleton — the group itself, in each state, is drawn
 * through `ScoutingFilmList`.
 */

const passThrough = ({ children }: { children?: React.ReactNode }) =>
  React.createElement(React.Fragment, null, children);

function LinkStub({
  href,
  children,
  className,
}: {
  href: string;
  children?: React.ReactNode;
  className?: string;
}) {
  return React.createElement("a", { href, className }, children);
}

const loader = createLoader({
  stubs: {
    "next/link": { __esModule: true, default: LinkStub },
    "next/image": marker("Image"),
    "next/navigation": {
      useRouter: () => ({ refresh() {}, push() {}, replace() {} }),
      usePathname: () => "/dashboard/opponents",
      useSearchParams: () => new URLSearchParams(),
    },
    "@/lib/supabase/client": { createClient: () => null },
    "@/components/dashboard/workspace-provider": {
      useWorkspace: () => ({
        active: { kind: "team", role: "coach", id: "program-1" },
      }),
    },
    // The rail shell: its body and footer, nothing of the header.
    "@/components/dashboard/matches/match-drawer": {
      PeekDrawerFrame: ({ children }: { children?: React.ReactNode }) =>
        React.createElement("aside", null, children),
    },
    "@/components/dashboard/matches/opponent-team-field": {
      OpponentTeamField: marker("OpponentTeamField"),
    },
    "@/components/ui/tooltip": {
      Tooltip: passThrough,
      TooltipContent: passThrough,
      TooltipProvider: passThrough,
      TooltipTrigger: passThrough,
    },
  },
});

const { TeamOpponentDrawer } = loader.load(
  "src/components/dashboard/opponents/team-opponent-drawer.tsx",
) as { TeamOpponentDrawer: React.ComponentType<Record<string, unknown>> };

const { ScoutingFilmList, SCOUTING_FILM_LABEL } = loader.load(
  "src/components/dashboard/opponents/opponent-scouting-film-section.tsx",
) as {
  ScoutingFilmList: React.ComponentType<{
    state: ScoutingFilmState;
    expected: number;
    profileHref?: string | null;
  }>;
  SCOUTING_FILM_LABEL: string;
};

const MEASURES = [
  {
    key: "total_points_won_pct",
    label: "Total points won",
    value: 54,
    trend: 2,
  },
  {
    key: "first_serve_won_pct",
    label: "First serve won",
    value: 70,
    trend: null,
  },
  {
    key: "first_return_won_pct",
    label: "First return won",
    value: 31,
    trend: null,
  },
  {
    key: "break_points_converted_pct",
    label: "Break points converted",
    value: 40,
    trend: null,
  },
];

/** A faced opponent: one meeting, a 1-0 record, figures for the chart. */
function opponent(scoutingMatchIds: string[]): TeamOpponent {
  const recent = [
    {
      id: "meeting-1",
      date: "2026-10-18T00:00:00Z",
      won: true,
      sets: [
        {
          player1: 6,
          player2: 4,
          player1Tiebreak: null,
          player2Tiebreak: null,
        },
      ],
      event: "Fall Invitational",
      inSeason: true,
      values: {
        total_points_won_pct: 54,
        first_serve_won_pct: 70,
        first_return_won_pct: 31,
        break_points_converted_pct: 40,
      },
      rosterPlayerId: "p1",
    },
  ];
  return {
    key: "id:opp-1",
    opponentPlayerId: "opp-1",
    name: "Jake Sterling",
    hand: "right",
    backhand: "two-handed",
    played: 1,
    analyzed: 1,
    wins: 1,
    losses: 0,
    playedThisSeason: 1,
    form: ["win"],
    lastMatch: { id: "meeting-1", date: recent[0].date, won: true, sets: [] },
    measures: MEASURES,
    program: null,
    school: null,
    unattached: false,
    recent,
    matchIds: ["meeting-1"],
    editableMatchIds: [],
    facedBy: [
      {
        playerId: "p1",
        name: "Avery Zane",
        firstName: "Avery",
        photoUrl: null,
        wins: 1,
        losses: 0,
        played: 1,
        analyzed: 1,
        recent,
        measures: MEASURES,
      },
    ],
    scoutingOnly: false,
    scoutingMatchIds,
    scoutingSeats: Object.fromEntries(scoutingMatchIds.map((id) => [id, 1])),
    scoutedPlayerId: null,
  } as unknown as TeamOpponent;
}

const renderDrawer = (o: TeamOpponent) =>
  renderToStaticMarkup(
    React.createElement(TeamOpponentDrawer, {
      opponent: o,
      index: 0,
      total: 1,
      closing: false,
      autoFocus: false,
      onPrev() {},
      onNext() {},
      onClose() {},
      onClosed() {},
    }),
  );

const GROUP_RE =
  /<section[^>]*data-drawer-group="scouting-film"[\s\S]*?<\/section>/;

test.describe("the drawer's Scouting film group", () => {
  test("is drawn for an opponent with film, after the head-to-head", () => {
    const html = renderDrawer(opponent(["film-2", "film-1"]));
    const group = html.indexOf('data-drawer-group="scouting-film"');
    expect(group).toBeGreaterThan(-1);
    expect(html).toContain(`>${SCOUTING_FILM_LABEL}</span>`);

    // The head-to-head's last section — Recent matches and its meeting row —
    // ends before the group starts, and nothing follows the group.
    const recentLabel = html.indexOf(">Recent matches<");
    const meetingRow = html.indexOf('href="/dashboard/matches/meeting-1"');
    expect(recentLabel).toBeGreaterThan(-1);
    expect(meetingRow).toBeGreaterThan(recentLabel);
    expect(group).toBeGreaterThan(meetingRow);
    expect(html.indexOf('href="/dashboard/matches/', group)).toBe(-1);
    expect(html.slice(html.search(GROUP_RE)).replace(GROUP_RE, "")).toMatch(
      /^(<\/div>|<\/aside>)+$/,
    );

    // Before the read lands it is a skeleton, one row per film.
    const section = html.match(GROUP_RE)![0];
    expect(section).toContain('role="status"');
    expect(section).toContain('aria-label="Loading scouting film"');
    expect(section.match(/data-pending-bar/g)).toHaveLength(2);
  });

  test("is not drawn for an opponent with no film", () => {
    const html = renderDrawer(opponent([]));
    expect(html).not.toContain("scouting-film");
    expect(html).not.toContain(SCOUTING_FILM_LABEL);
  });

  test("leaves the head-to-head exactly as it was", () => {
    const without = renderDrawer(opponent([]));
    const withFilm = renderDrawer(opponent(["film-1", "film-2", "film-3"]));
    expect(withFilm).not.toBe(without);
    expect(withFilm.replace(GROUP_RE, "")).toBe(without);
    // The record and the analyzed count are the meetings' alone.
    expect(withFilm).toContain("1 of 1 analyzed");
    expect(withFilm).toContain("1-0");
  });
});

/** Somebody seen only on film: the loader's empty record (`scoutingOnlyOpponent`). */
function scoutingOnlyOpponent(): TeamOpponent {
  return {
    ...opponent(["film-2", "film-1"]),
    key: "scouted:sp-1",
    opponentPlayerId: null,
    played: 0,
    analyzed: 0,
    wins: 0,
    losses: 0,
    playedThisSeason: 0,
    form: [],
    lastMatch: { id: "film-2", date: "2026-11-02", won: null, sets: [] },
    measures: MEASURES.map((m) => ({ ...m, value: null, trend: null })),
    school: "Ohio State University",
    recent: [],
    matchIds: [],
    editableMatchIds: [],
    facedBy: [],
    scoutingOnly: true,
    scoutedPlayerId: "sp-1",
  } as unknown as TeamOpponent;
}

test.describe("an opponent seen only on film", () => {
  test("draws identity, Plays for and Scouting film, and no record of meetings", () => {
    const html = renderDrawer(scoutingOnlyOpponent());

    // Kept: who they are, where they play, the film.
    expect(html).toContain("Jake Sterling");
    expect(html).toContain("Right-handed");
    expect(html).toContain(">Plays for<");
    expect(html).toContain("Ohio State University");
    expect(html).toMatch(GROUP_RE);

    // Gone: a record nobody played, and the groups that list it.
    expect(html).not.toContain(">Faced by<");
    expect(html).not.toContain("analyzed");
    expect(html).not.toContain("0-0");
    expect(html).not.toContain(">All<");
    expect(html).not.toContain("Recent matches");
    // The stand-in for missing numbers promises figures a meeting would
    // bring; film brings none.
    expect(html).not.toMatch(/once|will appear|show up|after/i);
    // Only the three groups' eyebrows are left.
    expect(html.match(/eyebrow-sm/g)).toHaveLength(2);
  });

  test("offers no Plays for action: there is no meeting to write it on", () => {
    // The stubbed workspace is a coach, who sets a faced opponent's team.
    const facedNoTeam = renderDrawer(opponent([]));
    expect(facedNoTeam).toMatch(/aria-label="Add Jake’s team"/);

    const noSchool = {
      ...scoutingOnlyOpponent(),
      school: null,
    } as TeamOpponent;
    for (const o of [scoutingOnlyOpponent(), noSchool]) {
      const html = renderDrawer(o);
      expect(html).not.toMatch(/aria-label="(Add|Change) Jake’s team/);
      // And nothing that says an answer can be given here.
      expect(html).not.toContain("A school, a club, or unattached");
    }
    expect(renderDrawer(noSchool)).toContain("Not set");
  });
});

test.describe("the film cache", () => {
  test("is the loader's answer: the same array hits, a refreshed one reads again", () => {
    const ids = ["film-2", "film-1"];
    const rows = scoutingFilmRows([], ids, {});
    expect(film.cachedScoutingFilm(ids)).toBeUndefined();
    film.rememberScoutingFilm(ids, rows);
    // Stepping ↑↓ back to the opponent: the same object, no round trip.
    expect(film.cachedScoutingFilm(ids)).toBe(rows);
    // A route refresh delivers a new array holding the same ids — an edited
    // score is behind it, so it must not find the old rows.
    expect(film.cachedScoutingFilm([...ids])).toBeUndefined();
  });

  test("is not keyed by a string built from the ids", () => {
    const source = readFileSync(
      "src/components/dashboard/opponents/opponent-scouting-film.ts",
      "utf8",
    );
    expect(source).toContain(
      "new WeakMap<readonly string[], ScoutingFilmRow[]>",
    );
    expect(source).not.toMatch(/new Map<string, ScoutingFilmRow\[\]>/);
    expect(source).toMatch(/\}, \[matchIds\]\);/);
  });
});

test.describe("the group's states", () => {
  const draw = (state: ScoutingFilmState, expected = 2) =>
    renderToStaticMarkup(
      React.createElement(ScoutingFilmList, { state, expected }),
    );

  test("the header links to the scouting profile only when there is one", () => {
    const state = { rows: [], error: null } as ScoutingFilmState;
    const html = renderToStaticMarkup(
      React.createElement(ScoutingFilmList, {
        state,
        expected: 1,
        profileHref: "/dashboard/opponents/sp2",
      }),
    );
    expect(html).toContain('href="/dashboard/opponents/sp2"');
    expect(html).toContain(">Scouting profile</a>");
    expect(draw(state)).not.toContain("Scouting profile");
  });

  test("loading is a skeleton under the real eyebrow", () => {
    const html = draw(undefined, 3);
    expect(html).toContain(`>${SCOUTING_FILM_LABEL}</span>`);
    expect(html).toContain('aria-label="Loading scouting film"');
    expect(html.match(/data-pending-bar/g)).toHaveLength(3);
  });

  test("an error settles on one line", () => {
    const html = draw({ rows: null, error: SCOUTING_FILM_ERROR });
    expect(html).not.toContain("data-pending-bar");
    expect(html).toContain(SCOUTING_FILM_ERROR);
    expect(html.match(/<p /g)).toHaveLength(1);
  });

  test("rows link to the match, say who they played, and carry no result", () => {
    const html = draw({
      rows: [
        {
          id: "film-1",
          date: "2026-11-21T00:00:00Z",
          against: "Lena Ortiz",
          event: "ITA Kickoff",
          sets: [
            {
              player1: 6,
              player2: 3,
              player1Tiebreak: null,
              player2Tiebreak: null,
            },
          ],
        },
        {
          id: "film-2",
          date: null,
          against: null,
          event: "Big Ten Indoor",
          sets: [],
        },
      ],
      error: null,
    });
    expect(html).not.toContain("data-pending-bar");
    expect(html).toContain('href="/dashboard/matches/film-1"');
    expect(html).toContain("vs Lena Ortiz");
    expect(html).toContain("Big Ten Indoor");
    expect(html).toContain("lucide-binoculars");
    expect(html).not.toContain("result-mark");
  });

  test("an empty answer says so rather than drawing nothing", () => {
    const html = draw({ rows: [], error: null });
    expect(html).toContain("No scouting film to show.");
  });
});

test.describe("reading a film from the opponent's side", () => {
  const row = (over: Partial<ScoutingFilmDbRow>): ScoutingFilmDbRow => ({
    id: "film-1",
    date: "2026-11-21T00:00:00Z",
    player1_name: "Jake Sterling",
    player2_name: "Lena Ortiz",
    tournament_name: "  ITA Kickoff ",
    score: { player1: [6, 4], player2: [3, 6] },
    ...over,
  });

  test("the seat is the loader's answer, and the read asks for no id column", () => {
    // `TeamOpponent.scoutingSeats` says which side of each film is this
    // opponent. A faced-and-scouted player's row key is the meeting's, so
    // nothing here could find the seat from the key.
    const [one] = scoutingFilmRows([row({})], ["film-1"], { "film-1": 1 });
    expect(one.against).toBe("Lena Ortiz");
    expect(one.sets.map((s) => [s.player1, s.player2])).toEqual([
      [6, 3],
      [4, 6],
    ]);
    expect(SCOUTING_FILM_COLUMNS).not.toMatch(/scouted_player|opponent_player/);
  });

  test("seat two's film is turned to their side and names seat one", () => {
    const [film] = scoutingFilmRows([row({})], ["film-1"], { "film-1": 2 });
    expect(film.against).toBe("Jake Sterling");
    expect(film.event).toBe("ITA Kickoff");
    expect(film.sets.map((s) => [s.player1, s.player2])).toEqual([
      [3, 6],
      [6, 4],
    ]);
  });

  test("a film with no seat listed keeps the stored order and names nobody", () => {
    const [film] = scoutingFilmRows([row({})], ["film-1"], {});
    expect(film.against).toBeNull();
    expect(film.sets.map((s) => [s.player1, s.player2])).toEqual([
      [6, 3],
      [4, 6],
    ]);
  });

  test("keeps the loader's order and drops an id the read did not return", () => {
    const rows = scoutingFilmRows(
      [row({ id: "old" }), row({ id: "new" })],
      ["new", "hidden", "old"],
      { new: 1, old: 1 },
    );
    expect(rows.map((r) => r.id)).toEqual(["new", "old"]);
    expect(rows[0].against).toBe("Lena Ortiz");
  });
});
